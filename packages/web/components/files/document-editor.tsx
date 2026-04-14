"use client";

import * as React from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { CodeBlockView } from "@/components/extensions/code-block-view";
import { ResizableImageView } from "./resizable-image";
import { EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { cn } from "@/lib/utils";
import { uploadAsset } from "@/lib/api";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || (typeof window !== "undefined" && !window.location.origin.includes("localhost:3000") ? window.location.origin : "http://localhost:3001");

// ─── Types ───────────────────────────────────────────────────────────

export interface SelectionData {
  text: string;
  rect: DOMRect;
  nth: number;
  /** ProseMirror from/to for precise decoration positioning */
  pmFrom?: number;
  pmTo?: number;
}

export interface DocumentEditorHandle {
  scrollToBottom: () => void;
  getEditor: () => Editor | null;
}

export interface Annotation {
  id: string;
  text: string;
  status: "pending" | "streaming" | "completed" | "error";
  kind?: "follow_up" | "comment" | "ai_action";
  commentText?: string;
  targetFilename?: string;
  nth?: number;
}

function formatRelativeTime(iso: string | undefined): string {
  if (!iso) return "";
  const diff = Date.now() - new Date(iso).getTime();
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return `${d}d ago`;
}

interface DocumentEditorProps {
  title: string;
  content: string;
  /** Current document filename — needed for image uploads */
  currentFilename?: string;
  isStreaming?: boolean;
  isSaving?: boolean;
  updatedAt?: string;
  agentEvents?: Array<{ type: string; message?: string; text?: string; timestamp: number }>;
  onCancelAgent?: () => void;
  annotations?: Annotation[];
  /** ProseMirror range to visually highlight (persists even when input is focused) */
  activeSelection?: { from: number; to: number } | null;
  onContentChange: (content: string) => void;
  onTitleChange: (title: string) => void;
  onSelectionChange?: (selection: SelectionData | null) => void;
  onAnnotationClick?: (annotation: Annotation) => void;
  onNavigate?: (filename: string) => void;
  onEditorReady?: (editor: Editor | null) => void;
}

// ─── Annotation Decoration Plugin ────────────────────────────────────

const annotationPluginKey = new PluginKey("kywooAnnotations");

function findTextPositions(
  doc: Editor["state"]["doc"],
  searchText: string,
  nth: number
): { from: number; to: number } | null {
  let count = 0;
  let result: { from: number; to: number } | null = null;

  doc.descendants((node, pos) => {
    if (result) return false;
    if (!node.isText) return;
    const text = node.text || "";
    let idx = 0;
    while (idx < text.length) {
      const found = text.indexOf(searchText, idx);
      if (found === -1) break;
      if (count === nth) {
        result = { from: pos + found, to: pos + found + searchText.length };
        return false;
      }
      count++;
      idx = found + searchText.length;
    }
  });

  return result;
}


function buildDecorations(
  doc: Editor["state"]["doc"],
  annotations: Annotation[],
  activeSelection?: { from: number; to: number } | null
): DecorationSet {
  const decorations: Decoration[] = [];

  // Active selection highlight (persists when popover input is focused)
  if (activeSelection && activeSelection.from < activeSelection.to) {
    const docSize = doc.content.size;
    const from = Math.max(0, Math.min(activeSelection.from, docSize));
    const to = Math.max(0, Math.min(activeSelection.to, docSize));
    if (from < to) {
      decorations.push(
        Decoration.inline(from, to, { class: "kywoo-selection-highlight" })
      );
    }
  }

  // Build concatenated text with position mapping (handles cross-node text)
  const segments: { text: string; pmPos: number }[] = [];
  let fullText = "";
  doc.descendants((node, pos) => {
    if (node.isText) {
      segments.push({ text: node.text || "", pmPos: pos });
      fullText += node.text || "";
    } else if (node.isBlock && fullText.length > 0 && !fullText.endsWith("\n")) {
      segments.push({ text: "\n", pmPos: -1 });
      fullText += "\n";
    }
  });

  // Map offset in fullText to ProseMirror position
  function mapToPmPos(offset: number): number {
    let cursor = 0;
    for (const seg of segments) {
      if (seg.pmPos === -1) { cursor += seg.text.length; continue; }
      const end = cursor + seg.text.length;
      if (offset >= cursor && offset <= end) {
        return seg.pmPos + (offset - cursor);
      }
      cursor = end;
    }
    return 0;
  }

  for (const ann of annotations) {
    if (!ann.text) continue;

    // Normalize the search text (replace newlines with \n to match fullText)
    const searchText = ann.text.replace(/\r\n/g, "\n");
    let count = 0;
    const targetNth = ann.nth ?? 0;
    let searchIdx = 0;

    while (searchIdx < fullText.length) {
      const found = fullText.indexOf(searchText, searchIdx);
      if (found === -1) break;

      if (count === targetNth) {
        const from = mapToPmPos(found);
        const to = mapToPmPos(found + searchText.length);

          const isComment = ann.kind === "comment";
          const isCompleted = ann.status === "completed";
          const isActive =
            ann.status === "pending" || ann.status === "streaming";

          decorations.push(
            Decoration.inline(
              from,
              to,
              {
                class: cn(
                  "kywoo-annotation",
                  isComment && "kywoo-annotation-comment",
                  !isComment && isCompleted && "kywoo-annotation-completed",
                  !isComment && isActive && "kywoo-annotation-active",
                  ann.status === "error" && "kywoo-annotation-error"
                ),
                "data-annotation-id": ann.id,
                "data-annotation-kind": ann.kind || "follow_up",
                ...(isComment && ann.commentText
                  ? { "data-comment-text": ann.commentText }
                  : {}),
              },
              { annotation: ann }
            )
          );

          // Add clickable arrow widget for completed follow-ups
          if (!isComment && isCompleted) {
            decorations.push(
              Decoration.widget(to, () => {
                const span = document.createElement("span");
                span.className = "kywoo-annotation-arrow";
                span.textContent = " \u2197";
                span.dataset.annotationId = ann.id;
                span.dataset.annotationKind = "follow_up";
                return span;
              }, { side: 1 })
            );
          }
          break;
        }
        count++;
        searchIdx = found + searchText.length;
      }
    }

  // Add visual highlight for the active selection (fakes selection when input is focused)
  return DecorationSet.create(doc, decorations);
}

// ─── Markdown ↔ HTML helpers ─────────────────────────────────────────

function markdownToHtml(markdown: string): string {
  if (!markdown) return "";
  // Simple but sufficient markdown→HTML conversion
  let html = markdown;

  // Code blocks (must be first to avoid processing inside them)
  html = html.replace(/```(\w*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const cls = lang ? ` class="language-${lang}"` : "";
    return `<pre><code${cls}>${escapeHtml(code.trimEnd())}</code></pre>`;
  });

  // Split into blocks, process each
  const blocks = html.split(/\n\n+/);
  const processed = blocks.map((block) => {
    // Already processed code blocks
    if (block.startsWith("<pre>")) return block;

    // Headings
    const headingMatch = block.match(/^(#{1,6})\s+(.+)$/m);
    if (headingMatch) {
      const level = headingMatch[1].length;
      return `<h${level}>${inlineMarkdown(headingMatch[2])}</h${level}>`;
    }

    // Blockquote
    if (block.startsWith("> ")) {
      const text = block
        .split("\n")
        .map((l) => l.replace(/^>\s?/, ""))
        .join("<br>");
      return `<blockquote><p>${inlineMarkdown(text)}</p></blockquote>`;
    }

    // Unordered list
    if (/^[-*+]\s/.test(block)) {
      const items = block
        .split("\n")
        .filter((l) => /^[-*+]\s/.test(l))
        .map((l) => `<li>${inlineMarkdown(l.replace(/^[-*+]\s+/, ""))}</li>`);
      return `<ul>${items.join("")}</ul>`;
    }

    // Ordered list
    if (/^\d+\.\s/.test(block)) {
      const items = block
        .split("\n")
        .filter((l) => /^\d+\.\s/.test(l))
        .map((l) =>
          `<li>${inlineMarkdown(l.replace(/^\d+\.\s+/, ""))}</li>`
        );
      return `<ol>${items.join("")}</ol>`;
    }

    // HR
    if (/^[-*_]{3,}$/.test(block.trim())) {
      return "<hr>";
    }

    // Table
    if (block.includes("|") && block.includes("---")) {
      return parseTable(block);
    }

    // Standalone image (block-level)
    const imgMatch = block.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      return `<img src="${imgMatch[2]}" alt="${imgMatch[1]}" />`;
    }

    // Paragraph
    return `<p>${inlineMarkdown(block.replace(/\n/g, "<br>"))}</p>`;
  });

  return processed.join("");
}

function parseTable(block: string): string {
  const rows = block
    .split("\n")
    .filter((r) => r.trim())
    .filter((r) => !/^\|?\s*[-:]+[-|\s:]*$/.test(r));
  if (rows.length === 0) return `<p>${block}</p>`;

  const headerCells = rows[0]
    .split("|")
    .map((c) => c.trim())
    .filter(Boolean);
  const headerRow = `<tr>${headerCells.map((c) => `<th>${inlineMarkdown(c)}</th>`).join("")}</tr>`;

  const bodyRows = rows.slice(1).map((row) => {
    const cells = row
      .split("|")
      .map((c) => c.trim())
      .filter(Boolean);
    return `<tr>${cells.map((c) => `<td>${inlineMarkdown(c)}</td>`).join("")}</tr>`;
  });

  return `<table>${headerRow}${bodyRows.join("")}</table>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function inlineMarkdown(text: string): string {
  let result = text;
  // Inline code
  result = result.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold
  result = result.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  // Italic
  result = result.replace(/\*(.+?)\*/g, "<em>$1</em>");
  // Images (must come before links: ![alt](src) vs [text](href))
  result = result.replace(
    /!\[([^\]]*)\]\(([^)]+)\)/g,
    '<img src="$2" alt="$1" />'
  );
  // Links
  result = result.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="$2">$1</a>'
  );
  return result;
}

