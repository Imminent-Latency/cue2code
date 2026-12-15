"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  formatFileLanguageLabel,
  SUPPORTED_FILE_LANGUAGES,
} from "@cue2code/code-editor";
import { FileTypeIcon } from "../index";
import type { StatusBarItemDef, WorkbenchExtension } from "../extensions";

export type StatusBarExtensionOptions = {
  extraItems?: StatusBarItemDef[];
  onSelectLanguage?: () => void;
  isLanguagePickerOpen?: () => boolean;
};

/** Readable name for a language id ("cpp" → "C++", "javascript" → "JavaScript"). */
export function formatLanguageName(id: string | undefined): string {
  return formatFileLanguageLabel(id);
}

export function LanguageModePopover({
  open,
  onClose,
  activeSyntaxLanguage,
  hasManualOverride,
  autoDetectedLabel,
  runnableLanguages,
  activeRunnableLanguage,
  onSelectRunnableLanguage,
  onSelectSyntaxLanguage,
}: {
  open: boolean;
  onClose: () => void;
  activeSyntaxLanguage: string;
  hasManualOverride: boolean;
  autoDetectedLabel: string;
  runnableLanguages: ReadonlyArray<{
    id: string;
    label: string;
    starterPath: string;
  }>;
  activeRunnableLanguage: string;
  onSelectRunnableLanguage: (id: string) => void;
  onSelectSyntaxLanguage: (monacoLanguage: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 0);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.(".wb-status-lang-btn")) return;
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredRunnable = useMemo(
    () =>
      runnableLanguages.filter(
        (lang) =>
          !normalizedQuery ||
          lang.label.toLowerCase().includes(normalizedQuery) ||
          lang.id.toLowerCase().includes(normalizedQuery) ||
          lang.starterPath.toLowerCase().includes(normalizedQuery),
      ),
    [normalizedQuery, runnableLanguages],
  );
  const filteredSyntax = useMemo(
    () =>
      SUPPORTED_FILE_LANGUAGES.filter(
        (lang) =>
          !normalizedQuery ||
          lang.label.toLowerCase().includes(normalizedQuery) ||
          lang.id.toLowerCase().includes(normalizedQuery),
      ),
    [normalizedQuery],
  );

  if (!open) return null;

  return (
    <div
      ref={popoverRef}
      className="wb-lang-picker"
      role="dialog"
      aria-label="Select language mode"
    >
      <input
        ref={inputRef}
        type="search"
        className="wb-ext-input wb-lang-picker-search"
        aria-label="Filter languages"
        placeholder="Filter languages…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="wb-lang-picker-list">
        {filteredRunnable.length > 0 && (
          <div className="wb-lang-picker-section">
            <div className="wb-lang-picker-heading">Runnable languages</div>
            {filteredRunnable.map((lang) => {
              const isActive = lang.id === activeRunnableLanguage;
              return (
                <button
                  key={lang.id}
                  type="button"
                  className={
                    "wb-lang-picker-item" + (isActive ? " active" : "")
                  }
                  onClick={() => {
                    onSelectRunnableLanguage(lang.id);
                    onClose();
                  }}
                >
                  <span className="wb-lang-picker-check" aria-hidden="true">
                    {isActive ? <Check size={14} /> : null}
                  </span>
                  <FileTypeIcon
                    filePath={lang.starterPath}
                    language={lang.id}
                    size={14}
                  />
                  <span className="wb-lang-picker-name">{lang.label}</span>
                  <span className="wb-lang-picker-meta">{lang.starterPath}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="wb-lang-picker-section">
          <div className="wb-lang-picker-heading">Syntax mode (current file)</div>
          {hasManualOverride && (
            <button
              type="button"
              className="wb-lang-picker-item"
              onClick={() => {
                onSelectSyntaxLanguage(null);
                onClose();
              }}
            >
              <span className="wb-lang-picker-check" aria-hidden="true" />
              <span className="wb-lang-picker-name">
                Auto-detect ({autoDetectedLabel})
              </span>
              <span className="wb-lang-picker-meta">reset</span>
            </button>
          )}
          {filteredSyntax.map((lang) => {
            const isActive = lang.id === activeSyntaxLanguage;
            return (
              <button
                key={lang.id}
                type="button"
                className={
                  "wb-lang-picker-item" + (isActive ? " active" : "")
                }
                onClick={() => {
                  onSelectSyntaxLanguage(lang.id);
                  onClose();
                }}
              >
                <span className="wb-lang-picker-check" aria-hidden="true">
                  {isActive ? <Check size={14} /> : null}
                </span>
                <FileTypeIcon language={lang.id} size={14} />
                <span className="wb-lang-picker-name">{lang.label}</span>
                <span className="wb-lang-picker-meta">{lang.id}</span>
              </button>
            );
          })}
          {filteredRunnable.length === 0 && filteredSyntax.length === 0 && (
            <p className="wb-palette-empty">No matching languages</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function WorkbenchStatusBar({
  items,
  overlay,
}: {
  items: StatusBarItemDef[];
  overlay?: ReactNode;
}) {
  const left = items.filter((i) => i.alignment === "left");
  const right = items.filter((i) => i.alignment === "right");
  const renderItem = (item: StatusBarItemDef) => {
    const className =
      "wb-status-item" +
      (item.tone ? ` tone-${item.tone}` : "") +
      (item.className ? ` ${item.className}` : "");
    return item.onClick ? (
      <button
        key={item.id}
        type="button"
        className={className}
        title={item.tooltip}
        aria-label={item.ariaLabel}
        aria-expanded={item.ariaExpanded}
        aria-haspopup={item.ariaHasPopup}
        onClick={item.onClick}
      >
        {item.text}
      </button>
    ) : (
      <span key={item.id} className={className} title={item.tooltip}>
        {item.text}
      </span>
    );
  };

  return (
    <div className="wb-status-bar-wrap">
      {overlay}
      <footer className="wb-ext-status-bar" aria-label="IDE status bar">
        <div className="wb-status-group">{left.map(renderItem)}</div>
        <div className="wb-status-group">{right.map(renderItem)}</div>
      </footer>
    </div>
  );
}

export function createStatusBarExtension(
  optionsOrExtraItems: StatusBarItemDef[] | StatusBarExtensionOptions = [],
): WorkbenchExtension {
  const opts: StatusBarExtensionOptions = Array.isArray(optionsOrExtraItems)
    ? { extraItems: optionsOrExtraItems }
    : optionsOrExtraItems;
  const extraItems = opts.extraItems ?? [];

  const registerLangItem = (
    ctx: Parameters<WorkbenchExtension["activate"]>[0],
    monacoLanguage?: string,
  ) => {
    const baseText = formatLanguageName(monacoLanguage);
    return ctx.ui.registerStatusBarItem({
      id: "language",
      alignment: "right",
      priority: 80,
      text: opts.onSelectLanguage ? `${baseText} ▾` : baseText,
      tooltip: opts.onSelectLanguage
        ? "Select language mode or switch runnable starter"
        : undefined,
      ariaLabel: opts.onSelectLanguage ? "Select language" : undefined,
      ariaExpanded: opts.onSelectLanguage
        ? opts.isLanguagePickerOpen?.()
        : undefined,
      ariaHasPopup: opts.onSelectLanguage ? "dialog" : undefined,
      className: opts.onSelectLanguage ? "wb-status-lang-btn" : undefined,
      onClick: opts.onSelectLanguage,
    });
  };

  return {
    id: "builtin.status-bar",
    name: "Status bar",
    activate(ctx) {
      const cleanups: Array<() => void> = [];
      let cursorItemCleanup = ctx.ui.registerStatusBarItem({
        id: "cursor",
        alignment: "right",
        priority: 100,
        text: "Ln 1, Col 1",
      });
      let diagCleanup = ctx.ui.registerStatusBarItem({
        id: "diagnostics",
        alignment: "left",
        priority: 100,
        text: "No errors",
        tone: "ok",
      });
      let langCleanup = registerLangItem(
        ctx,
        ctx.editor.getActiveDocument()?.language,
      );

      if (opts.onSelectLanguage) {
        cleanups.push(
          ctx.ui.registerCommand({
            id: "workbench.language.select",
            title: "Select language mode",
            category: "Editor",
            run: () => opts.onSelectLanguage?.(),
          }),
        );
      }

      cleanups.push(
        ctx.editor.onDidChangeSelection((sel) => {
          cursorItemCleanup();
          cursorItemCleanup = ctx.ui.registerStatusBarItem({
            id: "cursor",
            alignment: "right",
            priority: 100,
            text: `Ln ${sel.cursor.line}, Col ${sel.cursor.column}`,
          });
          langCleanup();
          const doc = ctx.editor.getActiveDocument();
          langCleanup = registerLangItem(ctx, doc?.language);
        }),
        ctx.editor.onDidChangeContent(() => {
          langCleanup();
          const doc = ctx.editor.getActiveDocument();
          langCleanup = registerLangItem(ctx, doc?.language);
        }),
        ctx.editor.onDidChangeDiagnostics((summary) => {
          diagCleanup();
          const fallback =
            summary.count > 0
              ? `${summary.count} error${summary.count === 1 ? "" : "s"}`
              : "No errors";
          diagCleanup = ctx.ui.registerStatusBarItem({
            id: "diagnostics",
            alignment: "left",
            priority: 100,
            text: summary.status?.trim() || fallback,
            tooltip: summary.detail ?? summary.status,
            tone: summary.count > 0 ? "error" : "ok",
          });
          langCleanup();
          const doc = ctx.editor.getActiveDocument();
          langCleanup = registerLangItem(ctx, doc?.language);
        }),
      );

      for (const item of extraItems) {
        cleanups.push(ctx.ui.registerStatusBarItem(item));
      }

      return () => {
        cursorItemCleanup();
        diagCleanup();
        langCleanup();
        for (const fn of cleanups) fn();
      };
    },
  };
}
