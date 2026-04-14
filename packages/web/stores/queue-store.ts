import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import type { QueueItem, QueueState } from "@/types";
import { generateId } from "@/lib/utils";

interface QueueActions {
  // Add a new question to the queue
  enqueue: (question: string, parentMessageId: string) => string;

  // Update queue item status
  updateStatus: (id: string, status: QueueItem["status"]) => void;

  // Set result message ID when AI response is ready
  setResultMessageId: (id: string, resultMessageId: string) => void;

  // Remove completed items from queue
  removeCompleted: () => void;

  // Clear the "new completed" flag (after user acknowledges)
  clearNewCompletedFlag: () => void;

  // Get queue items by status
  getByStatus: (status: QueueItem["status"]) => QueueItem[];

  // Get all pending/processing count
  getActiveCount: () => number;

  // Get completed count
  getCompletedCount: () => number;
}

type QueueStore = QueueState & QueueActions;

export const useQueueStore = create<QueueStore>()(
  immer((set, get) => ({
    items: [],
    hasNewCompleted: false,

    enqueue: (question, parentMessageId) => {
      const id = generateId();

      const newItem: QueueItem = {
        id,
        question,
        parent_message_id: parentMessageId,
        status: "queued",
        created_at: Date.now(),
      };

      set((state) => {
        state.items.push(newItem);
      });

      return id;
    },

    updateStatus: (id, status) => {
      set((state) => {
        const item = state.items.find((i) => i.id === id);
        if (item) {
          item.status = status;

          // Trigger badge animation when item completes
          if (status === "completed") {
            state.hasNewCompleted = true;
          }
        }
      });
    },

    setResultMessageId: (id, resultMessageId) => {
      set((state) => {
        const item = state.items.find((i) => i.id === id);
        if (item) {
          item.result_message_id = resultMessageId;
        }
      });
    },

    removeCompleted: () => {
      set((state) => {
        state.items = state.items.filter((i) => i.status !== "completed");
      });
    },

    clearNewCompletedFlag: () => {
      set({ hasNewCompleted: false });
    },

    getByStatus: (status) => {
      return get().items.filter((i) => i.status === status);
    },

    getActiveCount: () => {
      return get().items.filter(
        (i) => i.status === "queued" || i.status === "processing"
      ).length;
    },

    getCompletedCount: () => {
      return get().items.filter((i) => i.status === "completed").length;
    },
  }))
);
