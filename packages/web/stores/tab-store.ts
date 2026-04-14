import { create } from "zustand";
import { immer } from "zustand/middleware/immer";

export interface Tab {
  id: string;
  title: string;
  rootMessageId: string;       // First user message in this conversation
  lastMessageId: string;       // Most recent message (for scroll position)
  createdAt: number;

  // Linking metadata — builds the graph
  linkedFrom?: {
    tabId: string;             // Which conversation this branched from
    messageId: string;         // Which specific message was annotated
    selectedText?: string;     // What text was selected
  };
}

interface TabState {
  tabs: Tab[];
  activeTabId: string | null;
  closedTabs: Tab[];

  // Actions
  openTab: (tab: Omit<Tab, "createdAt">) => void;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  updateTabLastMessage: (tabId: string, lastMessageId: string) => void;
  reopenTab: (tabId: string) => void;
  clearHistory: () => void;

  // Graph queries
  getLinkedTabs: (tabId: string) => Tab[];   // Get all tabs that branched from this one
  getParentTab: (tabId: string) => Tab | undefined;  // Get the tab this one branched from
}

export const useTabStore = create<TabState>()(
  immer((set, get) => ({
    tabs: [],
    activeTabId: null,
    closedTabs: [],

    openTab: (tab) => {
      set((state) => {
        const existingTab = state.tabs.find((t) => t.id === tab.id);
        if (existingTab) {
          state.activeTabId = tab.id;
          return;
        }

        state.tabs.push({
          ...tab,
          createdAt: Date.now(),
        });
        state.activeTabId = tab.id;
        state.closedTabs = state.closedTabs.filter((t) => t.id !== tab.id);
      });
    },

    closeTab: (tabId) => {
      set((state) => {
        const tabIndex = state.tabs.findIndex((t) => t.id === tabId);
        if (tabIndex === -1) return;

        const closedTab = state.tabs[tabIndex];
        state.closedTabs.unshift(closedTab);
        if (state.closedTabs.length > 20) {
          state.closedTabs = state.closedTabs.slice(0, 20);
        }

        state.tabs.splice(tabIndex, 1);

        if (state.activeTabId === tabId) {
          if (state.tabs.length > 0) {
            const newIndex = Math.min(tabIndex, state.tabs.length - 1);
            state.activeTabId = state.tabs[newIndex].id;
          } else {
            state.activeTabId = null;
          }
        }
      });
    },

    setActiveTab: (tabId) => {
      set((state) => {
        if (state.tabs.find((t) => t.id === tabId)) {
          state.activeTabId = tabId;
        }
      });
    },

    updateTabLastMessage: (tabId, lastMessageId) => {
      set((state) => {
        const tab = state.tabs.find((t) => t.id === tabId);
        if (tab) {
          tab.lastMessageId = lastMessageId;
        }
      });
    },

    reopenTab: (tabId) => {
      const { closedTabs, openTab } = get();
      const tab = closedTabs.find((t) => t.id === tabId);
      if (tab) {
        openTab(tab);
      }
    },

    clearHistory: () => {
      set((state) => {
        state.closedTabs = [];
      });
    },

    // Get all tabs that were created by annotating messages in this tab
    getLinkedTabs: (tabId) => {
      return get().tabs.filter((t) => t.linkedFrom?.tabId === tabId);
    },

    // Get the parent tab (the one this tab branched from)
    getParentTab: (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!tab?.linkedFrom) return undefined;
      return get().tabs.find((t) => t.id === tab.linkedFrom!.tabId);
    },
  }))
);
