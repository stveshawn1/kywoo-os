"use client";

import * as React from "react";
import { useFileStore } from "@/stores/file-store";
import { useTaskStore } from "@/stores/task-store";
import { useAgentStore } from "@/stores/agent-store";
import { createAnnotation, updateAnnotationStatus, streamChat, uploadAsset } from "@/lib/api";
import type { ImageAttachment } from "@/components/chat/question-input";
import type { SelectionData } from "@/components/files/document-editor";
import type { ChatMessage } from "@kywoo/shared";

const getApiBase = () =>
  process.env.NEXT_PUBLIC_API_URL || (typeof window !== "undefined" && !window.location.origin.includes("localhost:3000") ? window.location.origin : "http://localhost:3001");

/**
 * Core ask/follow-up/comment handlers extracted from page.tsx.
 */
export function useAskHandler(
  selection: SelectionData | null,
  clearSelection: () => void,
) {
  const {
    files, currentFilename, createFile, setStreaming,
    appendContent: appendFileContent, saveFile, openFile, refreshFile, loadFiles,
  } = useFileStore();
  const { addTask, updateStatus, appendContent: appendTaskContent } = useTaskStore();
  const { isAgentMode, selectedAgent, submitTask: submitAgentTask } = useAgentStore();

  const [isLoading, setIsLoading] = React.useState(false);

  const currentFile = React.useMemo(
    () => files.find((f) => f.filename === currentFilename),
    [files, currentFilename]
  );

  const handleAsk = React.useCallback(
    async (question: string, screenshotOrImages?: string | ImageAttachment[], opts?: { forceNewFile?: boolean }) => {
      const imageBlocks: Array<{ base64: string; mediaType: string }> = [];
      if (typeof screenshotOrImages === "string") {
        const match = screenshotOrImages.match(/^data:(image\/\w+);base64,(.+)$/);
        if (match) imageBlocks.push({ base64: match[2], mediaType: match[1] });
      } else if (Array.isArray(screenshotOrImages)) {
        for (const img of screenshotOrImages) {
          const match = img.dataUrl.match(/^data:(image\/\w+);base64,(.+)$/);
          if (match) imageBlocks.push({ base64: match[2], mediaType: match[1] });
        }
      }
      if (isLoading) return;
      setIsLoading(true);
      try {
        const isNewFile = !currentFilename || opts?.forceNewFile;
        let targetFilename: string;
        let targetDocId: string | undefined;
        let baseContent = "";
        if (isNewFile) {
          const title = question.length > 30 ? question.slice(0, 30) + "..." : question;
          const result = await createFile(title, "");
          targetFilename = result.filename;
          targetDocId = result.id;
        } else {
          targetFilename = currentFilename!;
          targetDocId = currentFile?.id;
          baseContent = currentFile?.content || "";
        }
        if (!targetFilename) { setIsLoading(false); return; }

        const parts: string[] = [];
        if (baseContent) parts.push(baseContent, "\n\n---\n\n");
        parts.push(`**Q: ${question}**\n\n`);

        const API_BASE = getApiBase();
        if (imageBlocks.length > 0) {
          for (const img of imageBlocks) {
            try {
              const result = await uploadAsset(targetFilename, img.base64, img.mediaType);
              parts.push(`![image](${API_BASE}${result.url})\n\n`);
            } catch (err) {
              console.error("[page] Failed to upload image asset:", err);
            }
          }
        }

        const initialContent = parts.join("");
        useFileStore.setState((s) => {
          const file = s.files.find((f: { filename: string }) => f.filename === targetFilename);
          if (file) file.content = initialContent;
        });
        await saveFile(targetFilename, initialContent);
        setStreaming(targetFilename, true);

        if (isAgentMode && selectedAgent) {
          await submitAgentTask({
            prompt: question,
            targetDocumentId: targetDocId,
            targetFilename,
            context: { currentDocumentMarkdown: baseContent || undefined },
            onTextDelta: (text) => { appendFileContent(targetFilename, text); },
            onCompleted: () => {
              setStreaming(targetFilename, false);
              refreshFile(targetFilename);
              loadFiles();
            },
            onFailed: (error) => {
              appendFileContent(targetFilename, `\n\n> Agent 执行出错: ${error}`);
              setStreaming(targetFilename, false);
              saveFile(targetFilename);
            },
          });
        } else {
          const messages: ChatMessage[] = [];
          if (baseContent && !isNewFile) {
            messages.push({ role: "assistant", content: baseContent });
          }
          if (imageBlocks.length > 0) {
            const content: Array<{ type: "image"; image: { base64: string; mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp" } } | { type: "text"; text: string }> = [];
            for (const img of imageBlocks) {
              content.push({ type: "image", image: { base64: img.base64, mediaType: img.mediaType as "image/png" | "image/jpeg" | "image/gif" | "image/webp" } });
            }
            content.push({ type: "text", text: question || "请描述这张图片" });
            messages.push({ role: "user", content });
          } else {
            messages.push({ role: "user", content: question });
          }
          await streamChat(messages, {
            onToken: (token) => { appendFileContent(targetFilename, token); },
            onComplete: () => { setStreaming(targetFilename, false); saveFile(targetFilename); },
            onError: (error) => {
              appendFileContent(targetFilename, `\n\n> 生成出错: ${error.message}`);
              setStreaming(targetFilename, false); saveFile(targetFilename);
            },
          });
        }
      } finally { setIsLoading(false); }
    },
    [isLoading, currentFile, currentFilename, createFile, setStreaming, appendFileContent, saveFile, isAgentMode, selectedAgent, submitAgentTask, refreshFile, loadFiles]
  );

  const handleFollowUp = React.useCallback(
    async (question: string) => {
      if (!selection || !currentFilename || !currentFile?.id) return;
      const selectedText = selection.text;
      const sourceFilename = currentFilename;
      const sourceId = currentFile.id;
      clearSelection();
      const sourceContent = currentFile.content;
      const annotation = await createAnnotation(sourceId, {
        selectedText, anchor: { quote: selectedText }, kind: "follow_up", status: "pending",
      });
      const docTitle = question.length > 30 ? question.slice(0, 30) + "..." : question;
      const result = await createFile(docTitle, "", false, {
        parentDocumentId: sourceId, originAnnotationId: annotation.id,
      });
      if (!result.filename) return;
      const taskId = addTask({ question, selectedText, sourceFilename, targetFilename: result.filename });
      updateStatus(taskId, "streaming");
      setStreaming(result.filename, true);
      const fullPrompt = `用户在阅读文档时选中了以下文本:\n"${selectedText}"\n\n追问: ${question}`;

      if (isAgentMode && selectedAgent) {
        await submitAgentTask({
          prompt: fullPrompt,
          targetDocumentId: result.id,
          targetFilename: result.filename,
          context: { currentDocumentMarkdown: sourceContent || undefined, selectedText },
          onTextDelta: (text) => { appendFileContent(result.filename, text); appendTaskContent(taskId, text); },
          onCompleted: async () => {
            updateStatus(taskId, "completed"); setStreaming(result.filename, false);
            await refreshFile(result.filename); await updateAnnotationStatus(annotation.id, "completed");
            await openFile(sourceFilename); loadFiles();
          },
          onFailed: (error) => {
            appendFileContent(result.filename, `\n\n> Agent 执行出错: ${error}`);
            updateStatus(taskId, "error"); setStreaming(result.filename, false);
            saveFile(result.filename); updateAnnotationStatus(annotation.id, "error");
          },
        });
      } else {
        const messages: ChatMessage[] = [];
        if (sourceContent) messages.push({ role: "assistant", content: sourceContent });
        messages.push({ role: "user", content: fullPrompt });
        await streamChat(messages, {
          onToken: (token) => { appendFileContent(result.filename, token); appendTaskContent(taskId, token); },
          onComplete: async () => {
            updateStatus(taskId, "completed"); setStreaming(result.filename, false);
            await saveFile(result.filename); await updateAnnotationStatus(annotation.id, "completed");
            await openFile(sourceFilename); loadFiles();
          },
          onError: (error) => {
            appendFileContent(result.filename, `\n\n> 生成出错: ${error.message}`);
            updateStatus(taskId, "error"); setStreaming(result.filename, false);
            saveFile(result.filename); updateAnnotationStatus(annotation.id, "error");
          },
        });
      }
    },
    [selection, currentFilename, currentFile, createFile, addTask, updateStatus, setStreaming, appendFileContent, appendTaskContent, saveFile, loadFiles, openFile, clearSelection, isAgentMode, selectedAgent, submitAgentTask, refreshFile]
  );

  const handleComment = React.useCallback(
    async (commentText: string) => {
      if (!selection || !currentFilename || !currentFile?.id) return;
      const selectedText = selection.text;
      clearSelection();
      await createAnnotation(currentFile.id, {
        selectedText, anchor: { quote: selectedText }, kind: "comment", status: "completed", commentText,
      });
      await refreshFile(currentFilename);
    },
    [selection, currentFilename, currentFile, refreshFile, clearSelection]
  );

  return { isLoading, currentFile, handleAsk, handleFollowUp, handleComment };
}
