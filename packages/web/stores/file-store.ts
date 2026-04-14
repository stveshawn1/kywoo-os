import { create } from "zustand";
import { immer } from "zustand/middleware/immer";
import * as api from "@/lib/api";
import type { Annotation, StructuredDocument } from "@kywoo/shared";

// ── localStorage persistence for UI state across refreshes ──
const STORAGE_KEY = "kywoo_ui_state";

interface PersistedUIState {
  currentSpaceId: string | null;
  currentFilename: string | null;
  expandedIds: string[];
  scrollTop: number;
}

function loadPersistedState(): Partial<PersistedUIState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function persistState(patch: Partial<PersistedUIState>): void {
  if (typeof window === "undefined") return;
  try {
    const current = loadPersistedState();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...patch }));
  } catch { /* quota exceeded, etc */ }
}

export { loadPersistedState, persistState };

export interface NoteFile {
  filename: string;
  /** Stable UUID, never changes */
  id?: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  size: number;
  isStreaming?: boolean;
  parentDocumentId?: string;
  originAnnotationId?: string;
  status?: "draft" | "streaming" | "ready" | "archived";
  sourceType?: "human" | "ai_root" | "ai_followup" | "imported_markdown" | "synced_file";
  syncState?: "synced" | "dirty" | "error";
  annotations: Annotation[];
  structuredContent?: StructuredDocument;
}

interface FileState {
  files: NoteFile[];
  currentFilename: string | null;
  currentSpaceId: string | null;
  spaces: api.KnowledgeSpace[];
  isLoading: boolean;
  isSaving: boolean;
}

interface FileActions {
  loadSpaces: () => Promise<void>;
  setCurrentSpace: (spaceId: string) => void;
  loadFiles: () => Promise<void>;
  openFile: (filename: string) => Promise<void>;
  /** Open a file by its UUID */
  openFileById: (id: string) => Promise<void>;
  createFile: (
    title: string,
    content: string,
    switchTo?: boolean,
    opts?: { parentDocumentId?: string; originAnnotationId?: string; spaceId?: string }
  ) => Promise<{ filename: string; id: string }>;
  updateContent: (content: string) => void;
  saveFile: (filename?: string, content?: string) => Promise<void>;
  deleteFile: (filename: string) => Promise<void>;
  updateTitle: (title: string) => void;
  setStreaming: (filename: string, streaming: boolean) => void;
  appendContent: (filename: string, chunk: string) => void;
  setFileContent: (filename: string, content: string) => Promise<void>;
  closeFile: () => void;
  /** Force re-fetch file data from server (bypasses cache) */
  refreshFile: (filename: string) => Promise<void>;
  /** Resolve a UUID to a filename */
  resolveId: (id: string) => string | undefined;
}

