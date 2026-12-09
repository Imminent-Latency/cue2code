"use client";

import type { StatusBarItemDef, WorkbenchExtension } from "../extensions";

export function WorkbenchStatusBar({ items }: { items: StatusBarItemDef[] }) {
  const left = items.filter((i) => i.alignment === "left");
  const right = items.filter((i) => i.alignment === "right");
  const renderItem = (item: StatusBarItemDef) => {
    const color =
      item.tone === "error"
        ? "var(--wb-danger)"
        : item.tone === "warning"
          ? "var(--wb-warn)"
          : item.tone === "ok"
            ? "var(--wb-accent)"
            : "var(--wb-muted)";
    return item.onClick ? (
      <button
        key={item.id}
        type="button"
        title={item.tooltip}
        onClick={item.onClick}
        style={{
          background: "transparent",
          border: 0,
          color,
          cursor: "pointer",
          fontSize: 11,
          padding: 0,
        }}
      >
        {item.text}
      </button>
    ) : (
      <span key={item.id} title={item.tooltip} style={{ color, fontSize: 11 }}>
        {item.text}
      </span>
    );
  };

  return (
    <footer className="wb-ext-status-bar" aria-label="IDE status bar">
      <div style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
        {left.map(renderItem)}
      </div>
      <div style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
        {right.map(renderItem)}
      </div>
    </footer>
  );
}

export function createStatusBarExtension(
  extraItems: StatusBarItemDef[] = [],
): WorkbenchExtension {
  return {
    id: "builtin.status-bar",
    name: "Status Bar",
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
        text: "0 errors",
        tone: "ok",
      });
      let langCleanup = ctx.ui.registerStatusBarItem({
        id: "language",
        alignment: "right",
        priority: 80,
        text: (ctx.editor.getActiveDocument()?.language ?? "plaintext").toUpperCase(),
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
            text: (doc?.language ?? "plaintext").toUpperCase(),
          });
        }),
        ctx.editor.onDidChangeDiagnostics((summary) => {
          diagCleanup();
          diagCleanup = ctx.ui.registerStatusBarItem({
            id: "diagnostics",
            alignment: "left",
            priority: 100,
            text: summary.count > 0 ? `${summary.count} error(s)` : "No errors",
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