function htmlToMarkdown(html: string): string {
  const div = document.createElement("div");
  div.innerHTML = html;
  return nodeToMarkdown(div).trim();
}

function nodeToMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent || "";
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return "";

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  const children = Array.from(el.childNodes)
    .map((c) => nodeToMarkdown(c))
    .join("");

  switch (tag) {
    case "h1":
      return `# ${children}\n\n`;
    case "h2":
      return `## ${children}\n\n`;
    case "h3":
      return `### ${children}\n\n`;
    case "h4":
      return `#### ${children}\n\n`;
    case "h5":
      return `##### ${children}\n\n`;
    case "h6":
      return `###### ${children}\n\n`;
    case "p":
      return `${children}\n\n`;
    case "br":
      return "\n";
    case "strong":
    case "b":
      return `**${children}**`;
    case "em":
    case "i":
      return `*${children}*`;
    case "code":
      if (el.parentElement?.tagName.toLowerCase() === "pre") return children;
      return `\`${children}\``;
    case "pre": {
      const codeEl = el.querySelector("code");
      const codeText = codeEl ? codeEl.textContent || "" : children;
      const lang =
        codeEl?.className?.match(/language-(\w+)/)?.[1] ||
        (codeEl as HTMLElement)?.dataset?.language ||
        "";
      return `\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`;
    }
    case "blockquote":
      return (
        children
          .trim()
          .split("\n")
          .map((l) => `> ${l}`)
          .join("\n") + "\n\n"
      );
    case "ul":
      return (
        Array.from(el.children)
          .map((li) => `- ${nodeToMarkdown(li).trim()}`)
          .join("\n") + "\n\n"
      );
    case "ol":
      return (
        Array.from(el.children)
          .map((li, i) => `${i + 1}. ${nodeToMarkdown(li).trim()}`)
          .join("\n") + "\n\n"
      );
    case "li":
      return children;
    case "img": {
      const src = el.getAttribute("src") || "";
      const alt = el.getAttribute("alt") || "image";
      return `![${alt}](${src})\n\n`;
    }
    case "a": {
      const href = el.getAttribute("href") || "";
      return `[${children}](${href})`;
    }
    case "hr":
      return "---\n\n";
    case "table": {
      const allRows = Array.from(el.querySelectorAll("tr"));
      let md = "";
      for (let ri = 0; ri < allRows.length; ri++) {
        const row = allRows[ri];
        const isHeader = row.querySelector("th") !== null;
        const cells = Array.from(row.querySelectorAll("th,td")).map(
          (c) => nodeToMarkdown(c).trim()
        );
        md += `| ${cells.join(" | ")} |\n`;
        if (isHeader) {
          md += `| ${cells.map(() => "---").join(" | ")} |\n`;
        }
      }
      return md + "\n";
    }
    case "thead":
    case "tbody":
    case "tr":
    case "th":
    case "td":
      return children;
    case "div":
      return children;
    default:
      return children;
  }
}

