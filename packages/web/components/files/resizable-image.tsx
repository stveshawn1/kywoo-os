"use client";

import * as React from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";

interface ImagePopoverProps {
  onAsk: () => void;
  onComment: () => void;
  onDelete: () => void;
  position: { top: number; left: number };
}

function ImagePopover({ onAsk, onComment, onDelete, position }: ImagePopoverProps) {
  return (
    <div
      className="fixed z-50 animate-fade-in-up"
      style={{ top: `${position.top}px`, left: `${position.left}px`, transform: "translateX(-50%)" }}
    >
      <div
        className="flex items-center gap-1 px-2 py-1.5 rounded-[12px]"
        style={{
          background: "var(--popover-bg, rgba(255,255,255,0.95))",
          border: "1px solid var(--glass-border)",
          boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
          backdropFilter: "blur(12px)",
        }}
      >
        <button
          onClick={onAsk}
          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors hover:opacity-80"
          style={{ color: "var(--annotation)", background: "var(--annotation-bg)" }}
        >
          Ask
        </button>
        <button
          onClick={onComment}
          className="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors hover:opacity-80"
          style={{ color: "var(--text-muted)" }}
        >
          Comment
        </button>
        <div className="w-px h-4 mx-0.5" style={{ background: "var(--glass-border)" }} />
        <button
          onClick={onDelete}
          className="px-2 py-1 rounded-lg text-[11px] transition-colors hover:opacity-80"
          style={{ color: "var(--error, #ef4444)" }}
          title="Delete image"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
        </button>
      </div>
    </div>
  );
}

export function ResizableImageView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const imgRef = React.useRef<HTMLImageElement>(null);
  const [isResizing, setIsResizing] = React.useState(false);
  const [showPopover, setShowPopover] = React.useState(false);
  const [popoverPos, setPopoverPos] = React.useState({ top: 0, left: 0 });

  const width = node.attrs.width as number | null;
  const src = node.attrs.src as string;
  const alt = (node.attrs.alt as string) || "image";
  const isEditable = editor.isEditable;

  const handleMouseDown = React.useCallback((e: React.MouseEvent) => {
    if (!isEditable) return; // Don't resize during streaming
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = imgRef.current?.offsetWidth || 300;

    setIsResizing(true);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const diff = moveEvent.clientX - startX;
      const newWidth = Math.max(100, Math.min(startWidth + diff, 760));
      updateAttributes({ width: Math.round(newWidth) });
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  }, [updateAttributes]);

  const handleImageClick = React.useCallback((e: React.MouseEvent) => {
    if (isResizing || !isEditable) return;
    e.stopPropagation();
    const rect = imgRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPopoverPos({ top: rect.top - 8, left: rect.left + rect.width / 2 });
    setShowPopover(prev => !prev);
  }, [isResizing]);

  // Close popover on click outside
  React.useEffect(() => {
    if (!showPopover) return;
    const handleClick = () => setShowPopover(false);
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, [showPopover]);

  const handleAsk = React.useCallback(() => {
    setShowPopover(false);
    // Dispatch a custom event so page.tsx can handle it
    const rect = imgRef.current?.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent("kywoo:image-action", {
      detail: { action: "ask", src, alt, rect: rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null },
    }));
  }, [src, alt]);

  const handleComment = React.useCallback(() => {
    setShowPopover(false);
    const rect = imgRef.current?.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent("kywoo:image-action", {
      detail: { action: "comment", src, alt, rect: rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null },
    }));
  }, [src, alt]);

  const handleDelete = React.useCallback(() => {
    setShowPopover(false);
    deleteNode();
  }, [deleteNode]);

  return (
    <NodeViewWrapper className="kywoo-image-wrapper" data-drag-handle>
      <div
        className="relative inline-block group"
        style={{ width: width ? `${width}px` : undefined, maxWidth: "100%" }}
      >
        <img
          ref={imgRef}
          src={src}
          alt={alt}
          onClick={handleImageClick}
          className={`rounded-lg cursor-pointer transition-shadow ${selected ? "ring-2 ring-[var(--annotation)]" : ""}`}
          style={{
            width: width ? `${width}px` : "100%",
            maxWidth: "100%",
            height: "auto",
            maxHeight: "500px",
            objectFit: "contain",
            border: "1px solid var(--glass-border)",
          }}
          draggable={false}
        />
        {/* Resize handle — right edge (hidden during streaming) */}
        {isEditable && <div
          onMouseDown={handleMouseDown}
          className="absolute top-0 right-0 w-3 h-full cursor-ew-resize opacity-0 group-hover:opacity-100 transition-opacity"
          style={{ background: "linear-gradient(to left, var(--annotation-bg), transparent)" }}
        >
          <div
            className="absolute top-1/2 right-0.5 -translate-y-1/2 w-1 h-8 rounded-full"
            style={{ background: "var(--annotation)" }}
          />
        </div>}

        {showPopover && (
          <ImagePopover
            onAsk={handleAsk}
            onComment={handleComment}
            onDelete={handleDelete}
            position={popoverPos}
          />
        )}
      </div>
    </NodeViewWrapper>
  );
}
