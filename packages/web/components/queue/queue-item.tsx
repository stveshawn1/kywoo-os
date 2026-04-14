"use client";

import * as React from "react";
import { cn, truncateText, formatTime } from "@/lib/utils";
import type { QueueItem as QueueItemType } from "@/types";

interface QueueItemProps {
  item: QueueItemType;
  onNavigate: (messageId: string) => void;
  onRemove?: (id: string) => void;
}

export function QueueItem({ item, onNavigate, onRemove }: QueueItemProps) {
  const statusConfig = {
    queued: { label: "QUEUED", color: "var(--text-secondary)" },
    processing: { label: "PROCESSING", color: "var(--warn)" },
    completed: { label: "COMPLETED", color: "var(--success)" },
    error: { label: "FAILED", color: "var(--error)" },
  };

  const status = statusConfig[item.status];

  return (
    <div
      className={cn(
        "glass-card p-4 transition-all duration-200",
        item.status === "completed" && "cursor-pointer glass-hover"
      )}
      onClick={() => {
        if (item.status === "completed" && item.result_message_id) {
          onNavigate(item.result_message_id);
        }
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="typo-body text-kw-primary line-clamp-2 mb-2">
            {truncateText(item.question, 80)}
          </p>

          <div className="flex items-center gap-3">
            <span className="typo-label" style={{ color: status.color }}>
              {status.label}
            </span>
            <span className="typo-small text-kw-tertiary">
              {formatTime(item.created_at)}
            </span>
          </div>
        </div>

        {(item.status === "completed" || item.status === "error") &&
          onRemove && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRemove(item.id);
              }}
              className="btn-glass p-1.5 rounded-[8px]"
              title="Remove"
            >
              <svg
                className="h-4 w-4"
                style={{ color: "var(--text-tertiary)" }}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M6 18L18 6M6 6l12 12"
                />
              </svg>
            </button>
          )}
      </div>

      {item.status === "processing" && (
        <div
          className="mt-3 flex items-center gap-2"
          style={{ color: "var(--warn)" }}
        >
          <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
          <span className="typo-small">Generating response...</span>
        </div>
      )}
    </div>
  );
}
