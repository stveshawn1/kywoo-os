import { create } from "zustand";
import type { AgentInstallationStatus, AgentKind } from "@kywoo/shared";
import * as agentApi from "@/lib/agent-api";

interface AgentTask {
  taskId: string;
  agentKind: AgentKind;
  prompt: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  targetDocumentId?: string;
  targetFilename?: string;
  content: string;
  error?: string;
}

export interface DebugEvent {
  type: string;
  taskId: string;
  text?: string;
  message?: string;
  error?: string;
  summary?: string;
  timestamp: number;
}

interface AgentState {
  // Discovery
  agents: AgentInstallationStatus[];
  isDiscovering: boolean;

  // Mode
  isAgentMode: boolean;
  selectedAgent: AgentKind | null;

  // Tasks
  activeTasks: AgentTask[];

  // Debug
  debugEvents: DebugEvent[];
  showDebugPanel: boolean;

  // Default workspace root (project root)
  rootPath: string;
}

interface AgentActions {
  discoverAgents: () => Promise<void>;
  toggleAgentMode: () => void;
  selectAgent: (kind: AgentKind) => void;

  submitTask: (params: {
    prompt: string;
    targetDocumentId?: string;
    targetFilename?: string;
    context?: agentApi.QuickTaskParams["context"];
    onTextDelta?: (text: string) => void;
    onCompleted?: () => void;
    onFailed?: (error: string) => void;
  }) => Promise<string | null>;

  cancelTask: (taskId: string) => Promise<void>;
  clearCompletedTasks: () => void;
  toggleDebugPanel: () => void;
  clearDebugEvents: () => void;
}

type AgentStore = AgentState & AgentActions;

export const useAgentStore = create<AgentStore>()((set, get) => ({
  agents: [],
  isDiscovering: false,
  isAgentMode: true,
  selectedAgent: "claude_code",
  activeTasks: [],
  debugEvents: [],
  showDebugPanel: false,
  rootPath: process.env.NEXT_PUBLIC_PROJECT_ROOT || "",

  discoverAgents: async () => {
    set({ isDiscovering: true });
    try {
      const agents = await agentApi.discoverAgents();
      const firstAvailable = agents.find((a) => a.available);
      set({
        agents,
        isDiscovering: false,
        selectedAgent: firstAvailable?.kind ?? null,
      });
    } catch (e) {
      console.error("Failed to discover agents:", e);
      set({ isDiscovering: false });
    }
  },

  toggleAgentMode: () => {
    const { isAgentMode, agents, selectedAgent } = get();
    if (!isAgentMode && agents.length === 0) {
      get().discoverAgents();
    }
    set({
      isAgentMode: !isAgentMode,
      selectedAgent: !isAgentMode ? (selectedAgent || agents.find((a) => a.available)?.kind || null) : selectedAgent,
    });
  },

  selectAgent: (kind) => set({ selectedAgent: kind }),

  submitTask: async (params) => {
    const { selectedAgent, rootPath } = get();
    if (!selectedAgent) return null;

    try {
      const result = await agentApi.submitQuickAgentTask({
        agentKind: selectedAgent,
        prompt: params.prompt,
        rootPath,
        targetDocumentId: params.targetDocumentId,
        context: params.context,
      });

      const task: AgentTask = {
        taskId: result.taskId,
        agentKind: selectedAgent,
        prompt: params.prompt,
        status: "running",
        targetDocumentId: params.targetDocumentId,
        targetFilename: params.targetFilename,
        content: "",
      };

      set((state) => ({
        activeTasks: [...state.activeTasks, task],
      }));

      // Subscribe to SSE stream
      pushDebugEvent(result.taskId, "task_started", { message: `${selectedAgent}: ${params.prompt.slice(0, 60)}` });

      agentApi.streamAgentTask(result.taskId, {
        onTextDelta: (text) => {
          set((state) => ({
            activeTasks: state.activeTasks.map((t) =>
              t.taskId === result.taskId
                ? { ...t, content: t.content + text }
                : t
            ),
          }));
          pushDebugEvent(result.taskId, "text_delta", { text });
          params.onTextDelta?.(text);
        },
        onProgress: (message) => {
          set((state) => ({
            activeTasks: state.activeTasks.map((t) =>
              t.taskId === result.taskId ? { ...t, status: "running" } : t
            ),
          }));
          pushDebugEvent(result.taskId, "progress", { message });
        },
        onCompleted: (summary) => {
          set((state) => ({
            activeTasks: state.activeTasks.map((t) =>
              t.taskId === result.taskId ? { ...t, status: "completed" } : t
            ),
          }));
          pushDebugEvent(result.taskId, "completed", { summary });
          params.onCompleted?.();
        },
        onFailed: (error) => {
          set((state) => ({
            activeTasks: state.activeTasks.map((t) =>
              t.taskId === result.taskId ? { ...t, status: "failed", error } : t
            ),
          }));
          pushDebugEvent(result.taskId, "failed", { error });
          params.onFailed?.(error);
        },
      });

      return result.taskId;
    } catch (e) {
      const error = e instanceof Error ? e.message : "Unknown error";
      params.onFailed?.(error);
      return null;
    }
  },

  cancelTask: async (taskId) => {
    try {
      await agentApi.cancelAgentTask(taskId);
      set((state) => ({
        activeTasks: state.activeTasks.map((t) =>
          t.taskId === taskId ? { ...t, status: "cancelled" } : t
        ),
      }));
    } catch (e) {
      console.error("Failed to cancel task:", e);
    }
  },

  clearCompletedTasks: () => {
    set((state) => ({
      activeTasks: state.activeTasks.filter(
        (t) => t.status === "queued" || t.status === "running"
      ),
    }));
  },

  toggleDebugPanel: () => set((state) => ({ showDebugPanel: !state.showDebugPanel })),
  clearDebugEvents: () => set({ debugEvents: [] }),
}));

// Helper to push a debug event
function pushDebugEvent(taskId: string, type: string, data: Partial<DebugEvent>) {
  useAgentStore.setState((state) => ({
    debugEvents: [...state.debugEvents, { type, taskId, timestamp: Date.now(), ...data }],
  }));
}
