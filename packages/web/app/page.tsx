"use client";

import * as React from "react";
import { CardDeck } from "@/components/card-feed/card-feed";
import { ContextBrowser } from "@/components/card-feed/context-browser";
import { AgentSyncPanel } from "@/components/settings/agent-sync-panel";
import { AutoContextPanel } from "@/components/settings/auto-context-panel";
import { FeedSettingsPanel } from "@/components/settings/feed-settings-panel";
import { AutomationPanel } from "@/components/automation-panel";
import { ObservabilityPanel } from "@/components/observability/observability-panel";
import { PersonaPanel } from "@/components/settings/persona-panel";
import { useAgentStore } from "@/stores/agent-store";
import {
  generateInsights,
  fetchContextStatus,
  fetchPersonaStatus,
  quickCapture,
  type ContextStatus,
  type PersonaStatus,
} from "@/lib/card-api";
import { OnboardingCard } from "@/components/onboarding/onboarding-card";

// ── Filter type ─────────────────────────────────────────
type FilterType = "all" | "liked" | "saved" | "dismissed";
type ViewMode = "insights" | "context";

export default function Home() {
  // ─── Agent store (for observability debug events) ───────
  const { debugEvents, clearDebugEvents, discoverAgents } = useAgentStore();
  React.useEffect(() => { discoverAgents(); }, [discoverAgents]);

  // ─── Theme & Custom Wallpaper ──────────────────────────
  const WALLPAPER_PRESETS = React.useMemo(
    () => [
      { id: "alpine-twilight", label: "Alpine Twilight", src: "/wallpapers/alpine-twilight.jpg" },
      { id: "nordic-fjord", label: "Nordic Fjord", src: "/wallpapers/nordic-fjord.jpg" },
      { id: "morning-ridge", label: "Morning Ridge", src: "/wallpapers/morning-ridge.jpg" },
    ],
    []
  );
  const DEFAULT_BG_BY_THEME: Record<"light" | "dark", string> = {
    light: "/wallpapers/morning-ridge.jpg",
    dark: "/wallpapers/alpine-twilight.jpg",
  };

  const [theme, setTheme] = React.useState<"light" | "dark">("dark");
  const [customWallpaper, setCustomWallpaper] = React.useState<string | null>(null);
  const [showWallpaperMenu, setShowWallpaperMenu] = React.useState(false);

  React.useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const qTheme = params.get("theme");
      if (qTheme === "light" || qTheme === "dark") setTheme(qTheme);
      const qWp = params.get("wallpaper");
      if (qWp) {
        const preset = WALLPAPER_PRESETS.find((w) => w.id === qWp);
        if (preset) {
          setCustomWallpaper(preset.src);
          return;
        }
      }
      const saved = window.localStorage.getItem("kywoo.wallpaper");
      if (saved) setCustomWallpaper(saved);
    } catch {
      // ignore storage errors
    }
  }, [WALLPAPER_PRESETS]);

  React.useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const toggleTheme = () =>
    setTheme((t) => (t === "light" ? "dark" : "light"));

  const selectWallpaper = (src: string | null) => {
    setCustomWallpaper(src);
    try {
      if (src) window.localStorage.setItem("kywoo.wallpaper", src);
      else window.localStorage.removeItem("kywoo.wallpaper");
    } catch {
      // ignore storage errors
    }
  };

  const handleWallpaperUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        selectWallpaper(reader.result);
        setShowWallpaperMenu(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const activeBackground = customWallpaper || DEFAULT_BG_BY_THEME[theme];

  // ─── Onboarding state ──────────────────────────────────
  type OnboardingStep = "loading" | "soul" | "profile" | "done";
  const [onboardingStep, setOnboardingStep] = React.useState<OnboardingStep>("loading");
  const [personaStatus, setPersonaStatus] = React.useState<PersonaStatus | null>(null);

  React.useEffect(() => {
    fetchPersonaStatus()
      .then((s) => {
        setPersonaStatus(s);
        if (!s.soulInitialized) setOnboardingStep("soul");
        else if (!s.userProfileInitialized) setOnboardingStep("profile");
        else setOnboardingStep("done");
      })
      .catch(() => setOnboardingStep("done")); // On error, skip to main UI
  }, []);

  // ─── State ─────────────────────────────────────────────
  const [showSettings, setShowSettings] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const [activeFilter, setActiveFilter] = React.useState<FilterType>("all");
  const [contextStatus, setContextStatus] =
    React.useState<ContextStatus | null>(null);
  const [quickText, setQuickText] = React.useState("");
  const [captureSending, setCaptureSending] = React.useState(false);
  const [deckKey, setDeckKey] = React.useState(0);
  const [viewMode, setViewMode] = React.useState<ViewMode>("insights");
  const [settingsTab, setSettingsTab] = React.useState<"sync" | "automation" | "observability" | "context" | "feed" | "persona">("sync");

  // ─── Load context status ───────────────────────────────
  React.useEffect(() => {
    fetchContextStatus()
      .then(setContextStatus)
      .catch(() => {});
  }, []);

  const handleGenerate = React.useCallback(async () => {
    if (generating) return;
    setGenerating(true);
    try {
      await generateInsights();
      setDeckKey((k) => k + 1);
    } catch {
      // Ignore
    } finally {
      setGenerating(false);
    }
  }, [generating]);

  const handleQuickCapture = React.useCallback(async () => {
    const text = quickText.trim();
    if (!text || captureSending) return;
    setCaptureSending(true);
    setQuickText("");
    try {
      await quickCapture(text);
    } catch {
      setQuickText(text);
    } finally {
      setCaptureSending(false);
    }
  }, [quickText, captureSending]);

  // ─── Context status text ───────────────────────────────
  const statusText = React.useMemo(() => {
    if (!contextStatus) return null;
    const { totalCaptures, agentBreakdown } = contextStatus;
    if (totalCaptures === 0) return null;
    const agents = Object.keys(agentBreakdown);
    const topAgent = agents.length > 0 ? agents[0] : null;
    return `${totalCaptures} synced${topAgent ? ` · ${topAgent}` : ""}`;
  }, [contextStatus]);

  // ─── Sidebar items ─────────────────────────────────────
  const SPACES: { id: FilterType; label: string; icon: string }[] = [
    { id: "all", label: "All Insights", icon: "sparkles" },
    { id: "liked", label: "Liked", icon: "heart" },
    { id: "saved", label: "Saved", icon: "bookmark" },
    { id: "dismissed", label: "Dismissed", icon: "archive" },
  ];

  // ─── Render ────────────────────────────────────────────
  return (
    <div className="relative w-full h-full">
      {/* Background image */}
      <div className="fixed inset-0 z-0">
        <img
          src={activeBackground}
          alt=""
          className="w-full h-full object-cover scale-[1.02] transition-opacity duration-500"
          style={{ filter: "var(--bg-image-filter)" }}
        />
      </div>

      {/* Frosted overlay */}
      <div
        className="fixed inset-0 z-10"
        style={{
          background: "var(--overlay-bg)",
          backdropFilter: "blur(var(--overlay-blur))",
          WebkitBackdropFilter: "blur(var(--overlay-blur))",
        }}
      />

      {/* Content — left-right split */}
      <div className="relative z-20 w-full h-full flex">
        {/* ─── Left Sidebar ─── */}
        <aside
          className="shrink-0 w-[320px] h-full flex flex-col"
          style={{
            background: "var(--sidebar-bg)",
            backdropFilter: "blur(40px) saturate(180%)",
            WebkitBackdropFilter: "blur(40px) saturate(180%)",
            borderRight: "1px solid var(--sidebar-border)",
            boxShadow: "var(--sidebar-shadow)",
          }}
        >
          {/* Sidebar header */}
          <div
            className="shrink-0 flex items-center gap-3 px-5 py-4"
            style={{ borderBottom: "1px solid var(--glass-border)" }}
          >
            <img
              src="/kywoo-circle.png"
              alt="Kywoo"
              className="w-8 h-8 object-contain"
              style={
                theme === "light" ? { filter: "invert(0.8)" } : undefined
              }
            />
            <img
              src="/kywoo-wordmark.png"
              alt="Kywoo"
              className="h-5 object-contain"
              style={
                theme === "light" ? { filter: "invert(0.85)" } : undefined
              }
            />
            <div className="ml-auto flex items-center gap-1 relative">
              <button
                onClick={() => setShowWallpaperMenu((v) => !v)}
                className="p-2 rounded-full transition-colors"
                style={{ color: "var(--text-muted)" }}
                title="Custom wallpaper"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <polyline points="21 15 16 10 5 21" />
                </svg>
              </button>
              {showWallpaperMenu && (
                <div
                  className="absolute right-0 top-10 z-50 w-56 rounded-2xl p-3 space-y-2 shadow-2xl"
                  style={{
                    background: "var(--popover-bg)",
                    border: "1px solid var(--popover-border)",
                    backdropFilter: "blur(24px)",
                  }}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider px-1" style={{ color: "var(--text-muted)" }}>
                    Background
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {WALLPAPER_PRESETS.map((wp) => (
                      <button
                        key={wp.id}
                        onClick={() => { selectWallpaper(wp.src); setShowWallpaperMenu(false); }}
                        className="group relative h-11 rounded-lg overflow-hidden border transition-all"
                        style={{
                          borderColor: activeBackground === wp.src ? "var(--amber-500)" : "var(--glass-border)",
                        }}
                        title={wp.label}
                      >
                        <img src={wp.src} alt={wp.label} className="w-full h-full object-cover" />
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t" style={{ borderColor: "var(--glass-border)" }}>
                    <label className="text-[11.5px] cursor-pointer hover:underline" style={{ color: "var(--text-primary)" }}>
                      Upload image…
                      <input type="file" accept="image/*" className="hidden" onChange={handleWallpaperUpload} />
                    </label>
                    {customWallpaper && (
                      <button
                        onClick={() => { selectWallpaper(null); setShowWallpaperMenu(false); }}
                        className="text-[11px]"
                        style={{ color: "var(--text-muted)" }}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              )}
              <button
                onClick={toggleTheme}
                className="p-2 rounded-full transition-colors"
                style={{ color: "var(--text-muted)" }}
                title={theme === "light" ? "Dark mode" : "Light mode"}
              >
                {theme === "light" ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="5" />
                    <line x1="12" y1="1" x2="12" y2="3" />
                    <line x1="12" y1="21" x2="12" y2="23" />
                    <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                    <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                    <line x1="1" y1="12" x2="3" y2="12" />
                    <line x1="21" y1="12" x2="23" y2="12" />
                    <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                    <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {/* Context Spaces */}
          <div className="flex-1 overflow-y-auto scrollbar-thin">
            <div className="px-4 pt-5 pb-3">
              <h4
                className="text-[11px] font-bold uppercase tracking-widest mb-3 px-2"
                style={{ color: "var(--text-faint)" }}
              >
                Context Spaces
              </h4>
              <div className="space-y-0.5">
                {SPACES.map((space) => (
                  <button
                    key={space.id}
                    onClick={() => setActiveFilter(space.id)}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all"
                    style={{
                      background:
                        activeFilter === space.id
                          ? "var(--glass-bg-hover)"
                          : "transparent",
                      color:
                        activeFilter === space.id
                          ? "var(--text-heading)"
                          : "var(--text-muted)",
                      border:
                        activeFilter === space.id
                          ? "1px solid var(--glass-border)"
                          : "1px solid transparent",
                    }}
                  >
                    <SidebarIcon name={space.icon} active={activeFilter === space.id} />
                    {space.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Context browser link */}
            <div className="px-4 pb-3">
              <button
                onClick={() => setViewMode(viewMode === "context" ? "insights" : "context")}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all"
                style={{
                  background: viewMode === "context" ? "var(--glass-bg-hover)" : "transparent",
                  color: viewMode === "context" ? "var(--amber-500)" : "var(--text-muted)",
                  border: viewMode === "context" ? "1px solid var(--glass-border)" : "1px solid transparent",
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="16" y1="13" x2="8" y2="13" />
                  <line x1="16" y1="17" x2="8" y2="17" />
                </svg>
                Context
              </button>
            </div>

            {/* Quick capture */}
            <div className="px-4 pb-4">
              <div
                className="flex items-center gap-2 rounded-xl px-3 py-2.5"
                style={{
                  background: "var(--glass-bg)",
                  border: "1px solid var(--glass-border)",
                }}
              >
                <input
                  type="text"
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && quickText.trim()) {
                      e.preventDefault();
                      handleQuickCapture();
                    }
                  }}
                  placeholder={"\u8BB0\u5F55\u4E00\u4E2A\u60F3\u6CD5..."}
                  className="flex-1 bg-transparent text-[12px] focus:outline-none"
                  style={{
                    color: "var(--text-body)",
                    fontFamily: "var(--font-body)",
                  }}
                />
                <button
                  onClick={handleQuickCapture}
                  disabled={!quickText.trim() || captureSending}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all disabled:opacity-30"
                  style={{
                    background: "var(--amber-500)",
                    color: "white",
                  }}
                >
                  {"\u4FDD\u5B58"}
                </button>
              </div>
            </div>

            {/* Divider */}
            <div
              className="mx-4 mb-4"
              style={{ borderTop: "1px solid var(--glass-border)" }}
            />

            {/* Agents & Automations */}
            <div className="px-4 pb-5">
              <h4
                className="text-[11px] font-bold uppercase tracking-widest mb-3 px-2"
                style={{ color: "var(--text-faint)" }}
              >
                Agents
              </h4>
              <div className="space-y-1">
                {/* Context sync status */}
                <div
                  className="flex items-center gap-3 px-3 py-2.5 rounded-xl"
                  style={{
                    background: "var(--glass-bg)",
                    border: "1px solid var(--glass-border)",
                  }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      background: statusText
                        ? "var(--success)"
                        : "var(--text-faint)",
                      boxShadow: statusText
                        ? "0 0 6px var(--success)"
                        : "none",
                    }}
                  />
                  <span
                    className="text-[12px] font-medium"
                    style={{ color: "var(--text-body)" }}
                  >
                    Context Sync
                  </span>
                  <span
                    className="ml-auto text-[11px]"
                    style={{ color: "var(--text-faint)" }}
                  >
                    {statusText || "idle"}
                  </span>
                </div>
              </div>

              {/* Generate button */}
              <button
                onClick={handleGenerate}
                disabled={generating}
                className="w-full mt-3 py-2.5 rounded-xl text-[12px] font-semibold transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                style={{
                  background: "var(--amber-500)",
                  color: "white",
                }}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={generating ? "animate-spin" : ""}
                >
                  <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
                </svg>
                {generating ? "Generating..." : "Generate Insights"}
              </button>
            </div>
          </div>

          {/* Sidebar footer */}
          <div
            className="shrink-0 px-4 py-3 flex items-center"
            style={{ borderTop: "1px solid var(--sidebar-footer-border)" }}
          >
            <button
              onClick={() => setShowSettings(!showSettings)}
              className="flex items-center gap-2 px-3 py-2 rounded-xl text-[12px] font-medium transition-all"
              style={{
                color: showSettings
                  ? "var(--amber-600)"
                  : "var(--text-muted)",
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              Settings
            </button>
          </div>
        </aside>

        {/* ─── Right Side ─── */}
        <main className="flex-1 h-full overflow-hidden">
          {viewMode === "context" ? (
            <ContextBrowser onClose={() => setViewMode("insights")} />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <CardDeck
                key={deckKey}
                filter={activeFilter}
                onRequestGenerate={handleGenerate}
                generating={generating}
              />
            </div>
          )}
        </main>

        {/* Onboarding modal — overlays the app, dismissable */}
        {onboardingStep !== "done" && onboardingStep !== "loading" && (
          <OnboardingCard onComplete={() => setOnboardingStep("done")} />
        )}
      </div>

      {/* ─── Settings slide-over ─── */}
      {showSettings && (
        <>
          <div
            className="fixed inset-0 z-[80]"
            onClick={() => setShowSettings(false)}
          />
          <div
            className="fixed z-[90] top-0 right-0 bottom-0 w-[520px] max-w-[90vw] flex flex-col animate-slide-in-right"
            style={{
              background: "var(--sidebar-bg)",
              backdropFilter: "blur(40px) saturate(180%)",
              WebkitBackdropFilter: "blur(40px) saturate(180%)",
              borderLeft: "1px solid var(--glass-border)",
              boxShadow: "-8px 0 40px rgba(0,0,0,0.15)",
            }}
          >
            {/* Header */}
            <div
              className="flex items-center justify-between px-5 py-3 shrink-0"
              style={{ borderBottom: "1px solid var(--glass-border)" }}
            >
              <span
                className="text-[13px] font-bold tracking-wider uppercase"
                style={{ color: "var(--text-heading)" }}
              >
                Settings
              </span>
              <button
                onClick={() => setShowSettings(false)}
                className="p-1.5 rounded-md transition-colors hover:opacity-70"
                style={{ color: "var(--text-faint)" }}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Tabs */}
            <div
              className="shrink-0 flex items-center gap-0.5 px-4 py-2 overflow-x-auto"
              style={{ borderBottom: "1px solid var(--glass-border)" }}
            >
              {([
                { id: "persona", label: "Persona" },
                { id: "sync", label: "Agent Sync" },
                { id: "automation", label: "Automations" },
                { id: "observability", label: "Observability" },
                { id: "context", label: "Auto-Context" },
                { id: "feed", label: "Feed" },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setSettingsTab(tab.id)}
                  className="shrink-0 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all"
                  style={{
                    background: settingsTab === tab.id ? "var(--glass-bg-hover)" : "transparent",
                    color: settingsTab === tab.id ? "var(--text-heading)" : "var(--text-faint)",
                    border: settingsTab === tab.id ? "1px solid var(--glass-border)" : "1px solid transparent",
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab content */}
            <div className="flex-1 overflow-y-auto scrollbar-thin">
              {settingsTab === "persona" && <PersonaPanel />}
              {settingsTab === "sync" && <AgentSyncPanel />}
              {settingsTab === "automation" && <AutomationPanel isVisible={true} onToggle={() => setShowSettings(false)} embedded />}
              {settingsTab === "observability" && <ObservabilityPanel isVisible={true} onToggle={() => setShowSettings(false)} debugEvents={debugEvents} onClearDebugEvents={clearDebugEvents} embedded />}
              {settingsTab === "context" && <AutoContextPanel />}
              {settingsTab === "feed" && <FeedSettingsPanel />}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ── Sidebar Icon ────────────────────────────────────────

function SidebarIcon({ name, active }: { name: string; active: boolean }) {
  const color = active ? "var(--text-heading)" : "var(--text-muted)";
  const props = {
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: color,
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  switch (name) {
    case "sparkles":
      return (
        <svg {...props}>
          <path d="M12 3l1.912 5.813a2 2 0 0 0 1.275 1.275L21 12l-5.813 1.912a2 2 0 0 0-1.275 1.275L12 21l-1.912-5.813a2 2 0 0 0-1.275-1.275L3 12l5.813-1.912a2 2 0 0 0 1.275-1.275L12 3z" />
        </svg>
      );
    case "heart":
      return (
        <svg {...props}>
          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
        </svg>
      );
    case "bookmark":
      return (
        <svg {...props}>
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
        </svg>
      );
    case "archive":
      return (
        <svg {...props}>
          <polyline points="21 8 21 21 3 21 3 8" />
          <rect x="1" y="3" width="22" height="5" />
          <line x1="10" y1="12" x2="14" y2="12" />
        </svg>
      );
    default:
      return null;
  }
}

