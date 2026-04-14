"use client";

import * as React from "react";
import type { Editor } from "@tiptap/react";

interface TableMenuProps {
  editor: Editor;
  position: { x: number; y: number };
  onClose: () => void;
}

const ACTIONS = [
  { label: "上方插入行", action: (e: Editor) => e.chain().focus().addRowBefore().run() },
  { label: "下方插入行", action: (e: Editor) => e.chain().focus().addRowAfter().run() },
  { label: "左侧插入列", action: (e: Editor) => e.chain().focus().addColumnBefore().run() },
  { label: "右侧插入列", action: (e: Editor) => e.chain().focus().addColumnAfter().run() },
  { type: "divider" as const },
  { label: "删除当前行", action: (e: Editor) => e.chain().focus().deleteRow().run(), danger: true },
  { label: "删除当前列", action: (e: Editor) => e.chain().focus().deleteColumn().run(), danger: true },
  { type: "divider" as const },
  { label: "删除整个表格", action: (e: Editor) => e.chain().focus().deleteTable().run(), danger: true },
] as const;

export function TableContextMenu({ editor, position, onClose }: TableMenuProps) {
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      className="fixed z-[100] py-1 rounded-lg animate-fade-in min-w-[140px]"
      style={{
        top: position.y,
        left: position.x,
        background: "var(--popover-bg, rgba(255,255,255,0.97))",
        border: "1px solid var(--glass-border)",
        boxShadow: "0 4px 16px rgba(0,0,0,0.12)",
        backdropFilter: "blur(12px)",
      }}
    >
      {ACTIONS.map((item, i) =>
        "type" in item && item.type === "divider" ? (
          <div key={i} className="my-1" style={{ borderTop: "1px solid var(--glass-border)" }} />
        ) : (
          <button
            key={i}
            className="w-full text-left px-3 py-1.5 text-[12px] transition-colors hover:bg-black/5"
            style={{ color: "danger" in item && item.danger ? "#ef4444" : "var(--text-body)" }}
            onClick={() => {
              if ("action" in item) item.action(editor);
              onClose();
            }}
          >
            {"label" in item ? item.label : ""}
          </button>
        )
      )}
    </div>
  );
}
