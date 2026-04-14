"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { NoteFile } from "@/stores/file-store";

interface RelatedPanelProps {
  currentFile: NoteFile;
  files: NoteFile[];
  onNavigate: (filename: string) => void;
}

export function RelatedPanel({ currentFile, files, onNavigate }: RelatedPanelProps) {
  const [expanded, setExpanded] = React.useState(false);

  const parentFile = currentFile.parentDocumentId
    ? files.find((f) => f.id === currentFile.parentDocumentId)
    : null;

  const childFiles = currentFile.id
    ? files.filter((f) => f.parentDocumentId === currentFile.id)
    : [];

  const totalLinks = (parentFile ? 1 : 0) + childFiles.length;
  if (totalLinks === 0) return null;

  return (
    <div className="max-w-[760px] mx-auto w-full px-8 pt-4">
      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-left transition-colors hover:bg-neutral-100 border border-transparent hover:border-neutral-200"
      >
        <svg
          className={cn("h-3 w-3 text-neutral-400 transition-transform", expanded && "rotate-90")}
          fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
        <span className="text-sm font-medium text-[var(--amber-700)]">
          {totalLinks} 个关联
        </span>
        {!expanded && (
          <span className="text-sm text-neutral-400 truncate">
            {parentFile ? `\u2190 ${parentFile.title}` : ""}
            {parentFile && childFiles.length > 0 ? " \u00B7 " : ""}
            {childFiles.length > 0 ? `${childFiles.length} 个追问` : ""}
          </span>
        )}
      </button>

      {expanded && (
        <div className="pl-4 pt-2 pb-1 space-y-1 animate-fade-in-down">
          {parentFile && (
            <div
              className="flex items-center gap-2 px-3 py-1.5 rounded-full cursor-pointer hover:bg-neutral-100 transition-colors"
              onClick={() => onNavigate(parentFile.filename)}
            >
              <span className="text-neutral-400 text-xs">\u2190</span>
              <span className="text-sm text-neutral-500">来自</span>
              <span className="text-sm font-medium text-[var(--amber-700)] truncate">{parentFile.title}</span>
            </div>
          )}
          {childFiles.map((child) => (
            <div
              key={child.filename}
              className="flex items-center gap-2 px-3 py-1.5 rounded-full cursor-pointer hover:bg-neutral-100 transition-colors"
              onClick={() => onNavigate(child.filename)}
            >
              <span className="text-neutral-400 text-xs">\u2192</span>
              <span className="text-sm font-medium text-[var(--amber-700)] truncate">{child.title}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
