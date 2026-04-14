"use client";

import * as React from "react";
import { cn, truncateText } from "@/lib/utils";
import type { Tab } from "@/stores/tab-store";

interface TabBarProps {
  tabs: Tab[];
  activeTabId: string | null;
  onTabClick: (tabId: string) => void;
  onTabClose: (tabId: string) => void;
  onNewTab?: () => void;
  className?: string;
}

export function TabBar({
  tabs,
  activeTabId,
  onTabClick,
  onTabClose,
  className,
}: TabBarProps) {
  if (tabs.length === 0) return null;

  return (
    <div
      className={cn(
        "flex items-center gap-1 overflow-x-auto scrollbar-thin",
        className
      )}
    >
      {tabs.map((tab) => (
        <div
          key={tab.id}
          className={cn(
            "group flex items-center gap-2 px-3 py-1.5 rounded-pill cursor-pointer transition-all duration-200",
            "max-w-[200px] min-w-[100px]",
            activeTabId === tab.id
              ? "glass"
              : "hover:bg-glass-bg"
          )}
          onClick={() => onTabClick(tab.id)}
        >
          <span
            className={cn(
              "typo-small truncate flex-1",
              activeTabId === tab.id ? "text-kw-primary" : "text-kw-secondary"
            )}
            title={tab.title}
          >
            {truncateText(tab.title, 20)}
          </span>

          <button
            onClick={(e) => {
              e.stopPropagation();
              onTabClose(tab.id);
            }}
            className={cn(
              "p-0.5 rounded transition-colors",
              "opacity-0 group-hover:opacity-100",
              activeTabId === tab.id && "opacity-50"
            )}
            style={{ color: "var(--text-tertiary)" }}
          >
            <svg
              className="h-3 w-3"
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
        </div>
      ))}
    </div>
  );
}
