"use client";

import * as React from "react";

interface ClaudeCodeStatus {
  installed: boolean;
  hookRegistered: boolean;
}

interface SyncSession {
  session_id: string;
  parent_filename: string;
  turns_synced: number;
  paused: number;
  updated_at: string;
}

interface ScannedSession {
  sessionId: string;
  projectDir: string;
  jsonlPath: string;
  sizeBytes: number;
  modifiedAt: string;
  synced: boolean;
  turnsSynced: number;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getDesktopAPI(): any {
  return (window as unknown as Record<string, unknown>)?.kywooDesktop;
}

function getApiBase(): string {
  if (typeof window !== "undefined" && window.location.port === "3000") return "http://localhost:3001";
  return window.location.origin;
}

function formatTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "刚刚";
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}小时前`;
  return `${Math.floor(diffHr / 24)}天前`;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function ClaudeCodePanel() {
  const [status, setStatus] = React.useState<ClaudeCodeStatus | null>(null);
  const [isDesktop, setIsDesktop] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [syncSessions, setSyncSessions] = React.useState<SyncSession[]>([]);
  const [scannedSessions, setScannedSessions] = React.useState<ScannedSession[]>([]);
  const [scanning, setScanning] = React.useState(false);
  const [importing, setImporting] = React.useState<Set<string>>(new Set());
  const [error, setError] = React.useState<string | null>(null);

  const loadStatus = React.useCallback(async () => {
    const kd = getDesktopAPI();
    if (kd?.claudeCode) {
      setIsDesktop(true);
      try {
        const s = await kd.claudeCode.status();
        setStatus(s);
      } catch { setStatus(null); }
    }
    try {
      const res = await fetch(`${getApiBase()}/api/ingest/sync/status`);
      if (res.ok) {
        const data = await res.json();
        setSyncSessions(data.sessions || []);
      }
    } catch { /* ignore */ }
  }, []);

  React.useEffect(() => { loadStatus(); }, [loadStatus]);

  // ── Connection handlers ──────────────────────────────────

  const handleConnect = async () => {
    setLoading(true); setError(null);
    try {
      const result = await getDesktopAPI().claudeCode.connect();
      if (!result.success) setError(result.error || "Failed");
      await loadStatus();
    } catch (e) { setError(String(e)); }
    finally { setLoading(false); }
  };

  const handleDisconnect = async () => {
    setLoading(true); setError(null);
    try { await getDesktopAPI().claudeCode.disconnect(); await loadStatus(); }
    catch (e) { setError(String(e)); }
    finally { setLoading(false); }
  };

  // ── Session management handlers ──────────────────────────

  const handleTogglePause = async (sessionId: string, currentlyPaused: boolean) => {
    await fetch(`${getApiBase()}/api/ingest/sync/${sessionId}/pause`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused: !currentlyPaused }),
    });
    await loadStatus();
  };

  const handleReset = async (sessionId: string) => {
    await fetch(`${getApiBase()}/api/ingest/sync/${sessionId}/reset`, { method: "POST" });
    await loadStatus();
  };

  const handleDeleteSession = async (sessionId: string) => {
    await fetch(`${getApiBase()}/api/ingest/sync/${sessionId}`, { method: "DELETE" });
    await loadStatus();
  };

  // ── Scan & import handlers ───────────────────────────────

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await fetch(`${getApiBase()}/api/ingest/sync/scan`);
      if (res.ok) {
        const data = await res.json();
        setScannedSessions(data.sessions || []);
      }
    } catch { /* ignore */ }
    finally { setScanning(false); }
  };

  const handleImport = async (jsonlPath: string, sessionId: string) => {
    setImporting((prev) => new Set(prev).add(sessionId));
    setError(null);
    try {
      const res = await fetch(`${getApiBase()}/api/ingest/sync`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonlPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || `导入失败 (${res.status})`);
        return;
      }
      if (data.status === "no_turns") {
        setError("该 session 没有有效的对话记录");
        return;
      }
      await loadStatus();
      await handleScan();
    } catch (e) {
      setError(`导入失败: ${e}`);
    } finally {
      setImporting((prev) => { const next = new Set(prev); next.delete(sessionId); return next; });
    }
  };

  const unsyncedSessions = scannedSessions.filter((s) => !s.synced);

  return (
    <div className="p-4 space-y-4">
      {/* Header */}
      <div>
        <h3 className="text-sm font-bold mb-1" style={{ color: "var(--text-heading)" }}>
          Claude Code 集成
        </h3>
        <p className="text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
          自动将 Claude Code 的对话同步到 Kywoo 文档
        </p>
      </div>

      {/* Connection status */}
      <div className="rounded-xl p-3" style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-2 h-2 rounded-full" style={{ background: status?.hookRegistered ? "#22c55e" : "var(--text-faint)" }} />
            <span className="text-xs font-medium" style={{ color: "var(--text-heading)" }}>
              {status?.hookRegistered ? "已连接" : "未连接"}
            </span>
          </div>
          {isDesktop ? (
            <button
              onClick={status?.hookRegistered ? handleDisconnect : handleConnect}
              disabled={loading || (status != null && !status.installed)}
              className="px-3 py-1 text-xs font-medium rounded-lg transition-all disabled:opacity-40"
              style={{
                background: status?.hookRegistered ? "var(--glass-bg-hover)" : "var(--amber-500)",
                color: status?.hookRegistered ? "var(--text-secondary)" : "white",
                border: status?.hookRegistered ? "1px solid var(--glass-border)" : "none",
              }}
            >
              {loading ? "..." : status?.hookRegistered ? "断开连接" : "连接"}
            </button>
          ) : (
            <span className="text-xs" style={{ color: "var(--text-faint)" }}>仅桌面端可用</span>
          )}
        </div>
        {status && !status.installed && (
          <p className="text-xs mt-2" style={{ color: "var(--text-muted)" }}>未检测到 Claude Code。请先安装 Claude Code CLI。</p>
        )}
        {error && <p className="text-xs mt-2" style={{ color: "#ef4444" }}>{error}</p>}
      </div>

      {/* Synced sessions */}
      {syncSessions.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold mb-2" style={{ color: "var(--text-heading)" }}>
            已同步 ({syncSessions.length})
          </h4>
          <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
            {syncSessions.map((s) => (
              <div
                key={s.session_id}
                className="rounded-lg p-2"
                style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)", opacity: s.paused ? 0.6 : 1 }}
              >
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-1.5">
                    <div className="w-1.5 h-1.5 rounded-full" style={{ background: s.paused ? "var(--text-faint)" : "#22c55e" }} />
                    <span className="text-[11px] font-mono" style={{ color: "var(--text-heading)" }}>
                      {s.session_id.slice(0, 8)}
                    </span>
                    <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>{s.turns_synced} turns</span>
                    {s.paused ? <span className="text-[10px] px-1 rounded" style={{ background: "rgba(0,0,0,0.06)", color: "var(--text-faint)" }}>暂停</span> : null}
                  </div>
                  <span className="text-[10px]" style={{ color: "var(--text-faint)" }}>{formatTime(s.updated_at)}</span>
                </div>
                <div className="flex items-center gap-1">
                  <ActionBtn onClick={() => handleTogglePause(s.session_id, !!s.paused)} label={s.paused ? "恢复" : "暂停"} />
                  <ActionBtn onClick={() => handleReset(s.session_id)} label="重新同步" />
                  <ActionBtn onClick={() => handleDeleteSession(s.session_id)} label="删除" danger />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Scan & Import */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-xs font-semibold" style={{ color: "var(--text-heading)" }}>
            发现的 Sessions
          </h4>
          <button
            onClick={handleScan}
            disabled={scanning}
            className="px-2.5 py-1 text-[11px] font-medium rounded-lg transition-all disabled:opacity-40"
            style={{ background: "var(--glass-bg-hover)", color: "var(--text-secondary)", border: "1px solid var(--glass-border)" }}
          >
            {scanning ? "扫描中..." : scannedSessions.length > 0 ? "刷新" : "扫描本机"}
          </button>
        </div>

        {scannedSessions.length > 0 && (
          <>
            <p className="text-[11px] mb-2" style={{ color: "var(--text-muted)" }}>
              发现 {scannedSessions.length} 个 session，{unsyncedSessions.length} 个未同步
            </p>

            {unsyncedSessions.length > 0 && (
              <button
                onClick={async () => {
                  for (const s of unsyncedSessions) {
                    await handleImport(s.jsonlPath, s.sessionId);
                  }
                }}
                className="w-full mb-2 px-3 py-1.5 text-[11px] font-semibold rounded-lg transition-all"
                style={{ background: "var(--amber-500)", color: "white" }}
              >
                导入全部未同步 ({unsyncedSessions.length})
              </button>
            )}

            <div className="space-y-1 max-h-[250px] overflow-y-auto">
              {scannedSessions.slice(0, 50).map((s) => (
                <div
                  key={s.sessionId + s.jsonlPath}
                  className="rounded-lg p-2 flex items-center justify-between"
                  style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono" style={{ color: "var(--text-heading)" }}>
                        {s.sessionId.slice(0, 8)}
                      </span>
                      <span className="text-[10px]" style={{ color: "var(--text-faint)" }}>
                        {formatSize(s.sizeBytes)}
                      </span>
                      {s.synced && (
                        <span className="text-[10px] px-1 rounded" style={{ background: "rgba(34,197,94,0.1)", color: "#22c55e" }}>
                          已同步
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] truncate" style={{ color: "var(--text-faint)" }}>
                      {s.projectDir}
                    </div>
                  </div>
                  {!s.synced && (
                    <button
                      onClick={() => handleImport(s.jsonlPath, s.sessionId)}
                      disabled={importing.has(s.sessionId)}
                      className="shrink-0 ml-2 px-2 py-0.5 text-[10px] font-medium rounded transition-all disabled:opacity-40"
                      style={{ background: "var(--amber-500)", color: "white" }}
                    >
                      {importing.has(s.sessionId) ? "..." : "导入"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Web-only instructions */}
      {!isDesktop && (
        <div className="rounded-xl p-3" style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}>
          <h4 className="text-xs font-semibold mb-1.5" style={{ color: "var(--text-heading)" }}>手动设置</h4>
          <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>Web 版无法自动注册 hook。在终端中运行：</p>
          <code className="block text-xs p-2 rounded-lg overflow-x-auto" style={{ background: "rgba(0,0,0,0.04)", color: "var(--text-secondary)", fontFamily: "var(--font-mono, monospace)" }}>
            kywoo setup
          </code>
        </div>
      )}
    </div>
  );
}

function ActionBtn({ onClick, label, danger }: { onClick: () => void; label: string; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className="px-2 py-0.5 text-[10px] rounded transition-all"
      style={{ background: "transparent", color: danger ? "#ef4444" : "var(--text-faint)", border: "1px solid var(--glass-border)" }}
      onMouseEnter={(e) => {
        e.currentTarget.style.background = danger ? "rgba(239,68,68,0.1)" : "var(--glass-bg-hover)";
        e.currentTarget.style.color = danger ? "#ef4444" : "var(--text-secondary)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = "transparent";
        e.currentTarget.style.color = danger ? "#ef4444" : "var(--text-faint)";
      }}
    >
      {label}
    </button>
  );
}
