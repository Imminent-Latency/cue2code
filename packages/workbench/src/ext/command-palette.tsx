"use client";

import { useEffect, useMemo, useState } from "react";
import { FileTypeIcon } from "../index";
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

/** "Mod+Shift+F" → "⌘⇧F" on Apple platforms, "Ctrl+Shift+F" elsewhere. */
export function formatKeybinding(binding: string, apple?: boolean): string {
  const isApple =
    apple ??
    (typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || ""));
  const parts = binding.split("+").map((p) => p.trim());
  if (isApple) {
    const map: Record<string, string> = { Mod: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃" };
    return parts.map((p) => map[p] ?? p.toUpperCase()).join("");
  }
  return parts.map((p) => (p === "Mod" ? "Ctrl" : p.length === 1 ? p.toUpperCase() : p)).join("+");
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
      className="wb-palette-backdrop"
      onClick={onClose}
    >
      <div className="wb-palette" onClick={(e) => e.stopPropagation()}>
        <input
          type="text"
          className="wb-palette-input"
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
        />
        <div className="wb-palette-list">
          {filtered.length === 0 ? (
            <p className="wb-palette-empty">No matching commands or files.</p>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={"wb-palette-item" + (idx === selectedIdx ? " selected" : "")}
                onClick={() => void runSelected(idx)}
                onMouseMove={() => {
                  if (idx !== selectedIdx) setSelectedIdx(idx);
                }}
              >
                <span className="wb-palette-category">{item.category}</span>
                <span className="wb-palette-label" title={item.label}>
                  {item.kind === "file" && (
                    <FileTypeIcon filePath={item.label} size={14} />
                  )}
                  <span>{item.label}</span>
                </span>
                {item.keybinding && (
                  <kbd className="wb-palette-kbd">{formatKeybinding(item.keybinding)}</kbd>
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
    name: "Command palette",
    activate(ctx) {
      return ctx.ui.registerCommand({
        id: "workbench.palette.open",
        title: "Open command palette",
        category: "View",
        keybinding: "Mod+K",
        run: () => options.onOpenPalette?.(),
      });
    },
  };
}
