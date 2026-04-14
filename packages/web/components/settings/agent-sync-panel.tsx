"use client";

import * as React from "react";

interface PollerAgentState {
  enabled: boolean;
  lastPollAt: string | null;
  filesTracked: number;
}

interface PollerStatus {
  running: boolean;
  intervalMs: number;
  agents: Record<string, PollerAgentState>;
}

interface PollerAgentConfig {
  kind: string;
  label: string;
  sessionDir: string;
  dirExists: boolean;
  enabled: boolean;
}

interface ClaudeCodeStatus {
  installed: boolean;
  hookRegistered: boolean;
}

interface SyncSession {
  session_id: string;
  messages_captured: number;
  paused: number;
  updated_at: string;
}

interface PiSyncSession {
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
  messagesCaptured: number;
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
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function AgentSyncPanel() {
  const [pollerStatus, setPollerStatus] = React.useState<PollerStatus | null>(null);
  const [pollerConfig, setPollerConfig] = React.useState<PollerAgentConfig[]>([]);
  const [ccHookStatus, setCcHookStatus] = React.useState<ClaudeCodeStatus | null>(null);
  const [isDesktop, setIsDesktop] = React.useState(false);
  const [ccSessions, setCcSessions] = React.useState<SyncSession[]>([]);
  const [piSessions, setPiSessions] = React.useState<PiSyncSession[]>([]);
  const [loading, setLoading] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [maxAgeDays, setMaxAgeDays] = React.useState(7);

  // Claude Code scan/import state
  const [scannedSessions, setScannedSessions] = React.useState<ScannedSession[]>([]);
  const [scanning, setScanning] = React.useState(false);
  const [importing, setImporting] = React.useState<Set<string>>(new Set());

  const loadAll = React.useCallback(async () => {
    const base = getApiBase();
    // Poller status
    try {
      const res = await fetch(`${base}/api/poller/status`);
      if (res.ok) setPollerStatus(await res.json());
    } catch { /* */ }
    // Poller config (agent list)
    try {
      const res = await fetch(`${base}/api/poller/config`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (res.ok) { const data = await res.json(); setPollerConfig(data.agents || []); if (data.maxAgeDays) setMaxAgeDays(data.maxAgeDays); }
    } catch { /* */ }
    // Claude Code hook status (desktop only)
    const kd = getDesktopAPI();
    if (kd?.claudeCode) {
      setIsDesktop(true);
      try { setCcHookStatus(await kd.claudeCode.status()); } catch { /* */ }
    }
    // Synced sessions
    try {
      const res = await fetch(`${base}/api/ingest/context-sync/status`);
      if (res.ok) { const data = await res.json(); setCcSessions(data.sessions || []); }
    } catch { /* */ }
    try {
      const res = await fetch(`${base}/api/ingest/pi-sync/status`);
      if (res.ok) { const data = await res.json(); setPiSessions(data.sessions || []); }
    } catch { /* */ }
  }, []);

  React.useEffect(() => { loadAll(); }, [loadAll]);

  // -- Toggle poller for an agent --
  const togglePoller = async (kind: string, enabled: boolean) => {
    setLoading(kind); setError(null);
    try {
      await fetch(`${getApiBase()}/api/poller/${kind}/toggle`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      await loadAll();
    } catch (e) { setError(String(e)); }
    finally { setLoading(null); }
  };

  // -- Claude Code hook --
  const toggleCcHook = async (connect: boolean) => {
    setLoading("cc_hook"); setError(null);
    try {
      const kd = getDesktopAPI();
      if (connect) {
        const result = await kd.claudeCode.connect();
        if (!result.success) setError(result.error || "Failed");
      } else {
        await kd.claudeCode.disconnect();
      }
      await loadAll();
    } catch (e) { setError(String(e)); }
    finally { setLoading(null); }
  };

  // -- Session management --
  const handleSessionAction = async (agent: "cc" | "pi", sessionId: string, action: "pause" | "resume" | "reset" | "delete") => {
    const base = getApiBase();
    const prefix = agent === "cc" ? "/api/ingest/context-sync" : "/api/ingest/pi-sync";
    // Note: CC uses context-sync, Pi still uses pi-sync
    if (action === "pause" || action === "resume") {
      await fetch(`${base}${prefix}/${sessionId}/pause`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused: action === "pause" }),
      });
    } else if (action === "reset") {
      await fetch(`${base}${prefix}/${sessionId}/reset`, { method: "POST" });
    } else if (action === "delete") {
      await fetch(`${base}${prefix}/${sessionId}`, { method: "DELETE" });
    }
    await loadAll();
  };

