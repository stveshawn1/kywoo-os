import Foundation
import SQLite3

/// SQLite + FTS5 storage for screen captures.
/// One row = one continuous viewing session (deduplication via content hash).
class ScreenDB {
    private var db: OpaquePointer?
    private let dbPath: String

    /// Configurable limits
    var maxContentLength: Int = 8000
    var minContentLength: Int = 30
    var retentionSeconds: Double = 30 * 24 * 3600
    var maxDiskBytes: Int64 = 500 * 1024 * 1024  // 500MB

    private var lastHash: String = ""
    private var lastRowId: Int64 = 0

    // Prepared statements
    private var insertStmt: OpaquePointer?
    private var updateStmt: OpaquePointer?
    private var searchStmt: OpaquePointer?
    private var recentStmt: OpaquePointer?
    private var statsStmt: OpaquePointer?

    init() {
        let dir = Self.dbDirectory()
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        dbPath = (dir as NSString).appendingPathComponent("screen-history.db")

        guard sqlite3_open(dbPath, &db) == SQLITE_OK else {
            fputs("error: cannot open database at \(dbPath)\n", stderr)
            return
        }

        exec("PRAGMA journal_mode = WAL")
        exec("PRAGMA synchronous = NORMAL")

        exec("""
            CREATE TABLE IF NOT EXISTS captures (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                first_seen REAL NOT NULL,
                last_seen REAL NOT NULL,
                app TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                url TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                view_count INTEGER NOT NULL DEFAULT 1
            )
        """)
        exec("CREATE INDEX IF NOT EXISTS idx_captures_hash ON captures(content_hash)")
        exec("CREATE INDEX IF NOT EXISTS idx_captures_last_seen ON captures(last_seen)")

        exec("""
            CREATE VIRTUAL TABLE IF NOT EXISTS captures_fts
            USING fts5(app, title, content, content=captures, content_rowid=id)
        """)

        exec("DROP TRIGGER IF EXISTS captures_ai")
        exec("DROP TRIGGER IF EXISTS captures_ad")
        exec("""
            CREATE TRIGGER IF NOT EXISTS captures_ai AFTER INSERT ON captures BEGIN
                INSERT INTO captures_fts(rowid, app, title, content)
                VALUES (new.id, new.app, new.title, new.content);
            END
        """)
        exec("""
            CREATE TRIGGER IF NOT EXISTS captures_ad AFTER DELETE ON captures BEGIN
                INSERT INTO captures_fts(captures_fts, rowid, app, title, content)
                VALUES ('delete', old.id, old.app, old.title, old.content);
            END
        """)

        // Prepare statements
        sqlite3_prepare_v2(db, """
            INSERT INTO captures (first_seen, last_seen, app, title, url, content, content_hash, view_count)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        """, -1, &insertStmt, nil)

        sqlite3_prepare_v2(db, """
            UPDATE captures SET last_seen = ?, view_count = view_count + 1 WHERE id = ?
        """, -1, &updateStmt, nil)

        sqlite3_prepare_v2(db, """
            SELECT c.first_seen, c.last_seen, c.app, c.title, c.url,
                   snippet(captures_fts, 2, '**', '**', '...', 64) as snippet,
                   c.view_count
            FROM captures_fts
            JOIN captures c ON c.id = captures_fts.rowid
            WHERE captures_fts MATCH ?
            ORDER BY rank
            LIMIT ?
        """, -1, &searchStmt, nil)

        sqlite3_prepare_v2(db, """
            SELECT first_seen, last_seen, app, title, url,
                   substr(content, 1, 500) as content_preview, view_count
            FROM captures
            ORDER BY last_seen DESC
            LIMIT ?
        """, -1, &recentStmt, nil)

        sqlite3_prepare_v2(db, """
            SELECT COUNT(*), COALESCE(SUM(view_count), 0),
                   COALESCE(MIN(first_seen), 0), COALESCE(MAX(last_seen), 0)
            FROM captures
        """, -1, &statsStmt, nil)

        cleanup()
    }

    deinit {
        sqlite3_finalize(insertStmt)
        sqlite3_finalize(updateStmt)
        sqlite3_finalize(searchStmt)
        sqlite3_finalize(recentStmt)
        sqlite3_finalize(statsStmt)
        sqlite3_close(db)
    }

    // MARK: - Store

    enum StoreResult: String {
        case newSession = "new"
        case extended = "extended"
        case tooShort = "too_short"
        case error = "error"
    }

    @discardableResult
    func store(app: String, title: String, url: String, content: String) -> StoreResult {
        let trimmed = content.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= minContentLength else { return .tooShort }

        let truncated = String(trimmed.prefix(maxContentLength))
        let hash = sha256("\(app)|\(title)|\(truncated)")
        let now = Date().timeIntervalSince1970

        // Dedup: same hash as last → extend session
        if hash == lastHash && lastRowId > 0 {
            guard let stmt = updateStmt else { return .error }
            sqlite3_reset(stmt)
            sqlite3_bind_double(stmt, 1, now)
            sqlite3_bind_int64(stmt, 2, lastRowId)
            return sqlite3_step(stmt) == SQLITE_DONE ? .extended : .error
        }

        // New session
        guard let stmt = insertStmt else { return .error }
        sqlite3_reset(stmt)
        sqlite3_bind_double(stmt, 1, now)
        sqlite3_bind_double(stmt, 2, now)
        bindText(stmt, 3, app)
        bindText(stmt, 4, title)
        bindText(stmt, 5, url)
        bindText(stmt, 6, truncated)
        bindText(stmt, 7, hash)

        guard sqlite3_step(stmt) == SQLITE_DONE else { return .error }

        lastHash = hash
        lastRowId = sqlite3_last_insert_rowid(db)

        // Enforce disk limit
        enforceDiskLimit()

        return .newSession
    }

