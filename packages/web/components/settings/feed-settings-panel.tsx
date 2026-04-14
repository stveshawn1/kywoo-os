"use client";

import * as React from "react";

function getApiBase(): string {
  if (typeof window === "undefined") return "http://localhost:3001";
  const origin = window.location.origin;
  if (origin.includes("localhost:3000")) return "http://localhost:3001";
  return origin;
}

export function FeedSettingsPanel() {
  const [eventCount, setEventCount] = React.useState<number | null>(null);
  const [traceCount, setTraceCount] = React.useState<number | null>(null);
  const base = React.useMemo(() => getApiBase(), []);

  React.useEffect(() => {
    const load = async () => {
      try {
        const [stateRes, traceRes] = await Promise.all([
          fetch(`${base}/api/feed/state`),
          fetch(`${base}/api/feed/traces?limit=1`),
        ]);
        const stateData = await stateRes.json();
        setEventCount(stateData.event_count ?? 0);
        const traceData = await traceRes.json();
        setTraceCount(traceData.traces?.length > 0 ? -1 : 0); // -1 = has data
      } catch {
        // Server not reachable
      }
    };
    load();
  }, [base]);

  const handleReset = async () => {
    if (!confirm("Clear all feed events? This cannot be undone.")) return;
    await fetch(`${base}/api/feed/reset`, { method: "POST" });
    setEventCount(0);
  };

  const handleForceTick = async () => {
    const res = await fetch(`${base}/api/feed/pipeline/tick`, { method: "POST" });
    const data = await res.json();
    setEventCount(data.state?.event_count ?? eventCount);
  };

  return (
    <div className="px-4 py-3 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[12px] font-medium" style={{ color: "var(--text-heading)" }}>Feed Pipeline</div>
          <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            {eventCount !== null ? `${eventCount} active events` : "Loading..."}
          </div>
        </div>
        <div className="flex gap-1.5">
          <button
            onClick={handleForceTick}
            className="text-[10px] px-2 py-1 rounded-md transition-colors"
            style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)", color: "var(--text-muted)" }}
          >
            Force Tick
          </button>
          <button
            onClick={handleReset}
            className="text-[10px] px-2 py-1 rounded-md transition-colors"
            style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)", color: "var(--error)" }}
          >
            Reset
          </button>
        </div>
      </div>

      <div className="text-[11px] space-y-1" style={{ color: "var(--text-faint)" }}>
        <div>• API Trace: recording all /api/* requests</div>
        <div>• Pipeline: 30s poll interval, 2min aggregation window</div>
        <div>• Traces: 30-day retention, auto-cleanup</div>
        <div>• Events: TTL per event (1h-7d), auto-cleanup</div>
      </div>
    </div>
  );
}