  // -- Scan & import (from ClaudeCodePanel) --
  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await fetch(`${getApiBase()}/api/ingest/context-sync/scan`);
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
      const res = await fetch(`${getApiBase()}/api/ingest/context-sync`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonlPath }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || `Import failed (${res.status})`);
        return;
      }
      if (data.status === "no_messages") {
        setError("No valid user messages in this session");
        return;
      }
      await loadAll();
      await handleScan();
    } catch (e) {
      setError(`Import failed: ${e}`);
    } finally {
      setImporting((prev) => { const next = new Set(prev); next.delete(sessionId); return next; });
    }
  };

  const unsyncedSessions = scannedSessions.filter((s) => !s.synced);

  const allSessions = [
    ...ccSessions.map((s) => ({ session_id: s.session_id, messages_captured: s.messages_captured, paused: s.paused, updated_at: s.updated_at, agent: "cc" as const, label: "Claude Code" })),
    ...piSessions.map((s) => ({ session_id: s.session_id, messages_captured: s.turns_synced, paused: s.paused, updated_at: s.updated_at, agent: "pi" as const, label: "Pi" })),
  ].sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  return (
    <div className="px-4 py-3 space-y-3">
      {error && <p className="text-[10px] px-2 py-1.5 rounded-lg" style={{ background: "rgba(239,68,68,0.1)", color: "#ef4444" }}>{error}</p>}

      {/* Agent toggle cards */}
      <div className="space-y-1.5">
        {pollerConfig.map((agent) => {
          const status = pollerStatus?.agents?.[agent.kind];
          const isCc = agent.kind === "claude_code";
          const hookActive = isCc && ccHookStatus?.hookRegistered;
          const pollerActive = status?.enabled;
          const isActive = hookActive || pollerActive;

          return (
            <div
              key={agent.kind}
              className="rounded-lg p-2"
              style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
            >
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-1.5">
                  <div className="w-1.5 h-1.5 rounded-full" style={{ background: isActive ? "#22c55e" : "var(--text-faint)" }} />
                  <span className="text-[11px] font-semibold" style={{ color: "var(--text-heading)" }}>{agent.label}</span>
                  {!agent.dirExists && (
                    <span className="text-[9px] px-1 rounded" style={{ background: "rgba(0,0,0,0.06)", color: "var(--text-faint)" }}>not installed</span>
                  )}
                </div>
                <span className="text-[9px]" style={{ color: "var(--text-faint)" }}>
                  {status?.filesTracked ? `${status.filesTracked} files` : ""}
                  {status?.lastPollAt ? ` · ${formatTime(status.lastPollAt)}` : ""}
                </span>
              </div>

              {/* Sync method toggles */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <ToggleBtn
                  active={!!pollerActive}
                  label={`Polling ${pollerActive ? "on" : "off"}`}
                  loading={loading === agent.kind}
                  disabled={!agent.dirExists}
                  onClick={() => togglePoller(agent.kind, !pollerActive)}
                />
                {isCc && isDesktop && (
                  <ToggleBtn
                    active={!!hookActive}
                    label={`Hook ${hookActive ? "connected" : "disconnected"}`}
                    loading={loading === "cc_hook"}
                    disabled={!ccHookStatus?.installed}
                    onClick={() => toggleCcHook(!hookActive)}
                  />
                )}
                {isCc && !isDesktop && (
                  <span className="text-[9px]" style={{ color: "var(--text-faint)" }}>Desktop only</span>
                )}
              </div>

              <div className="mt-1 text-[9px] truncate" style={{ color: "var(--text-faint)" }}>
                {agent.sessionDir}
              </div>
            </div>
          );
        })}
      </div>

      {/* Synced sessions -- unified list */}
      {allSessions.length > 0 && (
        <div>
          <h4 className="text-[10px] font-semibold mb-1.5" style={{ color: "var(--text-heading)" }}>
            Synced ({allSessions.length})
          </h4>
          <div className="space-y-1 max-h-[180px] overflow-y-auto">
            {allSessions.map((s) => (
              <div
                key={`${s.agent}-${s.session_id}`}
                className="rounded-md p-1.5"
                style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)", opacity: s.paused ? 0.6 : 1 }}
              >
                <div className="flex items-center justify-between mb-0.5">
                  <div className="flex items-center gap-1">
                    <div className="w-1 h-1 rounded-full" style={{ background: s.paused ? "var(--text-faint)" : "#22c55e" }} />
                    <span className="text-[9px] px-0.5 rounded" style={{ background: "rgba(0,0,0,0.04)", color: "var(--text-muted)" }}>
                      {s.label}
                    </span>
                    <span className="text-[10px] font-mono" style={{ color: "var(--text-heading)" }}>
                      {s.session_id.slice(0, 8)}
                    </span>
                    <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{s.messages_captured} msgs</span>
                    {s.paused ? <span className="text-[9px] px-0.5 rounded" style={{ background: "rgba(0,0,0,0.06)", color: "var(--text-faint)" }}>paused</span> : null}
                  </div>
                  <span className="text-[9px]" style={{ color: "var(--text-faint)" }}>{formatTime(s.updated_at)}</span>
                </div>
                <div className="flex items-center gap-1">
                  <ActionBtn onClick={() => handleSessionAction(s.agent, s.session_id, s.paused ? "resume" : "pause")} label={s.paused ? "resume" : "pause"} />
                  <ActionBtn onClick={() => handleSessionAction(s.agent, s.session_id, "reset")} label="resync" />
                  <ActionBtn onClick={() => handleSessionAction(s.agent, s.session_id, "delete")} label="delete" danger />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Scan & Import (merged from Claude Code panel) */}
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <h4 className="text-[10px] font-semibold" style={{ color: "var(--text-heading)" }}>
            Discovered Sessions
          </h4>
          <button
            onClick={handleScan}
            disabled={scanning}
            className="px-2 py-0.5 text-[10px] font-medium rounded-md transition-all disabled:opacity-40"
            style={{ background: "var(--glass-bg-hover)", color: "var(--text-secondary)", border: "1px solid var(--glass-border)" }}
          >
            {scanning ? "Scanning..." : scannedSessions.length > 0 ? "Refresh" : "Scan Local"}
          </button>
        </div>

        {scannedSessions.length > 0 && (
          <>
            <p className="text-[10px] mb-1.5" style={{ color: "var(--text-muted)" }}>
              Found {scannedSessions.length} sessions, {unsyncedSessions.length} unsynced
            </p>

            {unsyncedSessions.length > 0 && (
              <button
                onClick={async () => {
                  for (const s of unsyncedSessions) {
                    await handleImport(s.jsonlPath, s.sessionId);
                  }
                }}
                className="w-full mb-1.5 px-2 py-1 text-[10px] font-semibold rounded-md transition-all"
                style={{ background: "var(--amber-500)", color: "white" }}
              >
                Import All Unsynced ({unsyncedSessions.length})
              </button>
            )}

            <div className="space-y-1 max-h-[200px] overflow-y-auto">
              {scannedSessions.slice(0, 50).map((s) => (
                <div
                  key={s.sessionId + s.jsonlPath}
                  className="rounded-md p-1.5 flex items-center justify-between"
                  style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] font-mono" style={{ color: "var(--text-heading)" }}>
                        {s.sessionId.slice(0, 8)}
                      </span>
                      <span className="text-[9px]" style={{ color: "var(--text-faint)" }}>
                        {formatSize(s.sizeBytes)}
                      </span>
                      {s.synced && (
                        <span className="text-[9px] px-0.5 rounded" style={{ background: "rgba(34,197,94,0.1)", color: "#22c55e" }}>
                          synced
                        </span>
                      )}
                    </div>
                    <div className="text-[9px] truncate" style={{ color: "var(--text-faint)" }}>
                      {s.projectDir}
                    </div>
                  </div>
                  {!s.synced && (
                    <button
                      onClick={() => handleImport(s.jsonlPath, s.sessionId)}
                      disabled={importing.has(s.sessionId)}
                      className="shrink-0 ml-2 px-1.5 py-0.5 text-[9px] font-medium rounded transition-all disabled:opacity-40"
                      style={{ background: "var(--amber-500)", color: "white" }}
                    >
                      {importing.has(s.sessionId) ? "..." : "Import"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Web-only instructions (merged from Claude Code panel) */}
      {!isDesktop && (
        <div className="rounded-lg p-2" style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}>
          <h4 className="text-[10px] font-semibold mb-1" style={{ color: "var(--text-heading)" }}>Manual Setup</h4>
          <p className="text-[10px] mb-1" style={{ color: "var(--text-muted)" }}>Web cannot auto-register hooks. Run in terminal:</p>
          <code className="block text-[10px] p-1.5 rounded-md overflow-x-auto" style={{ background: "rgba(0,0,0,0.04)", color: "var(--text-secondary)", fontFamily: "var(--font-mono, monospace)" }}>
            kywoo setup
          </code>
        </div>
      )}

      {/* Poller config footer */}
      {pollerStatus && (
        <div className="pt-1.5 space-y-1" style={{ borderTop: "1px solid var(--glass-border)" }}>
          <div className="flex items-center justify-between">
            <span className="text-[9px]" style={{ color: "var(--text-faint)" }}>
              Poller: {pollerStatus.running ? "running" : "stopped"} · interval {pollerStatus.intervalMs / 1000}s
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>Sync window</span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={365}
                value={maxAgeDays}
                onChange={(e) => setMaxAgeDays(Number(e.target.value) || 7)}
                onBlur={async () => {
                  const val = Math.max(1, Math.min(365, maxAgeDays));
                  setMaxAgeDays(val);
                  await fetch(`${getApiBase()}/api/poller/config`, {
                    method: "PATCH", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ maxAgeDays: val }),
                  });
                }}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                className="w-12 px-1.5 py-0.5 text-[10px] text-center rounded-md focus:outline-none"
                style={{ background: "var(--glass-bg-hover)", color: "var(--text-body)", border: "1px solid var(--glass-border)" }}
              />
              <span className="text-[9px]" style={{ color: "var(--text-faint)" }}>days</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ToggleBtn({ active, label, loading, disabled, onClick }: {
  active: boolean; label: string; loading: boolean; disabled: boolean; onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={loading || disabled}
      className="px-2 py-0.5 text-[10px] font-medium rounded-md transition-all disabled:opacity-40"
      style={{
        background: active ? "var(--amber-500)" : "var(--glass-bg-hover)",
        color: active ? "white" : "var(--text-secondary)",
        border: active ? "none" : "1px solid var(--glass-border)",
      }}
    >
      {loading ? "..." : label}
    </button>
  );
}

function ActionBtn({ onClick, label, danger }: { onClick: () => void; label: string; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className="px-1.5 py-0.5 text-[9px] rounded transition-all"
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
