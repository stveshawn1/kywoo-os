"use client";

import * as React from "react";
import { cn, truncateText } from "@/lib/utils";
import type { Editor } from "@tiptap/react";

type InputMode = "ask" | "comment";

const POPOVER_WIDTH = 340;
const EDGE_PADDING = 8;

interface SelectionPopoverProps {
  /** The stored rect from when selection was detected (stable, not re-read from DOM) */
  anchorRect: DOMRect | null;
  /** The selected text (stored at detection time) */
  selectedText: string;
  editor: Editor | null;
  onAsk: (question: string) => void;
  onComment: (text: string) => void;
  onClose: () => void;
}

function computePosition(anchorRect: DOMRect) {
  let top = anchorRect.top - EDGE_PADDING;
  let left = anchorRect.left + anchorRect.width / 2;

  const editorContainer = document.getElementById("kywoo-editor-scroll");
  if (editorContainer) {
    const bounds = editorContainer.getBoundingClientRect();
    const halfWidth = POPOVER_WIDTH / 2;
    left = Math.max(bounds.left + halfWidth + EDGE_PADDING, left);
    left = Math.min(bounds.right - halfWidth - EDGE_PADDING, left);
    if (top < bounds.top + EDGE_PADDING) {
      top = anchorRect.bottom + EDGE_PADDING;
    }
  }

  return { top, left };
}

