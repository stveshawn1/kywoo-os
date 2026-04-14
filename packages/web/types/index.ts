import type { MessageSource } from "@kywoo/shared";

export type {
  AgentInstallationStatus,
  AgentTask,
  AgentTaskEvent,
  AgentWorkspace,
  Annotation,
  ChatMessage,
  ContentBlock,
  DocumentAnchor,
  DocumentDetail,
  DocumentRecord,
  Message as SharedMessage,
  MessageSource,
  ProviderType,
  StreamEvent,
  StructuredDocument,
} from "@kywoo/shared";

export interface Message {
  id: string;
  parent_id: string | null;
  content: string;
  role: "user" | "assistant";
  created_at: number;
  source?: MessageSource;
  children_ids: string[];
  depth: number;
  status: "pending" | "streaming" | "completed" | "error";
}

export interface ContextAncestor {
  id: string;
  content: string;
  role: "user" | "assistant";
  depth: number;
}

export interface MessageState {
  messages: Record<string, Message>;
  rootIds: string[];
}

export interface QueueItem {
  id: string;
  question: string;
  parent_message_id: string;
  status: "queued" | "processing" | "completed" | "error";
  created_at: number;
  result_message_id?: string;
}

export interface QueueState {
  items: QueueItem[];
  hasNewCompleted: boolean;
}

export interface NavigationState {
  currentMessageId: string | null;
  focusedThreadPath: string[];
}
