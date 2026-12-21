"use client";

import * as React from "react";
import type { SelectionData, DocumentEditorHandle } from "@/components/files/document-editor";

/**
 * Keyboard shortcuts:
 * - Cmd+Enter on selection → open popover input
 * - Cmd+Shift+K in full app → collapse to quick input (Electron only)
 */
export function useKeyboard(
  editorRef: React.RefObject<DocumentEditorHandle | null>,
  selection: SelectionData | null,
  setSelection: (sel: SelectionData | null) => void,
) {
  // Cmd+Enter on text selection → focus popover input
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== "Enter") return;
      if (document.activeElement?.closest("[data-selection-popover]")) return;
      const sel = window.getSelection();
      const editorDom = editorRef.current?.getEditor()?.view?.dom;
      if (!sel || sel.isCollapsed || !editorDom?.contains(sel.anchorNode)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!selection) {
        const editorView = editorRef.current?.getEditor()?.view;
        const range = sel.getRangeAt(0);
        const rects = range.getClientRects();
        const firstRect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
        const text = sel.toString().trim();
        if (!text) return;
        const preRange = document.createRange();
        preRange.setStart(editorDom, 0);
        preRange.setEnd(range.startContainer, range.startOffset);
        const textBefore = preRange.toString();
        let nth = 0;
        let searchIdx = 0;
        while (true) {
          const found = textBefore.indexOf(text, searchIdx);
          if (found === -1) break;
          nth++;
          searchIdx = found + text.length;
        }
        let pmFrom: number | undefined;
        let pmTo: number | undefined;
        if (editorView) {
          pmFrom = editorView.posAtDOM(range.startContainer, range.startOffset);
          pmTo = editorView.posAtDOM(range.endContainer, range.endOffset);
        }
        setSelection({ text, rect: firstRect, nth, pmFrom, pmTo });
      }
      requestAnimationFrame(() => {
        const input = document.querySelector<HTMLTextAreaElement>("[data-selection-popover] textarea");
        input?.focus();
      });
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [selection, editorRef, setSelection]);

  // Cmd+Shift+K → collapse to quick input (Electron only)
  React.useEffect(() => {
    const kd = (window as unknown as Record<string, unknown>).kywooDesktop as
      | Record<string, Record<string, (...args: unknown[]) => void>>
      | undefined;
    if (!kd?.mainWindow?.collapseToQuickInput) return;
    const handleCollapse = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        kd.mainWindow.collapseToQuickInput();
      }
    };
    document.addEventListener("keydown", handleCollapse);
    return () => document.removeEventListener("keydown", handleCollapse);
  }, []);
}
