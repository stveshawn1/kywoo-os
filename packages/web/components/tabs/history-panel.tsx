"use client";

import * as React from "react";
import { cn, truncateText } from "@/lib/utils";
import type { Tab } from "@/stores/tab-store";

interface HistoryPanelProps {
  closedTabs: Tab[];
  isOpen: boolean;
  onClose: () => void;
  onReopen: (tabId: string) => void;
  onClearHistory: () => void;
}

export function HistoryPanel({
  closedTabs,
  isOpen,
  onClose,
  onReopen,
  onClearHistory,
}: HistoryPanelProps) {
  if (!isOpen) return null;

  return (
    <>
      {/* Overlay */}
      <div
        className="fixed inset-0 z-40 bg-black/30"
        onClick={onClose}
      />

      <div
        className={cn(
          "fixed inset-y-0 right-0 w-80 max-w-full z-50",
          "glass rounded-l-[20px]",
          "flex flex-col",
          "animate-slide-in-right"
        )}
        style={{ background: "var(--bg-secondary)" }}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b" style={{ borderColor: "var(--glass-border)" }}>
          <div>
            <h2 className="typo-label text-kw-secondary mb-1">History</h2>
            <p className="typo-small text-kw-tertiary">
              {closedTabs.length > 0
                ? `${closedTabs.length} closed session${closedTabs.length !== 1 ? "s" : ""}`
                : "No history yet"}
            </p>
          </div>

          <button
            onClick={onClose}
            className="btn-glass p-2 rounded-[10px]"
          >
            <svg
              className="h-5 w-5"
              style={{ color: "var(--text-secondary)" }}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* History items */}
        <div className="flex-1 overflow-y-auto scrollbar-thin p-3 space-y-2">
          {closedTabs.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center p-6">
              <div className="portal-circle mb-4">
                <svg
                  className="h-5 w-5"
                  style={{ color: "var(--text-tertiary)" }}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              </div>
              <p className="typo-small text-kw-tertiary">
                Closed sessions will appear here
              </p>
            </div>
          ) : (
            closedTabs.map((tab) => (
              <div
                key={tab.id}
                className="glass-card glass-hover p-3 cursor-pointer"
                onClick={() => onReopen(tab.id)}
              >
                <p className="typo-body text-kw-primary line-clamp-2">
                  {tab.title}
                </p>
                <p className="typo-small text-kw-tertiary mt-1">
                  {new Date(tab.createdAt).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        {closedTabs.length > 0 && (
          <div className="p-3 border-t" style={{ borderColor: "var(--glass-border)" }}>
            <button
              onClick={onClearHistory}
              className="w-full btn-glass py-2.5 rounded-[12px] typo-small"
            >
              Clear History
            </button>
          </div>
        )}
      </div>
    </>
  );
}
