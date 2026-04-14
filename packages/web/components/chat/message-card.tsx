"use client";

import * as React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { LiquidGlass } from "@creativoma/liquid-glass";
import { cn } from "@/lib/utils";
import { SelectionAnnotation } from "./SelectionAnnotation";
import type { Message } from "@/types";

interface MessageCardProps {
  message: Message;
  isActive?: boolean;
  onAnnotate?: (question: string, selectedText: string) => void;
  onClick?: () => void;
}

export function MessageCard({
  message,
  isActive = false,
  onAnnotate,
  onClick,
}: MessageCardProps) {
  const isUser = message.role === "user";

  const markdownContent = (
    <div className="prose prose-sm max-w-none">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {message.content}
      </ReactMarkdown>
    </div>
  );

  return (
    <LiquidGlass
      backdropBlur={16}
      displacementScale={8}
      tintColor="var(--glass-bg)"
      className={cn(
        "group relative p-6 transition-all duration-200 rounded-[16px]",
        isActive && "ring-1 ring-annotation/30",
        onClick && "cursor-pointer"
      )}
      onClick={onClick}
    >
      {/* Role label */}
      <div className="flex items-center gap-3 mb-4">
        <span className={cn("typo-label", isUser ? "text-kw-primary" : "text-kw-secondary")}>
          {isUser ? "YOU" : "AI"}
        </span>

        {message.source?.type === "selection" && message.source.text && (
          <span className="typo-small italic" style={{ color: "var(--annotation)" }}>
            re: &ldquo;{message.source.text.slice(0, 40)}
            {message.source.text.length > 40 ? "..." : ""}&rdquo;
          </span>
        )}
      </div>

      {/* Message content */}
      {message.content ? (
        isUser ? (
          <p className="typo-body whitespace-pre-wrap m-0">
            {message.content}
          </p>
        ) : onAnnotate ? (
          <SelectionAnnotation messageId={message.id} onAnnotate={onAnnotate}>
            {markdownContent}
          </SelectionAnnotation>
        ) : (
          markdownContent
        )
      ) : (
        <div className="flex items-center gap-2 text-kw-tertiary">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-current animate-pulse" />
          <span className="typo-small italic">Thinking...</span>
        </div>
      )}

      {message.status === "streaming" && message.content && (
        <span
          className="inline-block w-2 h-4 ml-0.5 animate-pulse rounded-[1px]"
          style={{ background: "var(--text-tertiary)" }}
        />
      )}

      {message.status === "error" && (
        <div className="mt-4 flex items-center gap-2 typo-small" style={{ color: "var(--error)" }}>
          <span>Generation failed. Please try again.</span>
        </div>
      )}
    </LiquidGlass>
  );
}
