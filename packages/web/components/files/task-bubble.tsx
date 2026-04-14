"use client";

import * as React from "react";
import { cn, truncateText } from "@/lib/utils";
import type { FollowUpTask } from "@/stores/task-store";

interface TaskBubbleProps {
  tasks: FollowUpTask[];
  activePreviewId: string | null;
  onPreviewTask: (taskId: string | null) => void;
  onNavigateToDoc: (filename: string) => void;
}

export function TaskBubble({
  tasks,
  activePreviewId,
  onPreviewTask,
  onNavigateToDoc,
}: TaskBubbleProps) {
  const [expanded, setExpanded] = React.useState(false);

  const activeCount = tasks.filter(
    (t) => t.status === "pending" || t.status === "streaming"
  ).length;

  // Auto-expand when first task starts
  React.useEffect(() => {
    if (activeCount > 0 && !expanded) setExpanded(true);
  }, [activeCount]);

  if (tasks.length === 0) return null;

  return (
    <div className="relative">
      {/* Bubble button */}
      <button
        onClick={() => setExpanded(!expanded)}
        className={cn(
          "flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/80 border border-white hover:bg-white transition-colors text-sm shadow-sm",
          activeCount > 0 && "ring-1 ring-[var(--amber-400)]/30"
        )}
      >
        {activeCount > 0 ? (
          <span className="h-1.5 w-1.5 rounded-full animate-pulse bg-[var(--amber-500)] shadow-[0_0_8px_rgba(245,158,11,0.6)]" />
        ) : (
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--success)]" />
        )}
        <span className="text-[13px] text-neutral-600">
          {activeCount > 0 ? `${activeCount} 处理中` : `${tasks.length} 完成`}
        </span>
      </button>

      {/* Expanded panel */}
      {expanded && (
        <div
          className="absolute top-full right-0 mt-2 w-80 popover-solid rounded-[16px] overflow-hidden animate-fade-in-down z-50"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--glass-border)]">
            <span className="typo-label text-kw-secondary">追问任务</span>
            <button
              onClick={() => setExpanded(false)}
              className="p-1 rounded hover:bg-[var(--glass-bg-hover)]"
            >
              <svg className="h-3.5 w-3.5 text-kw-tertiary" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Task list */}
          <div className="max-h-72 overflow-y-auto scrollbar-thin">
            {tasks.map((task) => (
              <div
                key={task.id}
                className={cn(
                  "px-4 py-3 border-b border-[var(--glass-border)] cursor-pointer transition-colors",
                  "hover:bg-[var(--glass-bg)]",
                  activePreviewId === task.id && "bg-[var(--glass-bg-hover)]"
                )}
                onClick={() => {
                  if (task.status === "completed") {
                    onNavigateToDoc(task.targetFilename);
                    setExpanded(false);
                  } else {
                    onPreviewTask(activePreviewId === task.id ? null : task.id);
                  }
                }}
              >
                <div className="flex items-start gap-2.5">
                  {/* Status indicator */}
                  <div className="mt-1 shrink-0">
                    {task.status === "streaming" || task.status === "pending" ? (
                      <span
                        className="block h-2 w-2 rounded-full animate-pulse"
                        style={{ background: "var(--annotation)" }}
                      />
                    ) : task.status === "completed" ? (
                      <span
                        className="block h-2 w-2 rounded-full"
                        style={{ background: "var(--success)" }}
                      />
                    ) : (
                      <span
                        className="block h-2 w-2 rounded-full"
                        style={{ background: "var(--error)" }}
                      />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    {/* Question */}
                    <p className="typo-small text-kw-primary truncate">
                      {task.question}
                    </p>
                    {/* Selected text context */}
                    <p className="typo-small text-kw-tertiary truncate mt-0.5" style={{ fontSize: 11 }}>
                      关于: &ldquo;{truncateText(task.selectedText, 40)}&rdquo;
                    </p>
                    {/* Streaming preview */}
                    {(task.status === "streaming") && task.content && (
                      <p className="typo-small text-kw-secondary mt-1 line-clamp-2" style={{ fontSize: 12 }}>
                        {truncateText(task.content, 100)}
                      </p>
                    )}
                    {/* Completed: show link hint */}
                    {task.status === "completed" && (
                      <p className="mt-1 flex items-center gap-1" style={{ color: "var(--annotation)", fontSize: 11 }}>
                        <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                        </svg>
                        点击查看文档
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