export function SelectionPopover({
  anchorRect,
  selectedText,
  editor,
  onAsk,
  onComment,
  onClose,
}: SelectionPopoverProps) {
  const [mode, setMode] = React.useState<InputMode>("ask");
  const [value, setValue] = React.useState("");
  const [pos, setPos] = React.useState<{ top: number; left: number } | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    setValue("");
    setMode("ask");
    if (anchorRect) {
      setPos(computePosition(anchorRect));
    } else {
      setPos(null);
    }
  }, [anchorRect]);

  if (!anchorRect || !pos) return null;

  const { top, left } = pos;

  const handleSubmit = () => {
    const text = value.trim();
    if (mode === "ask") {
      onAsk(text || `解释「${truncateText(selectedText, 40)}」`);
    } else {
      if (!text) return;
      onComment(text);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Stop all key events from bubbling to the Tiptap editor
    e.stopPropagation();
    // Skip during IME composition
    if (e.nativeEvent.isComposing) return;

    if (e.key === "Tab") {
      e.preventDefault();
      setMode((m) => (m === "ask" ? "comment" : "ask"));
    } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSubmit();
    } else if (e.key === "Escape") {
      if (value) {
        setValue("");
      } else {
        onClose();
      }
    }
    // Plain Enter = newline (default textarea behavior)
  };

  const focusInput = () => {
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  // Prevent mousedown from clearing the browser text selection
  const preventSelectionLoss = (e: React.MouseEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON") return;
    e.preventDefault();
  };

  return (
    <div
      data-selection-popover
      className="fixed z-50"
      style={{
        top: `${top}px`,
        left: `${left}px`,
        transform: "translate(-50%, -100%)",
        width: POPOVER_WIDTH,
      }}
      onMouseDown={preventSelectionLoss}
    >
      <div className="popover-solid rounded-[16px] overflow-hidden" style={{ background: "var(--sidebar-bg)", backdropFilter: "blur(40px) saturate(180%)", WebkitBackdropFilter: "blur(40px) saturate(180%)" }}>
        {/* Row 1: Format toolbar */}
        {editor && (
          <div className="flex items-center gap-0.5 px-2 py-1.5 border-b border-[var(--glass-border)]">
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleBold().run(); }}
              active={editor.isActive("bold")}
              title="加粗 (⌘B)"
            >
              <span className="font-bold text-xs">B</span>
            </FmtBtn>
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleItalic().run(); }}
              active={editor.isActive("italic")}
              title="斜体 (⌘I)"
            >
              <span className="italic text-xs">I</span>
            </FmtBtn>
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleStrike().run(); }}
              active={editor.isActive("strike")}
              title="删除线"
            >
              <span className="line-through text-xs">S</span>
            </FmtBtn>
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleCode().run(); }}
              active={editor.isActive("code")}
              title="行内代码 (⌘E)"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 7l-4 5 4 5M16 7l4 5-4 5" />
              </svg>
            </FmtBtn>

            <Sep />

            <FmtBtn
              onClick={() => { editor.chain().focus().toggleHeading({ level: 1 }).run(); }}
              active={editor.isActive("heading", { level: 1 })}
              title="H1"
            >
              <span className="text-[10px] font-bold">H1</span>
            </FmtBtn>
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleHeading({ level: 2 }).run(); }}
              active={editor.isActive("heading", { level: 2 })}
              title="H2"
            >
              <span className="text-[10px] font-bold">H2</span>
            </FmtBtn>
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleHeading({ level: 3 }).run(); }}
              active={editor.isActive("heading", { level: 3 })}
              title="H3"
            >
              <span className="text-[10px] font-bold">H3</span>
            </FmtBtn>

            <Sep />

            <FmtBtn
              onClick={() => { editor.chain().focus().toggleBulletList().run(); }}
              active={editor.isActive("bulletList")}
              title="列表"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" d="M9 6h11M9 12h11M9 18h11" />
                <circle cx="4" cy="6" r="1.5" fill="currentColor" stroke="none" />
                <circle cx="4" cy="12" r="1.5" fill="currentColor" stroke="none" />
                <circle cx="4" cy="18" r="1.5" fill="currentColor" stroke="none" />
              </svg>
            </FmtBtn>
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleBlockquote().run(); }}
              active={editor.isActive("blockquote")}
              title="引用"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M4.583 17.321C3.553 16.227 3 15 3 13.011c0-3.5 2.457-6.637 6.03-8.188l.893 1.378c-3.335 1.804-3.987 4.145-4.247 5.621.537-.278 1.24-.375 1.929-.311C9.591 11.68 11 13.171 11 15a3 3 0 01-3 3c-1.305 0-2.497-.646-3.417-1.679zM15.583 17.321C14.553 16.227 14 15 14 13.011c0-3.5 2.457-6.637 6.03-8.188l.893 1.378c-3.335 1.804-3.987 4.145-4.247 5.621.537-.278 1.24-.375 1.929-.311C20.591 11.68 22 13.171 22 15a3 3 0 01-3 3c-1.305 0-2.497-.646-3.417-1.679z" />
              </svg>
            </FmtBtn>
            <FmtBtn
              onClick={() => { editor.chain().focus().toggleCodeBlock().run(); }}
              active={editor.isActive("codeBlock")}
              title="代码块"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <rect x="3" y="3" width="18" height="18" rx="3" strokeWidth={1.5} />
                <path strokeLinecap="round" d="M8 10l-2 2 2 2M16 10l2 2-2 2M13 8l-2 8" />
              </svg>
            </FmtBtn>
          </div>
        )}

        {/* Row 2: Input + mode toggle */}
        <div className="flex items-center gap-2 px-2 py-1.5">
          <textarea
            ref={inputRef}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              // Auto-resize
              e.target.style.height = "auto";
              e.target.style.height = Math.min(e.target.scrollHeight, 80) + "px";
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              mode === "ask"
                ? `追问：${truncateText(selectedText, 20)}...`
                : "写下你的想法..."
            }
            rows={1}
            className={cn(
              "flex-1 bg-transparent text-[13px] px-2 py-1.5 resize-none",
              "text-kw-primary placeholder:text-kw-tertiary",
              "focus:outline-none"
            )}
          />

          {/* Pill toggle: click active = send, click inactive = switch */}
          <div className="shrink-0 flex rounded-full overflow-hidden" style={{ border: "1px solid var(--glass-border)" }}>
            <button
              type="button"
              onClick={() => {
                if (mode === "ask") { handleSubmit(); }
                else { setMode("ask"); focusInput(); }
              }}
              className={cn(
                "px-3 py-1 text-[11px] font-semibold transition-all duration-150",
                mode === "ask"
                  ? "bg-[var(--amber-500)] text-white"
                  : "text-kw-tertiary hover:text-kw-secondary"
              )}
              title={mode === "ask" ? "发送追问 (⌘⏎)" : "切换到追问"}
            >
              追问
            </button>
            <button
              type="button"
              onClick={() => {
                if (mode === "comment") { if (value.trim()) handleSubmit(); }
                else { setMode("comment"); focusInput(); }
              }}
              className={cn(
                "px-3 py-1 text-[11px] font-semibold transition-all duration-150",
                mode === "comment"
                  ? "bg-blue-500 text-white"
                  : "text-kw-tertiary hover:text-kw-secondary"
              )}
              title={mode === "comment" ? "添加评论 (⌘⏎)" : "切换到评论"}
            >
              评论
            </button>
          </div>
        </div>

        {/* Hint */}
        <div className="px-3 pb-1.5 flex items-center gap-3 text-[10px] text-kw-tertiary">
          <span>⌘⏎ 发送</span>
          <span>Tab 切换</span>
          <span>Esc 关闭</span>
        </div>
      </div>
    </div>
  );
}

// ─── Helper components ──────────────────────────────────────────────

function FmtBtn({
  onClick,
  active,
  title,
  children,
}: {
  onClick: () => void;
  active?: boolean;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        "flex items-center justify-center p-1.5 rounded-[6px] transition-colors duration-100",
        "hover:bg-[var(--glass-bg-hover)]",
        active
          ? "text-[var(--annotation)] bg-[var(--glass-bg-hover)]"
          : "text-kw-secondary"
      )}
    >
      {children}
    </button>
  );
}

function Sep() {
  return <div className="w-px h-4 bg-[var(--glass-border)] mx-0.5" />;
}
