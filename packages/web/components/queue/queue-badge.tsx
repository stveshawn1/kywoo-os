"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface QueueBadgeProps {
  count: number;
  hasNew?: boolean;
  onClick?: () => void;
  className?: string;
}

export function QueueBadge({
  count,
  hasNew = false,
  onClick,
  className,
}: QueueBadgeProps) {
  if (count === 0) return null;

  return (
    <button
      onClick={onClick}
      className={cn(
        "relative inline-flex items-center justify-center gap-2",
        "btn-glass px-3 py-1.5 rounded-pill",
        className
      )}
      aria-label={`${count} questions in queue`}
    >
      <span
        className="w-2 h-2 rounded-full"
        style={{ background: "var(--annotation)" }}
      />
      <span className="typo-small-strong">{count}</span>

      {/* Glow effect for new items */}
      {hasNew && (
        <span
          className="absolute inset-0 rounded-full animate-ping"
          style={{ background: "var(--annotation-bg)" }}
        />
      )}
    </button>
  );
}
