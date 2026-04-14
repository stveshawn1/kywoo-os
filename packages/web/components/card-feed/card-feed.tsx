"use client";

import * as React from "react";
import {
  fetchInsightCards,
  interactWithCard,
  type InsightCard,
} from "@/lib/card-api";
import { SwipeCard } from "./insight-card";
import { ImmersiveChat } from "./immersive-chat";

// ── Props ────────────────────────────────────────────────

interface CardDeckProps {
  filter: "all" | "liked" | "saved" | "dismissed";
  onRequestGenerate: () => void;
  generating: boolean;
}

// ── Component ────────────────────────────────────────────

export function CardDeck({
  filter,
  onRequestGenerate,
  generating,
}: CardDeckProps) {
  const [allCards, setAllCards] = React.useState<InsightCard[]>([]);
  const [expandedCard, setExpandedCard] = React.useState<InsightCard | null>(
    null
  );
  const [loading, setLoading] = React.useState(true);
  // Track dismissed card IDs for this session so we remove them from the stack
  const [dismissedIds, setDismissedIds] = React.useState<Set<string>>(
    new Set()
  );

  // ── Load data ──────────────────────────────────────────
  const loadCards = React.useCallback(async () => {
    try {
      const status = filter === "all" ? "active" : filter;
      const data = await fetchInsightCards(status, 50);
      setAllCards(data);
    } catch {
      // API not available
    } finally {
      setLoading(false);
    }
  }, [filter]);

  React.useEffect(() => {
    setLoading(true);
    setDismissedIds(new Set());
    loadCards();
  }, [loadCards]);

  // ── Filtered deck (active cards not yet dismissed) ─────
  const deck = React.useMemo(() => {
    return allCards.filter((c) => !dismissedIds.has(c.id));
  }, [allCards, dismissedIds]);

  // ── Handlers ───────────────────────────────────────────
  const handleSwipeRight = React.useCallback(
    async (card: InsightCard) => {
      // Like the card
      setAllCards((prev) =>
        prev.map((c) =>
          c.id === card.id ? { ...c, status: "liked" as const } : c
        )
      );
      setDismissedIds((prev) => new Set(prev).add(card.id));
      try {
        await interactWithCard(card.id, "like");
      } catch {
        loadCards();
      }
    },
    [loadCards]
  );

  const handleSwipeLeft = React.useCallback(
    async (card: InsightCard) => {
      // Dismiss the card
      setDismissedIds((prev) => new Set(prev).add(card.id));
      try {
        await interactWithCard(card.id, "dismiss");
      } catch {
        loadCards();
      }
    },
    [loadCards]
  );

  const handleLike = React.useCallback(
    async (card: InsightCard) => {
      const newStatus =
        card.status === "liked" ? ("active" as const) : ("liked" as const);
      setAllCards((prev) =>
        prev.map((c) =>
          c.id === card.id ? { ...c, status: newStatus } : c
        )
      );
      try {
        await interactWithCard(card.id, "like");
      } catch {
        loadCards();
      }
    },
    [loadCards]
  );

  const handleSave = React.useCallback(
    async (card: InsightCard) => {
      const newStatus =
        card.status === "saved" ? ("active" as const) : ("saved" as const);
      setAllCards((prev) =>
        prev.map((c) =>
          c.id === card.id ? { ...c, status: newStatus } : c
        )
      );
      try {
        await interactWithCard(card.id, "save");
      } catch {
        loadCards();
      }
    },
    [loadCards]
  );

  // ── Render ─────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center">
        <div
          className="w-10 h-10 rounded-full border-2 border-t-transparent animate-spin"
          style={{
            borderColor: "var(--amber-500)",
            borderTopColor: "transparent",
          }}
        />
      </div>
    );
  }

  if (deck.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center px-8">
        <div
          className="w-20 h-20 rounded-3xl flex items-center justify-center mb-6"
          style={{
            background: "var(--glass-bg)",
            border: "1px solid var(--glass-border)",
            backdropFilter: "blur(24px)",
            WebkitBackdropFilter: "blur(24px)",
          }}
        >
          <span className="text-3xl opacity-60">{"\u2728"}</span>
        </div>
        <h3
          className="text-[18px] font-semibold mb-2"
          style={{
            color: "var(--text-heading)",
            fontFamily: "var(--font-body)",
          }}
        >
          {"\u4F60\u5DF2\u7ECF\u770B\u5B8C\u4E86\u6240\u6709\u6D1E\u5BDF"}{" "}
          {"\u2728"}
        </h3>
        <p
          className="text-[14px] max-w-[320px] leading-relaxed mb-8"
          style={{ color: "var(--text-muted)" }}
        >
          {filter === "all"
            ? "开启 Agent Sync 后，新的洞察会持续出现"
            : filter === "liked"
            ? "你还没有喜欢的洞察"
            : filter === "saved"
            ? "你还没有保存的洞察"
            : "没有被跳过的洞察"}
        </p>
        {filter === "all" && (
          <button
            onClick={onRequestGenerate}
            disabled={generating}
            className="px-6 py-3 rounded-2xl text-[14px] font-semibold transition-all disabled:opacity-50"
            style={{
              background: "var(--amber-500)",
              color: "white",
              boxShadow: "0 4px 24px rgba(245, 158, 11, 0.3)",
            }}
          >
            {generating
              ? "Generating..."
              : "\u26A1 Generate More"}
          </button>
        )}
      </div>
    );
  }

  // Show max 3 cards in stack
  const visibleCards = deck.slice(0, 3);

  return (
    <>
      <div
        className="relative"
        style={{ width: "min(440px, 90vw)", height: "min(560px, 75vh)" }}
      >
        {/* Stack: render back-to-front so front card is on top */}
        {visibleCards
          .slice()
          .reverse()
          .map((card, reversedIndex) => {
            const stackIndex = visibleCards.length - 1 - reversedIndex;
            return (
              <SwipeCard
                key={card.id}
                card={card}
                stackIndex={stackIndex}
                onSwipeRight={() => handleSwipeRight(card)}
                onSwipeLeft={() => handleSwipeLeft(card)}
                onLike={() => handleLike(card)}
                onSave={() => handleSave(card)}
                onExpand={() => setExpandedCard(card)}
              />
            );
          })}

        {/* Card counter */}
        <div
          className="absolute -bottom-10 left-1/2 -translate-x-1/2 text-[12px] font-medium"
          style={{ color: "var(--text-faint)" }}
        >
          {deck.length} card{deck.length !== 1 ? "s" : ""} remaining
        </div>
      </div>

      {/* Immersive chat overlay */}
      {expandedCard && (
        <ImmersiveChat
          card={expandedCard}
          onClose={() => setExpandedCard(null)}
        />
      )}
    </>
  );
}
