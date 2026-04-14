import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import type { Message, MessageState, ContextAncestor } from "@/types";
import { generateId } from "@/lib/utils";

interface MessageActions {
  // Add a new message
  addMessage: (
    content: string,
    role: "user" | "assistant",
    parentId: string | null,
    source?: Message["source"]
  ) => string;

  // Update message content (for streaming)
  updateMessageContent: (id: string, content: string) => void;

  // Update message status
  updateMessageStatus: (id: string, status: Message["status"]) => void;

  // Get all ancestors of a message (for context chain)
  getAncestors: (messageId: string) => ContextAncestor[];

  // Get direct children of a message
  getChildren: (messageId: string) => Message[];

  // Get a single message
  getMessage: (id: string) => Message | undefined;

  // Get thread path from root to given message
  getThreadPath: (messageId: string) => string[];

  // Clear all messages
  clearMessages: () => void;
}

type MessageStore = MessageState & MessageActions;

export const useMessageStore = create<MessageStore>()(
  immer((set, get) => ({
    messages: {},
    rootIds: [],

    addMessage: (content, role, parentId, source) => {
      const id = generateId();
      const parentMessage = parentId ? get().messages[parentId] : null;
      const depth = parentMessage ? parentMessage.depth + 1 : 0;

      const newMessage: Message = {
        id,
        parent_id: parentId,
        content,
        role,
        created_at: Date.now(),
        source,
        children_ids: [],
        depth,
        status: role === "user" ? "completed" : "pending",
      };

      set((state) => {
        state.messages[id] = newMessage;

        if (parentId === null) {
          state.rootIds.push(id);
        } else if (state.messages[parentId]) {
          state.messages[parentId].children_ids.push(id);
        }
      });

      return id;
    },

    updateMessageContent: (id, content) => {
      set((state) => {
        if (state.messages[id]) {
          state.messages[id].content = content;
        }
      });
    },

    updateMessageStatus: (id, status) => {
      set((state) => {
        if (state.messages[id]) {
          state.messages[id].status = status;
        }
      });
    },

    getAncestors: (messageId) => {
      const ancestors: ContextAncestor[] = [];
      let currentId: string | null = messageId;

      while (currentId) {
        const msg: Message | undefined = get().messages[currentId];
        if (!msg) break;

        ancestors.unshift({
          id: msg.id,
          content: msg.content,
          role: msg.role,
          depth: msg.depth,
        });

        currentId = msg.parent_id;
      }

      return ancestors;
    },

    getChildren: (messageId) => {
      const msg: Message | undefined = get().messages[messageId];
      if (!msg) return [];

      return msg.children_ids
        .map((id) => get().messages[id])
        .filter((m): m is Message => m !== undefined);
    },

    getMessage: (id) => {
      return get().messages[id];
    },

    getThreadPath: (messageId) => {
      const path: string[] = [];
      let currentId: string | null = messageId;

      while (currentId) {
        path.unshift(currentId);
        const msg: Message | undefined = get().messages[currentId];
        currentId = msg?.parent_id ?? null;
      }

      return path;
    },

    clearMessages: () => {
      set({ messages: {}, rootIds: [] });
    },
  }))
);
