"use client";

import * as React from "react";
import type { InsightCard } from "@/lib/card-api";

// ── Card type config ─────────────────────────────────────

const CARD_TYPE_META: Record<
  string,
  { icon: string; label: string; color: string; bg: string }
> = {
  // New card types (v2 persona-driven)
  nudge: {
    icon: "\u{1F449}",
    label: "Nudge",
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.12)",
  },
  pattern: {
    icon: "\u{1F504}",
    label: "Pattern",
    color: "#a78bfa",
    bg: "rgba(167, 139, 250, 0.12)",
  },
  risk: {
    icon: "\u{26A0}\u{FE0F}",
    label: "Risk",
    color: "#f87171",
    bg: "rgba(248, 113, 113, 0.12)",
  },
  win: {
    icon: "\u{1F3C6}",
    label: "Win",
    color: "#34d399",
    bg: "rgba(52, 211, 153, 0.12)",
  },
  // Legacy card types (backward compat)
  observation: {
    icon: "\u{1F4A1}",
    label: "Observation",
    color: "var(--amber-500)",
    bg: "rgba(245, 158, 11, 0.12)",
  },
  suggestion: {
    icon: "\u{1F4DD}",
    label: "Suggestion",
    color: "#60a5fa",
    bg: "rgba(96, 165, 250, 0.12)",
  },
  question: {
    icon: "\u{2753}",
    label: "Question",
    color: "#a78bfa",
    bg: "rgba(167, 139, 250, 0.12)",
  },
  connection: {
    icon: "\u{1F517}",
    label: "Connection",
    color: "#34d399",
    bg: "rgba(52, 211, 153, 0.12)",
  },
};

// ── Swipe physics constants ──────────────────────────────

const SWIPE_THRESHOLD = 120; // px to trigger action
const MAX_ROTATION = 15; // degrees
const FLYOUT_DURATION = 300; // ms
const SPRING_DURATION = 400; // ms

// ── Props ────────────────────────────────────────────────

interface SwipeCardProps {
  card: InsightCard;
  stackIndex: number; // 0 = front, 1 = behind, 2 = furthest back
  onSwipeRight: () => void;
  onSwipeLeft: () => void;
  onLike: () => void;
  onSave: () => void;
  onExpand: () => void;
}

// ── Component ────────────────────────────────────────────

