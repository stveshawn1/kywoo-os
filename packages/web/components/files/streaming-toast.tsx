"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface StreamingToastProps {
  isStreaming: boolean;
  /** Called when user clicks to scroll to the new answer */
  onScrollToAnswer: () => void;
}

/**
 * A floating pill that shows AI streaming status without interrupting reading.
 *
 * States:
 * - Streaming: "AI 回答中..." with pulse animation
 * - Just completed: "回答已就绪 ↓" clickable to scroll down
 * - Hidden: fades out after a few seconds of no activity
 */
export function StreamingToast({ isStreaming, onScrollToAnswer }: StreamingToastProps) {
  const [showCompleted, setShowCompleted] = React.useState(false);
  const [visible, setVisible] = React.useState(false);
  const wasStreamingRef = React.useRef(false);

  React.useEffect(() => {
    if (isStreaming) {
      setVisible(true);
      setShowCompleted(false);
      wasStreamingRef.current = true;
    } else if (wasStreamingRef.current) {
      // Streaming just finished
      setShowCompleted(true);
      wasStreamingRef.current = false;

      // Auto-hide after 5 seconds
      const timer = setTimeout(() => {
        setVisible(false);
        setShowCompleted(false);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [isStreaming]);

  if (!visible) return null;

  const handleClick = () => {
    onScrollToAnswer();
    setVisible(false);
    setShowCompleted(false);
  };

  return (
    <div className="fixed bottom-24 right-6 z-50 animate-fade-in-up">
      <button
        onClick={handleClick}
        className={cn(
          "popover-solid px-4 py-2 rounded-full",
          "flex items-center gap-2",
          "transition-all duration-200",
          showCompleted
            ? "cursor-pointer hover:scale-105"
            : "cursor-default"
        )}
      >
        {isStreaming ? (
          <>
            <span
              className="h-2 w-2 rounded-full animate-pulse"
              style={{ background: "var(--annotation)" }}
            />
            <span className="typo-small" style={{ color: "var(--text-secondary)" }}>
              AI 回答中...
            </span>
          </>
        ) : showCompleted ? (
          <>
            <span
              className="h-2 w-2 rounded-full"
              style={{ background: "var(--success)" }}
            />
            <span className="typo-small" style={{ color: "var(--text-primary)" }}>
              回答已就绪
            </span>
            <svg
              className="h-3.5 w-3.5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
              style={{ color: "var(--annotation)" }}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
            </svg>
          </>
        ) : null}
      </button>
    </div>
  );
}
