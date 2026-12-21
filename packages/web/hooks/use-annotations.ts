"use client";

import * as React from "react";
import { useFileStore } from "@/stores/file-store";
import { useTaskStore } from "@/stores/task-store";
import type { Annotation } from "@/components/files/document-editor";
import type { NoteFile } from "@/stores/file-store";

/**
 * Computes the merged annotation list (task annotations + persisted annotations)
 * for the currently open file.
 */
export function useAnnotations(currentFile: NoteFile | undefined): Annotation[] {
  const files = useFileStore((s) => s.files);
  const currentFilename = useFileStore((s) => s.currentFilename);
  const tasks = useTaskStore((s) => s.tasks);

  return React.useMemo(() => {
    if (!currentFile?.id) return [];
    const taskAnnotations = tasks
      .filter((t) => t.sourceFilename === currentFilename)
      .map((t) => ({
        id: t.id,
        text: t.selectedText,
        status: t.status,
        kind: "follow_up" as const,
        targetFilename: t.targetFilename,
      }));
    const persistedAnnotations = (currentFile.annotations || [])
      .map((annotation) => {
        const targetFile = files.find((file) => file.id === annotation.targetDocumentId);
        return {
          id: annotation.id,
          text: annotation.selectedText,
          status: annotation.status,
          kind: annotation.kind,
          commentText: annotation.commentText,
          targetFilename: targetFile?.filename,
        };
      })
      .filter(
        (annotation) =>
          annotation.kind === "comment" ||
          !taskAnnotations.some((task) => task.targetFilename === annotation.targetFilename)
      );
    return [...taskAnnotations, ...persistedAnnotations];
  }, [tasks, currentFilename, currentFile, files]);
}
