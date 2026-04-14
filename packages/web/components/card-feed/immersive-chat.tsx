"use client";

import * as React from "react";
import type { InsightCard } from "@/lib/card-api";
import {
  fetchConversation,
  sendCardMessage,
  type ConversationMessage,
} from "@/lib/card-api";

// ── Card type config (shared) ────────────────────────────

const CARD_TYPE_META: Record<string, { icon: string; label: string; color: string }> = {
  nudge: { icon: "\u{1F449}", label: "Nudge", color: "#f59e0b" },
  pattern: { icon: "\u{1F504}", label: "Pattern", color: "#a78bfa" },
  risk: { icon: "\u{26A0}\u{FE0F}", label: "Risk", color: "#f87171" },
  win: { icon: "\u{1F3C6}", label: "Win", color: "#34d399" },
  observation: { icon: "\u{1F4A1}", label: "Observation", color: "var(--amber-500)" },
  suggestion: { icon: "\u{1F4DD}", label: "Suggestion", color: "#60a5fa" },
  question: { icon: "\u{2753}", label: "Question", color: "#a78bfa" },
  connection: { icon: "\u{1F517}", label: "Connection", color: "#34d399" },
};

// ── Props ────────────────────────────────────────────────

interface ImmersiveChatProps {
  card: InsightCard;
  onClose: () => void;
}

// ── Component ────────────────────────────────────────────

export function ImmersiveChat({ card, onClose }: ImmersiveChatProps) {
  const meta = CARD_TYPE_META[card.type] ?? { icon: "\u{2728}", label: card.type, color: "var(--text-muted)" };
  const [messages, setMessages] = React.useState<ConversationMessage[]>([]);
  const [input, setInput] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [entered, setEntered] = React.useState(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  // Enter animation
  React.useEffect(() => {
    requestAnimationFrame(() => setEntered(true));
  }, []);

  // Load conversation history
  React.useEffect(() => {
    fetchConversation(card.id)
      .then(setMessages)
      .catch(() => {
        // No conversation yet, that's fine
      });
  }, [card.id]);

  // Scroll to bottom on new messages
  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const handleSend = React.useCallback(async () => {
    const text = input.trim();
    if (!text || sending) return;
    setInput("");
    setSending(true);

    // Optimistic add
    const optimistic: ConversationMessage = {
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const updated = await sendCardMessage(card.id, text);
      setMessages(updated);
    } catch {
      // Keep the optimistic message, add error indicator
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: "Sorry, something went wrong. Please try again.",
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  }, [input, sending, card.id]);

  const handleKeyDown = React.useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  const handleClose = React.useCallback(() => {
    setEntered(false);
    setTimeout(onClose, 280);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col transition-all duration-300 ease-out"
      style={{
        opacity: entered ? 1 : 0,
        transform: entered ? "translateY(0)" : "translateY(24px)",
        background: "var(--overlay-bg)",
        backdropFilter: "blur(60px) saturate(180%)",
        WebkitBackdropFilter: "blur(60px) saturate(180%)",
      }}
    >
      {/* Top bar */}
      <div
        className="shrink-0 flex items-center gap-3 px-6 py-4"
        style={{ borderBottom: "1px solid var(--glass-border)" }}
      >
        <button
          onClick={handleClose}
          className="w-9 h-9 rounded-full flex items-center justify-center transition-all"
          style={{
            background: "var(--glass-bg)",
            border: "1px solid var(--glass-border)",
            color: "var(--text-muted)",
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
        </button>
        <span className="text-lg">{meta.icon}</span>
        <span
          className="text-[13px] font-semibold"
          style={{ color: "var(--text-heading)" }}
        >
          {meta.label}
        </span>
        <span
          className="text-[12px]"
          style={{ color: "var(--text-faint)" }}
        >
          \u00B7 \u5C55\u5F00
        </span>
      </div>

      {/* Messages area */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-6 py-6 space-y-4 scrollbar-thin"
      >
        {/* Initial card content as Kywoo message */}
        <ChatBubble role="assistant" content={card.content} />

        {/* Conversation history */}
        {messages.map((msg, i) => (
          <ChatBubble key={i} role={msg.role} content={msg.content} />
        ))}

        {sending && (
          <div className="flex items-center gap-2 px-4 py-2">
            <div className="flex gap-1">
              <span
                className="w-2 h-2 rounded-full animate-pulse"
                style={{ background: "var(--amber-500)", animationDelay: "0ms" }}
              />
              <span
                className="w-2 h-2 rounded-full animate-pulse"
                style={{ background: "var(--amber-500)", animationDelay: "150ms" }}
              />
              <span
                className="w-2 h-2 rounded-full animate-pulse"
                style={{ background: "var(--amber-500)", animationDelay: "300ms" }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Input area */}
      <div
        className="shrink-0 px-6 py-4"
        style={{ borderTop: "1px solid var(--glass-border)" }}
      >
        <div
          className="flex items-center gap-3 rounded-2xl px-4 py-3"
          style={{
            background: "var(--glass-bg)",
            border: "1px solid var(--glass-border)",
          }}
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="\u8F93\u5165\u4F60\u7684\u60F3\u6CD5..."
            className="flex-1 bg-transparent text-[14px] focus:outline-none"
            style={{
              color: "var(--text-body)",
              fontFamily: "var(--font-body)",
            }}
          />
          <button
            onClick={handleSend}
            disabled={!input.trim() || sending}
            className="w-8 h-8 rounded-full flex items-center justify-center transition-all disabled:opacity-30"
            style={{
              background: "var(--amber-500)",
              color: "white",
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Chat Bubble ──────────────────────────────────────────

function ChatBubble({
  role,
  content,
}: {
  role: "user" | "assistant";
  content: string;
}) {
  const isAssistant = role === "assistant";

  return (
    <div
      className={`flex ${isAssistant ? "justify-start" : "justify-end"}`}
    >
      <div
        className="max-w-[85%] rounded-2xl px-4 py-3"
        style={{
          background: isAssistant
            ? "rgba(245, 158, 11, 0.08)"
            : "var(--glass-bg)",
          border: isAssistant
            ? "1px solid rgba(245, 158, 11, 0.15)"
            : "1px solid var(--glass-border)",
        }}
      >
        {isAssistant && (
          <div className="flex items-center gap-1.5 mb-1.5">
            <img
              src="/kywoo-circle.png"
              alt=""
              className="w-4 h-4 object-contain opacity-60"
            />
            <span
              className="text-[11px] font-semibold"
              style={{ color: "var(--amber-600)" }}
            >
              Kywoo
            </span>
          </div>
        )}
        <p
          className="text-[14px] leading-relaxed whitespace-pre-wrap"
          style={{
            color: "var(--text-body)",
            fontFamily: "var(--font-body)",
          }}
        >
          {content}
        </p>
      </div>
    </div>
  );
}
