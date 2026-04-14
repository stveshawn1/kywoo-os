"use client";

import * as React from "react";
import {
  fetchPersonaStatus,
  fetchPresets,
  fetchDocument,
  updateDocument,
  initSoul,
  fetchMemory,
  type PersonaStatus,
  type SoulPresetSummary,
  type PersonaDocument,
  type MemoryEntry,
} from "@/lib/card-api";

export function PersonaPanel() {
  const [status, setStatus] = React.useState<PersonaStatus | null>(null);
  const [presets, setPresets] = React.useState<SoulPresetSummary[]>([]);
  const [soul, setSoul] = React.useState<PersonaDocument | null>(null);
  const [userProfile, setUserProfile] = React.useState<PersonaDocument | null>(null);
  const [memory, setMemory] = React.useState<MemoryEntry[]>([]);
  const [editingProfile, setEditingProfile] = React.useState(false);
  const [profileDraft, setProfileDraft] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [changingSoul, setChangingSoul] = React.useState(false);

  const loadData = React.useCallback(async () => {
    const [s, p, soulDoc, profileDoc, mem] = await Promise.all([
      fetchPersonaStatus().catch(() => null),
      fetchPresets().catch(() => []),
      fetchDocument("soul").catch(() => null),
      fetchDocument("user_profile").catch(() => null),
      fetchMemory({ limit: 20 }).catch(() => []),
    ]);
    setStatus(s);
    setPresets(p);
    setSoul(soulDoc);
    setUserProfile(profileDoc);
    setMemory(mem);
    if (profileDoc) setProfileDraft(profileDoc.content);
  }, []);

  React.useEffect(() => { loadData(); }, [loadData]);

  const currentPreset = React.useMemo(() => {
    if (!soul?.metadata) return null;
    const presetId = (soul.metadata as Record<string, unknown>).presetId as string;
    return presets.find((p) => p.id === presetId) || null;
  }, [soul, presets]);

  const handleChangeSoul = async (presetId: string) => {
    setSaving(true);
    try {
      await initSoul(presetId);
      setChangingSoul(false);
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      await updateDocument("user_profile", profileDraft);
      setEditingProfile(false);
      await loadData();
    } finally {
      setSaving(false);
    }
  };

  if (!status) {
    return <div className="p-6 text-sm" style={{ color: "var(--text-muted)" }}>Loading...</div>;
  }

  return (
    <div className="p-5 space-y-6">
      {/* ── Soul ──────────────────────────────── */}
      <section>
        <h3 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: "var(--text-faint)" }}>
          Soul — Kywoo&apos;s Personality
        </h3>
        {currentPreset && !changingSoul ? (
          <div
            className="rounded-xl p-4"
            style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
          >
            <div className="flex items-center gap-3 mb-2">
              <span className="text-2xl">{currentPreset.emoji}</span>
              <div>
                <div className="text-sm font-bold" style={{ color: "var(--text-heading)" }}>
                  {currentPreset.nameZh} — {currentPreset.name}
                </div>
                <div className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                  {currentPreset.mbti}
                </div>
              </div>
              <button
                onClick={() => setChangingSoul(true)}
                className="ml-auto text-[11px] px-3 py-1 rounded-lg"
                style={{ color: "var(--text-muted)", border: "1px solid var(--glass-border)" }}
              >
                Change
              </button>
            </div>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              {currentPreset.taglineZh}
            </p>
          </div>
        ) : changingSoul ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2 max-h-[300px] overflow-y-auto">
              {presets.map((p) => (
                <button
                  key={p.id}
                  onClick={() => handleChangeSoul(p.id)}
                  disabled={saving}
                  className="text-left p-3 rounded-xl transition-all hover:scale-[1.01]"
                  style={{
                    background: p.id === (currentPreset?.id) ? "var(--amber-500)" : "var(--glass-bg)",
                    border: "1px solid var(--glass-border)",
                    color: p.id === (currentPreset?.id) ? "white" : "var(--text-body)",
                  }}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span>{p.emoji}</span>
                    <span className="text-xs font-bold">{p.nameZh}</span>
                    <span className="text-[10px] ml-auto" style={{ color: "var(--text-faint)" }}>{p.mbti}</span>
                  </div>
                  <div className="text-[10px]" style={{ color: "var(--text-muted)" }}>{p.taglineZh}</div>
                </button>
              ))}
            </div>
            <button
              onClick={() => setChangingSoul(false)}
              className="text-[11px] px-3 py-1"
              style={{ color: "var(--text-muted)" }}
            >
              Cancel
            </button>
          </div>
        ) : (
          <div
            className="rounded-xl p-4 text-center"
            style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
          >
            <p className="text-xs mb-3" style={{ color: "var(--text-muted)" }}>
              No personality selected yet.
            </p>
            <button
              onClick={() => setChangingSoul(true)}
              className="px-4 py-2 rounded-xl text-xs font-bold"
              style={{ background: "var(--amber-500)", color: "white" }}
            >
              Choose Personality
            </button>
          </div>
        )}
      </section>

      {/* ── User Profile ──────────────────────── */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-bold uppercase tracking-widest" style={{ color: "var(--text-faint)" }}>
            User Profile
          </h3>
          {userProfile && !editingProfile && (
            <button
              onClick={() => { setEditingProfile(true); setProfileDraft(userProfile.content); }}
              className="text-[11px] px-2 py-0.5 rounded"
              style={{ color: "var(--text-muted)" }}
            >
              Edit
            </button>
          )}
        </div>
        {editingProfile ? (
          <div className="space-y-2">
            <textarea
              value={profileDraft}
              onChange={(e) => setProfileDraft(e.target.value)}
              rows={10}
              className="w-full rounded-xl px-4 py-3 text-xs resize-none focus:outline-none"
              style={{
                background: "var(--glass-bg)",
                border: "1px solid var(--glass-border)",
                color: "var(--text-body)",
                fontFamily: "monospace",
              }}
            />
            <div className="flex gap-2">
              <button
                onClick={handleSaveProfile}
                disabled={saving}
                className="px-4 py-1.5 rounded-lg text-[11px] font-bold"
                style={{ background: "var(--amber-500)", color: "white" }}
              >
                {saving ? "Saving..." : "Save"}
              </button>
              <button
                onClick={() => setEditingProfile(false)}
                className="px-4 py-1.5 rounded-lg text-[11px]"
                style={{ color: "var(--text-muted)" }}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : userProfile ? (
          <div
            className="rounded-xl p-4 text-xs whitespace-pre-wrap max-h-[200px] overflow-y-auto"
            style={{
              background: "var(--glass-bg)",
              border: "1px solid var(--glass-border)",
              color: "var(--text-body)",
            }}
          >
            {userProfile.content}
          </div>
        ) : (
          <div
            className="rounded-xl p-4 text-center"
            style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
          >
            <p className="text-xs mb-2" style={{ color: "var(--text-muted)" }}>
              No profile yet. Kywoo will learn about you over time.
            </p>
          </div>
        )}
      </section>

      {/* ── Memory ────────────────────────────── */}
      <section>
        <h3 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: "var(--text-faint)" }}>
          Memory — What Kywoo Has Learned ({status.memoryEntries} entries)
        </h3>
        {memory.length > 0 ? (
          <div className="space-y-2 max-h-[300px] overflow-y-auto">
            {memory.map((m) => (
              <div
                key={m.id}
                className="rounded-xl p-3"
                style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                    style={{
                      background: "var(--glass-bg-hover)",
                      color: "var(--amber-500)",
                    }}
                  >
                    {m.category}
                  </span>
                  {m.tags.map((t) => (
                    <span key={t} className="text-[10px]" style={{ color: "var(--text-faint)" }}>#{t}</span>
                  ))}
                  <span className="ml-auto text-[10px]" style={{ color: "var(--text-faint)" }}>
                    {m.createdAt.slice(0, 10)}
                  </span>
                </div>
                <p className="text-xs" style={{ color: "var(--text-body)" }}>{m.content}</p>
              </div>
            ))}
          </div>
        ) : (
          <div
            className="rounded-xl p-4 text-center"
            style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
          >
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>
              No memories yet. Kywoo will build understanding as it observes your work.
            </p>
          </div>
        )}
      </section>

      {/* ── Stats ─────────────────────────────── */}
      <section>
        <h3 className="text-xs font-bold uppercase tracking-widest mb-3" style={{ color: "var(--text-faint)" }}>
          Status
        </h3>
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: "Soul", value: status.soulInitialized ? "Active" : "Not set", ok: status.soulInitialized },
            { label: "User Profile", value: status.userProfileInitialized ? "Active" : "Not set", ok: status.userProfileInitialized },
            { label: "Memory", value: `${status.memoryEntries} entries`, ok: status.memoryEntries > 0 },
            { label: "Soul Signals", value: `${status.pendingSoulInputs} pending`, ok: true },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl px-3 py-2"
              style={{ background: "var(--glass-bg)", border: "1px solid var(--glass-border)" }}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: item.ok ? "var(--success)" : "var(--text-faint)" }}
                />
                <span className="text-[10px] font-medium" style={{ color: "var(--text-faint)" }}>{item.label}</span>
              </div>
              <div className="text-xs font-semibold mt-0.5" style={{ color: "var(--text-heading)" }}>
                {item.value}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
