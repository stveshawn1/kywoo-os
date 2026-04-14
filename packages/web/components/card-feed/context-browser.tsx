"use client";

import * as React from "react";
import {
  fetchCaptures,
  quickCapture,
  type ContextCapture,
} from "@/lib/card-api";

// ── API base (for image proxy) ──────────────────────────

function getApiBase(): string {
  if (typeof window === "undefined") return "http://localhost:3001";
  return window.location.port === "3000" ? "http://localhost:3001" : window.location.origin;
}

function imageUrlFor(sessionId: string, num: string): string {
  return `${getApiBase()}/api/cc-image/${sessionId}/${num}`;
}

// Render capture content, converting [Image #N] markers into <img> elements.
function renderContentParts(content: string, sessionId: string | null): React.ReactNode[] {
  if (!sessionId) return [content];
  const parts: React.ReactNode[] = [];
  const regex = /\[Image[: ]*#(\d+)\]/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = regex.exec(content)) !== null) {
    if (m.index > lastIndex) {
      parts.push(<span key={`t${key++}`}>{content.slice(lastIndex, m.index)}</span>);
    }
    const num = m[1];
    parts.push(
      // eslint-disable-next-line @next/next/no-img-element
      <img
        key={`i${key++}`}
        src={imageUrlFor(sessionId, num)}
        alt={`Image ${num}`}
        className="my-2 rounded-lg max-w-full max-h-[320px] object-contain"
        style={{ border: "1px solid var(--glass-border)", display: "block" }}
        onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
      />
    );
    lastIndex = m.index + m[0].length;
  }
  if (lastIndex < content.length) {
    parts.push(<span key={`t${key++}`}>{content.slice(lastIndex)}</span>);
  }
  return parts.length > 0 ? parts : [content];
}

// ── Agent config ────────────────────────────────────────

const AGENTS: { id: string; label: string; icon: string; color: string }[] = [
  { id: "all", label: "All", icon: "", color: "var(--text-heading)" },
  { id: "claude_code", label: "Claude Code", icon: "\u{1F916}", color: "var(--amber-500)" },
  { id: "codex", label: "Codex", icon: "\u{1F535}", color: "#60a5fa" },
  { id: "pi", label: "Pi", icon: "\u{1F7E3}", color: "#a78bfa" },
  { id: "user", label: "Manual", icon: "\u{270F}\u{FE0F}", color: "#34d399" },
];

function agentFor(kind: string) {
  return AGENTS.find((a) => a.id === kind) || AGENTS[0];
}

// ── Props ────────────────────────────────────────────────

interface ContextBrowserProps {
  onClose: () => void;
}

// ── Component ────────────────────────────────────────────

// ── Capture-type visual treatment ──────────────────────

interface CaptureTypeStyle {
  label: string;
  icon: string;
  accentColor: string;   // Border / badge color
  bgTint: string;        // Subtle background tint
}

// Note: assistant responses are NOT persisted in the DB — they're read on-demand
// from the source JSONL only when the summarizer needs them. So we don't render
// an "Agent" type in the Context browser.
const TYPE_STYLES: Record<string, CaptureTypeStyle> = {
  user_message: {
    label: "You",
    icon: "\u{1F4AC}", // 💬
    accentColor: "var(--text-body)",
    bgTint: "transparent",
  },
  summary: {
    label: "Summary",
    icon: "\u{1F4D1}", // 📑
    accentColor: "var(--amber-500)",
    bgTint: "rgba(245, 158, 11, 0.06)",
  },
  highlight: {
    label: "Highlight",
    icon: "\u{2605}", // ★
    accentColor: "var(--amber-500)",
    bgTint: "rgba(245, 158, 11, 0.1)",
  },
  daily_digest: {
    label: "Digest",
    icon: "\u{1F4CB}",
    accentColor: "var(--amber-500)",
    bgTint: "rgba(245, 158, 11, 0.06)",
  },
};

function typeStyleFor(type: string): CaptureTypeStyle {
  return TYPE_STYLES[type] || TYPE_STYLES.user_message;
}

