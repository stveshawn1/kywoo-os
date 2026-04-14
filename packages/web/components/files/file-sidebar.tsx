"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { loadPersistedState, persistState } from "@/stores/file-store";
import type { NoteFile } from "@/stores/file-store";

type SortFilter = "custom" | "created" | "updated" | "alpha";

interface FileSidebarProps {
  files: NoteFile[];
  currentFilename: string | null;
  onFileClick: (filename: string) => void;
  onNewFile: () => void;
  onDeleteFile: (filename: string) => void;
  onNewChildFile?: (parentId: string) => void;
  onCopyFile?: (filename: string) => void;
  onMoveFile?: (filename: string, parentId: string | null, opts?: { beforeId?: string; afterId?: string }) => void;
}

const SORT_OPTIONS: { value: SortFilter; label: string }[] = [
  { value: "custom", label: "默认" },
  { value: "updated", label: "修改时间" },
  { value: "created", label: "创建时间" },
  { value: "alpha", label: "名称" },
];

interface TreeNode {
  file: NoteFile;
  children: TreeNode[];
}

// ─── Drop position ────────────────────────────────────────
type DropPosition = "before" | "inside" | "after";

interface DropTarget {
  fileId: string;
  position: DropPosition;
}

function buildTree(files: NoteFile[], sortFilter: SortFilter): TreeNode[] {
  const childrenMap = new Map<string | null, NoteFile[]>();
  for (const f of files) {
    const parentKey = f.parentDocumentId || null;
    if (!childrenMap.has(parentKey)) childrenMap.set(parentKey, []);
    childrenMap.get(parentKey)!.push(f);
  }

  if (sortFilter !== "custom") {
    for (const [, children] of childrenMap) {
      switch (sortFilter) {
        case "updated":
          children.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
          break;
        case "created":
          children.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          break;
        case "alpha":
          children.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
          break;
      }
    }
  }
  // "custom": server returns by sort_order, keep as-is

  function buildNodes(parentId: string | null): TreeNode[] {
    const children = childrenMap.get(parentId) || [];
    return children.map((file) => ({
      file,
      children: file.id ? buildNodes(file.id) : [],
    }));
  }

  return buildNodes(null);
}

/** Flatten visible tree into ordered list of filenames (for shift-click range) */
function flattenVisible(tree: TreeNode[], expandedIds: Set<string>): string[] {
  const result: string[] = [];
  for (const node of tree) {
    result.push(node.file.filename);
    if (node.children.length > 0 && node.file.id && expandedIds.has(node.file.id)) {
      result.push(...flattenVisible(node.children, expandedIds));
    }
  }
  return result;
}

// Check if targetId is a descendant of sourceId
function isDescendant(files: NoteFile[], sourceId: string, targetId: string): boolean {
  let cursor: string | undefined = targetId;
  while (cursor) {
    if (cursor === sourceId) return true;
    const parent = files.find((f) => f.id === cursor);
    cursor = parent?.parentDocumentId;
  }
  return false;
}

