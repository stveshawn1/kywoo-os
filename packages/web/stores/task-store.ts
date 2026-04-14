import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import { generateId } from "@/lib/utils";

export interface FollowUpTask {
  id: string;
  question: string;
  selectedText: string;
  /** The document where text was selected */
  sourceFilename: string;
  /** The new document being created for this follow-up */
  targetFilename: string;
  status: "pending" | "streaming" | "completed" | "error";
  /** Accumulated AI response content */
  content: string;
  createdAt: number;
}

interface TaskState {
  tasks: FollowUpTask[];
  /** Currently viewed task in the panel (for streaming preview) */
  activePreviewId: string | null;
}

interface TaskActions {
  addTask: (params: {
    question: string;
    selectedText: string;
    sourceFilename: string;
    targetFilename: string;
  }) => string;
  updateStatus: (taskId: string, status: FollowUpTask["status"]) => void;
  appendContent: (taskId: string, chunk: string) => void;
  setActivePreview: (taskId: string | null) => void;
  removeTask: (taskId: string) => void;
  /** Get all tasks for a specific source file */
  getTasksForFile: (filename: string) => FollowUpTask[];
  /** Get active (non-completed) task count */
  getActiveCount: () => number;
}

type TaskStore = TaskState & TaskActions;

export const useTaskStore = create<TaskStore>()(
  immer((set, get) => ({
    tasks: [],
    activePreviewId: null,

    addTask: ({ question, selectedText, sourceFilename, targetFilename }) => {
      const id = generateId();
      set((s) => {
        s.tasks.push({
          id,
          question,
          selectedText,
          sourceFilename,
          targetFilename,
          status: "pending",
          content: "",
          createdAt: Date.now(),
        });
      });
      return id;
    },

    updateStatus: (taskId, status) => {
      set((s) => {
        const task = s.tasks.find((t) => t.id === taskId);
        if (task) task.status = status;
      });
    },

    appendContent: (taskId, chunk) => {
      set((s) => {
        const task = s.tasks.find((t) => t.id === taskId);
        if (task) task.content += chunk;
      });
    },

    setActivePreview: (taskId) => {
      set((s) => { s.activePreviewId = taskId; });
    },

    removeTask: (taskId) => {
      set((s) => {
        s.tasks = s.tasks.filter((t) => t.id !== taskId);
        if (s.activePreviewId === taskId) s.activePreviewId = null;
      });
    },

    getTasksForFile: (filename) => {
      return get().tasks.filter((t) => t.sourceFilename === filename);
    },

    getActiveCount: () => {
      return get().tasks.filter((t) => t.status === "pending" || t.status === "streaming").length;
    },
  }))
);
