"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

// ─── API Base ───────────────────────────────────────────────

function getApiBase(): string {
  if (typeof window === "undefined") return "http://localhost:3001";
  const origin = window.location.origin;
  if (origin.includes("localhost:3000")) return "http://localhost:3001";
  return origin;
}

// ─── Types ──────────────────────────────────────────────────

interface FeedEvent {
  id: string;
  content: string;
  tags: string;
  significance: number;
  sourceTraces: string;
  timestamp: string;
  expiresAt: string;
}

interface TraceRow {
  id: string;
  method: string;
  path: string;
  route_pattern: string;
  body_summary: string;
  response_status: number;
  duration_ms: number;
  timestamp: string;
}

interface ContractRow {
  id: string;
  name: string;
  description: string;
  enabled: number;
  trigger_type: string;
  trigger_config: string;
  action_prompt: string;
  action_config: string;
  cooldown: number;
  max_executions: number | null;
  execution_count: number;
  skip_count: number;
  last_triggered_at: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
}

interface Execution {
  id: string;
  contract_id: string;
  status: string;
  trigger_snapshot: string;
  started_at: string;
  completed_at: string | null;
  error: string | null;
}

interface DebugEvent {
  type: string;
  taskId: string;
  text?: string;
  message?: string;
  error?: string;
  summary?: string;
  timestamp: number;
}

type TabId = "dejavu" | "traces" | "context" | "events" | "agents" | "system";

const TABS: { id: TabId; label: string }[] = [
  { id: "dejavu", label: "Dejavu" },
  { id: "traces", label: "Traces" },
  { id: "context", label: "Contexts" },
  { id: "events", label: "Events" },
  { id: "agents", label: "Agents" },
  { id: "system", label: "System" },
];

interface DejavuStats {
  contextSyncs: number;
  userMessagesCaptured: number;
  summariesGenerated: number;
  summariesIdleFlushes: number;
  summaryCostUsd: number;
  insightsGenerated: number;
  insightsCardsCreated: number;
  insightCostUsd: number;
  insightSkipped: number;
  lastSyncAt: string | null;
  lastSummaryAt: string | null;
  lastInsightAt: string | null;
}

interface DejavuConfig {
  summaryBatchSize: number;
  summaryMinIntervalMs: number;
  summaryIdleFlushMs: number;
  summaryPromptStyle: "highlights" | "narrative" | "minimal";
  summaryAssistantCapChars: number;
}

// ─── Main Component ─────────────────────────────────────────

interface ObservabilityPanelProps {
  isVisible: boolean;
  onToggle: () => void;
  debugEvents: DebugEvent[];
  onClearDebugEvents: () => void;
  /** When true, render only tabs + content (no fixed shell / backdrop). */
  embedded?: boolean;
}

