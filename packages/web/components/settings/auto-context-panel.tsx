"use client";

import * as React from "react";

interface AutoContextConfig {
  enabled: boolean;
  appBlacklist: string[];
  titleOnlyApps: string[];
  maxAxNodes: number;
  maxDiskMB: number;
  retentionDays: number;
  captureCooldownMs: number;
  maxContentChars: number;
}

interface ContextStatus {
  total_sessions: number;
  total_views: number;
  earliest: number;
  latest: number;
  disk_bytes: number;
}

interface PermissionStatus {
  accessibility: boolean;
  automation: boolean;
  screenRecording: "granted" | "denied" | "not-determined";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getDesktopAPI(): any {
  return (window as unknown as Record<string, unknown>)?.kywooDesktop;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(ts: number): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleDateString();
}

export function AutoContextPanel() {
  const [config, setConfig] = React.useState<AutoContextConfig | null>(null);
  const [status, setStatus] = React.useState<ContextStatus | null>(null);
  const [permissions, setPermissions] = React.useState<PermissionStatus | null>(null);
  const [isDesktop, setIsDesktop] = React.useState(false);
  const [newBlacklistApp, setNewBlacklistApp] = React.useState("");
  const [recentCaptures, setRecentCaptures] = React.useState<Record<string, unknown>[]>([]);

  const loadData = React.useCallback(async () => {
    const kd = getDesktopAPI();
    if (!kd?.autoContext) return;
    setIsDesktop(true);
    try {
      const [cfg, sts, perms, recent] = await Promise.all([
        kd.autoContext.getConfig(),
        kd.autoContext.getStatus(),
        kd.permissions.checkAll(),
        kd.autoContext.getRecent(10),
      ]);
      setConfig(cfg);
      setStatus(sts);
      setPermissions(perms);
      setRecentCaptures(Array.isArray(recent) ? recent : []);
    } catch (err) {
      console.error("[settings] Failed to load auto-context data:", err);
    }
  }, []);

  React.useEffect(() => { loadData(); }, [loadData]);

  const updateConfig = async (partial: Partial<AutoContextConfig>) => {
    const kd = getDesktopAPI();
    if (!kd?.autoContext) return;
    const updated = await kd.autoContext.setConfig(partial);
    setConfig(updated);
  };

  const handleClearHistory = async () => {
    if (!confirm("确定清除所有屏幕上下文历史？此操作不可撤销。")) return;
    const kd = getDesktopAPI();
    await kd?.autoContext.clearHistory();
    loadData();
  };

  const handleResetConfig = async () => {
    const kd = getDesktopAPI();
    const updated = await kd?.autoContext.resetConfig();
    setConfig(updated);
  };

  const addBlacklistApp = () => {
    if (!newBlacklistApp.trim() || !config) return;
    const updated = [...config.appBlacklist, newBlacklistApp.trim()];
    updateConfig({ appBlacklist: updated });
    setNewBlacklistApp("");
  };

  const removeBlacklistApp = (app: string) => {
    if (!config) return;
    updateConfig({ appBlacklist: config.appBlacklist.filter((a) => a !== app) });
  };

  if (!isDesktop) {
    return (
      <div className="p-6 text-center" style={{ color: "var(--text-muted)" }}>
        <p className="text-sm">Auto-Context 仅在桌面端可用</p>
      </div>
    );
  }

  return (
    <div className="px-4 py-3 space-y-3">
      {/* Permissions — compact inline */}
      {permissions && (
        <div className="flex items-center gap-3 text-[11px]" style={{ color: "var(--text-muted)" }}>
          {[
            { id: "accessibility", label: "辅助功能", ok: permissions.accessibility },
            { id: "automation", label: "自动化", ok: permissions.automation },
            { id: "screen-recording", label: "屏幕录制", ok: permissions.screenRecording === "granted" },
          ].map((p) => (
            <div key={p.id} className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: p.ok ? "#22c55e" : "#ef4444" }} />
              <span>{p.label}</span>
              {!p.ok && (
                <button onClick={() => getDesktopAPI()?.permissions.openSettings(p.id)} className="underline" style={{ color: "var(--annotation)" }}>设置</button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Toggle */}
      {config && (
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[12px] font-medium" style={{ color: "var(--text-heading)" }}>屏幕内容采集</div>
            <div className="text-[11px]" style={{ color: config.enabled ? "#22c55e" : "var(--text-faint)" }}>
              {config.enabled ? "采集中 → Feed Pipeline" : "已关闭"}
            </div>
          </div>
          <button
            onClick={() => updateConfig({ enabled: !config.enabled })}
            className="relative w-10 h-5 rounded-full transition-colors shrink-0"
            style={{ background: config.enabled ? "#22c55e" : "var(--glass-border)" }}
          >
            <span className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-all duration-200" style={{ left: config.enabled ? "22px" : "2px" }} />
          </button>
        </div>
      )}

      {/* App Blacklist */}
      {config && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium" style={{ color: "var(--text-heading)" }}>应用黑名单</div>
          <div className="flex flex-wrap gap-1.5">
            {config.appBlacklist.map((app) => (
              <span
                key={app}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs"
                style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
              >
                {app}
                <button onClick={() => removeBlacklistApp(app)} className="opacity-50 hover:opacity-100">
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newBlacklistApp}
              onChange={(e) => setNewBlacklistApp(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addBlacklistApp()}
              placeholder="添加应用名..."
              className="flex-1 px-2 py-1 text-xs rounded-md bg-transparent focus:outline-none"
              style={{ border: "1px solid var(--glass-border)", color: "var(--text-body)" }}
            />
            <button
              onClick={addBlacklistApp}
              className="px-3 py-1 text-xs rounded-md"
              style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)", color: "var(--text-body)" }}
            >
              添加
            </button>
          </div>
        </div>
      )}

      {/* Limits */}
      {config && (
        <div className="space-y-2">
          <div className="text-[11px] font-medium" style={{ color: "var(--text-heading)" }}>存储限制</div>
          <div className="space-y-1.5">
            <label className="flex items-center justify-between text-xs">
              <span style={{ color: "var(--text-body)" }}>磁盘上限</span>
              <span style={{ color: "var(--text-muted)" }}>{config.maxDiskMB} MB</span>
            </label>
            <input
              type="range"
              min={50}
              max={2000}
              step={50}
              value={config.maxDiskMB}
              onChange={(e) => updateConfig({ maxDiskMB: parseInt(e.target.value) })}
              className="w-full"
            />
            <label className="flex items-center justify-between text-xs">
              <span style={{ color: "var(--text-body)" }}>数据保留天数</span>
              <span style={{ color: "var(--text-muted)" }}>{config.retentionDays} 天</span>
            </label>
            <input
              type="range"
              min={1}
              max={90}
              step={1}
              value={config.retentionDays}
              onChange={(e) => updateConfig({ retentionDays: parseInt(e.target.value) })}
              className="w-full"
            />
            <label className="flex items-center justify-between text-xs">
              <span style={{ color: "var(--text-body)" }}>AX 节点上限</span>
              <span style={{ color: "var(--text-muted)" }}>{config.maxAxNodes}</span>
            </label>
            <input
              type="range"
              min={500}
              max={5000}
              step={100}
              value={config.maxAxNodes}
              onChange={(e) => updateConfig({ maxAxNodes: parseInt(e.target.value) })}
              className="w-full"
            />
          </div>
        </div>
      )}

      {/* Compact status + actions */}
      <div className="flex items-center justify-between text-[11px]" style={{ color: "var(--text-faint)" }}>
        <span>{status ? `${status.total_sessions} sessions · ${formatBytes(status.disk_bytes)}` : ""}</span>
        <div className="flex gap-1.5">
          <button onClick={handleClearHistory} className="px-1.5 py-0.5 rounded text-[10px]" style={{ color: "var(--error)" }}>清除</button>
          <button onClick={handleResetConfig} className="px-1.5 py-0.5 rounded text-[10px]" style={{ color: "var(--text-muted)" }}>恢复默认</button>
        </div>
      </div>
    </div>
  );
}