export function ContextBrowser({ onClose }: ContextBrowserProps) {
  const [captures, setCaptures] = React.useState<ContextCapture[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [agentFilter, setAgentFilter] = React.useState("all");
  const [sessionFilter, setSessionFilter] = React.useState<string | "all">("all");
  const [days, setDays] = React.useState(7);

  // Annotation popover state
  const [annotation, setAnnotation] = React.useState<{
    text: string;
    rects: DOMRect[]; // Multiple rects for multi-line selections
    anchorRect: DOMRect; // Bottom-right of last line for popover anchor
    captureId: string;
  } | null>(null);
  const [annotationInput, setAnnotationInput] = React.useState("");
  const [annotationSending, setAnnotationSending] = React.useState(false);
  const [showInput, setShowInput] = React.useState(false); // Toolbar → input mode

  // ── Load ───────────────────────────────────────────────
  const loadCaptures = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchCaptures(days, undefined, 1000);
      setCaptures(data);
    } catch {
      /* API not ready */
    } finally {
      setLoading(false);
    }
  }, [days]);

  React.useEffect(() => {
    loadCaptures();
  }, [loadCaptures]);

  // Reset session filter when agent changes
  React.useEffect(() => {
    setSessionFilter("all");
  }, [agentFilter]);

  // ── Filter ─────────────────────────────────────────────
  const filtered = React.useMemo(() => {
    let out = captures;
    if (agentFilter !== "all") out = out.filter((c) => c.agentKind === agentFilter);
    if (sessionFilter !== "all") out = out.filter((c) => c.sessionId === sessionFilter);
    return out;
  }, [captures, agentFilter, sessionFilter]);

  // Sessions available under the current agent filter
  const availableSessions = React.useMemo(() => {
    const pool = agentFilter === "all" ? captures : captures.filter((c) => c.agentKind === agentFilter);
    const map = new Map<string, { count: number; lastTs: string }>();
    for (const c of pool) {
      if (!c.sessionId) continue;
      const existing = map.get(c.sessionId);
      if (existing) {
        existing.count++;
        if (c.timestamp > existing.lastTs) existing.lastTs = c.timestamp;
      } else {
        map.set(c.sessionId, { count: 1, lastTs: c.timestamp });
      }
    }
    return Array.from(map.entries())
      .map(([id, stats]) => ({ id, ...stats }))
      .sort((a, b) => b.lastTs.localeCompare(a.lastTs));
  }, [captures, agentFilter]);

  // ── Group by date ──────────────────────────────────────
  const grouped = React.useMemo(() => {
    const groups: { label: string; items: ContextCapture[] }[] = [];
    const map = new Map<string, ContextCapture[]>();

    for (const c of filtered) {
      const d = new Date(c.timestamp);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(c);
    }

    const today = new Date();
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const yesterday = new Date(Date.now() - 86400000);
    const yesterdayKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, "0")}-${String(yesterday.getDate()).padStart(2, "0")}`;

    for (const [key, items] of map) {
      const label = key === todayKey ? "Today" : key === yesterdayKey ? "Yesterday" : key;
      groups.push({ label, items });
    }

    return groups;
  }, [filtered]);

  // ── Text selection → annotation ────────────────────────
  const contentRef = React.useRef<HTMLDivElement>(null);

  const handleMouseUp = React.useCallback(() => {
    // Defer to let browser finalize selection
    requestAnimationFrame(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        return;
      }

      const text = sel.toString().trim();
      if (text.length < 3) return;

      // Don't react to selections inside the popover itself
      const anchor = sel.anchorNode;
      if ((anchor as HTMLElement)?.closest?.("[data-annotation-popover]") ||
          (anchor?.parentElement as HTMLElement)?.closest?.("[data-annotation-popover]")) {
        return;
      }

      const captureEl = (anchor as HTMLElement)?.closest?.("[data-capture-id]") ||
        (anchor?.parentElement as HTMLElement)?.closest?.("[data-capture-id]");
      if (!captureEl) return;

      const captureId = captureEl.getAttribute("data-capture-id") || "";
      const range = sel.getRangeAt(0);
      const rects = Array.from(range.getClientRects());
      const anchorRect = rects[rects.length - 1] || range.getBoundingClientRect();

      setAnnotation({ text, rects, anchorRect, captureId });
      setAnnotationInput("");
      setShowInput(false); // Start with compact toolbar, not input
    });
  }, []);

  const handleAnnotationSubmit = React.useCallback(async () => {
    if (!annotation || !annotationInput.trim()) return;
    setAnnotationSending(true);
    try {
      const content = `[标注] 关于"${annotation.text.slice(0, 100)}"：${annotationInput.trim()}`;
      await quickCapture(content, "annotation");
      setAnnotation(null);
      setAnnotationInput("");
      loadCaptures(); // Refresh to show the new annotation
    } catch {
      /* ignore */
    } finally {
      setAnnotationSending(false);
    }
  }, [annotation, annotationInput, loadCaptures]);

  // Close annotation on click outside, or on scroll (rects become stale)
  React.useEffect(() => {
    if (!annotation) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // Don't close if click is in popover, or in a capture (selection can change)
      if (target.closest("[data-annotation-popover]")) return;
      // Clicking another text area = re-select; let handleMouseUp handle it
      if (target.closest("[data-capture-id]")) {
        // Check if there's still a selection after mousedown
        setTimeout(() => {
          const sel = window.getSelection();
          if (!sel || sel.isCollapsed) setAnnotation(null);
        }, 10);
        return;
      }
      setAnnotation(null);
    };
    const onScroll = () => setAnnotation(null);
    document.addEventListener("mousedown", handler);
    window.addEventListener("scroll", onScroll, true); // Capture scrolls on any ancestor
    return () => {
      document.removeEventListener("mousedown", handler);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [annotation]);

  // ── Render ─────────────────────────────────────────────
  return (
    <div className="w-full h-full flex flex-col" onMouseUp={handleMouseUp}>
      {/* Header */}
      <div
        className="shrink-0 flex items-center gap-3 px-6 py-4"
        style={{ borderBottom: "1px solid var(--glass-border)" }}
      >
        <button
          onClick={onClose}
          className="w-8 h-8 rounded-full flex items-center justify-center transition-all hover:opacity-70"
          style={{ background: "var(--glass-bg)", color: "var(--text-muted)" }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
        </button>
        <h2 className="text-[15px] font-bold" style={{ color: "var(--text-heading)" }}>
          Context
        </h2>
        <span className="text-[12px]" style={{ color: "var(--text-faint)" }}>
          {filtered.length} entries
        </span>

        <div className="ml-auto flex items-center gap-1">
          {[3, 7, 30].map((d) => (
            <button
              key={d}
              onClick={() => setDays(d)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all"
              style={{
                background: days === d ? "var(--glass-bg-hover)" : "transparent",
                color: days === d ? "var(--text-heading)" : "var(--text-faint)",
                border: days === d ? "1px solid var(--glass-border)" : "1px solid transparent",
              }}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {/* Agent (source) filter — first level */}
      <div
        className="shrink-0 flex items-center gap-1.5 px-6 py-2 overflow-x-auto"
        style={{ borderBottom: agentFilter === "all" ? "1px solid var(--glass-border)" : "none" }}
      >
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wider mr-1" style={{ color: "var(--text-faint)" }}>Source</span>
        {AGENTS.map((agent) => (
          <button
            key={agent.id}
            onClick={() => setAgentFilter(agent.id)}
            className="shrink-0 px-3 py-1 rounded-full text-[11px] font-medium transition-all flex items-center gap-1.5"
            style={{
              background: agentFilter === agent.id ? "var(--glass-bg-hover)" : "transparent",
              color: agentFilter === agent.id ? agent.color : "var(--text-faint)",
              border: agentFilter === agent.id ? "1px solid var(--glass-border)" : "1px solid transparent",
            }}
          >
            {agent.icon && <span className="text-xs">{agent.icon}</span>}
            {agent.label}
          </button>
        ))}
      </div>

      {/* Session filter — second level, only shown when a specific source is picked */}
      {agentFilter !== "all" && availableSessions.length > 0 && (
        <div
          className="shrink-0 flex items-center gap-1 px-6 py-1.5 overflow-x-auto"
          style={{ borderBottom: "1px solid var(--glass-border)", background: "rgba(0,0,0,0.02)" }}
        >
          <span className="shrink-0 text-[9px] font-bold uppercase tracking-wider mr-1" style={{ color: "var(--text-faint)" }}>Session</span>
          <button
            onClick={() => setSessionFilter("all")}
            className="shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-medium transition-all"
            style={{
              background: sessionFilter === "all" ? "var(--glass-bg-hover)" : "transparent",
              color: sessionFilter === "all" ? "var(--text-heading)" : "var(--text-faint)",
              border: sessionFilter === "all" ? "1px solid var(--glass-border)" : "1px solid transparent",
            }}
          >
            All sessions ({availableSessions.length})
          </button>
          {availableSessions.slice(0, 20).map((s) => (
            <button
              key={s.id}
              onClick={() => setSessionFilter(s.id)}
              className="shrink-0 px-2 py-0.5 rounded-full text-[10px] font-mono transition-all"
              style={{
                background: sessionFilter === s.id ? "var(--amber-500)" : "transparent",
                color: sessionFilter === s.id ? "white" : "var(--text-faint)",
                border: sessionFilter === s.id ? "1px solid var(--amber-500)" : "1px solid var(--glass-border)",
              }}
              title={s.id}
            >
              {s.id.slice(0, 8)}
              <span className="ml-1 opacity-60">×{s.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* Timeline content */}
      <div ref={contentRef} className="flex-1 overflow-y-auto scrollbar-thin">
        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div
              className="w-8 h-8 rounded-full border-2 border-t-transparent animate-spin"
              style={{ borderColor: "var(--amber-500)", borderTopColor: "transparent" }}
            />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center px-6">
            <span className="text-3xl mb-4 opacity-40">{"\u{1F4ED}"}</span>
            <p className="text-[14px] font-medium" style={{ color: "var(--text-muted)" }}>
              {agentFilter === "all" ? "\u8FD8\u6CA1\u6709 context \u8BB0\u5F55" : `\u6CA1\u6709\u6765\u81EA ${agentFor(agentFilter).label} \u7684\u8BB0\u5F55`}
            </p>
            <p className="text-[12px] mt-1" style={{ color: "var(--text-faint)" }}>
              {"\u5F00\u542F Agent Sync \u6216\u4F7F\u7528 Quick Capture \u5F00\u59CB"}
            </p>
          </div>
        ) : (
          <div className="px-6 py-4">
            {grouped.map((group) => (
              <div key={group.label} className="mb-8">
                {/* Day header */}
                <div className="flex items-center gap-3 mb-4">
                  <span
                    className="text-[12px] font-bold uppercase tracking-wider"
                    style={{ color: "var(--text-faint)" }}
                  >
                    {group.label}
                  </span>
                  <div className="flex-1 h-px" style={{ background: "var(--glass-border)" }} />
                </div>

                {/* Session entries */}
                <div className="space-y-3 pl-4" style={{ borderLeft: "2px solid var(--glass-border)" }}>
                  {group.items.map((capture) => {
                    const agent = agentFor(capture.agentKind);
                    const typeStyle = typeStyleFor(capture.captureType);
                    const time = new Date(capture.timestamp).toLocaleTimeString("zh-CN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    });

                    return (
                      <div
                        key={capture.id}
                        data-capture-id={capture.id}
                        className="relative pl-4 pb-1 group rounded-lg"
                        style={{
                          background: typeStyle.bgTint,
                          padding: typeStyle.bgTint !== "transparent" ? "8px 12px" : "0 0 4px 16px",
                          borderLeft: typeStyle.bgTint !== "transparent" ? `3px solid ${typeStyle.accentColor}` : undefined,
                          marginLeft: typeStyle.bgTint !== "transparent" ? "-16px" : undefined,
                        }}
                      >
                        {/* Timeline dot — hide when using the bg tint card */}
                        {typeStyle.bgTint === "transparent" && (
                          <div
                            className="absolute -left-[9px] top-1 w-4 h-4 rounded-full border-2 flex items-center justify-center"
                            style={{
                              borderColor: agent.color,
                              background: "var(--card-bg-solid, hsl(30 5% 10%))",
                            }}
                          >
                            <div
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ background: agent.color }}
                            />
                          </div>
                        )}

                        {/* Header line */}
                        <div className="flex items-center gap-2 mb-1.5">
                          {/* Capture type badge (primary visual distinction) */}
                          <span
                            className="shrink-0 inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded"
                            style={{
                              background: typeStyle.bgTint !== "transparent" ? "rgba(255,255,255,0.06)" : "var(--glass-bg)",
                              color: typeStyle.accentColor,
                              border: `1px solid ${typeStyle.accentColor}40`,
                            }}
                          >
                            <span>{typeStyle.icon}</span>
                            {typeStyle.label}
                          </span>
                          {/* Agent/source */}
                          <span className="text-xs shrink-0">{agent.icon}</span>
                          <span
                            className="text-[11px] font-medium shrink-0"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {agent.label}
                          </span>
                          {capture.sessionId && (
                            <button
                              onClick={() => {
                                setAgentFilter(capture.agentKind);
                                setSessionFilter(capture.sessionId!);
                              }}
                              className="text-[10px] px-1.5 py-0.5 rounded transition-all hover:opacity-80"
                              style={{
                                background: "var(--glass-bg)",
                                color: "var(--text-faint)",
                                fontFamily: "var(--font-mono, monospace)",
                              }}
                              title={`Filter to session ${capture.sessionId}`}
                            >
                              {capture.sessionId.slice(0, 8)}
                            </button>
                          )}
                          <span className="ml-auto text-[11px]" style={{ color: "var(--text-faint)" }}>
                            {time}
                          </span>
                        </div>

                        {/* Content */}
                        <div
                          className="text-[13px] leading-[1.8] whitespace-pre-wrap select-text"
                          style={{
                            color: "var(--text-body)",
                            fontFamily: "var(--font-body)",
                          }}
                        >
                          {renderContentParts(capture.content, capture.sessionId)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Persistent highlight overlay — keeps selection visible even when popover takes focus */}
      {annotation && (
        <>
          {annotation.rects.map((r, i) => (
            <div
              key={i}
              className="fixed pointer-events-none z-[190] rounded-sm"
              style={{
                top: r.top,
                left: r.left,
                width: r.width,
                height: r.height,
                background: "rgba(245, 158, 11, 0.28)",
                boxShadow: "0 0 0 1px rgba(245, 158, 11, 0.4)",
              }}
            />
          ))}
        </>
      )}

      {/* Inline annotation toolbar (compact, right below selection) */}
      {annotation && !showInput && (
        <div
          data-annotation-popover
          className="fixed z-[200] animate-fade-in"
          style={{
            top: annotation.anchorRect.bottom + 6,
            left: Math.max(12, Math.min(annotation.anchorRect.left, window.innerWidth - 220)),
          }}
          onMouseDown={(e) => e.preventDefault()} // Prevent blur → selection loss
        >
          <div
            className="flex items-center gap-1 px-1.5 py-1 rounded-xl shadow-lg"
            style={{
              background: "var(--card-bg-solid, hsl(30 5% 10%))",
              border: "1px solid var(--glass-border)",
              backdropFilter: "blur(20px)",
            }}
          >
            <button
              onClick={() => setShowInput(true)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all hover:opacity-80"
              style={{ color: "var(--amber-500)" }}
            >
              {"\u270F\uFE0F Annotate"}
            </button>
            <button
              onClick={async () => {
                await quickCapture(annotation.text, "highlight");
                setAnnotation(null);
                loadCaptures();
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all hover:opacity-80"
              style={{ color: "var(--text-body)" }}
            >
              {"\u2605 Highlight"}
            </button>
            <button
              onClick={() => setAnnotation(null)}
              className="px-1.5 py-1 rounded-lg transition-all hover:opacity-70"
              style={{ color: "var(--text-faint)" }}
              title="Close"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Annotation input popover (after clicking Annotate) */}
      {annotation && showInput && (
        <div
          data-annotation-popover
          className="fixed z-[200] animate-fade-in"
          style={{
            top: annotation.anchorRect.bottom + 6,
            left: Math.max(12, Math.min(annotation.anchorRect.left, window.innerWidth - 360)),
          }}
        >
          <div
            className="w-[340px] rounded-2xl p-3 shadow-2xl"
            style={{
              background: "var(--card-bg-solid, hsl(30 5% 10%))",
              border: "1px solid var(--glass-border)",
              boxShadow: "0 16px 48px rgba(0,0,0,0.3)",
            }}
          >
            <textarea
              value={annotationInput}
              onChange={(e) => setAnnotationInput(e.target.value)}
              placeholder={"\u6DFB\u52A0\u6807\u6CE8\u6216\u8FFD\u95EE..."}
              rows={2}
              autoFocus
              className="w-full bg-transparent text-[13px] resize-none focus:outline-none mb-2"
              style={{
                color: "var(--text-body)",
                fontFamily: "var(--font-body)",
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleAnnotationSubmit();
                }
                if (e.key === "Escape") setAnnotation(null);
              }}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setAnnotation(null)}
                className="px-3 py-1 rounded-lg text-[11px] font-medium transition-all"
                style={{ color: "var(--text-muted)" }}
              >
                {"\u53D6\u6D88"}
              </button>
              <button
                onClick={handleAnnotationSubmit}
                disabled={!annotationInput.trim() || annotationSending}
                className="px-3 py-1 rounded-lg text-[11px] font-semibold transition-all disabled:opacity-30"
                style={{ background: "var(--amber-500)", color: "white" }}
              >
                {annotationSending ? "..." : "\u4FDD\u5B58"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
