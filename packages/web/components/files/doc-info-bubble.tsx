"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { NoteFile } from "@/stores/file-store";
import type { FollowUpTask } from "@/stores/task-store";

interface AgentTaskInfo {
  taskId: string;
  agentKind: string;
  prompt: string;
  status: string;
}

interface DocInfoBubbleProps {
  currentFile: NoteFile;
  files: NoteFile[];
  tasks: FollowUpTask[];
  agentTasks?: AgentTaskInfo[];
  activePreviewId: string | null;
  onPreviewTask: (taskId: string | null) => void;
  onNavigate: (filename: string) => void;
  onCancelAgentTask?: (taskId: string) => void;
}

export function DocInfoBubble({
  currentFile,
  files,
  tasks,
  agentTasks = [],
  activePreviewId,
  onPreviewTask,
  onNavigate,
  onCancelAgentTask,
}: DocInfoBubbleProps) {
  const [expanded, setExpanded] = React.useState(false);

  // Related docs
  const parentFile = currentFile.parentDocumentId
    ? files.find((f) => f.id === currentFile.parentDocumentId)
    : null;
  const childFiles = currentFile.id
    ? files.filter((f) => f.parentDocumentId === currentFile.id)
    : [];
  const totalLinks = (parentFile ? 1 : 0) + childFiles.length;

  // Only show pending/streaming tasks (completed ones become relations)
  const activeTasks = tasks.filter(
    (t) => t.sourceFilename === currentFile.filename && (t.status === "pending" || t.status === "streaming")
  );
  const activeCount = activeTasks.length;

  const containerRef = React.useRef<HTMLDivElement>(null);

  // Running agent tasks for this document
  const runningAgentTasks = agentTasks.filter(
    (t) => (t.status === "running" || t.status === "queued")
  );

  // Auto-expand when tasks start
  React.useEffect(() => {
    if ((activeCount > 0 || runningAgentTasks.length > 0) && !expanded) setExpanded(true);
  }, [activeCount, runningAgentTasks.length]);

  // Close on click outside
  React.useEffect(() => {
    if (!expanded) return;
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [expanded]);

  // Close when file changes
  React.useEffect(() => {
    setExpanded(false);
  }, [currentFile.filename]);

  const allActiveCount = activeCount + runningAgentTasks.length;
  const totalItems = totalLinks + allActiveCount;
  if (totalItems === 0) return null;

  // Build summary text for collapsed state
  const summaryParts: string[] = [];
  if (totalLinks > 0) summaryParts.push(`${totalLinks} 关联`);
  if (allActiveCount > 0) summaryParts.push(`${allActiveCount} 处理中`);

  return (
    <div ref={containerRef} className="absolute top-6 right-8 z-30">
      {/* Capsule button */}
      <button
        onClick={() => setExpanded(!expanded)}
        className={cn(
          "flex items-center gap-2 px-3.5 py-1.5 rounded-full transition-all text-sm shadow-sm",
        )}
        style={{
          background: "var(--card-active-bg)",
          border: `1px solid ${activeCount > 0 ? "var(--amber-400)" : "var(--glass-border)"}`,
          boxShadow: activeCount > 0 ? "0 0 12px var(--annotation-glow)" : "0 2px 8px var(--glass-shadow)",
        }}
      >
        {activeCount > 0 ? (
          <span className="h-1.5 w-1.5 rounded-full animate-pulse" style={{ background: "var(--dot-active)", boxShadow: "0 0 8px var(--dot-active-glow)" }} />
        ) : totalLinks > 0 ? (
          <svg className="h-3 w-3" style={{ color: "var(--annotation)" }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
          </svg>
        ) : null}
        <span className="text-[13px] font-medium" style={{ color: "var(--text-body)" }}>
          {summaryParts.join(" · ")}
        </span>
      </button>

      {/* Expanded popup */}
      {expanded && (
        <div className="absolute top-full right-0 mt-2 w-80 popover-solid rounded-[16px] overflow-hidden animate-fade-in-down z-50">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-2.5" style={{ borderBottom: "1px solid var(--glass-border)" }}>
            <span className="typo-label" style={{ color: "var(--text-muted)" }}>文档信息</span>
            <button
              onClick={() => setExpanded(false)}
              className="p-1 rounded-full transition-colors"
              style={{ color: "var(--text-faint)" }}
            >
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto scrollbar-thin">
            {/* Related docs section */}
            {totalLinks > 0 && (
              <div className="px-4 py-3" style={{ borderBottom: activeTasks.length > 0 ? "1px solid var(--glass-border)" : "none" }}>
                <div className="typo-label mb-2.5" style={{ color: "var(--text-faint)", fontSize: 10 }}>关联文档</div>

                {parentFile && (
                  <div
                    className="flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors whitespace-nowrap min-w-0"
                    style={{ color: "var(--text-body)" }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = "var(--glass-bg-hover)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                    onClick={() => { onNavigate(parentFile.filename); setExpanded(false); }}
                  >
                    <span className="text-xs shrink-0" style={{ color: "var(--text-faint)" }}>{"\u2190"}</span>
                    <span className="text-[13px] shrink-0" style={{ color: "var(--text-muted)" }}>来自</span>
                    <span className="text-[13px] font-medium truncate" style={{ color: "var(--annotation)" }}>
                      {parentFile.title}
                    </span>
                  </div>
                )}

                {childFiles.map((child) => (
                  <div
                    key={child.filename}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-lg cursor-pointer transition-colors whitespace-nowrap min-w-0"
                    onMouseEnter={(e) => { e.currentTarget.style.background = "var(--glass-bg-hover)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                    onClick={() => { onNavigate(child.filename); setExpanded(false); }}
                  >
                    <span className="text-xs shrink-0" style={{ color: "var(--text-faint)" }}>{"\u2192"}</span>
                    <span className="text-[13px] font-medium truncate" style={{ color: "var(--annotation)" }}>
                      {child.title}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Active follow-up tasks */}
            {activeTasks.length > 0 && (
              <div className="px-4 py-3" style={{ borderTop: totalLinks > 0 ? "1px solid var(--glass-border)" : "none" }}>
                <div className="typo-label mb-2.5" style={{ color: "var(--text-faint)", fontSize: 10 }}>追问中</div>
                {activeTasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg cursor-pointer transition-colors whitespace-nowrap min-w-0"
                    onMouseEnter={(e) => { e.currentTarget.style.background = "var(--glass-bg-hover)"; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                    onClick={() => onPreviewTask(activePreviewId === task.id ? null : task.id)}
                  >
                    <span className="block h-2 w-2 rounded-full animate-pulse shrink-0" style={{ background: "var(--annotation)" }} />
                    <span className="text-[13px] truncate" style={{ color: "var(--text-primary)" }}>
                      {task.question}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Running agent tasks */}
            {runningAgentTasks.length > 0 && (
              <div className="px-4 py-3" style={{ borderTop: (totalLinks > 0 || activeTasks.length > 0) ? "1px solid var(--glass-border)" : "none" }}>
                <div className="typo-label mb-2.5" style={{ color: "var(--text-faint)", fontSize: 10 }}>Agent 任务</div>
                {runningAgentTasks.map((task) => (
                  <div
                    key={task.taskId}
                    className="flex items-center gap-2.5 px-2 py-1.5 rounded-lg transition-colors whitespace-nowrap min-w-0"
                  >
                    <span className="block h-2 w-2 rounded-full animate-pulse shrink-0" style={{ background: "var(--amber-500)" }} />
                    <span className="text-[13px] truncate flex-1" style={{ color: "var(--text-primary)" }}>
                      {task.agentKind === "claude_code" ? "Claude" : task.agentKind === "pi" ? "Pi" : "Codex"}: {task.prompt.slice(0, 30)}
                    </span>
                    {onCancelAgentTask && (
                      <button
                        onClick={() => onCancelAgentTask(task.taskId)}
                        className="shrink-0 p-1 rounded-full transition-colors"
                        style={{ color: "var(--text-faint)" }}
                        title="取消"
                      >
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
