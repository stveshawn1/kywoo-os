import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import type { NavigationState } from "@/types";

interface NavigationActions {
  // Navigate to a specific message
  navigateTo: (messageId: string, threadPath: string[]) => void;

  // Navigate to root (clear focus)
  navigateToRoot: () => void;

  // Check if a message is in the current focus path
  isInFocusPath: (messageId: string) => boolean;
}

type NavigationStore = NavigationState & NavigationActions;

export const useNavigationStore = create<NavigationStore>()(
  immer((set, get) => ({
    currentMessageId: null,
    focusedThreadPath: [],

    navigateTo: (messageId, threadPath) => {
      set({
        currentMessageId: messageId,
        focusedThreadPath: threadPath,
      });
    },

    navigateToRoot: () => {
      set({
        currentMessageId: null,
        focusedThreadPath: [],
      });
    },

    isInFocusPath: (messageId) => {
      return get().focusedThreadPath.includes(messageId);
    },
  }))
);
