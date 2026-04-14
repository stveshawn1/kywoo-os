"use client";

import * as React from "react";
import { cn, truncateText, formatTime } from "@/lib/utils";
import type { Tab } from "@/stores/tab-store";

interface SessionSidebarProps {
  sessions: Tab[];
  activeSessionId: string | null;
  isOpen: boolean;
  onToggle: () => void;
  onSessionClick: (sessionId: string) => void;
  onNewSession: () => void;
  className?: string;
}

export function SessionSidebar({
  sessions,
  activeSessionId,
  isOpen,
  onToggle,
  onSessionClick,
  onNewSession,
  className,
}: SessionSidebarProps) {
  return (
    <>
      {/* Toggle button (always visible) */}
      <button
        onClick={onToggle}
        className={cn(
          "fixed top-4 left-4 z-50 btn-glass p-2",
          "rounded-[12px]"
        )}
        title={isOpen ? "Close sidebar" : "Open sidebar"}
      >
        <svg
          className="h-5 w-5"
          style={{ color: "var(--text-secondary)" }}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.5}
        >
          {isOpen ? (
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
          )}
        </svg>
      </button>

      {/* Sidebar panel */}
      {isOpen && (
        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-40 w-[280px]",
            "glass flex flex-col",
            "rounded-none rounded-r-[20px]",
            "animate-slide-in-left",
            className
          )}
          style={{ background: "var(--bg-secondary)" }}
        >
          {/* Header */}
          <div className="px-5 pt-16 pb-4">
            <h2 className="typo-label text-kw-secondary mb-4">Sessions</h2>
            <button
              onClick={onNewSession}
              className="w-full btn-glass py-2.5 rounded-[12px] typo-small-strong flex items-center justify-center gap-2"
            >
              <svg
                className="h-4 w-4"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              New Session
            </button>
          </div>

          {/* Session list */}
          <div className="flex-1 overflow-y-auto scrollbar-thin px-3 pb-4 space-y-2">
            {sessions.length === 0 ? (
              <div className="px-2 py-8 text-center">
                <div className="portal-circle mx-auto mb-3">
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
                      d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.076-4.076a1.526 1.526 0 011.037-.443 48.282 48.282 0 005.68-.494c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z"
                    />
                  </svg>
                </div>
                <p className="typo-small text-kw-tertiary">
                  Start a conversation to see sessions here
                </p>
              </div>
            ) : (
              sessions.map((session) => (
                <div
                  key={session.id}
                  className={cn(
                    "glass-card glass-hover p-3 cursor-pointer flex items-start gap-3",
                    "transition-all duration-200",
                    activeSessionId === session.id &&
                      "ring-1 ring-annotation/30"
                  )}
                  onClick={() => onSessionClick(session.id)}
                >
                  {/* Portal circle icon */}
                  <div className="portal-circle shrink-0 mt-0.5">
                    <span className="typo-label text-kw-secondary">
                      {session.title.charAt(0).toUpperCase()}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="typo-small-strong text-kw-primary line-clamp-2">
                      {truncateText(session.title, 40)}
                    </p>
                    <p className="typo-small text-kw-tertiary mt-1">
                      {formatTime(session.createdAt)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Overlay when sidebar is open on mobile */}
      {isOpen && (
        <div
          className="fixed inset-0 z-30 md:hidden"
          style={{ background: "var(--overlay-bg)" }}
          onClick={onToggle}
        />
      )}
    </>
  );
}
