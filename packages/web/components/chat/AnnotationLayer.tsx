"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface Annotation {
  sentenceIndex: number;
  question: string;
}

interface AnnotationLayerProps {
  content: string;
  annotations: Annotation[];
  onAnnotate: (sentenceIndex: number, question: string, sourceText: string) => void;
  className?: string;
}

/**
 * Splits markdown content into sentences/paragraphs and makes each clickable
 * for annotation. Handles the annotation gesture:
 * - Click a sentence -> highlight it -> show inline input -> type question -> Enter
 */
export function AnnotationLayer({
  content,
  annotations,
  onAnnotate,
  className,
}: AnnotationLayerProps) {
  const [activeSentenceIndex, setActiveSentenceIndex] = React.useState<number | null>(null);
  const [inputValue, setInputValue] = React.useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Split content into sentences. We split on sentence-ending punctuation
  // followed by whitespace, or on double newlines (paragraphs).
  const sentences = React.useMemo(() => {
    if (!content) return [];
    // Split on sentence boundaries: period/exclamation/question followed by space,
    // or Chinese sentence-ending punctuation, or double newlines.
    const parts = content.split(/(?<=[.!?。！？\n])\s+/);
    return parts.filter((s) => s.trim().length > 0);
  }, [content]);

  const annotatedIndices = React.useMemo(() => {
    return new Set(annotations.map((a) => a.sentenceIndex));
  }, [annotations]);

  const handleSentenceClick = (index: number) => {
    if (activeSentenceIndex === index) {
      // Toggle off
      setActiveSentenceIndex(null);
      setInputValue("");
    } else {
      setActiveSentenceIndex(index);
      setInputValue("");
      // Focus input after render
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim() || activeSentenceIndex === null) return;

    const sourceText = sentences[activeSentenceIndex];
    onAnnotate(activeSentenceIndex, inputValue.trim(), sourceText);
    setActiveSentenceIndex(null);
    setInputValue("");
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      setActiveSentenceIndex(null);
      setInputValue("");
    }
  };

  if (sentences.length === 0) return null;

  return (
    <div className={cn("space-y-0.5", className)}>
      {sentences.map((sentence, index) => (
        <React.Fragment key={index}>
          <span
            className={cn(
              "inline cursor-pointer rounded-sm transition-colors duration-200",
              activeSentenceIndex === index && "annotation-highlight",
              annotatedIndices.has(index) && activeSentenceIndex !== index &&
                "annotation-highlight"
            )}
            onClick={() => handleSentenceClick(index)}
          >
            {sentence}
            {annotatedIndices.has(index) && (
              <span className="annotation-dot" />
            )}
          </span>{" "}

          {/* Inline annotation input, shown below the active sentence */}
          {activeSentenceIndex === index && (
            <div className="block my-3 animate-fade-in-up">
              <form onSubmit={handleSubmit} className="flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask a follow-up about this..."
                  className={cn(
                    "flex-1 glass-input px-3 py-2 typo-small",
                    "text-kw-primary placeholder:text-kw-tertiary",
                    "focus:outline-none focus:ring-1 focus:ring-annotation/30"
                  )}
                  style={{ color: "var(--text-primary)" }}
                />
                <button
                  type="submit"
                  disabled={!inputValue.trim()}
                  className="btn-glass btn-glass-sm disabled:opacity-30"
                >
                  Ask
                </button>
              </form>
            </div>
          )}
        </React.Fragment>
      ))}
    </div>
  );
}
