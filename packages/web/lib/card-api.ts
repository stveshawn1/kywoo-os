const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== "undefined" && !window.location.origin.includes(":3000")
    ? window.location.origin
    : "http://localhost:3001");

// ── Types ────────────────────────────────────────────────

export interface InsightCard {
  id: string;
  type: string;
  title: string | null;
  content: string;
  sourceContext: string | null;
  batchId: string | null;
  status: "active" | "liked" | "saved" | "dismissed";
  createdAt: string;
  interactedAt: string | null;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

export interface ContextStatus {
  totalCaptures: number;
  recentSummaryCount: number;
  lastCaptureAt: string | null;
  agentBreakdown: Record<string, number>;
}

// ── API Functions ────────────────────────────────────────

export async function fetchInsightCards(
  status?: string,
  limit?: number
): Promise<InsightCard[]> {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (limit) params.set("limit", String(limit));
  const qs = params.toString();
  const res = await fetch(
    `${API_BASE_URL}/api/insights${qs ? `?${qs}` : ""}`
  );
  if (!res.ok) throw new Error("Failed to fetch insight cards");
  const data = await res.json();
  return data.cards ?? data;
}

export async function generateInsights(): Promise<{ count: number }> {
  const res = await fetch(`${API_BASE_URL}/api/insights/generate`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to generate insights");
  return res.json();
}

export async function interactWithCard(
  cardId: string,
  action: string,
  dwellMs?: number
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/insights/${cardId}/interact`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, dwellMs }),
  });
  if (!res.ok) throw new Error("Failed to interact with card");
}

export async function fetchConversation(
  cardId: string
): Promise<ConversationMessage[]> {
  const res = await fetch(
    `${API_BASE_URL}/api/insights/${cardId}/conversation`
  );
  if (!res.ok) throw new Error("Failed to fetch conversation");
  const data = await res.json();
  return data.messages ?? data;
}

export async function sendCardMessage(
  cardId: string,
  message: string
): Promise<ConversationMessage[]> {
  const res = await fetch(
    `${API_BASE_URL}/api/insights/${cardId}/conversation`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    }
  );
  if (!res.ok) throw new Error("Failed to send message");
  const data = await res.json();
  return data.messages ?? data;
}

export async function quickCapture(
  content: string,
  source?: string
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/context/capture`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, source: source ?? "quick_capture" }),
  });
  if (!res.ok) throw new Error("Failed to capture");
}

export async function fetchContextStatus(): Promise<ContextStatus> {
  const res = await fetch(`${API_BASE_URL}/api/context/status`);
  if (!res.ok) throw new Error("Failed to fetch context status");
  return res.json();
}

// ── Context Captures ────────────────────────────────────

export interface ContextCapture {
  id: string;
  agentKind: string;
  sessionId: string | null;
  captureType: "user_message" | "summary" | "daily_digest" | "highlight";
  content: string;
  weight: number;
  timestamp: string;
}

export async function fetchCaptures(
  days?: number,
  type?: string,
  limit?: number
): Promise<ContextCapture[]> {
  const params = new URLSearchParams();
  if (days) params.set("days", String(days));
  if (type) params.set("type", type);
  if (limit) params.set("limit", String(limit));
  const qs = params.toString();
  const res = await fetch(
    `${API_BASE_URL}/api/context/captures${qs ? `?${qs}` : ""}`
  );
  if (!res.ok) throw new Error("Failed to fetch captures");
  const data = await res.json();
  return data.captures ?? data;
}

// ── Persona API ─────────────────────────────────────────

export interface SoulPresetSummary {
  id: string;
  name: string;
  nameZh: string;
  mbti: string;
  zodiac: string;
  emoji: string;
  tagline: string;
  taglineZh: string;
}

export interface SoulPresetFull extends SoulPresetSummary {
  content: string;
}

export interface PersonaDocument {
  docType: "soul" | "system" | "user_profile";
  content: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface PersonaStatus {
  soulInitialized: boolean;
  soulPreset: string | null;
  systemInitialized: boolean;
  userProfileInitialized: boolean;
  memoryEntries: number;
  pendingSoulInputs: number;
  setupComplete: boolean;
}

export interface MemoryEntry {
  id: string;
  content: string;
  category: string;
  tags: string[];
  sourceType: string;
  sourceRef: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OnboardingAnalysis {
  role: string;
  goals: string[];
  workStyle: string[];
  mbti: {
    type: string;
    dimensions: {
      ei: { lean: string; reason: string };
      sn: { lean: string; reason: string };
      tf: { lean: string; reason: string };
      jp: { lean: string; reason: string };
    };
    summary: string;
  } | null;
  suggestedPresetId: string;
  contextRichness: "rich" | "moderate" | "sparse";
}

export async function analyzeOnboarding(): Promise<OnboardingAnalysis> {
  const res = await fetch(`${API_BASE_URL}/api/persona/analyze-onboarding`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to analyze onboarding");
  return res.json();
}

export async function fetchPersonaStatus(): Promise<PersonaStatus> {
  const res = await fetch(`${API_BASE_URL}/api/persona/status`);
  if (!res.ok) throw new Error("Failed to fetch persona status");
  return res.json();
}

export async function fetchPresets(): Promise<SoulPresetSummary[]> {
  const res = await fetch(`${API_BASE_URL}/api/persona/presets`);
  if (!res.ok) throw new Error("Failed to fetch presets");
  return res.json();
}

export async function fetchPresetDetail(
  id: string
): Promise<SoulPresetFull> {
  const res = await fetch(`${API_BASE_URL}/api/persona/presets/${id}`);
  if (!res.ok) throw new Error("Failed to fetch preset");
  return res.json();
}

export async function initSoul(presetId: string): Promise<PersonaDocument> {
  const res = await fetch(`${API_BASE_URL}/api/persona/soul/init`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ presetId }),
  });
  if (!res.ok) throw new Error("Failed to init soul");
  return res.json();
}

export async function fetchDocument(
  docType: string
): Promise<PersonaDocument | null> {
  const res = await fetch(
    `${API_BASE_URL}/api/persona/documents/${docType}`
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to fetch document");
  return res.json();
}

export async function updateDocument(
  docType: string,
  content: string,
  metadata?: Record<string, unknown>
): Promise<PersonaDocument> {
  const res = await fetch(
    `${API_BASE_URL}/api/persona/documents/${docType}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, metadata }),
    }
  );
  if (!res.ok) throw new Error("Failed to update document");
  return res.json();
}

export async function fetchMemory(opts?: {
  category?: string;
  limit?: number;
}): Promise<MemoryEntry[]> {
  const params = new URLSearchParams();
  if (opts?.category) params.set("category", opts.category);
  if (opts?.limit) params.set("limit", String(opts.limit));
  const qs = params.toString();
  const res = await fetch(
    `${API_BASE_URL}/api/persona/memory${qs ? `?${qs}` : ""}`
  );
  if (!res.ok) throw new Error("Failed to fetch memory");
  return res.json();
}
