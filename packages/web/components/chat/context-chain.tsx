"use client";

import * as React from "react";
import { cn, truncateText } from "@/lib/utils";
import type { ContextAncestor } from "@/types";

interface ContextChainProps {
  ancestors: ContextAncestor[];
  onNavigate: (messageId: string) => void;
  className?: string;
}

export function ContextChain({
  ancestors,
  onNavigate,
  className,
}: ContextChainProps) {
  if (ancestors.length === 0) return null;

  return (
    <nav
      className={cn(
        "flex items-center gap-1.5 flex-wrap",
        className
      )}
      aria-label="Context chain"
    >
      {/* Root */}
      <button
        onClick={() => onNavigate(ancestors[0]?.id)}
        className="typo-label text-kw-tertiary hover:text-kw-secondary transition-colors"
        title="Back to root"
      >
        Root
      </button>

      {ancestors.map((ancestor, index) => (
        <React.Fragment key={ancestor.id}>
          <span className="typo-label text-kw-tertiary select-none">&rsaquo;</span>

          <button
            onClick={() => onNavigate(ancestor.id)}
            className={cn(
              "typo-label transition-colors max-w-[150px] truncate",
              index === ancestors.length - 1
                ? "text-kw-primary"
                : "text-kw-tertiary hover:text-kw-secondary"
            )}
            title={ancestor.content}
          >
            <span
              className={cn(
                "inline-block",
                ancestor.role === "user"
                  ? "before:content-['Q:_']"
                  : "before:content-['A:_']"
              )}
            >
              {truncateText(ancestor.content, 15)}
            </span>
          </button>
        </React.Fragment>
      ))}
    </nav>
  );
}
