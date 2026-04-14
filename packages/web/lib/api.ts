import type {
  Annotation,
  ChatMessage,
  DocumentAnchor,
  StreamEvent,
  StructuredDocument,
} from "@kywoo/shared";

// Server URL - can be local or remote
function getApiBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window === "undefined") return "http://localhost:3001";
  const origin = window.location.origin;
  // Dev mode: Next.js on port 3000 (localhost or network IP) → API on localhost:3001
  if (origin.includes(":3000")) return "http://localhost:3001";
  // Packaged mode: same origin serves both static files and API
  return origin;
}
const API_BASE_URL = getApiBaseUrl();

interface StreamCallbacks {
  onToken: (token: string) => void;
  onComplete: (sessionId?: string) => void;
  onError: (error: Error) => void;
}

interface ChatRequest {
  sessionId?: string;
  messages: ChatMessage[];
  provider?: "claude";
  systemPrompt?: string;
}

/**
 * Stream chat with the Kywoo server
 */
// Fetch screen context from desktop auto-context if available
async function getScreenContext(): Promise<string | undefined> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const kd = (window as any)?.kywooDesktop;
    if (!kd?.autoContext?.getRecent) return undefined;
    const isReady = await kd.autoContext.isReady();
    if (!isReady) return undefined;
    const config = await kd.autoContext.getConfig();
    if (!config?.enabled) return undefined;
    const recent = await kd.autoContext.getRecent(3);
    if (!Array.isArray(recent) || recent.length === 0) return undefined;
    // Format as readable context
    return recent.map((r: Record<string, unknown>) => {
      const ago = Math.round((Date.now() / 1000 - (r.last_seen as number)) / 60);
      const parts = [`App: ${r.app} | Title: ${r.title}`];
      if (r.url) parts.push(`URL: ${r.url}`);
      parts.push(`${ago}m ago`);
      if (r.content) parts.push(`Content: ${String(r.content).slice(0, 300)}`);
      return parts.join(' | ');
    }).join('\n');
  } catch {
    return undefined;
  }
}

export async function streamChat(
  messages: ChatMessage[],
  callbacks: StreamCallbacks,
  options?: {
    sessionId?: string;
    systemPrompt?: string;
  }
): Promise<void> {
  try {
    // Fetch screen context for desktop auto-context injection
    const screenContext = await getScreenContext();

    const request: ChatRequest & { screenContext?: string } = {
      sessionId: options?.sessionId,
      messages,
      provider: "claude",
      systemPrompt: options?.systemPrompt,
      ...(screenContext ? { screenContext } : {}),
    };

    const response = await fetch(`${API_BASE_URL}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || "Failed to get response");
    }

    const sessionId = response.headers.get("X-Session-Id") || undefined;
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error("No response body");
    }

    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");

      // Keep the last incomplete line in buffer
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const data = line.slice(6).trim();
          if (!data) continue;

          try {
            const event: StreamEvent = JSON.parse(data);

            switch (event.type) {
              case "text":
                if (event.content) {
                  callbacks.onToken(event.content);
                }
                break;
              case "done":
                callbacks.onComplete(sessionId);
                return;
              case "error":
                throw new Error(event.error || "Unknown streaming error");
            }
          } catch (parseError) {
            if (parseError instanceof SyntaxError) {
              continue;
            }
            throw parseError;
          }
        }
      }
    }

    callbacks.onComplete(sessionId);
  } catch (error) {
    callbacks.onError(
      error instanceof Error ? error : new Error("Unknown error")
    );
  }
}

/**
 * Build conversation history from ancestor messages
 */
export function buildConversationHistory(
  ancestors: Array<{ content: string; role: "user" | "assistant" }>
): ChatMessage[] {
  return ancestors.map((msg) => ({
    role: msg.role,
    content: msg.content,
  }));
}

/**
 * List all sessions
 */
export async function listSessions(): Promise<
  { id: string; title?: string; updatedAt: number }[]
> {
  const response = await fetch(`${API_BASE_URL}/api/sessions`);
  if (!response.ok) {
    throw new Error("Failed to list sessions");
  }
  const data = await response.json();
  return data.sessions;
}

/**
 * Delete a session
 */
export async function deleteSession(sessionId: string): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/api/sessions/${sessionId}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error("Failed to delete session");
  }
}

/**
 * Check server health
 */
export async function checkServerHealth(): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE_URL}/health`);
    return response.ok;
  } catch {
    return false;
  }
}

// ============================================
// File System API
// ============================================

export interface FileInfo {
  filename: string;
  id?: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  size: number;
  parentDocumentId?: string;
  originAnnotationId?: string;
  status?: "draft" | "streaming" | "ready" | "archived";
  sourceType?: "human" | "ai_root" | "ai_followup" | "imported_markdown" | "synced_file";
  syncState?: "synced" | "dirty" | "error";
}