type FileStore = FileState & FileActions;

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export const useFileStore = create<FileStore>()(
  immer((set, get) => ({
    files: [],
    currentFilename: null,
    currentSpaceId: null,
    spaces: [],
    isLoading: false,
    isSaving: false,

    loadSpaces: async () => {
      try {
        const spaces = await api.listSpaces();
        const persisted = loadPersistedState();
        set((s) => {
          s.spaces = spaces;
          if (!s.currentSpaceId && spaces.length > 0) {
            // Restore persisted space, fallback to Notes, then first
            if (persisted.currentSpaceId && spaces.some((sp) => sp.id === persisted.currentSpaceId)) {
              s.currentSpaceId = persisted.currentSpaceId;
            } else {
              const notes = spaces.find((sp) => sp.slug === "notes");
              s.currentSpaceId = notes?.id || spaces[0].id;
            }
          }
        });
      } catch (e) {
        console.error("Failed to load spaces:", e);
      }
    },

    setCurrentSpace: (spaceId) => {
      set((s) => {
        s.currentSpaceId = spaceId;
        s.currentFilename = null;
      });
      persistState({ currentSpaceId: spaceId, currentFilename: null });
      get().loadFiles();
    },

    loadFiles: async () => {
      try {
        const { currentSpaceId } = get();
        const files = await api.listFiles(currentSpaceId || undefined);
        const persisted = loadPersistedState();
        set((s) => {
          s.files = files.map((f) => {
            const existing = s.files.find((e) => e.filename === f.filename);
            return existing
              ? {
                  ...f,
                  content: existing.content,
                  isStreaming: existing.isStreaming,
                  annotations: existing.annotations,
                  structuredContent: existing.structuredContent,
                }
              : { ...f, content: "", annotations: [], structuredContent: undefined };
          });
          // Restore last opened file if not already set
          if (!s.currentFilename && persisted.currentFilename) {
            if (s.files.some((f) => f.filename === persisted.currentFilename)) {
              s.currentFilename = persisted.currentFilename;
            }
          }
        });
        // Auto-open the restored file to load its content
        const { currentFilename } = get();
        if (currentFilename && !get().files.find((f) => f.filename === currentFilename)?.content) {
          get().openFile(currentFilename);
        }
      } catch (e) {
        console.error("Failed to load files:", e);
      }
    },

    openFile: async (filename) => {
      const existingFile = get().files.find((f) => f.filename === filename);
      if (existingFile && (existingFile.isStreaming || existingFile.content)) {
        set((s) => { s.currentFilename = filename; });
        persistState({ currentFilename: filename });
        return;
      }

      set((s) => { s.isLoading = true; });
      try {
        const data = await api.getFile(filename);
        persistState({ currentFilename: filename });
        set((s) => {
          s.currentFilename = filename;
          const idx = s.files.findIndex((f) => f.filename === filename);
          if (idx >= 0) {
            if (!s.files[idx].isStreaming) {
              s.files[idx].content = data.content;
            }
            s.files[idx].title = data.title;
            if (data.id) s.files[idx].id = data.id;
            s.files[idx].annotations = data.annotations || [];
            s.files[idx].structuredContent = data.structuredContent;
            s.files[idx].parentDocumentId = data.parentDocumentId ?? data.meta?.parent;
            s.files[idx].originAnnotationId = data.originAnnotationId ?? data.meta?.origin_annotation;
            s.files[idx].status = data.status ?? s.files[idx].status;
            s.files[idx].sourceType = data.sourceType ?? s.files[idx].sourceType;
            s.files[idx].syncState = data.syncState ?? s.files[idx].syncState;
          } else {
            s.files.push({
              filename,
              id: data.id,
              title: data.title,
              content: data.content,
              createdAt: data.createdAt,
              updatedAt: data.updatedAt,
              size: 0,
              parentDocumentId: data.parentDocumentId ?? data.meta?.parent,
              originAnnotationId: data.originAnnotationId ?? data.meta?.origin_annotation,
              annotations: data.annotations || [],
              structuredContent: data.structuredContent,
            });
          }
          s.isLoading = false;
        });
      } catch (e) {
        console.error("Failed to open file:", e);
        set((s) => { s.isLoading = false; });
      }
    },

    openFileById: async (id) => {
      const file = get().files.find((f) => f.id === id);
      if (file) {
        get().openFile(file.filename);
      }
    },

    createFile: async (title, content, switchTo = true, opts?) => {
      try {
        const spaceId = opts?.spaceId || get().currentSpaceId || undefined;
        const data = await api.createFile(title, content, { ...opts, spaceId });
        const newFile: NoteFile = {
          filename: data.filename,
          id: data.id,
          title: data.title || title,
          content,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
          size: data.size,
          parentDocumentId: opts?.parentDocumentId,
          originAnnotationId: opts?.originAnnotationId,
          annotations: [],
          structuredContent: undefined,
          status: data.status,
          sourceType: data.sourceType,
          syncState: data.syncState,
        };
        set((s) => {
          s.files.unshift(newFile);
          if (switchTo) s.currentFilename = data.filename;
        });
        return { filename: data.filename, id: data.id || "" };
      } catch (e) {
        console.error("Failed to create file:", e);
        return { filename: "", id: "" };
      }
    },

    updateContent: (content) => {
      const { currentFilename } = get();
      if (!currentFilename) return;
      set((s) => {
        const file = s.files.find((f) => f.filename === currentFilename);
        if (file) file.content = content;
      });
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { get().saveFile(); }, 1000);
    },

    saveFile: async (filename?: string, content?: string) => {
      const state = get();
      const targetFilename = filename || state.currentFilename;
      if (!targetFilename) return;
      const file = state.files.find((f) => f.filename === targetFilename);
      if (!file) return; // File was deleted, skip save
      const targetContent = content ?? file.content;
      if (targetContent === undefined) return;

      set((s) => { s.isSaving = true; });
      try {
        await api.updateFile(targetFilename, targetContent, file?.title);
        set((s) => {
          const f = s.files.find((f) => f.filename === targetFilename);
          if (f) f.updatedAt = new Date().toISOString();
          s.isSaving = false;
        });
      } catch (e) {
        console.error("Failed to save file:", e);
        set((s) => { s.isSaving = false; });
      }
    },

    deleteFile: async (filename) => {
      // Cancel any pending auto-save for this file
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      try {
        await api.deleteFile(filename);
        set((s) => {
          s.files = s.files.filter((f) => f.filename !== filename);
          if (s.currentFilename === filename) s.currentFilename = null;
        });
      } catch (e) {
        console.error("Failed to delete file:", e);
      }
    },

    updateTitle: (title) => {
      set((s) => {
        const file = s.files.find((f) => f.filename === s.currentFilename);
        if (file) file.title = title;
      });
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { get().saveFile(); }, 1000);
    },

    setStreaming: (filename, streaming) => {
      set((s) => {
        const file = s.files.find((f) => f.filename === filename);
        if (file) file.isStreaming = streaming;
      });
    },

    appendContent: (filename, chunk) => {
      set((s) => {
        const file = s.files.find((f) => f.filename === filename);
        if (file) file.content += chunk;
      });
    },

    setFileContent: async (filename, content) => {
      set((s) => {
        const file = s.files.find((f) => f.filename === filename);
        if (file) file.content = content;
      });
      try {
        const file = get().files.find((f) => f.filename === filename);
        await api.updateFile(filename, content, file?.title);
      } catch (e) {
        console.error("Failed to save file content:", e);
      }
    },

    closeFile: () => {
      set((s) => { s.currentFilename = null; });
    },

    refreshFile: async (filename) => {
      try {
        const data = await api.getFile(filename);
        set((s) => {
          const idx = s.files.findIndex((f) => f.filename === filename);
          if (idx >= 0) {
            s.files[idx].annotations = data.annotations || [];
            s.files[idx].title = data.title;
            if (data.id) s.files[idx].id = data.id;
            s.files[idx].structuredContent = data.structuredContent;
            s.files[idx].parentDocumentId = data.parentDocumentId ?? data.meta?.parent;
            s.files[idx].originAnnotationId = data.originAnnotationId ?? data.meta?.origin_annotation;
          }
        });
      } catch (e) {
        console.error("Failed to refresh file:", e);
      }
    },

    resolveId: (id) => {
      return get().files.find((f) => f.id === id)?.filename;
    },
  }))
);
