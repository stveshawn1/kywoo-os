"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface DebugEvent {
  type: string;
  taskId: string;
  text?: string;
  message?: string;
  error?: string;
  summary?: string;
  timestamp: number;
}

interface DebugPanelProps {
  events: DebugEvent[];
  isVisible: boolean;
  onToggle: () => void;
  onClear: () => void;
}

export function DebugPanel({ events, isVisible, onToggle, onClear }: DebugPanelProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [isMinimized, setIsMinimized] = React.useState(false);

  // Auto-scroll to bottom on new events
  React.useEffect(() => {
    if (scrollRef.current && !isMinimized) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [events.length, isMinimized]);

  if (!isVisible) return null;

  const eventCount = events.length;
  const runningTasks = new Set(
    events.filter((e) => e.type !== "completed" && e.type !== "failed").map((e) => e.taskId)
  ).size;

  return (
    <div
      className={cn(
        "fixed bottom-0 right-0 z-[60] transition-all duration-300",
        isMinimized ? "w-auto" : "w-[480px] max-w-[45vw]"
      )}
    >
      {/* Header bar */}
      <div
        className="flex items-center justify-between px-3 py-2 cursor-pointer select-none"
        style={{
          background: "var(--popover-bg)",
          borderTop: "1px solid var(--glass-border)",
          borderLeft: "1px solid var(--glass-border)",
          borderTopLeftRadius: isMinimized ? 12 : 12,
          backdropFilter: "blur(20px)",
        }}
        onClick={() => setIsMinimized(!isMinimized)}
      >
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold tracking-widest uppercase" style={{ color: "var(--amber-600)" }}>
            Agent Debug
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded-full" style={{ background: "var(--glass-bg)", color: "var(--text-muted)" }}>
            {eventCount} events
          </span>
          {runningTasks > 0 && (
            <span className="flex items-center gap-1 text-[10px]" style={{ color: "var(--amber-500)" }}>
              <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: "var(--amber-500)" }} />
              {runningTasks} active
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={(e) => { e.stopPropagation(); onClear(); }}
            className="p-1 rounded transition-colors"
            style={{ color: "var(--text-faint)" }}
            title="Clear"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onToggle(); }}
            className="p-1 rounded transition-colors"
            style={{ color: "var(--text-faint)" }}
            title="Close"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <svg
            className={cn("w-3 h-3 transition-transform", isMinimized ? "rotate-180" : "")}
            style={{ color: "var(--text-faint)" }}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </div>

      {/* Event list */}
      {!isMinimized && (
        <div
          ref={scrollRef}
          className="overflow-y-auto scrollbar-thin"
          style={{
            maxHeight: "320px",
            background: "var(--popover-bg)",
            borderLeft: "1px solid var(--glass-border)",
            backdropFilter: "blur(20px)",
            fontFamily: "var(--font-mono)",
            fontSize: "11px",
            lineHeight: "1.5",
          }}
        >
          {events.length === 0 ? (
            <div className="px-3 py-6 text-center" style={{ color: "var(--text-faint)" }}>
              No agent events yet. Submit a task in Agent mode to see events.
            </div>
          ) : (
            events.map((event, i) => (
              <div
                key={i}
                className="px-3 py-1 border-b"
                style={{ borderColor: "var(--glass-border)" }}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="shrink-0 w-1.5 h-1.5 rounded-full"
                    style={{
                      background:
                        event.type === "text_delta" ? "var(--success)" :
                        event.type === "progress" ? "var(--amber-500)" :
                        event.type === "completed" ? "var(--success)" :
                        event.type === "failed" ? "var(--error)" :
                        "var(--text-faint)",
                    }}
                  />
                  <span style={{ color: "var(--text-faint)" }}>
                    {new Date(event.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className="font-semibold"
                    style={{
                      color:
                        event.type === "text_delta" ? "var(--success)" :
                        event.type === "failed" ? "var(--error)" :
                        "var(--amber-500)",
                    }}
                  >
                    {event.type}
                  </span>
                  <span className="truncate" style={{ color: "var(--text-muted)" }}>
                    {event.taskId.slice(0, 12)}
                  </span>
                </div>
                {event.type === "text_delta" && event.text && (
                  <div className="pl-5 truncate" style={{ color: "var(--text-body)" }}>
                    {event.text.slice(0, 200)}
                  </div>
                )}
                {event.type === "progress" && event.message && (
                  <div className="pl-5 truncate" style={{ color: "var(--text-muted)" }}>
                    {event.message.slice(0, 200)}
                  </div>
                )}
                {event.type === "failed" && event.error && (
                  <div className="pl-5 break-all" style={{ color: "var(--error)" }}>
                    {event.error.slice(0, 300)}
                  </div>
                )}
                {event.type === "completed" && event.summary && (
                  <div className="pl-5 truncate" style={{ color: "var(--success)" }}>
                    {event.summary.slice(0, 200)}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
