"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { AgentInstallationStatus, AgentKind } from "@kywoo/shared";

export interface ImageAttachment {
  id: string;
  dataUrl: string;   // data:image/...;base64,...
  mediaType: string;  // image/png, image/jpeg, etc
}

interface QuestionInputProps {
  onSubmit: (question: string, images?: ImageAttachment[]) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Pre-fill text (from quick input expand) */
  prefillText?: string;
  /** Pre-fill images (from quick input expand) */
  prefillImages?: ImageAttachment[];
  onPrefillConsumed?: () => void;
  // Agent mode
  isAgentMode?: boolean;
  onToggleMode?: () => void;
  selectedAgent?: AgentKind | null;
  availableAgents?: AgentInstallationStatus[];
  onSelectAgent?: (kind: AgentKind) => void;
}

function fileToDataUrl(file: File): Promise<{ dataUrl: string; mediaType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ dataUrl: reader.result as string, mediaType: file.type });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function QuestionInput({
  onSubmit,
  placeholder = "Ask anything...",
  disabled = false,
  className,
  prefillText,
  prefillImages,
  onPrefillConsumed,
  isAgentMode = false,
  onToggleMode,
  selectedAgent,
  availableAgents = [],
  onSelectAgent,
}: QuestionInputProps) {
  const [value, setValue] = React.useState("");
  const [images, setImages] = React.useState<ImageAttachment[]>([]);

  // Apply prefill values
  React.useEffect(() => {
    if (prefillText) {
      setValue(prefillText);
      onPrefillConsumed?.();
      // Focus the textarea
      setTimeout(() => textareaRef.current?.focus(), 100);
    }
  }, [prefillText, onPrefillConsumed]);

  React.useEffect(() => {
    if (prefillImages && prefillImages.length > 0) {
      setImages(prev => [...prev, ...prefillImages]);
      onPrefillConsumed?.();
    }
  }, [prefillImages, onPrefillConsumed]);
  const [showAgentPicker, setShowAgentPicker] = React.useState(false);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const pickerRef = React.useRef<HTMLDivElement>(null);

  const addImages = React.useCallback(async (files: FileList | File[]) => {
    const newImages: ImageAttachment[] = [];
    for (const file of Array.from(files)) {
      if (!file.type.startsWith("image/")) continue;
      const { dataUrl, mediaType } = await fileToDataUrl(file);
      newImages.push({ id: crypto.randomUUID(), dataUrl, mediaType });
    }
    if (newImages.length > 0) {
      setImages((prev) => [...prev, ...newImages]);
    }
  }, []);

  const removeImage = (id: string) => {
    setImages((prev) => prev.filter((img) => img.id !== id));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if ((!value.trim() && images.length === 0) || disabled) return;
    onSubmit(value.trim(), images.length > 0 ? images : undefined);
    setValue("");
    setImages([]);
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Skip during IME composition (e.g. Chinese input confirming with Enter)
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleSubmit(e);
    }
    // Plain Enter = newline (default textarea behavior, no preventDefault)
  };

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setValue(e.target.value);
    const textarea = e.target;
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, 200) + "px";
  };

  // Paste image from clipboard
  const handlePaste = React.useCallback((e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      addImages(imageFiles);
    }
  }, [addImages]);

  // Drag and drop
  const handleDrop = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer?.files) {
      addImages(e.dataTransfer.files);
    }
  }, [addImages]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  // Close agent picker on click outside
  React.useEffect(() => {
    if (!showAgentPicker) return;
    const handleClick = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setShowAgentPicker(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showAgentPicker]);

  const selectedAgentInfo = availableAgents.find((a) => a.kind === selectedAgent);
  const agentLabel = selectedAgent === "claude_code" ? "Claude Code" : selectedAgent === "codex" ? "Codex" : selectedAgent === "pi" ? "Pi" : "Agent";

  const modePlaceholder = isAgentMode
    ? `Ask ${agentLabel} to help...`
    : placeholder;

  return (
    <form onSubmit={handleSubmit} className={cn("relative", className)} onDrop={handleDrop} onDragOver={handleDragOver}>
      <div
        className="rounded-[20px]"
        style={{
          background: "var(--input-bg-solid)",
          border: `1px solid ${isAgentMode ? "var(--amber-500)" : "var(--input-border)"}`,
          boxShadow: isAgentMode
            ? "0 16px 40px -10px rgba(217,119,6,0.2)"
            : "var(--input-shadow)",
        }}
      >
        {/* Image previews */}
        {images.length > 0 && (
          <div className="flex gap-2 px-4 pt-3 pb-1 flex-wrap">
            {images.map((img) => (
              <div key={img.id} className="relative group">
                <img
                  src={img.dataUrl}
                  alt="attachment"
                  className="w-16 h-16 object-cover rounded-lg border"
                  style={{ borderColor: "var(--glass-border)" }}
                />
                <button
                  type="button"
                  onClick={() => removeImage(img.id)}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center text-white text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"
                  style={{ background: "var(--error)" }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Top bar: mode toggle + agent selector */}
        {onToggleMode && (
          <div className="px-4 pt-2.5 pb-1 flex items-center gap-2">
            <div className="shrink-0 flex rounded-full overflow-hidden" style={{ border: "1px solid var(--glass-border)" }}>
              <button
                type="button"
                disabled
                className={cn("px-2.5 py-1 text-[10px] font-semibold transition-all duration-150 opacity-40 cursor-not-allowed")}
                style={{ background: "transparent", color: "var(--text-faint)" }}
                title="Chat 模式暂未开放（需要 API Key）"
              >Chat</button>
              <button
                type="button"
                className={cn("px-2.5 py-1 text-[10px] font-semibold transition-all duration-150 text-white")}
                style={{ background: "var(--amber-600)" }}
              >Agent</button>
            </div>

            {isAgentMode && onSelectAgent && availableAgents.length > 0 && (
              <div className="relative" ref={pickerRef}>
                <button
                  type="button"
                  onClick={() => setShowAgentPicker(!showAgentPicker)}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors"
                  style={{ color: "var(--text-body)" }}
                >
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: selectedAgentInfo?.available ? "var(--success)" : "var(--error)" }} />
                  {agentLabel}
                  {selectedAgentInfo?.version && (
                    <span style={{ color: "var(--text-faint)", fontSize: 10 }}>v{selectedAgentInfo.version.split(" ")[0]}</span>
                  )}
                  <svg className="w-2.5 h-2.5" style={{ color: "var(--text-faint)" }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {showAgentPicker && (
                  <div className="absolute bottom-full left-0 mb-2 w-48 popover-solid rounded-[12px] overflow-hidden animate-fade-in-up z-50">
                    {availableAgents.map((agent) => (
                      <button
                        key={agent.kind} type="button"
                        onClick={() => { if (agent.available) { onSelectAgent(agent.kind); setShowAgentPicker(false); } }}
                        className={cn("w-full flex items-center gap-2.5 px-3 py-2.5 text-left transition-colors", agent.available ? "cursor-pointer" : "cursor-not-allowed opacity-50")}
                        style={{ color: "var(--text-body)" }}
                        onMouseEnter={(e) => { if (agent.available) e.currentTarget.style.background = "var(--glass-bg-hover)"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
                      >
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: agent.available ? "var(--success)" : "var(--text-faint)" }} />
                        <div className="flex-1 min-w-0">
                          <div className="text-[12px] font-semibold">{agent.kind === "claude_code" ? "Claude Code" : agent.kind === "codex" ? "Codex" : agent.kind === "pi" ? "Pi" : agent.kind}</div>
                          {agent.version && <div className="text-[10px]" style={{ color: "var(--text-faint)" }}>{agent.version}</div>}
                        </div>
                        {agent.kind === selectedAgent && (
                          <svg className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--amber-500)" }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Input row */}
        <div className="p-1.5 pl-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center transition-opacity hover:opacity-70"
            style={{ color: "var(--text-muted)" }}
            title="Attach image"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => { if (e.target.files) addImages(e.target.files); e.target.value = ""; }}
          />

          <textarea
            ref={textareaRef}
            value={value}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={modePlaceholder}
            disabled={disabled}
            rows={1}
            className={cn(
              "flex-1 resize-none bg-transparent text-[14px]",
              "focus:outline-none",
              "disabled:cursor-not-allowed disabled:opacity-50",
              "min-h-[20px] max-h-[120px]"
            )}
            style={{ fontFamily: "var(--font-body)", color: "var(--input-text)" }}
          />

          <button
            type="submit"
            disabled={disabled || (!value.trim() && images.length === 0)}
            className="flex-shrink-0 w-[38px] h-[38px] rounded-full flex items-center justify-center transition-all duration-200 text-white hover:scale-105 disabled:opacity-30 disabled:hover:scale-100"
            style={{ background: "var(--amber-600)", border: "1px solid var(--amber-400)", boxShadow: "0 8px 20px var(--annotation-glow)" }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </div>
      </div>
    </form>
  );
}