export interface FileDetail extends FileInfo {
  content: string;
  meta: Record<string, string>;
  structuredContent?: StructuredDocument;
  annotations: Annotation[];
}

// ── Knowledge Spaces ──────────────────────────────────────

export interface KnowledgeSpace {
  id: string;
  name: string;
  slug: string;
  icon?: string;
  isDefault: boolean;
  createdAt: string;
}

export async function listSpaces(): Promise<KnowledgeSpace[]> {
  const res = await fetch(`${API_BASE_URL}/api/spaces`);
  if (!res.ok) throw new Error("Failed to list spaces");
  const data = await res.json();
  return data.spaces;
}

export async function createSpaceApi(name: string, icon?: string): Promise<KnowledgeSpace> {
  const res = await fetch(`${API_BASE_URL}/api/spaces`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, icon }),
  });
  if (!res.ok) throw new Error("Failed to create space");
  return res.json();
}

export async function updateSpaceApi(id: string, updates: { name?: string; icon?: string }): Promise<KnowledgeSpace> {
  const res = await fetch(`${API_BASE_URL}/api/spaces/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error("Failed to update space");
  return res.json();
}

export async function deleteSpaceApi(id: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/spaces/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error("Failed to delete space");
}

// ── Files ─────────────────────────────────────────────────

export async function listFiles(spaceId?: string): Promise<FileInfo[]> {
  const url = spaceId
    ? `${API_BASE_URL}/api/files?spaceId=${encodeURIComponent(spaceId)}`
    : `${API_BASE_URL}/api/files`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to list files");
  const data = await res.json();
  return data.files;
}

export async function getFile(filename: string): Promise<FileDetail> {
  const res = await fetch(`${API_BASE_URL}/api/files/${encodeURIComponent(filename)}`);
  if (!res.ok) throw new Error("File not found");
  return res.json();
}

export async function createFile(
  title: string,
  content: string,
  opts?: { parentDocumentId?: string; originAnnotationId?: string; spaceId?: string }
): Promise<FileInfo> {
  const res = await fetch(`${API_BASE_URL}/api/files`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title,
      content,
      parent: opts?.parentDocumentId,
      originAnnotationId: opts?.originAnnotationId,
      spaceId: opts?.spaceId,
    }),
  });
  if (!res.ok) throw new Error("Failed to create file");
  return res.json();
}

export async function updateFile(
  filename: string,
  content: string,
  title?: string
): Promise<{ filename: string; updatedAt: string }> {
  const res = await fetch(`${API_BASE_URL}/api/files/${encodeURIComponent(filename)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content, title }),
  });
  if (!res.ok) throw new Error("Failed to save file");
  return res.json();
}

export async function deleteFile(filename: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/files/${encodeURIComponent(filename)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error("Failed to delete file");
}

export async function moveFile(
  filename: string,
  parentId: string | null,
  opts?: { beforeId?: string; afterId?: string }
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/files/${encodeURIComponent(filename)}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parentId, ...opts }),
  });
  if (!res.ok) throw new Error("Failed to move file");
}

export async function copyFile(filename: string): Promise<FileInfo> {
  const res = await fetch(`${API_BASE_URL}/api/files/${encodeURIComponent(filename)}/copy`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to copy file");
  return res.json();
}

export async function updateAnnotationStatus(
  annotationId: string,
  status: "pending" | "streaming" | "completed" | "error"
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/annotations/${encodeURIComponent(annotationId)}/status`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status }),
  });
  if (!res.ok) {
    console.error("Failed to update annotation status");
  }
}

// ============================================
// Asset API
// ============================================

export async function uploadAsset(
  filename: string,
  data: string,      // base64 data (without data URL prefix)
  mediaType: string   // e.g. image/png
): Promise<{ filename: string; relativePath: string; url: string; size: number }> {
  const res = await fetch(`${API_BASE_URL}/api/files/${encodeURIComponent(filename)}/assets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data, mediaType }),
  });
  if (!res.ok) throw new Error("Failed to upload asset");
  return res.json();
}

export async function createAnnotation(
  documentId: string,
  payload: {
    selectedText: string;
    anchor?: DocumentAnchor;
    kind?: "follow_up" | "comment" | "ai_action";
    status?: "pending" | "streaming" | "completed" | "error";
    commentText?: string;
  }
): Promise<Annotation> {
  const res = await fetch(`${API_BASE_URL}/api/documents/${encodeURIComponent(documentId)}/annotations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: "Failed to create annotation" }));
    throw new Error(error.error || "Failed to create annotation");
  }
  return res.json();
}
