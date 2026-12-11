"use client";

import type { StatusBarItemDef, WorkbenchExtension } from "../extensions";

const LANGUAGE_NAMES: Record<string, string> = {
  javascript: "JavaScript",
  typescript: "TypeScript",
  python: "Python",
  java: "Java",
  cpp: "C++",
  rust: "Rust",
  plaintext: "Plain text",
};

/** Readable name for a language id ("cpp" → "C++", "javascript" → "JavaScript"). */
export function formatLanguageName(id: string | undefined): string {
  if (!id) return LANGUAGE_NAMES.plaintext!;
  return LANGUAGE_NAMES[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
}

export function WorkbenchStatusBar({ items }: { items: StatusBarItemDef[] }) {
  const left = items.filter((i) => i.alignment === "left");
  const right = items.filter((i) => i.alignment === "right");
  const renderItem = (item: StatusBarItemDef) => {
    const className = "wb-status-item" + (item.tone ? ` tone-${item.tone}` : "");
    return item.onClick ? (
      <button
        key={item.id}
        type="button"
        className={className}
        title={item.tooltip}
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
    <footer className="wb-ext-status-bar" aria-label="IDE status bar">
      <div className="wb-status-group">{left.map(renderItem)}</div>
      <div className="wb-status-group">{right.map(renderItem)}</div>
    </footer>
  );
}

export function createStatusBarExtension(
  extraItems: StatusBarItemDef[] = [],
): WorkbenchExtension {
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
      let langCleanup = ctx.ui.registerStatusBarItem({
        id: "language",
        alignment: "right",
        priority: 80,
        text: formatLanguageName(ctx.editor.getActiveDocument()?.language),
      });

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
          langCleanup = ctx.ui.registerStatusBarItem({
            id: "language",
            alignment: "right",
            priority: 80,
            text: formatLanguageName(doc?.language),
          });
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
