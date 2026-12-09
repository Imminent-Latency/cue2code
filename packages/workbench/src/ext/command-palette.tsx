"use client";

import { useEffect, useMemo, useState } from "react";
import type { WorkbenchCommandDef, WorkbenchExtension } from "../extensions";

export type PaletteEntry = {
  id: string;
  label: string;
  category?: string;
  keybinding?: string;
  kind: "command" | "file";
  run: () => void | Promise<void>;
};

function fuzzyScore(text: string, query: string): number {
  if (!query) return 1;
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  const direct = hay.indexOf(needle);
  if (direct >= 0) return 100 - direct;
  let qi = 0;
  let score = 0;
  for (let i = 0; i < hay.length && qi < needle.length; i++) {
    if (hay[i] === needle[qi]) {
      qi++;
      score += 2;
    }
  }
  return qi === needle.length ? score : -1;
}

export function filterPaletteItems(
  items: PaletteEntry[],
  query: string,
): PaletteEntry[] {
  const q = query.trim();
  if (!q) return items;
  return items
    .map((item) => ({
      item,
      score: fuzzyScore(`${item.category ?? ""} ${item.label}`, q),
    }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

export function CommandPaletteModal({
  open,
  commands,
  files,
  onSelectFile,
  onClose,
}: {
  open: boolean;
  commands: WorkbenchCommandDef[];
  files: string[];
  onSelectFile: (path: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
    }
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const cmdEntries: PaletteEntry[] = commands.map((c) => ({
      id: `cmd:${c.id}`,
      label: c.title,
      category: c.category ?? "Command",
      keybinding: c.keybinding,
      kind: "command",
      run: c.run,
    }));
    const fileEntries: PaletteEntry[] = files.sort().map((p) => ({
      id: `file:${p}`,
      label: p,
      category: "File",
      kind: "file",
      run: () => onSelectFile(p),
    }));
    return [...cmdEntries, ...fileEntries];
  }, [commands, files, onSelectFile]);

  const filtered = useMemo(
    () => filterPaletteItems(entries, query),
    [entries, query],
  );

  if (!open) return null;

  const runSelected = async (idx: number) => {
    const item = filtered[idx];
    if (!item) return;
    onClose();
    await item.run();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.55)",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: 64,
        zIndex: 1000,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(560px, 92vw)",
          background: "#162026",
          border: "1px solid var(--wb-border)",
          borderRadius: 6,
          overflow: "hidden",
          boxShadow: "0 16px 40px rgba(0,0,0,0.5)",
        }}
      >
        <input
          type="text"
          autoFocus
          aria-label="Type a command or file name"
          placeholder="Type a command or file name…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIdx((i) => Math.min(filtered.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              void runSelected(selectedIdx);
            }
          }}
          style={{
            width: "100%",
            border: 0,
            borderBottom: "1px solid var(--wb-border)",
            background: "#0d1418",
            color: "var(--wb-text)",
            padding: "10px 14px",
            fontSize: 13,
            outline: "none",
          }}
        />
        <div style={{ maxHeight: 300, overflowY: "auto" }}>
          {filtered.length === 0 ? (
            <div style={{ padding: "12px 14px", fontSize: 12, color: "var(--wb-muted)" }}>
              No matching commands or files.
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void runSelected(idx)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  width: "100%",
                  textAlign: "left",
                  border: 0,
                  padding: "7px 14px",
                  cursor: "pointer",
                  background:
                    idx === selectedIdx ? "var(--wb-accent-soft)" : "transparent",
                  color: "var(--wb-text)",
                  fontSize: 12,
                }}
              >
                <span>
                  <span style={{ color: "var(--wb-muted)", marginRight: 8 }}>
                    {item.category}
                  </span>
                  {item.label}
                </span>
                {item.keybinding && (
                  <kbd style={{ fontSize: 11, color: "var(--wb-muted)" }}>
                    {item.keybinding}
                  </kbd>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function createCommandPaletteExtension(
  options: { onOpenPalette?: () => void } = {},
): WorkbenchExtension {
  return {
    id: "builtin.command-palette",
    name: "Command Palette",
    activate(ctx) {
      return ctx.ui.registerCommand({
        id: "workbench.palette.open",
        title: "Open Command Palette",
        category: "View",
        keybinding: "Mod+K",
        run: () => options.onOpenPalette?.(),
      });
    },
  };
}
