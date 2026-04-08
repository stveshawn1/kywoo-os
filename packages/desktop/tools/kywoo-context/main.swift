import Foundation

/// kywoo-context: screen context capture daemon
/// AX API screen capture + SQLite/FTS5 storage
///
/// Modes:
///   daemon   — Long-running, reads JSON commands from stdin
///   capture  — One-shot capture
///   recent N — Query recent captures
///   search Q — Full-text search
///   status   — DB stats
///   clear    — Delete all data

let db = ScreenDB()

func jsonLine(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let str = String(data: data, encoding: .utf8) {
        print(str)
        fflush(stdout)
    }
}

func jsonArrayLine(_ arr: [[String: Any]]) {
    if let data = try? JSONSerialization.data(withJSONObject: arr),
       let str = String(data: data, encoding: .utf8) {
        print(str)
        fflush(stdout)
    }
}

// MARK: - Commands

func doCapture() -> [String: Any] {
    let snapshot = ScreenCapture.capture()
    guard !snapshot.isEmpty else {
        return ["ok": true, "result": "empty", "app": snapshot.app, "title": snapshot.title]
    }

    let result = db.store(
        app: snapshot.app,
        title: snapshot.title,
        url: snapshot.url,
        content: snapshot.content
    )

    return [
        "ok": true,
        "result": result.rawValue,
        "app": snapshot.app,
        "title": snapshot.title,
        "url": snapshot.url,
        "content_length": snapshot.content.count,
    ]
}

func doRecent(_ limit: Int) {
    let results = db.recent(limit: limit)
    jsonArrayLine(results)
}

func doSearch(_ query: String, limit: Int) {
    let results = db.search(query: query, limit: limit)
    jsonArrayLine(results)
}

func doStatus() {
    jsonLine(db.stats())
}

func doClear() {
    db.clearAll()
    jsonLine(["ok": true, "event": "cleared"])
}

func doConfigure(_ config: [String: Any]) {
    if let maxNodes = config["maxNodes"] as? Int {
        ScreenCapture.maxNodes = maxNodes
    }
    if let maxContentLength = config["maxContentLength"] as? Int {
        db.maxContentLength = maxContentLength
    }
    if let retentionDays = config["retentionDays"] as? Int {
        db.retentionSeconds = Double(retentionDays) * 24 * 3600
    }
    if let maxDiskMB = config["maxDiskMB"] as? Int {
        db.maxDiskBytes = Int64(maxDiskMB) * 1024 * 1024
    }
    if let blacklist = config["appBlacklist"] as? [String] {
        ScreenCapture.appBlacklist = Set(blacklist)
    }
    if let titleOnly = config["titleOnlyApps"] as? [String] {
        ScreenCapture.titleOnlyApps = Set(titleOnly)
    }
    jsonLine(["ok": true, "event": "configured"])
}

// MARK: - Daemon mode

func runDaemon() {
    jsonLine(["event": "ready"])

    while let line = readLine() {
        guard !line.isEmpty,
              let data = line.data(using: .utf8),
              let cmd = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let action = cmd["cmd"] as? String
        else {
            jsonLine(["error": "invalid command"])
            continue
        }

        switch action {
        case "capture":
            jsonLine(doCapture())

        case "recent":
            let limit = cmd["count"] as? Int ?? 5
            doRecent(limit)

        case "search":
            guard let query = cmd["query"] as? String else {
                jsonLine(["error": "missing query"])
                continue
            }
            let limit = cmd["limit"] as? Int ?? 10
            doSearch(query, limit: limit)

        case "status":
            doStatus()

        case "clear":
            doClear()

        case "configure":
            doConfigure(cmd)

        case "quit":
            jsonLine(["event": "bye"])
            exit(0)

        default:
            jsonLine(["error": "unknown command: \(action)"])
        }
    }
}

// MARK: - Entry point

let args = CommandLine.arguments.dropFirst()

if args.isEmpty || args.first == "daemon" {
    runDaemon()
} else {
    switch args.first! {
    case "capture":
        jsonLine(doCapture())
    case "recent":
        let limit = args.count > 1 ? Int(args.dropFirst().first!) ?? 10 : 10
        doRecent(limit)
    case "search":
        let query = Array(args.dropFirst()).joined(separator: " ")
        guard !query.isEmpty else {
            jsonLine(["error": "missing search query"])
            exit(1)
        }
        doSearch(query, limit: 10)
    case "status":
        doStatus()
    case "clear":
        doClear()
    default:
        fputs("Usage: kywoo-context [daemon|capture|recent N|search QUERY|status|clear]\n", stderr)
        exit(1)
    }
}