export function SwipeCard({
  card,
  stackIndex,
  onSwipeRight,
  onSwipeLeft,
  onLike,
  onSave,
  onExpand,
}: SwipeCardProps) {
  const meta = CARD_TYPE_META[card.type] ?? {
    icon: "\u{2728}", label: card.type, color: "var(--text-muted)", bg: "rgba(128,128,128,0.12)",
  };
  const isLiked = card.status === "liked";
  const isSaved = card.status === "saved";
  const isFront = stackIndex === 0;

  // ── Swipe state ────────────────────────────────────────
  const [dragX, setDragX] = React.useState(0);
  const [dragY, setDragY] = React.useState(0);
  const [isDragging, setIsDragging] = React.useState(false);
  const [flyout, setFlyout] = React.useState<"left" | "right" | null>(null);
  const [entering, setEntering] = React.useState(true);

  const startPos = React.useRef({ x: 0, y: 0 });
  const velocityRef = React.useRef(0);
  const lastXRef = React.useRef(0);
  const lastTimeRef = React.useRef(0);
  const animFrameRef = React.useRef<number>(0);

  // Enter animation
  React.useEffect(() => {
    const t = setTimeout(() => setEntering(false), 50);
    return () => clearTimeout(t);
  }, []);

  // ── Pointer handlers (only for front card) ─────────────
  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent) => {
      if (!isFront || flyout) return;
      if ((e.target as HTMLElement).closest("button")) return;

      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      startPos.current = { x: e.clientX, y: e.clientY };
      lastXRef.current = e.clientX;
      lastTimeRef.current = Date.now();
      velocityRef.current = 0;
      setIsDragging(true);
    },
    [isFront, flyout]
  );

  const handlePointerMove = React.useCallback(
    (e: React.PointerEvent) => {
      if (!isDragging) return;

      const dx = e.clientX - startPos.current.x;
      const dy = e.clientY - startPos.current.y;

      // Track velocity
      const now = Date.now();
      const dt = now - lastTimeRef.current;
      if (dt > 0) {
        velocityRef.current = (e.clientX - lastXRef.current) / dt;
      }
      lastXRef.current = e.clientX;
      lastTimeRef.current = now;

      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = requestAnimationFrame(() => {
        setDragX(dx);
        setDragY(dy * 0.3); // Dampen vertical movement
      });
    },
    [isDragging]
  );

  const handlePointerUp = React.useCallback(() => {
    if (!isDragging) return;
    setIsDragging(false);
    cancelAnimationFrame(animFrameRef.current);

    const velocity = velocityRef.current;
    const shouldSwipeRight =
      dragX > SWIPE_THRESHOLD || (dragX > 50 && velocity > 0.5);
    const shouldSwipeLeft =
      dragX < -SWIPE_THRESHOLD || (dragX < -50 && velocity < -0.5);

    if (shouldSwipeRight) {
      setFlyout("right");
      setTimeout(() => {
        onSwipeRight();
      }, FLYOUT_DURATION);
    } else if (shouldSwipeLeft) {
      setFlyout("left");
      setTimeout(() => {
        onSwipeLeft();
      }, FLYOUT_DURATION);
    } else {
      // Spring back
      setDragX(0);
      setDragY(0);
    }
  }, [isDragging, dragX, onSwipeRight, onSwipeLeft]);

  // ── Compute transforms ─────────────────────────────────
  const rotation = isFront
    ? (dragX / window.innerWidth) * MAX_ROTATION * 2
    : 0;

  // Stack offsets for behind cards
  const stackOffsetY = stackIndex * -8;
  const stackScale = 1 - stackIndex * 0.03;
  // All cards fully opaque — depth communicated via scale/offset, not transparency
  const stackOpacity = 1;

  // Flyout transform
  let transform: string;
  let opacity: number;
  let transition: string;

  if (flyout) {
    const dir = flyout === "right" ? 1 : -1;
    transform = `translateX(${dir * window.innerWidth}px) translateY(${dragY}px) rotate(${dir * 30}deg)`;
    opacity = 0;
    transition = `transform ${FLYOUT_DURATION}ms ease-out, opacity ${FLYOUT_DURATION}ms ease-out`;
  } else if (isDragging && isFront) {
    transform = `translateX(${dragX}px) translateY(${dragY}px) rotate(${rotation}deg)`;
    opacity = 1;
    transition = "none";
  } else {
    transform = `translateY(${stackOffsetY}px) scale(${stackScale})`;
    opacity = entering ? 0 : stackOpacity;
    transition = `transform ${SPRING_DURATION}ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity ${SPRING_DURATION}ms ease-out`;
  }

  // Swipe indicator intensity
  const swipeIntensity = Math.min(Math.abs(dragX) / SWIPE_THRESHOLD, 1);
  const isSwipingRight = dragX > 30;
  const isSwipingLeft = dragX < -30;

  // Background tint during swipe
  let swipeTint = "transparent";
  if (isSwipingRight) {
    swipeTint = `rgba(52, 211, 153, ${swipeIntensity * 0.15})`;
  } else if (isSwipingLeft) {
    swipeTint = `rgba(239, 68, 68, ${swipeIntensity * 0.15})`;
  }

  return (
    <div
      className="absolute inset-0 select-none"
      style={{
        transform,
        opacity,
        transition,
        zIndex: 10 - stackIndex,
        pointerEvents: isFront ? "auto" : "none",
        willChange: isDragging ? "transform" : "auto",
        transformOrigin: "center bottom",
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div
        className="w-full h-full rounded-3xl overflow-hidden flex flex-col relative"
        style={{
          background: "var(--card-bg-solid, hsl(30 5% 10%))",
          border: "1px solid var(--glass-border)",
          boxShadow: `
            0 ${8 + stackIndex * 4}px ${32 + stackIndex * 8}px var(--glass-shadow-lg),
            inset 0 1px 0 var(--glass-specular),
            inset 0 -1px 0 rgba(0,0,0,0.05)
          `,
        }}
      >
        {/* Swipe tint overlay (on top of opaque background) */}
        {swipeTint !== "transparent" && (
          <div
            className="absolute inset-0 rounded-3xl pointer-events-none"
            style={{ background: swipeTint, zIndex: 2 }}
          />
        )}
        {/* Glass refraction highlight */}
        <div
          className="absolute inset-0 rounded-3xl pointer-events-none"
          style={{
            background:
              "linear-gradient(180deg, var(--glass-specular) 0%, transparent 30%)",
            zIndex: 1,
          }}
        />

        {/* Swipe action indicator overlay */}
        {isFront && (isDragging || flyout) && (isSwipingRight || isSwipingLeft || flyout) && (
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
            style={{
              zIndex: 10,
              opacity: flyout ? 1 : swipeIntensity,
            }}
          >
            <div
              className="w-20 h-20 rounded-full flex items-center justify-center text-4xl"
              style={{
                background:
                  (isSwipingRight || flyout === "right")
                    ? "rgba(52, 211, 153, 0.2)"
                    : "rgba(239, 68, 68, 0.2)",
                backdropFilter: "blur(8px)",
                border: `2px solid ${
                  (isSwipingRight || flyout === "right")
                    ? "rgba(52, 211, 153, 0.4)"
                    : "rgba(239, 68, 68, 0.4)"
                }`,
                transform: `scale(${0.6 + swipeIntensity * 0.4})`,
                transition: isDragging ? "none" : "transform 0.2s ease-out",
              }}
            >
              {(isSwipingRight || flyout === "right") ? "\u2764\uFE0F" : "\u{1F44B}"}
            </div>
          </div>
        )}

        {/* Card content */}
        <div className="relative z-[2] flex flex-col h-full p-7">
          {/* Type badge */}
          <div className="shrink-0 mb-6">
            <span
              className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-[12px] font-semibold tracking-wide"
              style={{
                background: meta.bg,
                color: meta.color,
                backdropFilter: "blur(8px)",
                border: `1px solid ${meta.bg}`,
              }}
            >
              <span className="text-sm">{meta.icon}</span>
              {meta.label}
            </span>
          </div>

          {/* Main content */}
          <div className="flex-1 overflow-y-auto scrollbar-thin pr-1">
            {card.title && (
              <h2
                className="text-[20px] font-semibold mb-4 leading-snug"
                style={{
                  color: "var(--text-heading)",
                  fontFamily: "var(--font-body)",
                }}
              >
                {card.title}
              </h2>
            )}
            <p
              className="text-[15px] leading-[1.8] whitespace-pre-wrap"
              style={{
                color: "var(--text-body)",
                fontFamily: "var(--font-body)",
              }}
            >
              {card.content}
            </p>

            {card.sourceContext && (
              <div
                className="mt-4 px-3 py-2 rounded-xl text-[12px] leading-relaxed"
                style={{
                  background: "var(--glass-bg)",
                  border: "1px solid var(--glass-border)",
                  color: "var(--text-muted)",
                }}
              >
                {card.sourceContext}
              </div>
            )}
          </div>

          {/* Divider */}
          <div
            className="shrink-0 my-4"
            style={{ borderTop: "1px solid var(--glass-border)" }}
          />

          {/* Bottom action bar */}
          <div className="shrink-0 flex items-center gap-2">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onLike();
              }}
              className="px-4 py-2 rounded-full text-[13px] font-medium flex items-center gap-2 transition-all active:scale-95"
              style={{
                background: isLiked
                  ? "rgba(245, 158, 11, 0.15)"
                  : "var(--glass-bg)",
                color: isLiked ? "var(--amber-500)" : "var(--text-muted)",
                border: `1px solid ${
                  isLiked
                    ? "rgba(245, 158, 11, 0.3)"
                    : "var(--glass-border)"
                }`,
              }}
            >
              {isLiked ? "\u2764\uFE0F" : "\u{1F90D}"}{" "}
              {isLiked ? "Liked" : "Like"}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onSave();
              }}
              className="px-4 py-2 rounded-full text-[13px] font-medium flex items-center gap-2 transition-all active:scale-95"
              style={{
                background: isSaved
                  ? "rgba(96, 165, 250, 0.15)"
                  : "var(--glass-bg)",
                color: isSaved ? "#60a5fa" : "var(--text-muted)",
                border: `1px solid ${
                  isSaved
                    ? "rgba(96, 165, 250, 0.3)"
                    : "var(--glass-border)"
                }`,
              }}
            >
              {isSaved ? "\u{1F4CC}" : "\u{1F4CD}"}{" "}
              {isSaved ? "Saved" : "Save"}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onExpand();
              }}
              className="ml-auto px-4 py-2 rounded-full text-[13px] font-medium flex items-center gap-2 transition-all active:scale-95"
              style={{
                background: "var(--glass-bg)",
                color: "var(--text-muted)",
                border: "1px solid var(--glass-border)",
              }}
            >
              {"\u2192"} {"\u5C55\u5F00"}
            </button>
          </div>

          {/* Time stamp */}
          <div
            className="shrink-0 mt-3 text-center text-[11px]"
            style={{ color: "var(--text-faint)" }}
          >
            {formatTimeAgo(card.createdAt)}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Helpers ──────────────────────────────────────────────

function formatTimeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(dateStr).toLocaleDateString();
}
