"use client";

import * as React from "react";
import type { ImageAttachment } from "@/components/chat/question-input";

/**
 * Manages quick-input events from Electron (quick-query + expanded-content).
 * Returns prefill state for the QuestionInput component.
 */
export function useQuickInput(
  handleAskRef: React.MutableRefObject<((...args: unknown[]) => void) | null>
) {
  const [prefillText, setPrefillText] = React.useState("");
  const [prefillImages, setPrefillImages] = React.useState<ImageAttachment[]>([]);

  React.useEffect(() => {
    // Quick query: auto-submit immediately
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (typeof detail === "string" && detail.trim()) {
        handleAskRef.current?.(detail.trim(), undefined, { forceNewFile: true });
      } else if (detail && typeof detail === "object" && typeof detail.text === "string") {
        const imageUrls: string[] = detail.images || (detail.screenshot ? [detail.screenshot] : []);
        if (imageUrls.length > 0) {
          const attachments = imageUrls.map((dataUrl: string) => {
            const match = dataUrl.match(/^data:(image\/\w+);base64,/);
            return { id: crypto.randomUUID(), dataUrl, mediaType: match?.[1] || "image/png" };
          });
          handleAskRef.current?.(detail.text.trim(), attachments, { forceNewFile: true });
        } else {
          handleAskRef.current?.(detail.text.trim(), undefined, { forceNewFile: true });
        }
      }
    };
    window.addEventListener("kywoo:quick-query", handler);

    // Expanded content: pre-fill input without submitting
    const expandHandler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      const { text, imageDataUrls } = detail;
      if (text) setPrefillText(text);
      if (imageDataUrls?.length) {
        const attachments = imageDataUrls.map((dataUrl: string) => {
          const match = dataUrl.match(/^data:(image\/\w+);base64,/);
          return { id: crypto.randomUUID(), dataUrl, mediaType: match?.[1] || "image/png" };
        });
        setPrefillImages(attachments);
      }
    };
    window.addEventListener("kywoo:expanded-content", expandHandler);

    // Electron IPC expanded content
    const kd = (window as unknown as Record<string, unknown>).kywooDesktop as
      | Record<string, Record<string, unknown>>
      | undefined;
    if (kd?.mainWindow?.onExpandedContent) {
      (kd.mainWindow.onExpandedContent as (cb: (text: string, urls?: string[]) => void) => void)(
        (text, imageDataUrls) => {
          if (text) setPrefillText(text);
          if (imageDataUrls?.length) {
            const attachments = imageDataUrls.map((dataUrl: string) => {
              const match = dataUrl.match(/^data:(image\/\w+);base64,/);
              return { id: crypto.randomUUID(), dataUrl, mediaType: match?.[1] || "image/png" };
            });
            setPrefillImages(attachments);
          }
        }
      );
    }

    return () => {
      window.removeEventListener("kywoo:quick-query", handler);
      window.removeEventListener("kywoo:expanded-content", expandHandler);
    };
  }, [handleAskRef]);

  const clearPrefill = React.useCallback(() => {
    setPrefillText("");
    setPrefillImages([]);
  }, []);

  return { prefillText, prefillImages, clearPrefill };
}
