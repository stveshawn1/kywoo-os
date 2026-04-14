"use client";

import * as React from "react";
import { LiquidGlass } from "@creativoma/liquid-glass";
import { cn, truncateText, formatTime } from "@/lib/utils";
import type { QueueItem as QueueItemType } from "@/types";

interface QueuePanelProps {
  items: QueueItemType[];
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (messageId: string) => void;
  onRemoveItem?: (id: string) => void;
  onClearCompleted?: () => void;
}

export function QueuePanel({
  items,
  isOpen,
  onClose,
  onNavigate,
  onRemoveItem,
  onClearCompleted,
}: QueuePanelProps) {
  const completedCount = items.filter((i) => i.status === "completed").length;
  const activeCount = items.filter(
    (i) => i.status === "queued" || i.status === "processing"
  ).length;

  if (!isOpen) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        style={{ background: "var(--overlay-bg)" }}
        onClick={onClose}
      />

      <LiquidGlass
        backdropBlur={20}
        displacementScale={10}
        tintColor="var(--glass-bg)"
        className={cn(
          "fixed bottom-0 left-0 right-0 z-50",
          "rounded-t-[20px]",
          "max-h-[60vh] flex flex-col",
          "animate-slide-up"
        )}
      >
        <div className="flex justify-center pt-3 pb-1">
          <div
            className="w-10 h-1 rounded-full"
            style={{ background: "var(--glass-border)" }}
          />
        </div>

        <div className="flex items-center justify-between px-6 pb-4">
          <div>
            <h2 className="typo-label text-kw-secondary mb-1">Question Queue</h2>
            <p className="typo-small text-kw-tertiary">
              {activeCount > 0
                ? `${activeCount} processing`
                : items.length === 0
                ? "No pending questions"
                : `${items.length} question${items.length !== 1 ? "s" : ""}`}
            </p>
          </div>

          <LiquidGlass
            as="button"
            backdropBlur={12}
            displacementScale={6}
            tintColor="var(--glass-bg)"
            className="p-2 rounded-[10px] cursor-pointer"
            onClick={onClose}
          >
            <svg
              className="h-5 w-5"
              style={{ color: "var(--text-secondary)" }}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.5}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
            </svg>
          </LiquidGlass>
        </div>

        <div className="flex-1 overflow-y-auto scrollbar-thin px-6 pb-6 space-y-3">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <p className="typo-small text-kw-tertiary">
                Select text in AI responses to annotate and queue follow-up questions
              </p>
            </div>
          ) : (
            items.map((item) => (
              <QueueItemCard
                key={item.id}
                item={item}
                onNavigate={onNavigate}
                onRemove={onRemoveItem}
              />
            ))
          )}
        </div>

        {completedCount > 0 && onClearCompleted && (
          <div className="px-6 pb-6">
            <LiquidGlass
              as="button"
              backdropBlur={12}
              displacementScale={6}
              tintColor="var(--glass-bg)"
              className="w-full py-2.5 rounded-[12px] typo-small cursor-pointer"
              onClick={onClearCompleted}
            >
              Clear {completedCount} completed
            </LiquidGlass>
          </div>
        )}
      </LiquidGlass>
    </>
  );
}

function QueueItemCard({
  item,
  onNavigate,
  onRemove,
}: {
  item: QueueItemType;
  onNavigate: (messageId: string) => void;
  onRemove?: (id: string) => void;
}) {
  const statusConfig = {
    queued: { label: "QUEUED", color: "var(--text-secondary)" },
    processing: { label: "PROCESSING", color: "var(--warn)" },
    completed: { label: "COMPLETED", color: "var(--success)" },
    error: { label: "FAILED", color: "var(--error)" },
  };

  const status = statusConfig[item.status];

  return (
    <LiquidGlass
      backdropBlur={12}
      displacementScale={6}
      tintColor="var(--glass-bg)"
      className={cn(
        "p-4 rounded-[12px] transition-all duration-200",
        item.status === "completed" && "cursor-pointer"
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

        {(item.status === "completed" || item.status === "error") && onRemove && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onRemove(item.id);
            }}
            className="p-1.5 rounded-[8px] hover:opacity-80"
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
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {item.status === "processing" && (
        <div className="mt-3 flex items-center gap-2" style={{ color: "var(--warn)" }}>
          <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
          <span className="typo-small">Generating response...</span>
        </div>
      )}
    </LiquidGlass>
  );
}
