import type { AgentInstallationStatus, AgentKind, AgentTask, AgentTaskEvent } from "@kywoo/shared";

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || (typeof window !== "undefined" && !window.location.origin.includes(":3000") ? window.location.origin : "http://localhost:3001");

export async function discoverAgents(): Promise<AgentInstallationStatus[]> {
  const res = await fetch(`${API_BASE_URL}/api/agents/discover`);
  if (!res.ok) throw new Error("Failed to discover agents");
  const data = await res.json();
  return data.agents;
}

export interface QuickTaskParams {
  agentKind: AgentKind;
  prompt: string;
  rootPath: string;
  targetDocumentId?: string;
  context?: {
    currentDocumentMarkdown?: string;
    selectedText?: string;
    projectStructure?: string[];
  };
}

export async function submitQuickAgentTask(
  params: QuickTaskParams
): Promise<{ taskId: string; workspaceId: string; task: AgentTask }> {
  const res = await fetch(`${API_BASE_URL}/api/agent-tasks/quick`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: "Failed to start agent task" }));
    throw new Error(error.error || "Failed to start agent task");
  }
  return res.json();
}

export async function cancelAgentTask(taskId: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/agent-tasks/${encodeURIComponent(taskId)}/cancel`, {
    method: "POST",
  });
  if (!res.ok) throw new Error("Failed to cancel task");
}

export interface AgentStreamCallbacks {
  onTextDelta: (text: string) => void;
  onProgress: (message: string) => void;
  onCompleted: (summary?: string) => void;
  onFailed: (error: string) => void;
}

/**
 * Subscribe to agent task SSE stream. Returns unsubscribe function.
 */
export function streamAgentTask(
  taskId: string,
  callbacks: AgentStreamCallbacks
): () => void {
  const url = `${API_BASE_URL}/api/agent-tasks/${encodeURIComponent(taskId)}/stream`;
  const eventSource = new EventSource(url);

  eventSource.onmessage = (e) => {
    try {
      const event: AgentTaskEvent = JSON.parse(e.data);
      switch (event.type) {
        case "text_delta":
          callbacks.onTextDelta(event.text);
          break;
        case "progress":
          callbacks.onProgress(event.message);
          break;
        case "completed":
          callbacks.onCompleted(event.summary);
          eventSource.close();
          break;
        case "failed":
          callbacks.onFailed(event.error);
          eventSource.close();
          break;
      }
    } catch {
      // Ignore parse errors
    }
  };

  eventSource.onerror = () => {
    eventSource.close();
  };

  return () => eventSource.close();
}
