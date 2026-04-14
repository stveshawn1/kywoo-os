"use client";

import * as React from "react";
import { LiquidGlass } from "@creativoma/liquid-glass";

interface SelectionAnnotationProps {
  messageId: string;
  onAnnotate: (question: string, selectedText: string) => void;
  children: React.ReactNode;
}

export function SelectionAnnotation({
  messageId,
  onAnnotate,
  children,
}: SelectionAnnotationProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [selection, setSelection] = React.useState<{
    text: string;
    rect: DOMRect;
  } | null>(null);
  const [inputValue, setInputValue] = React.useState("");

  React.useEffect(() => {
    const handleMouseUp = () => {
      requestAnimationFrame(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) return;

        const range = sel.getRangeAt(0);
        const text = sel.toString().trim();

        if (
          !text ||
          !containerRef.current?.contains(range.commonAncestorContainer)
        ) {
          return;
        }

        const rect = range.getBoundingClientRect();
        setSelection({ text, rect });
        setInputValue("");
        setTimeout(() => inputRef.current?.focus(), 50);
      });
    };

    const handleMouseDown = (e: MouseEvent) => {
      const toolbar = document.getElementById(
        `annotation-toolbar-${messageId}`
      );
      if (toolbar && !toolbar.contains(e.target as Node)) {
        setSelection(null);
        setInputValue("");
      }
    };

    document.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("mousedown", handleMouseDown);

    return () => {
      document.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [messageId]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && selection) {
        setSelection(null);
        setInputValue("");
        window.getSelection()?.removeAllRanges();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [selection]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim() || !selection) return;

    onAnnotate(inputValue.trim(), selection.text);
    setSelection(null);
    setInputValue("");
    window.getSelection()?.removeAllRanges();
  };

  const toolbarStyle = React.useMemo(() => {
    if (!selection) return {};
    const { rect } = selection;
    return {
      position: "fixed" as const,
      top: rect.bottom + 8,
      left: Math.max(16, Math.min(rect.left + rect.width / 2 - 180, window.innerWidth - 376)),
      zIndex: 60,
    };
  }, [selection]);

  return (
    <div ref={containerRef} className="relative">
      {children}

      {selection && (
        <div
          id={`annotation-toolbar-${messageId}`}
          style={toolbarStyle}
          className="animate-fade-in-up"
        >
          <LiquidGlass
            backdropBlur={20}
            displacementScale={10}
            tintColor="var(--glass-bg)"
            className="p-3 w-[360px] rounded-[16px]"
            style={{
              boxShadow: "0 8px 32px var(--glass-shadow-lg), 0 2px 8px var(--glass-shadow)",
            }}
          >
            <div
              className="typo-small mb-2 line-clamp-2"
              style={{ color: "var(--annotation)" }}
            >
              &ldquo;{selection.text.length > 80
                ? selection.text.slice(0, 80) + "..."
                : selection.text}&rdquo;
            </div>

            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder="Ask about this..."
                className="flex-1 liquid-glass-input px-3 py-2 typo-small"
              />
              <button
                type="submit"
                disabled={!inputValue.trim()}
                className="btn-glass px-3 py-2 rounded-full typo-small cursor-pointer disabled:opacity-30"
              >
                Ask
              </button>
            </form>
          </LiquidGlass>
        </div>
      )}
    </div>
  );
}