function TreeItem({
  node,
  depth,
  currentFilename,
  expandedIds,
  hoveredFile,
  sortFilter,
  dragState,
  dropTarget,
  selectedFiles,
  onFileClick,
  onItemClick,
  onDeleteFile,
  onToggleExpand,
  setHoveredFile,
  onContextMenu,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: {
  node: TreeNode;
  depth: number;
  currentFilename: string | null;
  expandedIds: Set<string>;
  hoveredFile: string | null;
  sortFilter: SortFilter;
  dragState: { draggingId: string | null };
  dropTarget: DropTarget | null;
  selectedFiles: Set<string>;
  onFileClick: (filename: string) => void;
  onItemClick: (e: React.MouseEvent, filename: string) => void;
  onDeleteFile: (filename: string) => void;
  onToggleExpand: (id: string) => void;
  setHoveredFile: (filename: string | null) => void;
  onContextMenu: (e: React.MouseEvent, file: NoteFile) => void;
  onDragStart: (e: React.DragEvent, file: NoteFile) => void;
  onDragOver: (e: React.DragEvent, file: NoteFile) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent, file: NoteFile) => void;
  onDragEnd: () => void;
}) {
  const { file, children } = node;
  const isActive = currentFilename === file.filename;
  const isSelected = selectedFiles.has(file.filename);
  const hasChildren = children.length > 0;
  const isExpanded = file.id ? expandedIds.has(file.id) : false;
  const isDragging = dragState.draggingId === file.id;
  const isDropTarget = dropTarget?.fileId === file.id;
  const dropPos = isDropTarget ? dropTarget!.position : null;

  return (
    <>
      <div
        className={cn(
          "w-full text-left py-1 rounded-md transition-all group relative cursor-pointer flex items-center gap-1",
          (isActive || isSelected) ? "note-item-active" : "note-item",
          isDragging && "opacity-40",
        )}
        style={{
          paddingLeft: `${2 + depth * 16}px`,
          paddingRight: "8px",
          ...(dropPos === "inside" ? { outline: "2px solid var(--amber-500)", outlineOffset: "-2px", borderRadius: "6px" } : {}),
        }}
        draggable={sortFilter === "custom"}
        onClick={(e) => onItemClick(e, file.filename)}
        onContextMenu={(e) => onContextMenu(e, file)}
        onMouseEnter={() => setHoveredFile(file.filename)}
        onMouseLeave={() => setHoveredFile(null)}
        {...(sortFilter === "custom" ? {
          onDragStart: (e: React.DragEvent) => onDragStart(e, file),
          onDragOver: (e: React.DragEvent) => onDragOver(e, file),
          onDragLeave,
          onDrop: (e: React.DragEvent) => onDrop(e, file),
          onDragEnd,
        } : {})}
      >
        {/* Drop indicator: before */}
        {dropPos === "before" && (
          <div className="absolute left-2 right-2 -top-[1px] h-[2px] rounded-full" style={{ background: "var(--amber-500)" }} />
        )}

        {/* Expand/collapse toggle — always reserve 20px for alignment */}
        {hasChildren ? (
          <button
            className="w-5 h-5 flex items-center justify-center shrink-0 rounded transition-colors hover:bg-black/5"
            onClick={(e) => {
              e.stopPropagation();
              if (file.id) onToggleExpand(file.id);
            }}
          >
            <svg
              className={cn("w-2.5 h-2.5 transition-transform", isExpanded && "rotate-90")}
              style={{ color: "var(--text-muted)" }}
              fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        ) : (
          <div className="w-5 shrink-0" />
        )}

        {/* Doc icon (Feishu-style with text lines) */}
        <svg
          className="w-[18px] h-[18px] shrink-0"
          style={{ color: isActive ? "var(--label-active)" : "var(--text-muted)", opacity: isActive ? 1 : 0.7 }}
          fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
          <line x1="8" y1="13" x2="16" y2="13" strokeLinecap="round" />
          <line x1="8" y1="16" x2="14" y2="16" strokeLinecap="round" />
        </svg>

        {/* Title */}
        <div
          className="flex-1 min-w-0 text-[13px] font-medium truncate"
          style={{ color: isActive ? "var(--label-active)" : "var(--text-body)" }}
        >
          {file.title || "Untitled"}
        </div>

        {/* Delete on hover */}
        {hoveredFile === file.filename && !file.isStreaming && !dragState.draggingId && selectedFiles.size === 0 && (
          <button
            onClick={(e) => { e.stopPropagation(); if (window.confirm(`确定删除「${file.title || file.filename}」？`)) onDeleteFile(file.filename); }}
            className="p-0.5 rounded-full bg-white/80 hover:bg-white border border-white/60 transition-colors z-20 shrink-0"
            title="删除"
          >
            <svg className="h-3 w-3 text-neutral-400 hover:text-[var(--error)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}

        {/* Drop indicator: after */}
        {dropPos === "after" && !hasChildren && (
          <div className="absolute left-2 right-2 -bottom-[1px] h-[2px] rounded-full" style={{ background: "var(--amber-500)" }} />
        )}
      </div>

      {/* Children */}
      {hasChildren && isExpanded && (
        <div>
          {children.map((child) => (
            <TreeItem
              key={child.file.filename}
              node={child}
              depth={depth + 1}
              currentFilename={currentFilename}
              expandedIds={expandedIds}
              hoveredFile={hoveredFile}
              sortFilter={sortFilter}
              dragState={dragState}
              dropTarget={dropTarget}
              selectedFiles={selectedFiles}
              onFileClick={onFileClick}
              onItemClick={onItemClick}
              onDeleteFile={onDeleteFile}
              onToggleExpand={onToggleExpand}
              setHoveredFile={setHoveredFile}
              onContextMenu={onContextMenu}
              onDragStart={onDragStart}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              onDragEnd={onDragEnd}
            />
          ))}
        </div>
      )}

      {/* Drop indicator: after (with children, at end of children block) */}
      {dropPos === "after" && hasChildren && (
        <div className="relative" style={{ paddingLeft: `${12 + depth * 16}px` }}>
          <div className="absolute left-2 right-2 top-0 h-[2px] rounded-full" style={{ background: "var(--amber-500)" }} />
        </div>
      )}
    </>
  );
}

export function FileSidebar({
  files,
  currentFilename,
  onFileClick,
  onNewFile,
  onDeleteFile,
  onNewChildFile,
  onCopyFile,
  onMoveFile,
}: FileSidebarProps) {
  const [hoveredFile, setHoveredFile] = React.useState<string | null>(null);
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => {
    const persisted = loadPersistedState();
    return persisted.expandedIds ? new Set(persisted.expandedIds) : new Set();
  });
  const [contextMenu, setContextMenu] = React.useState<{ x: number; y: number; file: NoteFile } | null>(null);
  const [moveTarget, setMoveTarget] = React.useState<NoteFile | null>(null);
  const [sortFilter, setSortFilter] = React.useState<SortFilter>("custom");
  const [showSortPicker, setShowSortPicker] = React.useState(false);

  // Multi-select state
  const [selectedFiles, setSelectedFiles] = React.useState<Set<string>>(new Set());
  const lastClickedRef = React.useRef<string | null>(null);

  // Drag state (only active in custom sort mode)
  const [dragState, setDragState] = React.useState<{ draggingId: string | null }>({ draggingId: null });
  const [dropTarget, setDropTarget] = React.useState<DropTarget | null>(null);

  // Auto-expand parent when a child is selected
  React.useEffect(() => {
    if (!currentFilename) return;
    const current = files.find((f) => f.filename === currentFilename);
    if (!current?.parentDocumentId) return;
    setExpandedIds((prev) => {
      const next = new Set(prev);
      let parentId: string | undefined = current.parentDocumentId;
      while (parentId) {
        next.add(parentId);
        const parent = files.find((f) => f.id === parentId);
        parentId = parent?.parentDocumentId;
      }
      persistState({ expandedIds: [...next] });
      return next;
    });
  }, [currentFilename, files]);

  const toggleExpand = React.useCallback((id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      persistState({ expandedIds: [...next] });
      return next;
    });
  }, []);

  const tree = React.useMemo(() => buildTree(files, sortFilter), [files, sortFilter]);
  const flatOrder = React.useMemo(() => flattenVisible(tree, expandedIds), [tree, expandedIds]);

  // ─── Multi-select click handler ────────────────────────────

  const handleItemClick = React.useCallback((e: React.MouseEvent, filename: string) => {
    const isShift = e.shiftKey;
    const isMeta = e.metaKey || e.ctrlKey;

    if (isShift && lastClickedRef.current) {
      // Range select
      const startIdx = flatOrder.indexOf(lastClickedRef.current);
      const endIdx = flatOrder.indexOf(filename);
      if (startIdx >= 0 && endIdx >= 0) {
        const lo = Math.min(startIdx, endIdx);
        const hi = Math.max(startIdx, endIdx);
        const range = flatOrder.slice(lo, hi + 1);
        setSelectedFiles((prev) => {
          const next = new Set(prev);
          for (const f of range) next.add(f);
          return next;
        });
      }
      // Don't update lastClicked on shift-click
      return;
    }

    if (isMeta) {
      // Toggle individual
      setSelectedFiles((prev) => {
        const next = new Set(prev);
        if (next.has(filename)) next.delete(filename);
        else next.add(filename);
        return next;
      });
      lastClickedRef.current = filename;
      return;
    }

    // Normal click — clear selection and open file
    if (selectedFiles.size > 0) {
      setSelectedFiles(new Set());
    }
    lastClickedRef.current = filename;
    onFileClick(filename);
  }, [flatOrder, selectedFiles, onFileClick]);

  // Clear selection on Escape
  React.useEffect(() => {
    if (selectedFiles.size === 0) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedFiles(new Set());
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectedFiles.size]);

  // Batch delete
  const handleBatchDelete = React.useCallback(() => {
    if (selectedFiles.size === 0) return;
    const count = selectedFiles.size;
    if (!window.confirm(`确定删除选中的 ${count} 个文档？此操作不可撤销。`)) return;
    for (const filename of selectedFiles) {
      onDeleteFile(filename);
    }
    setSelectedFiles(new Set());
  }, [selectedFiles, onDeleteFile]);

  // ─── Drag handlers ────────────────────────────────────────

  const handleDragStart = React.useCallback((e: React.DragEvent, file: NoteFile) => {
    if (!file.id) return;
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", file.id);
    setDragState({ draggingId: file.id });
  }, []);

  const handleDragOver = React.useCallback((e: React.DragEvent, file: NoteFile) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (!file.id || file.id === dragState.draggingId) {
      setDropTarget(null);
      return;
    }
    // Don't allow dropping onto a descendant
    if (dragState.draggingId && isDescendant(files, dragState.draggingId, file.id)) {
      setDropTarget(null);
      return;
    }
    // Determine position based on cursor Y within the element
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const ratio = y / rect.height;
    let position: DropPosition;
    if (ratio < 0.25) position = "before";
    else if (ratio > 0.75) position = "after";
    else position = "inside";
    setDropTarget({ fileId: file.id, position });
  }, [dragState.draggingId, files]);

  const handleDragLeave = React.useCallback(() => {
    setDropTarget(null);
  }, []);

  const handleDrop = React.useCallback((e: React.DragEvent, targetFile: NoteFile) => {
    e.preventDefault();
    const sourceId = e.dataTransfer.getData("text/plain");
    if (!sourceId || !targetFile.id || sourceId === targetFile.id || !onMoveFile || !dropTarget) {
      setDragState({ draggingId: null });
      setDropTarget(null);
      return;
    }
    const sourceFile = files.find((f) => f.id === sourceId);
    if (!sourceFile) return;

    if (dropTarget.position === "inside") {
      onMoveFile(sourceFile.filename, targetFile.id);
      setExpandedIds((prev) => new Set(prev).add(targetFile.id!));
    } else if (dropTarget.position === "before") {
      onMoveFile(sourceFile.filename, targetFile.parentDocumentId || null, { beforeId: targetFile.id });
    } else {
      onMoveFile(sourceFile.filename, targetFile.parentDocumentId || null, { afterId: targetFile.id });
    }

    setDragState({ draggingId: null });
    setDropTarget(null);
  }, [files, onMoveFile, dropTarget]);

  const handleDragEnd = React.useCallback(() => {
    setDragState({ draggingId: null });
    setDropTarget(null);
  }, []);

  // ─── Context menu ─────────────────────────────────────────

  const handleContextMenu = React.useCallback((e: React.MouseEvent, file: NoteFile) => {
    e.preventDefault();
    // If right-clicking an unselected file while multi-selecting, clear selection
    if (selectedFiles.size > 0 && !selectedFiles.has(file.filename)) {
      setSelectedFiles(new Set());
    }
    setContextMenu({ x: e.clientX, y: e.clientY, file });
  }, [selectedFiles]);

  React.useEffect(() => {
    if (!contextMenu && !showSortPicker) return;
    const handler = () => { setContextMenu(null); setShowSortPicker(false); };
    window.addEventListener("click", handler);
    return () => window.removeEventListener("click", handler);
  }, [contextMenu, showSortPicker]);

  return (
    <>
      {/* Sort filter */}
      <div className="relative mb-2 px-1">
        <button
          onClick={(e) => { e.stopPropagation(); setShowSortPicker(!showSortPicker); }}
          className="flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors hover:bg-black/5"
          style={{ color: "var(--text-muted)" }}
        >
          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M3 4h13M3 8h9m-9 4h6" /></svg>
          排序
          {sortFilter !== "custom" && (
            <span className="ml-1 text-[9px] opacity-60">· {SORT_OPTIONS.find((o) => o.value === sortFilter)?.label}</span>
          )}
        </button>
        {showSortPicker && (
          <div
            className="absolute left-0 top-full mt-1 min-w-[120px] py-1 rounded-[10px] z-50 animate-fade-in"
            style={{ background: "var(--popover-bg, rgba(255,255,255,0.97))", border: "1px solid var(--glass-border)", boxShadow: "0 4px 16px rgba(0,0,0,0.12)", backdropFilter: "blur(12px)" }}
          >
            {SORT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                className={cn("w-full text-left px-3 py-1.5 text-[11px] transition-colors hover:bg-black/5", sortFilter === opt.value && "font-semibold")}
                style={{ color: "var(--text-body)" }}
                onClick={() => { setSortFilter(opt.value); setShowSortPicker(false); }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-0.5">
        {files.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] text-neutral-500">还没有笔记</p>
            <p className="text-[13px] text-neutral-400 mt-1">提问后自动创建</p>
          </div>
        ) : (
          tree.map((node) => (
            <TreeItem
              key={node.file.filename}
              node={node}
              depth={0}
              currentFilename={currentFilename}
              expandedIds={expandedIds}
              hoveredFile={hoveredFile}
              sortFilter={sortFilter}
              dragState={dragState}
              dropTarget={dropTarget}
              selectedFiles={selectedFiles}
              onFileClick={onFileClick}
              onItemClick={handleItemClick}
              onDeleteFile={onDeleteFile}
              onToggleExpand={toggleExpand}
              setHoveredFile={setHoveredFile}
              onContextMenu={handleContextMenu}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onDragEnd={handleDragEnd}
            />
          ))
        )}
      </div>

      {/* Context menu */}
      {contextMenu && (
        <div
          className="fixed z-[100] min-w-[160px] py-1 rounded-[10px] animate-fade-in"
          style={{
            top: contextMenu.y,
            left: contextMenu.x,
            background: "var(--popover-bg, rgba(255,255,255,0.97))",
            border: "1px solid var(--glass-border)",
            boxShadow: "0 8px 30px rgba(0,0,0,0.15)",
            backdropFilter: "blur(12px)",
          }}
        >
          {onNewChildFile && contextMenu.file.id && (
            <button
              className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-black/5 transition-colors"
              style={{ color: "var(--text-body)" }}
              onClick={() => { onNewChildFile(contextMenu.file.id!); setContextMenu(null); }}
            >
              新建子文档
            </button>
          )}
          {onCopyFile && (
            <button
              className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-black/5 transition-colors"
              style={{ color: "var(--text-body)" }}
              onClick={() => { onCopyFile(contextMenu.file.filename); setContextMenu(null); }}
            >
              复制
            </button>
          )}
          {onMoveFile && contextMenu.file.id && (
            <button
              className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-black/5 transition-colors"
              style={{ color: "var(--text-body)" }}
              onClick={() => { setMoveTarget(contextMenu.file); setContextMenu(null); }}
            >
              移动到...
            </button>
          )}
          <div className="my-1" style={{ borderTop: "1px solid var(--glass-border)" }} />
          {selectedFiles.size > 1 && selectedFiles.has(contextMenu.file.filename) ? (
            <button
              className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-black/5 transition-colors"
              style={{ color: "var(--error)" }}
              onClick={() => {
                handleBatchDelete();
                setContextMenu(null);
              }}
            >
              删除 {selectedFiles.size} 个文档
            </button>
          ) : (
            <button
              className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-black/5 transition-colors"
              style={{ color: "var(--error)" }}
              onClick={() => {
                if (window.confirm(`确定删除「${contextMenu.file.title || contextMenu.file.filename}」？`)) {
                  onDeleteFile(contextMenu.file.filename);
                }
                setContextMenu(null);
              }}
            >
              删除
            </button>
          )}
        </div>
      )}

      {/* Move modal */}
      {moveTarget && onMoveFile && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center" style={{ background: "rgba(0,0,0,0.3)" }}>
          <div
            className="w-[300px] max-h-[400px] overflow-y-auto rounded-[16px] p-4"
            style={{ background: "var(--sidebar-bg)", border: "1px solid var(--glass-border)", boxShadow: "0 16px 50px rgba(0,0,0,0.2)" }}
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[13px] font-bold" style={{ color: "var(--text-heading)" }}>
                移动「{moveTarget.title}」到
              </h3>
              <button onClick={() => setMoveTarget(null)} className="text-[12px]" style={{ color: "var(--text-muted)" }}>取消</button>
            </div>
            <button
              className="w-full text-left px-3 py-2 rounded-lg text-[12px] hover:bg-black/5 transition-colors mb-1"
              style={{ color: "var(--text-body)" }}
              onClick={() => { onMoveFile(moveTarget.filename, null); setMoveTarget(null); }}
            >
              📁 根目录
            </button>
            {files
              .filter((f) => f.id && f.id !== moveTarget.id)
              .map((f) => (
                <button
                  key={f.filename}
                  className="w-full text-left px-3 py-2 rounded-lg text-[12px] hover:bg-black/5 transition-colors mb-0.5 truncate"
                  style={{ color: "var(--text-body)" }}
                  onClick={() => { onMoveFile(moveTarget.filename, f.id!); setMoveTarget(null); }}
                >
                  📄 {f.title || "Untitled"}
                </button>
              ))}
          </div>
        </div>
      )}
    </>
  );
}
