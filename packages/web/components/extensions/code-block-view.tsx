"use client";

import React, { useCallback } from "react";
import { NodeViewWrapper, NodeViewContent } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";

const LANGUAGES = [
  "bash",
  "typescript",
  "javascript",
  "python",
  "json",
  "html",
  "css",
  "sql",
  "rust",
  "go",
  "java",
  "c",
  "cpp",
  "yaml",
  "markdown",
  "plaintext",
];

export function CodeBlockView({
  node,
  updateAttributes,
  extension,
}: NodeViewProps) {
  const language = node.attrs.language || extension.options.defaultLanguage || "bash";

  const handleCopy = useCallback(() => {
    const text = node.textContent;
    navigator.clipboard.writeText(text);
  }, [node]);

  return (
    <NodeViewWrapper className="code-block-wrapper">
      <div className="code-block-header">
        <select
          contentEditable={false}
          className="code-block-lang-select"
          value={language}
          onChange={(e) => updateAttributes({ language: e.target.value })}
        >
          {LANGUAGES.map((lang) => (
            <option key={lang} value={lang}>
              {lang}
            </option>
          ))}
        </select>
        <button
          contentEditable={false}
          className="code-block-copy-btn"
          onClick={handleCopy}
          type="button"
        >
          Copy
        </button>
      </div>
      <pre>
        {/* @ts-expect-error -- NodeViewContent "as" prop typing is overly strict */}
        <NodeViewContent as="code" />
      </pre>
    </NodeViewWrapper>
  );
}