// ─── Editor Component ────────────────────────────────────────────────

export const DocumentEditor = React.forwardRef<
  DocumentEditorHandle,
  DocumentEditorProps
>(function DocumentEditor(
  {
    title,
    content,
    currentFilename,
    isStreaming = false,
    isSaving = false,
    updatedAt,
    agentEvents = [],
    onCancelAgent,
    annotations = [],
    activeSelection,
    onContentChange,
    onTitleChange,
    onSelectionChange,
    onAnnotationClick,
    onEditorReady,
  },
  ref
) {
  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  const contentEndRef = React.useRef<HTMLDivElement>(null);
  const isNearBottomRef = React.useRef(true);
  const suppressUpdateRef = React.useRef(false);
  const lastContentRef = React.useRef(content);
  const currentFilenameRef = React.useRef(currentFilename);
  currentFilenameRef.current = currentFilename;

  // Upload an image file and insert it into the editor
  const handleImageFile = React.useCallback((file: File, pos: number, view: import("@tiptap/pm/view").EditorView) => {
    const fname = currentFilenameRef.current;
    if (!fname) return;

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = reader.result as string;
      // Extract base64 and media type from data URL
      const match = dataUrl.match(/^data:(image\/\w+);base64,(.+)$/);
      if (!match) return;
      const [, mediaType, base64Data] = match;

      try {
        const result = await uploadAsset(fname, base64Data, mediaType);
        const imageUrl = `${API_BASE_URL}${result.url}`;
        const node = view.state.schema.nodes.image.create({ src: imageUrl, alt: "image" });
        const tr = view.state.tr.insert(pos, node);
        view.dispatch(tr);
      } catch (err) {
        console.error("[editor] Failed to upload image:", err);
      }
    };
    reader.readAsDataURL(file);
  }, []);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false, // Replaced by CodeBlockLowlight below
        // Disable built-in link to avoid conflict with our custom one
      }),
      CodeBlockLowlight.extend({
        addNodeView() {
          return ReactNodeViewRenderer(CodeBlockView);
        },
      }).configure({
        lowlight: createLowlight(common),
        defaultLanguage: "bash",
      }),
      Placeholder.configure({
        placeholder: "双击开始编辑，或在下方输入问题让 AI 帮你写...",
      }),
      Link.extend({ name: "kywooLink" }).configure({
        openOnClick: false,
        HTMLAttributes: { class: "text-[var(--annotation)] underline" },
      }),
      Image.extend({
        addAttributes() {
          return {
            ...this.parent?.(),
            width: { default: null, parseHTML: el => el.getAttribute("width") ? parseInt(el.getAttribute("width")!) : null, renderHTML: attrs => attrs.width ? { width: attrs.width } : {} },
          };
        },
        addNodeView() {
          return ReactNodeViewRenderer(ResizableImageView);
        },
      }).configure({
        inline: false,
        allowBase64: true,
      }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: markdownToHtml(content),
    immediatelyRender: false,
    editable: !isStreaming,
    editorProps: {
      attributes: {
        class: cn(
          "px-8 pt-4 pb-48 prose prose-base max-w-[760px] mx-auto min-h-[200px]",
          "prose-headings:tracking-tight prose-p:leading-[1.65] prose-li:leading-[1.5] prose-li:my-0.5",
          "focus:outline-none"
        ),
      },
      handleDrop(view, event, _slice, moved) {
        if (moved || !event.dataTransfer?.files.length) return false;
        const images = Array.from(event.dataTransfer.files).filter(f => f.type.startsWith("image/"));
        if (images.length === 0) return false;
        event.preventDefault();
        for (const file of images) {
          handleImageFile(file, view.state.tr.selection.from, view);
        }
        return true;
      },
      handlePaste(view, event) {
        const items = event.clipboardData?.items;
        if (!items) return false;
        const images: File[] = [];
        for (const item of Array.from(items)) {
          if (item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) images.push(file);
          }
        }
        if (images.length === 0) return false;
        event.preventDefault();
        for (const file of images) {
          handleImageFile(file, view.state.tr.selection.from, view);
        }
        return true;
      },
    },
    onUpdate({ editor }) {
      // Suppress during programmatic setContent AND during streaming
      // During streaming, content is managed by appendFileContent, not the editor
      if (suppressUpdateRef.current || isStreaming) return;
      const html = editor.getHTML();
      const md = htmlToMarkdown(html);
      lastContentRef.current = md;
      onContentChange(md);
    },
  });

  // Notify parent when editor is ready
  React.useEffect(() => {
    onEditorReady?.(editor ?? null);
  }, [editor, onEditorReady]);

  // Register annotation decorations
  const annotationsRef = React.useRef(annotations);
  annotationsRef.current = annotations;
  const activeSelectionRef = React.useRef(activeSelection);
  activeSelectionRef.current = activeSelection;
  const onAnnotationClickRef = React.useRef(onAnnotationClick);
  onAnnotationClickRef.current = onAnnotationClick;
  const pluginRef = React.useRef<Plugin | null>(null);

  // Create plugin once
  React.useEffect(() => {
    if (!editor) return;

    const plugin = new Plugin({
      key: annotationPluginKey,
      state: {
        init(_, { doc }) {
          return buildDecorations(doc, annotationsRef.current, activeSelectionRef.current);
        },
        apply(tr, oldDecorations) {
          if (tr.docChanged || tr.getMeta(annotationPluginKey)) {
            return buildDecorations(tr.doc, annotationsRef.current, activeSelectionRef.current);
          }
          return oldDecorations.map(tr.mapping, tr.doc);
        },
      },
      props: {
        decorations(state) {
          return this.getState(state) as DecorationSet;
        },
      },
    });

    const currentPlugins = editor.state.plugins.filter((p) => p !== pluginRef.current);
    pluginRef.current = plugin;
    editor.view.updateState(editor.state.reconfigure({ plugins: [...currentPlugins, plugin] }));
  }, [editor]);

  // When annotations or active selection change, trigger rebuild
  React.useEffect(() => {
    if (!editor || !pluginRef.current) return;
    editor.view.dispatch(editor.view.state.tr.setMeta(annotationPluginKey, true));
  }, [editor, annotations, activeSelection]);

  // Sync external content changes (e.g. AI streaming, file switching)
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (content === lastContentRef.current) return;

    lastContentRef.current = content;
    // Suppress onUpdate IMMEDIATELY — prevents cross-file contamination
    // during the gap between currentFilename change and setContent execution.
    // Without this, onUpdate can fire with the OLD editor content and write it
    // to the NEW currentFilename, corrupting other documents.
    suppressUpdateRef.current = true;

    // Defer setContent to avoid flushSync warning (Tiptap + React 19)
    queueMicrotask(() => {
      if (editor.isDestroyed) {
        suppressUpdateRef.current = false;
        return;
      }

      const { from, to } = editor.state.selection;

      // Set content without triggering onUpdate (avoids saving back to server
      // and updating the document's modified time when just opening a file).
      editor.commands.setContent(markdownToHtml(content), { emitUpdate: false });

      // Create a completely fresh EditorState with the same doc and plugins.
      // EditorState.create() initializes all plugin states from scratch,
      // which clears the history plugin's undo/redo stacks.
      // Without this, Cmd+Z would jump between previously opened documents.
      const freshState = EditorState.create({
        doc: editor.state.doc,
        plugins: editor.state.plugins,
      });
      editor.view.updateState(freshState);

      // Restore cursor position if possible
      try {
        const docLength = editor.state.doc.content.size;
        const safeFrom = Math.min(from, docLength - 1);
        const safeTo = Math.min(to, docLength - 1);
        if (safeFrom > 0) {
          editor.commands.setTextSelection({ from: safeFrom, to: safeTo });
        }
      } catch {
        // ignore
      }

      // Keep suppress on until after any pending transactions settle
      requestAnimationFrame(() => {
        suppressUpdateRef.current = false;
        // Restore scroll position after content loads
        try {
          const raw = localStorage.getItem("kywoo_ui_state");
          const state = raw ? JSON.parse(raw) : {};
          if (state.scrollTop && scrollContainerRef.current) {
            scrollContainerRef.current.scrollTop = state.scrollTop;
          }
        } catch {}
      });
    });
  }, [content, editor]);

  // Toggle editable based on streaming
  React.useEffect(() => {
    if (!editor) return;
    editor.setEditable(!isStreaming);
  }, [editor, isStreaming]);

  // Auto-scroll during streaming
  React.useEffect(() => {
    if (isStreaming && isNearBottomRef.current && contentEndRef.current) {
      contentEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [content, isStreaming]);

  // Selection detection
  React.useEffect(() => {
    if (!editor || !onSelectionChange) return;

    const editorDom = editor.view.dom;

    const detectSelection = (e: MouseEvent) => {
      // Skip if mouseup landed inside the selection popover
      if ((e.target as HTMLElement)?.closest?.("[data-selection-popover]")) return;
      requestAnimationFrame(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        const text = sel.toString().trim();

        if (!text || !editorDom.contains(range.commonAncestorContainer)) return;

        // Count occurrences before selection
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

        // Get ProseMirror positions from the DOM selection
        let pmFrom: number | undefined;
        let pmTo: number | undefined;
        try {
          pmFrom = editor.view.posAtDOM(range.startContainer, range.startOffset);
          pmTo = editor.view.posAtDOM(range.endContainer, range.endOffset);
        } catch {
          // posAtDOM can fail for nodes outside the editor
        }
        // Use first line rect for multi-line selections
        const rects = range.getClientRects();
        const firstRect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();

        onSelectionChange({
          text,
          rect: firstRect,
          nth,
          pmFrom,
          pmTo,
        });
      });
    };

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest?.("[data-selection-popover]")) return;
      if (editorDom.contains(target)) {
        onSelectionChange(null);
      }
    };

    // Any keydown in the editor (not popover) collapses selection → dismiss toolbar
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in the popover input
      if ((e.target as HTMLElement).closest?.("[data-selection-popover]")) return;
      // Ignore modifier-only keys (Shift, Cmd, Ctrl, Alt)
      if (["Shift", "Meta", "Control", "Alt"].includes(e.key)) return;
      // Ignore Shift+Arrow (extending selection)
      if (e.shiftKey && e.key.startsWith("Arrow")) return;
      onSelectionChange(null);
    };

    document.addEventListener("mouseup", detectSelection);
    document.addEventListener("mousedown", handleMouseDown);
    editorDom.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mouseup", detectSelection);
      document.removeEventListener("mousedown", handleMouseDown);
      editorDom.removeEventListener("keydown", handleKeyDown);
    };
  }, [editor, onSelectionChange]);

  // Click handler for annotation decorations (DOM-level, more reliable than ProseMirror plugin)
  React.useEffect(() => {
    if (!editor || !onAnnotationClick) return;

    const handleClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement;

      // Arrow icon click → navigate to linked doc
      if (el.classList.contains("kywoo-annotation-arrow")) {
        const annId = el.dataset.annotationId;
        if (!annId) return;
        const ann = annotations.find((a) => a.id === annId);
        if (ann) { e.preventDefault(); e.stopPropagation(); onAnnotationClick(ann); }
        return;
      }

      // Comment text click → show tooltip
      const target = el.closest?.(".kywoo-annotation-comment");
      if (target) {
        const annId = target.getAttribute("data-annotation-id");
        if (!annId) return;
        const ann = annotations.find((a) => a.id === annId);
        if (ann) { e.preventDefault(); e.stopPropagation(); onAnnotationClick(ann); }
        return;
      }

      // Clicking follow-up text (not arrow) does nothing — don't navigate
    };

    const dom = editor.view.dom;
    dom.addEventListener("click", handleClick);
    return () => dom.removeEventListener("click", handleClick);
  }, [editor, annotations, onAnnotationClick]);

  const scrollSaveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const checkIfNearBottom = React.useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    isNearBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 100;
    // Debounce persist scroll position
    if (scrollSaveTimer.current) clearTimeout(scrollSaveTimer.current);
    scrollSaveTimer.current = setTimeout(() => {
      try {
        const raw = localStorage.getItem("kywoo_ui_state");
        const state = raw ? JSON.parse(raw) : {};
        state.scrollTop = el.scrollTop;
        localStorage.setItem("kywoo_ui_state", JSON.stringify(state));
      } catch {}
    }, 300);
  }, []);

  React.useImperativeHandle(ref, () => ({
    scrollToBottom: () => {
      contentEndRef.current?.scrollIntoView({ behavior: "smooth" });
    },
    getEditor: () => editor,
  }));

  // ─── Relative time ticker ──────────────────────────────────────────
  const [, setTick] = React.useState(0);
  React.useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  // ─── Table of Contents ─────────────────────────────────────────────
  const [tocOpen, setTocOpen] = React.useState(true);
  const [headings, setHeadings] = React.useState<{ level: number; text: string; id: string; pos: number }[]>([]);

  // Extract headings from editor content
  React.useEffect(() => {
    if (!editor) return;
    const extract = () => {
      const items: { level: number; text: string; id: string; pos: number }[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading") {
          const text = node.textContent;
          if (text.trim()) {
            items.push({
              level: node.attrs.level as number,
              text,
              id: `toc-${pos}`,
              pos,
            });
          }
        }
      });
      setHeadings(items);
    };
    // Delay extraction slightly to let setContent complete on file switch
    const timer = setTimeout(extract, 50);
    editor.on("update", extract);
    return () => { clearTimeout(timer); editor.off("update", extract); };
  }, [editor, content]);

  const scrollToHeading = React.useCallback((pos: number) => {
    if (!editor) return;
    editor.commands.setTextSelection(pos);
    editor.commands.scrollIntoView();
    // Also scroll the container
    requestAnimationFrame(() => {
      const dom = editor.view.domAtPos(pos);
      const el = dom.node instanceof HTMLElement ? dom.node : dom.node.parentElement;
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }, [editor]);

  return (
    <div className="h-full flex" style={{ minHeight: 0 }}>
      {/* TOC sidebar — Feishu-style left panel */}
      {headings.length > 0 && (
        <div
          className="h-full shrink-0 flex flex-col transition-all duration-200"
          style={{ width: tocOpen ? "200px" : "0px", overflow: "hidden" }}
        >
          <div className="h-full w-[200px] flex flex-col pt-4 pb-4">
            {/* Collapse button */}
            <button
              onClick={() => setTocOpen(false)}
              className="w-6 h-6 ml-2 mb-2 rounded flex items-center justify-center transition-colors hover:bg-black/5"
              style={{ color: "var(--text-muted)" }}
              title="收起目录"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 19l-7-7 7-7" />
              </svg>
            </button>
            {/* Heading list */}
            <div className="flex-1 overflow-y-auto scrollbar-thin px-2">
              {headings.map((h) => (
                <button
                  key={h.id}
                  onClick={() => scrollToHeading(h.pos)}
                  className="w-full text-left py-1 rounded transition-colors hover:bg-black/5 truncate"
                  style={{
                    paddingLeft: `${4 + (h.level - 1) * 12}px`,
                    paddingRight: "4px",
                    fontSize: h.level === 1 ? "13px" : "12px",
                    color: h.level <= 2 ? "var(--text-heading)" : "var(--text-body)",
                    fontWeight: h.level <= 2 ? 600 : 400,
                  }}
                >
                  {h.text}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Main editor column */}
      <div className="flex-1 flex flex-col min-w-0 relative" style={{ minHeight: 0 }}>
        {/* TOC expand button — only when collapsed and has headings */}
        {headings.length > 0 && !tocOpen && (
          <button
            onClick={() => setTocOpen(true)}
            className="absolute top-4 left-2 z-30 w-6 h-6 rounded flex items-center justify-center transition-all hover:bg-black/5"
            style={{ color: "var(--text-muted)" }}
            title="展开目录"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 5l7 7-7 7" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 5l7 7-7 7" />
            </svg>
          </button>
        )}

        {/* Editor scroll area */}
        <div
          ref={scrollContainerRef}
          id="kywoo-editor-scroll"
          className="flex-1 overflow-y-auto scrollbar-thin scroll-smooth"
          style={{ minHeight: 0 }}
          onScroll={checkIfNearBottom}
        >
        {/* Document header inside scroll */}
        <div className="max-w-[760px] mx-auto px-8 pt-12 pb-4 animate-fade-in">
          <div className="mb-4">
            {isStreaming ? (
              <div className="rounded-xl p-3 agent-breathing-panel" style={{ background: "var(--glass-bg)", border: "1px solid var(--amber-500)", borderColor: "rgba(217,119,6,0.3)" }}>
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="inline-block w-2 h-2 rounded-full agent-breathing" style={{ background: "var(--amber-500)" }} />
                  <span className="text-xs font-semibold" style={{ color: "var(--amber-500)" }}>Agent Processing</span>
                  {onCancelAgent && (
                    <button
                      onClick={onCancelAgent}
                      className="ml-auto text-[10px] px-2 py-0.5 rounded-md transition-colors hover:opacity-80"
                      style={{ background: "rgba(239,68,68,0.1)", color: "#ef4444", border: "1px solid rgba(239,68,68,0.2)" }}
                    >
                      Cancel
                    </button>
                  )}
                </div>
                {agentEvents.length > 0 && (
                  <div className="space-y-0.5">
                    {agentEvents.map((ev, i) => (
                      <div key={i} className="text-[11px] truncate" style={{ color: "var(--text-muted)", opacity: 0.5 + (i / agentEvents.length) * 0.5 }}>
                        {ev.message || (ev.text ? ev.text.slice(0, 60) + "..." : ev.type)}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-medium" style={{ color: "var(--text-muted)" }}>
                  {isSaving ? "保存中..." : "已保存"}
                </span>
                {!isSaving && updatedAt && (
                  <span className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                    {formatRelativeTime(updatedAt)}
                  </span>
                )}
              </div>
            )}
          </div>
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            className="w-full bg-transparent focus:outline-none tracking-tight"
            placeholder="Untitled"
            style={{ fontFamily: "var(--font-body)", fontSize: "36px", fontWeight: 700, lineHeight: 1.2, color: "var(--text-heading)" }}
          />
        </div>

        <EditorContent editor={editor} />
        <div ref={contentEndRef} />
      </div>
      </div>
    </div>
  );
});
