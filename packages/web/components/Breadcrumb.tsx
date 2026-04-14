"use client";

import * as React from "react";
import { cn, truncateText } from "@/lib/utils";
import type { ContextAncestor } from "@/types";

interface BreadcrumbProps {
  ancestors: ContextAncestor[];
  onNavigate: (messageId: string) => void;
  className?: string;
}

/**
 * Breadcrumb navigation showing current position in the exploration tree.
 * Format: "Root > Topic > Sub-question"
 * Uses letter-spaced uppercase styling.
 */
export function Breadcrumb({
  ancestors,
  onNavigate,
  className,
}: BreadcrumbProps) {
  if (ancestors.length === 0) return null;

  // Only show user messages in breadcrumb (they represent questions/topics)
  const userAncestors = ancestors.filter((a) => a.role === "user");
  if (userAncestors.length === 0) return null;

  return (
    <nav
      className={cn(
        "flex items-center gap-1.5 flex-wrap",
        className
      )}
      aria-label="Exploration path"
    >
      {/* Root indicator */}
      <button
        onClick={() => onNavigate(ancestors[0].id)}
        className="typo-label text-kw-tertiary hover:text-kw-secondary transition-colors"
      >
        Root
      </button>

      {userAncestors.map((ancestor, index) => (
        <React.Fragment key={ancestor.id}>
          {/* Separator */}
          <span className="typo-label text-kw-tertiary select-none">&rsaquo;</span>

          {/* Breadcrumb item */}
          <button
            onClick={() => onNavigate(ancestor.id)}
            className={cn(
              "typo-label transition-colors max-w-[160px] truncate",
              index === userAncestors.length - 1
                ? "text-kw-primary"
                : "text-kw-tertiary hover:text-kw-secondary"
            )}
            title={ancestor.content}
          >
            {truncateText(ancestor.content, 25)}
          </button>
        </React.Fragment>
      ))}
    </nav>
  );
}
