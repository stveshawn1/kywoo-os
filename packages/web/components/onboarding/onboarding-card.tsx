"use client";

import * as React from "react";
import {
  analyzeOnboarding,
  fetchPresets,
  initSoul,
  updateDocument,
  type OnboardingAnalysis,
  type SoulPresetSummary,
} from "@/lib/card-api";

interface OnboardingCardProps {
  onComplete: () => void;
}

type Phase = "analyzing" | "review" | "mbti-confirm" | "saving";

const MBTI_LABELS: Record<string, string> = {
  E: "外向 Extraversion",  I: "内向 Introversion",
  S: "感觉 Sensing",       N: "直觉 Intuition",
  T: "思考 Thinking",      F: "情感 Feeling",
  J: "判断 Judging",       P: "感知 Perceiving",
};

export function OnboardingCard({ onComplete }: OnboardingCardProps) {
  const [phase, setPhase] = React.useState<Phase>("analyzing");
  const [analysis, setAnalysis] = React.useState<OnboardingAnalysis | null>(null);
  const [presets, setPresets] = React.useState<SoulPresetSummary[]>([]);
  const [editedRole, setEditedRole] = React.useState("");
  const [editedGoals, setEditedGoals] = React.useState<string[]>([]);
  const [selectedPresetId, setSelectedPresetId] = React.useState("");
  const [showAllPresets, setShowAllPresets] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Run analysis on mount
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [a, p] = await Promise.all([analyzeOnboarding(), fetchPresets()]);
        if (cancelled) return;
        setAnalysis(a);
        setPresets(p);
        setEditedRole(a.role);
        setEditedGoals(a.goals);
        setSelectedPresetId(a.suggestedPresetId);
        setPhase("review");
      } catch (err) {
        if (!cancelled) setError("Analysis failed. You can skip and set up later in Settings.");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const suggestedPreset = presets.find((p) => p.id === selectedPresetId);

  const handleConfirm = async () => {
    setPhase("saving");
    try {
      await initSoul(selectedPresetId);

      const sections: string[] = [];
      if (editedRole) sections.push(`## Who I Am\n\n${editedRole}`);
      if (editedGoals.length > 0) sections.push(`## Current Focus\n\n${editedGoals.map((g) => `- ${g}`).join("\n")}`);
      if (analysis?.workStyle && analysis.workStyle.length > 0) {
        sections.push(`## Work Patterns\n\n${analysis.workStyle.map((w) => `- ${w}`).join("\n")}`);
      }
      if (sections.length > 0) {
        await updateDocument("user_profile", sections.join("\n\n"));
      }
      onComplete();
    } catch {
      setError("Save failed. Try again.");
      setPhase("review");
    }
  };

  // ── Render ─────────────────────────────────────────────

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-[70]"
        style={{ background: "rgba(0,0,0,0.5)", backdropFilter: "blur(4px)" }}
        onClick={onComplete}
      />

      {/* Modal */}
      <div
        className="fixed z-[80] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[520px] max-w-[92vw] max-h-[85vh] overflow-y-auto rounded-2xl"
        style={{
          background: "var(--sidebar-bg)",
          border: "1px solid var(--glass-border)",
          boxShadow: "0 25px 60px rgba(0,0,0,0.3)",
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between px-6 py-4 sticky top-0 z-10"
          style={{
            background: "var(--sidebar-bg)",
            borderBottom: "1px solid var(--glass-border)",
          }}
        >
          <div className="flex items-center gap-2">
            <span className="text-lg">✨</span>
            <span className="text-sm font-bold" style={{ color: "var(--text-heading)" }}>
              Kywoo Setup
            </span>
          </div>
          <button
            onClick={onComplete}
            className="text-xs px-3 py-1 rounded-lg transition-colors"
            style={{ color: "var(--text-faint)", border: "1px solid var(--glass-border)" }}
          >
            Skip
          </button>
        </div>

        <div className="px-6 py-5">
          {/* ── Phase: Analyzing ─────────────── */}
          {phase === "analyzing" && <AnalyzingAnimation />}

          {/* ── Phase: Review analysis ────────── */}
          {phase === "review" && analysis && (
            <div className="space-y-5">
              {/* Intro */}
              <p className="text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
                {analysis.contextRichness === "sparse"
                  ? "Not much context yet, but here's a starting point. You can refine this anytime."
                  : "Based on your recent conversations, here's what I've observed. Tap to edit anything that's off."}
              </p>

              {/* Role */}
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider mb-1.5 block" style={{ color: "var(--text-faint)" }}>
                  You
                </label>
                <input
                  type="text"
                  value={editedRole}
                  onChange={(e) => setEditedRole(e.target.value)}
                  placeholder="What do you do?"
                  className="w-full rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-1"
                  style={{
                    background: "var(--glass-bg)",
                    border: "1px solid var(--glass-border)",
                    color: "var(--text-body)",
                  }}
                />
              </div>

              {/* Goals */}
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider mb-1.5 block" style={{ color: "var(--text-faint)" }}>
                  Current Focus
                </label>
                <div className="space-y-1.5">
                  {editedGoals.map((g, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={g}
                        onChange={(e) => {
                          const next = [...editedGoals];
                          next[i] = e.target.value;
                          setEditedGoals(next);
                        }}
                        className="flex-1 rounded-lg px-3 py-2 text-xs focus:outline-none"
                        style={{
                          background: "var(--glass-bg)",
                          border: "1px solid var(--glass-border)",
                          color: "var(--text-body)",
                        }}
                      />
                      <button
                        onClick={() => setEditedGoals(editedGoals.filter((_, j) => j !== i))}
                        className="text-xs px-1"
                        style={{ color: "var(--text-faint)" }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                  <button
                    onClick={() => setEditedGoals([...editedGoals, ""])}
                    className="text-[11px] px-2 py-1"
                    style={{ color: "var(--amber-500)" }}
                  >
                    + Add
                  </button>
                </div>
              </div>

              {/* MBTI Analysis */}
              {analysis.mbti && (
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider mb-1.5 block" style={{ color: "var(--text-faint)" }}>
                    Personality Analysis — {analysis.mbti.type}
                  </label>
                  <div
                    className="rounded-xl p-4 space-y-2.5"
                    style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
                  >
                    {(["ei", "sn", "tf", "jp"] as const).map((dim) => {
                      const d = analysis.mbti!.dimensions[dim];
                      const otherLean = dim === "ei" ? (d.lean === "E" ? "I" : "E")
                        : dim === "sn" ? (d.lean === "S" ? "N" : "S")
                        : dim === "tf" ? (d.lean === "T" ? "F" : "T")
                        : (d.lean === "J" ? "P" : "J");
                      return (
                        <div key={dim}>
                          <div className="flex items-center gap-2 mb-1">
                            <span
                              className="text-xs font-bold px-1.5 py-0.5 rounded"
                              style={{ background: "var(--amber-500)", color: "white" }}
                            >
                              {d.lean}
                            </span>
                            <span className="text-[11px] font-medium" style={{ color: "var(--text-heading)" }}>
                              {MBTI_LABELS[d.lean]}
                            </span>
                            <span className="text-[10px]" style={{ color: "var(--text-faint)" }}>
                              vs {MBTI_LABELS[otherLean]}
                            </span>
                          </div>
                          <p className="text-[11px] ml-7" style={{ color: "var(--text-muted)" }}>
                            {d.reason}
                          </p>
                        </div>
                      );
                    })}
                    <p className="text-xs mt-2 pt-2 italic" style={{ color: "var(--text-muted)", borderTop: "1px solid var(--glass-border)" }}>
                      {analysis.mbti.summary}
                    </p>
                  </div>
                </div>
              )}

              {/* Soul suggestion */}
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider mb-1.5 block" style={{ color: "var(--text-faint)" }}>
                  Suggested Kywoo Personality
                </label>
                {suggestedPreset && !showAllPresets ? (
                  <div
                    className="rounded-xl p-4 flex items-center gap-3"
                    style={{ background: "var(--glass-bg)", border: "1px solid var(--amber-500)" }}
                  >
                    <span className="text-2xl">{suggestedPreset.emoji}</span>
                    <div className="flex-1">
                      <div className="text-sm font-bold" style={{ color: "var(--text-heading)" }}>
                        {suggestedPreset.nameZh} — {suggestedPreset.name}
                      </div>
                      <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {suggestedPreset.taglineZh}
                      </div>
                    </div>
                    <button
                      onClick={() => setShowAllPresets(true)}
                      className="text-[11px] px-2 py-1 rounded-lg shrink-0"
                      style={{ color: "var(--text-faint)", border: "1px solid var(--glass-border)" }}
                    >
                      Change
                    </button>
                  </div>
                ) : (
                  <div>
                    <div className="grid grid-cols-2 gap-2 max-h-[240px] overflow-y-auto">
                      {presets.map((p) => (
                        <button
                          key={p.id}
                          onClick={() => { setSelectedPresetId(p.id); setShowAllPresets(false); }}
                          className="text-left p-2.5 rounded-xl transition-all"
                          style={{
                            background: p.id === selectedPresetId ? "var(--amber-500)" : "var(--glass-bg)",
                            border: "1px solid var(--glass-border)",
                            color: p.id === selectedPresetId ? "white" : "var(--text-body)",
                          }}
                        >
                          <div className="flex items-center gap-1.5">
                            <span>{p.emoji}</span>
                            <span className="text-[11px] font-bold">{p.nameZh}</span>
                            <span className="text-[9px] ml-auto" style={{ color: p.id === selectedPresetId ? "rgba(255,255,255,0.7)" : "var(--text-faint)" }}>
                              {p.mbti}
                            </span>
                          </div>
                          <div className="text-[10px] mt-0.5" style={{ color: p.id === selectedPresetId ? "rgba(255,255,255,0.8)" : "var(--text-muted)" }}>
                            {p.taglineZh}
                          </div>
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => setShowAllPresets(false)}
                      className="mt-2 text-[11px]"
                      style={{ color: "var(--text-faint)" }}
                    >
                      ← Back
                    </button>
                  </div>
                )}
              </div>

              {/* Error */}
              {error && (
                <p className="text-xs" style={{ color: "#ef4444" }}>{error}</p>
              )}

              {/* Confirm button */}
              <button
                onClick={handleConfirm}
                className="w-full py-3 rounded-xl text-sm font-bold transition-all"
                style={{ background: "var(--amber-500)", color: "white" }}
              >
                Looks good, let&apos;s go
              </button>
            </div>
          )}

          {/* ── Phase: Saving ────────────────── */}
          {phase === "saving" && (
            <div className="text-center py-12">
              <div
                className="inline-block w-8 h-8 border-2 border-t-transparent rounded-full animate-spin mb-4"
                style={{ borderColor: "var(--amber-500)", borderTopColor: "transparent" }}
              />
              <p className="text-sm" style={{ color: "var(--text-heading)" }}>Setting up Kywoo...</p>
            </div>
          )}

          {/* ── Error fallback ───────────────── */}
          {phase === "analyzing" && error && (
            <div className="text-center py-8">
              <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>{error}</p>
              <button
                onClick={onComplete}
                className="px-4 py-2 rounded-xl text-xs font-bold"
                style={{ background: "var(--amber-500)", color: "white" }}
              >
                Skip for now
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ── Multi-step analyzing animation ───────────────────────

const ANALYZING_STEPS = [
  { icon: "📡", text: "Connecting to your agent sessions..." },
  { icon: "📖", text: "Reading conversation history..." },
  { icon: "🔍", text: "Identifying patterns and goals..." },
  { icon: "🧠", text: "Analyzing your personality traits..." },
  { icon: "✨", text: "Building your profile..." },
];

function AnalyzingAnimation() {
  const [activeStep, setActiveStep] = React.useState(0);

  React.useEffect(() => {
    const interval = setInterval(() => {
      setActiveStep((s) => (s < ANALYZING_STEPS.length - 1 ? s + 1 : s));
    }, 2800);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="py-8">
      {/* Animated spinner */}
      <div className="flex justify-center mb-6">
        <div className="relative w-16 h-16">
          {/* Outer ring */}
          <div
            className="absolute inset-0 rounded-full animate-spin"
            style={{
              border: "2px solid var(--glass-border)",
              borderTopColor: "var(--amber-500)",
              animationDuration: "1.5s",
            }}
          />
          {/* Inner ring */}
          <div
            className="absolute inset-2 rounded-full animate-spin"
            style={{
              border: "2px solid var(--glass-border)",
              borderBottomColor: "var(--amber-500)",
              animationDuration: "2.5s",
              animationDirection: "reverse",
            }}
          />
          {/* Center icon */}
          <div className="absolute inset-0 flex items-center justify-center text-xl">
            {ANALYZING_STEPS[activeStep].icon}
          </div>
        </div>
      </div>

      {/* Step list */}
      <div className="space-y-2.5 max-w-xs mx-auto">
        {ANALYZING_STEPS.map((step, i) => {
          const isActive = i === activeStep;
          const isDone = i < activeStep;
          return (
            <div
              key={i}
              className="flex items-center gap-3 transition-all duration-500"
              style={{
                opacity: isDone ? 0.4 : isActive ? 1 : 0.2,
                transform: isActive ? "translateX(4px)" : "translateX(0)",
              }}
            >
              <span className="text-sm w-5 text-center">
                {isDone ? "✓" : step.icon}
              </span>
              <span
                className="text-xs font-medium"
                style={{
                  color: isActive ? "var(--text-heading)" : "var(--text-faint)",
                }}
              >
                {step.text}
              </span>
              {isActive && (
                <span
                  className="ml-auto w-1.5 h-1.5 rounded-full animate-pulse"
                  style={{ background: "var(--amber-500)" }}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Subtitle */}
      <p
        className="text-center text-[11px] mt-6"
        style={{ color: "var(--text-faint)" }}
      >
        This usually takes 10-15 seconds
      </p>
    </div>
  );
}
