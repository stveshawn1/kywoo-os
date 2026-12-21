"use client";

import * as React from "react";
import { createAnnotation } from "@/lib/api";
import { useFileStore } from "@/stores/file-store";

interface ImageActionState {
  action: "ask" | "comment";
  src: string;
  rect: { top: number; left: number; width: number; height: number };
  inputValue: string;
}

/**
 * Manages the image action popover (ask/comment on an image in the editor).
 */
export function useImageAction(
  handleAsk: (question: string) => void,
) {
  const { currentFilename, refreshFile } = useFileStore();
  const currentFile = useFileStore((s) => s.files.find((f) => f.filename === s.currentFilename));

  const [imageAction, setImageAction] = React.useState<ImageActionState | null>(null);

  React.useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail?.rect) return;
      setImageAction({ action: detail.action, src: detail.src, rect: detail.rect, inputValue: "" });
    };
    window.addEventListener("kywoo:image-action", handler);
    return () => window.removeEventListener("kywoo:image-action", handler);
  }, []);

  const handleImageActionSubmit = React.useCallback(async () => {
    if (!imageAction || !imageAction.inputValue.trim() || !currentFilename || !currentFile?.id) return;
    const text = imageAction.inputValue.trim();
    if (imageAction.action === "ask") {
      const question = `关于文档中的这张图片:\n![image](${imageAction.src})\n\n${text}`;
      handleAsk(question);
    } else {
      const imgAlt = `[图片](${imageAction.src})`;
      await createAnnotation(currentFile.id, {
        selectedText: imgAlt, anchor: { quote: imgAlt }, kind: "comment", status: "completed", commentText: text,
      });
      await refreshFile(currentFilename);
    }
    setImageAction(null);
  }, [imageAction, currentFilename, currentFile, handleAsk, refreshFile]);

  const updateImageInput = React.useCallback((value: string) => {
    setImageAction((prev) => (prev ? { ...prev, inputValue: value } : null));
  }, []);

  return { imageAction, setImageAction, handleImageActionSubmit, updateImageInput };
}