    // MARK: - Query

    func search(query: String, limit: Int = 10) -> [[String: Any]] {
        guard let stmt = searchStmt else { return [] }
        sqlite3_reset(stmt)
        bindText(stmt, 1, query)
        sqlite3_bind_int(stmt, 2, Int32(limit))

        var results: [[String: Any]] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            results.append([
                "first_seen": sqlite3_column_double(stmt, 0),
                "last_seen": sqlite3_column_double(stmt, 1),
                "app": columnText(stmt, 2),
                "title": columnText(stmt, 3),
                "url": columnText(stmt, 4),
                "snippet": columnText(stmt, 5),
                "view_count": sqlite3_column_int64(stmt, 6),
                "source": "screen",
            ])
        }
        return results
    }

    func recent(limit: Int = 10) -> [[String: Any]] {
        guard let stmt = recentStmt else { return [] }
        sqlite3_reset(stmt)
        sqlite3_bind_int(stmt, 1, Int32(limit))

        var results: [[String: Any]] = []
        while sqlite3_step(stmt) == SQLITE_ROW {
            results.append([
                "first_seen": sqlite3_column_double(stmt, 0),
                "last_seen": sqlite3_column_double(stmt, 1),
                "app": columnText(stmt, 2),
                "title": columnText(stmt, 3),
                "url": columnText(stmt, 4),
                "content": columnText(stmt, 5),
                "view_count": sqlite3_column_int64(stmt, 6),
                "source": "screen",
            ])
        }
        return results
    }

    func stats() -> [String: Any] {
        guard let stmt = statsStmt else { return [:] }
        sqlite3_reset(stmt)
        guard sqlite3_step(stmt) == SQLITE_ROW else { return [:] }
        return [
            "total_sessions": sqlite3_column_int64(stmt, 0),
            "total_views": sqlite3_column_int64(stmt, 1),
            "earliest": sqlite3_column_double(stmt, 2),
            "latest": sqlite3_column_double(stmt, 3),
            "disk_bytes": diskUsage(),
            "db_path": dbPath,
        ]
    }

    // MARK: - Clear

    func clearAll() {
        exec("DELETE FROM captures")
        exec("INSERT INTO captures_fts(captures_fts) VALUES ('rebuild')")
        exec("VACUUM")
        lastHash = ""
        lastRowId = 0
    }

    // MARK: - Maintenance

    private func cleanup() {
        let cutoff = Date().timeIntervalSince1970 - retentionSeconds
        exec("DELETE FROM captures WHERE last_seen < \(cutoff)")
    }

    private func enforceDiskLimit() {
        let size = diskUsage()
        if size > maxDiskBytes {
            // Delete oldest 10% of records
            exec("""
                DELETE FROM captures WHERE id IN (
                    SELECT id FROM captures ORDER BY last_seen ASC LIMIT
                    (SELECT MAX(1, COUNT(*) / 10) FROM captures)
                )
            """)
            fputs("info: pruned old captures to enforce \(maxDiskBytes / 1024 / 1024)MB limit (was \(size / 1024 / 1024)MB)\n", stderr)
        }
    }

    func diskUsage() -> Int64 {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: dbPath),
              let size = attrs[.size] as? Int64 else { return 0 }
        // Also count WAL and SHM files
        let walSize = (try? FileManager.default.attributesOfItem(atPath: dbPath + "-wal"))?[.size] as? Int64 ?? 0
        let shmSize = (try? FileManager.default.attributesOfItem(atPath: dbPath + "-shm"))?[.size] as? Int64 ?? 0
        return size + walSize + shmSize
    }

    // MARK: - Helpers

    private static func dbDirectory() -> String {
        let home = NSHomeDirectory()
        return (home as NSString).appendingPathComponent(".kywoo")
    }

    private func exec(_ sql: String) {
        var err: UnsafeMutablePointer<CChar>?
        if sqlite3_exec(db, sql, nil, nil, &err) != SQLITE_OK {
            if let err = err {
                fputs("SQL error: \(String(cString: err))\n", stderr)
                sqlite3_free(err)
            }
        }
    }

    private func bindText(_ stmt: OpaquePointer?, _ index: Int32, _ value: String) {
        sqlite3_bind_text(stmt, index, (value as NSString).utf8String, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
    }

    private func columnText(_ stmt: OpaquePointer?, _ index: Int32) -> String {
        guard let cStr = sqlite3_column_text(stmt, index) else { return "" }
        return String(cString: cStr)
    }

    private func sha256(_ input: String) -> String {
        var hash: UInt64 = 5381
        for byte in input.utf8 {
            hash = ((hash << 5) &+ hash) &+ UInt64(byte)
        }
        return String(format: "%016llx", hash)
    }
}