export function ObservabilityPanel({ isVisible, onToggle, debugEvents, onClearDebugEvents, embedded }: ObservabilityPanelProps) {
  const [activeTab, setActiveTab] = React.useState<TabId>("dejavu");
  const [traces, setTraces] = React.useState<TraceRow[]>([]);
  const [feedEvents, setFeedEvents] = React.useState<FeedEvent[]>([]);
  const [systemInfo, setSystemInfo] = React.useState<Record<string, unknown> | null>(null);
  const [contextCaptures, setContextCaptures] = React.useState<Array<Record<string, unknown>>>([]);
  const [dejavuStats, setDejavuStats] = React.useState<DejavuStats | null>(null);
  const [dejavuConfig, setDejavuConfig] = React.useState<DejavuConfig | null>(null);

  const base = React.useMemo(() => getApiBase(), []);

  // Fetch data when tab changes or panel opens
  React.useEffect(() => {
    if (!isVisible) return;
    const load = async () => {
      try {
        if (activeTab === "dejavu") {
          const [statsRes, configRes] = await Promise.all([
            fetch(`${base}/api/dejavu/stats`),
            fetch(`${base}/api/dejavu/config`),
          ]);
          setDejavuStats(await statsRes.json());
          setDejavuConfig(await configRes.json());
        } else if (activeTab === "traces") {
          const res = await fetch(`${base}/api/feed/traces?limit=50`);
          const data = await res.json();
          setTraces(data.traces || []);
        } else if (activeTab === "events") {
          const res = await fetch(`${base}/api/feed/events?limit=50`);
          const data = await res.json();
          setFeedEvents(data.events || []);
        } else if (activeTab === "context") {
          // Load auto-context captures via Desktop IPC
          const kd = (window as unknown as Record<string, unknown>)?.kywooDesktop as Record<string, unknown> | undefined;
          if (kd?.autoContext) {
            const ac = kd.autoContext as Record<string, (...args: unknown[]) => Promise<unknown>>;
            try {
              const recent = await ac.getRecent(30);
              setContextCaptures(Array.isArray(recent) ? recent as Array<Record<string, unknown>> : []);
            } catch { /* */ }
          }
        } else if (activeTab === "system") {
          const [stateRes, traceRes, eventRes] = await Promise.all([
            fetch(`${base}/api/feed/state`),
            fetch(`${base}/api/feed/traces?limit=1`),
            fetch(`${base}/api/feed/events?limit=1`),
          ]);
          const stateData = await stateRes.json();
          const traceData = await traceRes.json();
          const eventData = await eventRes.json();
          setSystemInfo({
            feedEventCount: stateData.event_count || 0,
            topTags: stateData.top_tags?.slice(0, 8) || [],
            lastTrace: traceData.traces?.[0]?.timestamp || "none",
            lastEvent: eventData.events?.[0]?.timestamp || "none",
          });
        }
      } catch {
        // API may not be available
      }
    };
    load();
    const interval = setInterval(load, 10_000);
    return () => clearInterval(interval);
  }, [isVisible, activeTab, base]);

  // SSE for real-time events
  React.useEffect(() => {
    if (!isVisible || activeTab !== "events") return;
    const es = new EventSource(`${base}/api/feed/subscribe`);
    es.addEventListener("events", (e) => {
      try {
        const newEvents = JSON.parse(e.data);
        if (Array.isArray(newEvents)) {
          setFeedEvents((prev) => [...newEvents, ...prev].slice(0, 100));
        }
      } catch { /* */ }
    });
    return () => es.close();
  }, [isVisible, activeTab, base]);

  if (!isVisible) return null;

  // ── Tab bar + content (shared between embedded and standalone) ──
  const tabBar = (
    <div className="flex items-center gap-0.5 rounded-lg p-0.5" style={{ background: "var(--glass-bg)" }}>
      {TABS.map((tab) => (
        <button
          key={tab.id}
          onClick={() => setActiveTab(tab.id)}
          className={cn(
            "px-2.5 py-1 text-[10px] font-semibold rounded-md transition-all",
            activeTab === tab.id
              ? "text-white"
              : "hover:opacity-80"
          )}
          style={{
            background: activeTab === tab.id ? "var(--amber-600)" : "transparent",
            color: activeTab === tab.id ? "white" : "var(--text-muted)",
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );

  const content = (
    <div className="flex-1 overflow-y-auto scrollbar-thin" style={{ fontFamily: "var(--font-mono)", fontSize: "11px" }}>
      {activeTab === "dejavu" && <DejavuTab stats={dejavuStats} config={dejavuConfig} onConfigChange={setDejavuConfig} base={base} />}
      {activeTab === "traces" && <TracesTab traces={traces} />}
      {activeTab === "context" && <ContextTab captures={contextCaptures} />}
      {activeTab === "events" && <EventsTab events={feedEvents} />}
      {activeTab === "agents" && <AgentsTab events={debugEvents} onClear={onClearDebugEvents} />}
      {activeTab === "system" && <SystemTab info={systemInfo} />}
    </div>
  );

  // ── Embedded mode: just tabs + content, no shell ──
  if (embedded) {
    return (
      <div className="flex flex-col h-full">
        <div className="shrink-0 px-4 py-2.5" style={{ borderBottom: "1px solid var(--glass-border)" }}>
          {tabBar}
        </div>
        {content}
      </div>
    );
  }

  // ── Standalone mode: full fixed panel ──
  return (
    <>
    {/* Backdrop — click to close */}
    <div className="fixed inset-0 z-[59]" onClick={onToggle} />
    <div
      className="fixed z-[60] flex flex-col"
      style={{
        bottom: 0,
        right: 0,
        left: "380px",
        top: "25%",
        background: "var(--sidebar-bg)",
        backdropFilter: "blur(40px) saturate(180%)",
        WebkitBackdropFilter: "blur(40px) saturate(180%)",
        borderTop: "1px solid var(--glass-border)",
        borderLeft: "1px solid var(--glass-border)",
        borderTopLeftRadius: 16,
        boxShadow: "0 -8px 40px rgba(0,0,0,0.12), 0 -2px 10px rgba(0,0,0,0.06)",
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 py-2.5 shrink-0"
        style={{ borderBottom: "1px solid var(--glass-border)" }}
      >
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-bold tracking-wider uppercase" style={{ color: "var(--amber-600)" }}>
            Observability
          </span>
          {tabBar}
        </div>
        <button
          onClick={onToggle}
          className="p-1.5 rounded-md transition-colors hover:opacity-70"
          style={{ color: "var(--text-faint)" }}
          title="Close"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {content}
    </div>
    </>
  );
}

// ─── Tab: Dejavu (pipeline stats) ───────────────────────────

function DejavuTab({ stats, config, onConfigChange, base }: {
  stats: DejavuStats | null;
  config: DejavuConfig | null;
  onConfigChange: (c: DejavuConfig) => void;
  base: string;
}) {
  if (!stats) return <EmptyState text="Loading stats..." />;

  const totalCost = stats.summaryCostUsd + stats.insightCostUsd;
  const formatTs = (ts: string | null) => {
    if (!ts) return "never";
    const d = new Date(ts);
    const diffMs = Date.now() - d.getTime();
    const diffMin = Math.floor(diffMs / 60000);
    if (diffMin < 1) return "just now";
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    return `${Math.floor(diffHr / 24)}d ago`;
  };

  const updateConfig = async (patch: Partial<DejavuConfig>) => {
    try {
      const res = await fetch(`${base}/api/dejavu/config`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.ok) onConfigChange(await res.json());
    } catch { /* */ }
  };

  return (
    <div className="px-4 py-3 space-y-4">
      {/* Total cost */}
      <div className="rounded-lg p-3" style={{ background: "var(--glass-bg)", border: "1px solid var(--amber-600)" }}>
        <div className="text-[9px] uppercase mb-1" style={{ color: "var(--text-faint)" }}>Total LLM Cost</div>
        <div className="text-[18px] font-bold" style={{ color: "var(--amber-600)" }}>${totalCost.toFixed(4)}</div>
        <div className="text-[10px] mt-1" style={{ color: "var(--text-muted)" }}>
          Summary: ${stats.summaryCostUsd.toFixed(4)} · Insight: ${stats.insightCostUsd.toFixed(4)}
        </div>
      </div>

      {/* Config */}
      {config && (
        <div>
          <div className="text-[10px] font-bold uppercase mb-2" style={{ color: "var(--text-muted)" }}>Summarizer Config</div>
          <div className="rounded-lg p-2.5 space-y-2" style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}>
            {/* Prompt style */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>Prompt style</span>
              <div className="flex items-center gap-0.5 rounded-md p-0.5" style={{ background: "var(--glass-bg-hover, rgba(255,255,255,0.05))" }}>
                {(["highlights", "narrative", "minimal"] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => updateConfig({ summaryPromptStyle: s })}
                    className="px-2 py-0.5 text-[10px] font-medium rounded transition-all"
                    style={{
                      background: config.summaryPromptStyle === s ? "var(--amber-600)" : "transparent",
                      color: config.summaryPromptStyle === s ? "white" : "var(--text-muted)",
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
            {/* Batch size */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Batch size <span style={{ color: "var(--text-faint)" }}>(turns per summary)</span>
              </span>
              <input
                type="number"
                min={1}
                max={50}
                value={config.summaryBatchSize}
                onChange={(e) => onConfigChange({ ...config, summaryBatchSize: Number(e.target.value) || 5 })}
                onBlur={(e) => updateConfig({ summaryBatchSize: Number(e.target.value) || 5 })}
                className="w-14 px-2 py-0.5 text-[11px] text-center rounded font-mono focus:outline-none"
                style={{ background: "var(--glass-bg-hover, rgba(255,255,255,0.05))", color: "var(--text-body)", border: "1px solid var(--glass-border)" }}
              />
            </div>
            {/* Min interval */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Min interval <span style={{ color: "var(--text-faint)" }}>(seconds between summaries)</span>
              </span>
              <input
                type="number"
                min={0}
                max={3600}
                value={Math.round(config.summaryMinIntervalMs / 1000)}
                onChange={(e) => onConfigChange({ ...config, summaryMinIntervalMs: (Number(e.target.value) || 0) * 1000 })}
                onBlur={(e) => updateConfig({ summaryMinIntervalMs: (Number(e.target.value) || 0) * 1000 })}
                className="w-14 px-2 py-0.5 text-[11px] text-center rounded font-mono focus:outline-none"
                style={{ background: "var(--glass-bg-hover, rgba(255,255,255,0.05))", color: "var(--text-body)", border: "1px solid var(--glass-border)" }}
              />
            </div>
            {/* Idle flush */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Idle flush <span style={{ color: "var(--text-faint)" }}>(minutes — force-summarize even if below batch)</span>
              </span>
              <input
                type="number"
                min={0}
                max={1440}
                value={Math.round(config.summaryIdleFlushMs / 60000)}
                onChange={(e) => onConfigChange({ ...config, summaryIdleFlushMs: (Number(e.target.value) || 0) * 60000 })}
                onBlur={(e) => updateConfig({ summaryIdleFlushMs: (Number(e.target.value) || 0) * 60000 })}
                className="w-14 px-2 py-0.5 text-[11px] text-center rounded font-mono focus:outline-none"
                style={{ background: "var(--glass-bg-hover, rgba(255,255,255,0.05))", color: "var(--text-body)", border: "1px solid var(--glass-border)" }}
              />
            </div>
            {/* Assistant cap */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Assistant cap <span style={{ color: "var(--text-faint)" }}>(chars / response)</span>
              </span>
              <input
                type="number"
                min={1000}
                max={500000}
                step={10000}
                value={config.summaryAssistantCapChars}
                onChange={(e) => onConfigChange({ ...config, summaryAssistantCapChars: Number(e.target.value) || 200000 })}
                onBlur={(e) => updateConfig({ summaryAssistantCapChars: Number(e.target.value) || 200000 })}
                className="w-20 px-2 py-0.5 text-[11px] text-center rounded font-mono focus:outline-none"
                style={{ background: "var(--glass-bg-hover, rgba(255,255,255,0.05))", color: "var(--text-body)", border: "1px solid var(--glass-border)" }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Sync section */}
      <div>
        <div className="text-[10px] font-bold uppercase mb-2" style={{ color: "var(--text-muted)" }}>Context Sync</div>
        <div className="grid grid-cols-2 gap-2">
          <MetricCard label="Sync Calls" value={String(stats.contextSyncs)} />
          <MetricCard label="Messages Captured" value={String(stats.userMessagesCaptured)} />
          <MetricCard label="Last Sync" value={formatTs(stats.lastSyncAt)} />
          <MetricCard label="Avg msgs/sync" value={stats.contextSyncs > 0 ? (stats.userMessagesCaptured / stats.contextSyncs).toFixed(1) : "—"} />
        </div>
      </div>

      {/* Summary section */}
      <div>
        <div className="text-[10px] font-bold uppercase mb-2" style={{ color: "var(--text-muted)" }}>Haiku Summaries</div>
        <div className="grid grid-cols-2 gap-2">
          <MetricCard label="Summaries Run" value={String(stats.summariesGenerated)} />
          <MetricCard label="Idle Flushes" value={String(stats.summariesIdleFlushes || 0)} />
          <MetricCard label="Cost" value={`$${stats.summaryCostUsd.toFixed(4)}`} />
          <MetricCard label="Cost/summary" value={stats.summariesGenerated > 0 ? `$${(stats.summaryCostUsd / stats.summariesGenerated).toFixed(4)}` : "—"} />
          <MetricCard label="Last Summary" value={formatTs(stats.lastSummaryAt)} />
        </div>
      </div>

      {/* Insight section */}
      <div>
        <div className="text-[10px] font-bold uppercase mb-2" style={{ color: "var(--text-muted)" }}>Insight Cards</div>
        <div className="grid grid-cols-2 gap-2">
          <MetricCard label="Insight Runs" value={String(stats.insightsGenerated)} />
          <MetricCard label="Cards Created" value={String(stats.insightsCardsCreated)} />
          <MetricCard label="Cost" value={`$${stats.insightCostUsd.toFixed(4)}`} />
          <MetricCard label="Skipped (no new ctx)" value={String(stats.insightSkipped)} />
          <MetricCard label="Last Insight" value={formatTs(stats.lastInsightAt)} />
          <MetricCard label="Cards/run" value={stats.insightsGenerated > 0 ? (stats.insightsCardsCreated / stats.insightsGenerated).toFixed(1) : "—"} />
        </div>
      </div>

      <div className="text-[9px]" style={{ color: "var(--text-faint)" }}>
        Pipeline: Claude Code JSONL → poller (10s) → user query extraction → context_captures → Haiku summary (every 5 msgs) → Sonnet insight cards (10min heartbeat, skip if no new ctx)
      </div>
    </div>
  );
}

// ─── Tab: Traces ────────────────────────────────────────────

function TracesTab({ traces }: { traces: TraceRow[] }) {
  return (
    <div>
      {traces.length === 0 ? (
        <EmptyState text="No API traces recorded yet." />
      ) : (
        traces.map((t) => (
          <div key={t.id} className="px-4 py-1.5 border-b" style={{ borderColor: "var(--glass-border)" }}>
            <div className="flex items-center gap-2">
              <StatusDot status={t.response_status < 400 ? "ok" : "error"} />
              <span style={{ color: "var(--text-faint)" }}>{t.timestamp.slice(11, 19)}</span>
              <MethodBadge method={t.method} />
              <span className="truncate" style={{ color: "var(--text-body)" }}>{t.path}</span>
              <span className="ml-auto shrink-0 text-[10px]" style={{ color: t.response_status >= 400 ? "var(--error)" : "var(--text-faint)" }}>
                {t.response_status} · {t.duration_ms}ms
              </span>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

// ─── Tab: Context (Auto-Context captures) ──────────────────

function ContextTab({ captures }: { captures: Array<Record<string, unknown>> }) {
  const kd = typeof window !== "undefined" ? (window as unknown as Record<string, unknown>)?.kywooDesktop as Record<string, unknown> | undefined : undefined;
  const hasDesktop = !!kd?.autoContext;

  if (!hasDesktop) {
    return <EmptyState text="Auto-Context is only available in the desktop app." />;
  }

  if (captures.length === 0) {
    return <EmptyState text="No captures yet. Enable Auto-Context in Settings to start capturing screen content." />;
  }

  return (
    <div>
      <div className="px-4 py-1.5" style={{ borderBottom: "1px solid var(--glass-border)" }}>
        <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{captures.length} captures</span>
      </div>
      {captures.map((c, i) => {
        const app = (c.app || c.appName || "unknown") as string;
        const title = (c.title || c.windowTitle || "") as string;
        const url = (c.url || "") as string;
        const lastSeen = c.last_seen as number | undefined;
        const viewCount = c.view_count as number | undefined;
        const ago = lastSeen ? `${Math.round((Date.now() / 1000 - lastSeen) / 60)}m ago` : "";

        return (
          <div key={i} className="px-4 py-2 border-b" style={{ borderColor: "var(--glass-border)" }}>
            <div className="flex items-center gap-2 mb-0.5">
              <span className="font-semibold text-[11px]" style={{ color: "var(--text-heading)" }}>{app}</span>
              {viewCount && <span className="text-[9px]" style={{ color: "var(--text-faint)" }}>×{viewCount}</span>}
              <span className="ml-auto text-[10px]" style={{ color: "var(--text-faint)" }}>{ago}</span>
            </div>
            <div className="text-[11px] truncate" style={{ color: "var(--text-body)" }}>{title}</div>
            {url && <div className="text-[10px] truncate" style={{ color: "var(--amber-600)" }}>{url}</div>}
          </div>
        );
      })}
    </div>
  );
}

// ─── Tab: Events ────────────────────────────────────────────

function EventsTab({ events }: { events: FeedEvent[] }) {
  return (
    <div>
      {events.length === 0 ? (
        <EmptyState text="No feed events yet. Pipeline produces observations from API activity." />
      ) : (
        events.map((e) => {
          const tags: string[] = typeof e.tags === "string" ? JSON.parse(e.tags) : e.tags;
          return (
            <div key={e.id} className="px-4 py-2 border-b" style={{ borderColor: "var(--glass-border)" }}>
              <div className="flex items-center gap-2 mb-1">
                <SignificanceBadge value={e.significance} />
                <span style={{ color: "var(--text-faint)" }}>{e.timestamp.slice(11, 19)}</span>
                <span className="text-[9px] ml-auto" style={{ color: "var(--text-faint)" }}>
                  expires {e.expiresAt?.slice(11, 16) || "—"}
                </span>
              </div>
              <div style={{ color: "var(--text-body)" }} className="leading-relaxed mb-1">
                {e.content}
              </div>
              <div className="flex flex-wrap gap-1">
                {tags.map((tag) => (
                  <span key={tag} className="px-1.5 py-0.5 rounded text-[9px]" style={{ background: "var(--glass-bg)", color: "var(--text-muted)" }}>
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

// ─── Tab: Agents (debug event log) ──────────────────────────

function AgentsTab({ events, onClear }: { events: DebugEvent[]; onClear: () => void }) {
  const scrollRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [events.length]);

  return (
    <div ref={scrollRef}>
      {events.length > 0 && (
        <div className="px-4 py-1.5 flex justify-between items-center" style={{ borderBottom: "1px solid var(--glass-border)" }}>
          <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>{events.length} events</span>
          <button onClick={onClear} className="text-[9px] px-1.5 py-0.5 rounded" style={{ background: "var(--glass-bg)", color: "var(--text-muted)" }}>clear</button>
        </div>
      )}
      {events.length === 0 ? (
        <EmptyState text="No agent events. Submit a task in Agent mode to see events." />
      ) : (
        events.map((event, i) => (
          <div key={i} className="px-4 py-1 border-b" style={{ borderColor: "var(--glass-border)" }}>
            <div className="flex items-center gap-2">
              <StatusDot status={event.type === "completed" ? "ok" : event.type === "failed" ? "error" : "active"} />
              <span style={{ color: "var(--text-faint)" }}>{new Date(event.timestamp).toLocaleTimeString()}</span>
              <span className="font-semibold" style={{
                color: event.type === "failed" ? "var(--error)" : event.type === "completed" ? "var(--success)" : "var(--amber-500)",
              }}>
                {event.type}
              </span>
              <span className="truncate" style={{ color: "var(--text-muted)" }}>{event.taskId.slice(0, 12)}</span>
            </div>
            {event.text && <div className="pl-5 truncate" style={{ color: "var(--text-body)" }}>{event.text.slice(0, 200)}</div>}
            {event.message && <div className="pl-5 truncate" style={{ color: "var(--text-muted)" }}>{event.message.slice(0, 200)}</div>}
            {event.error && <div className="pl-5 break-all" style={{ color: "var(--error)" }}>{event.error.slice(0, 300)}</div>}
          </div>
        ))
      )}
    </div>
  );
}

// ─── Tab: System ────────────────────────────────────────────

function SystemTab({ info }: { info: Record<string, unknown> | null }) {
  if (!info) return <EmptyState text="Loading system info..." />;

  const topTags = (info.topTags as Array<{ tag: string; count: number }>) || [];

  return (
    <div className="px-4 py-3">
      <div className="grid grid-cols-2 gap-3 mb-4">
        <MetricCard label="Feed Events" value={`${info.feedEventCount}`} />
        <MetricCard label="Last Trace" value={formatTime(info.lastTrace as string)} />
        <MetricCard label="Last Event" value={formatTime(info.lastEvent as string)} />
        <MetricCard label="Pipeline" value="30s / 2min window" />
      </div>

      {topTags.length > 0 && (
        <>
          <div className="text-[10px] font-bold uppercase mb-2" style={{ color: "var(--text-muted)" }}>Top Tags</div>
          <div className="flex flex-wrap gap-1.5">
            {topTags.map(({ tag, count }) => (
              <span key={tag} className="px-2 py-1 rounded-md text-[10px]" style={{ background: "var(--glass-bg)", color: "var(--text-body)" }}>
                {tag} <span style={{ color: "var(--text-faint)" }}>×{count}</span>
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Shared UI ──────────────────────────────────────────────

function StatusDot({ status }: { status: "ok" | "error" | "active" | "off" }) {
  const bg = status === "ok" ? "var(--success)" : status === "error" ? "var(--error)" : status === "active" ? "var(--amber-500)" : "var(--text-faint)";
  return <span className={cn("shrink-0 w-1.5 h-1.5 rounded-full", status === "active" && "animate-pulse")} style={{ background: bg }} />;
}

function MethodBadge({ method }: { method: string }) {
  const color = method === "POST" ? "var(--amber-600)" : method === "DELETE" ? "var(--error)" : method === "PATCH" ? "var(--warn)" : "var(--text-muted)";
  return <span className="text-[9px] font-bold shrink-0 w-10" style={{ color }}>{method}</span>;
}

function SignificanceBadge({ value }: { value: number }) {
  const color = value >= 0.7 ? "var(--amber-600)" : value >= 0.4 ? "var(--text-muted)" : "var(--text-faint)";
  return <span className="text-[9px] font-bold shrink-0" style={{ color }}>[{value.toFixed(1)}]</span>;
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-3 py-2.5 rounded-lg" style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}>
      <div className="text-[9px] uppercase mb-0.5" style={{ color: "var(--text-faint)" }}>{label}</div>
      <div className="text-[13px] font-semibold" style={{ color: "var(--text-heading)" }}>{value}</div>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="px-4 py-8 text-center text-[11px]" style={{ color: "var(--text-faint)" }}>{text}</div>;
}

function formatTime(ts: string): string {
  if (!ts || ts === "none") return "—";
  return ts.slice(11, 19);
}
