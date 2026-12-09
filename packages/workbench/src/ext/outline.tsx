"use client";

import { useEffect, useState } from "react";
import { ListTree } from "lucide-react";
import type { LspDocumentSymbol } from "@cue2code/intellisense";
import type { WorkbenchExtension, WorkbenchExtensionContext } from "../extensions";

export function OutlineBreadcrumbs({
  filePath,
  symbols,
  activeLine,
  onRevealLine,
}: {
  filePath?: string;
  symbols: LspDocumentSymbol[];
  activeLine?: number;
  onRevealLine?: (line: number) => void;
}) {
  const activeChain: LspDocumentSymbol[] = [];
  const walk = (nodes: LspDocumentSymbol[]) => {
    for (const node of nodes) {
      const start = (node.range?.start?.line ?? 0) + 1;
      const end = (node.range?.end?.line ?? 0) + 1;
      if (activeLine && activeLine >= start && activeLine <= end) {
        activeChain.push(node);
        if (node.children?.length) walk(node.children);
        break;
      }
    }
  };
  walk(symbols);

  return (
    <div
      className="wb-ext-breadcrumbs"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 10px",
        fontSize: 11,
        color: "var(--wb-muted)",
        borderBottom: "1px solid var(--wb-border)",
        background: "var(--wb-bg)",
      }}
    >
      <span>{filePath ?? "untitled"}</span>
      {activeChain.map((sym, i) => (
        <button
          key={`${sym.name}:${i}`}
          type="button"
          onClick={() => onRevealLine?.((sym.selectionRange?.start?.line ?? 0) + 1)}
          style={{
            background: "transparent",
            border: 0,
            color: "var(--wb-accent)",
            cursor: "pointer",
            padding: 0,
            fontSize: 11,
          }}
        >
          › {sym.name}
        </button>
      ))}
    </div>
  );
}

function OutlinePane({ ctx }: { ctx: WorkbenchExtensionContext }) {
  const [symbols, setSymbols] = useState<LspDocumentSymbol[]>([]);
  const [filePath, setFilePath] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const doc = ctx.editor.getActiveDocument();
      if (!doc) {
        setSymbols([]);
        setFilePath(undefined);
        return;
      }
      setFilePath(doc.filePath);
      try {
        const engine = ctx.intellisense.getRegistry().getEngine(doc.language);
        const raw = await engine.request("documentSymbols", {
          text: doc.content,
          filePath: doc.filePath,
        });
        if (!cancelled) {
          setSymbols(Array.isArray(raw) ? raw : []);
        }
      } catch {
        if (!cancelled) setSymbols([]);
      }
    };
    void refresh();
    const unsub = ctx.editor.onDidChangeContent(() => void refresh());
    return () => {
      cancelled = true;
      unsub();
    };
  }, [ctx]);

  const renderNodes = (nodes: LspDocumentSymbol[], depth = 0) =>
    nodes.map((sym, idx) => (
      <div key={`${sym.name}:${idx}`}>
        <button
          type="button"
          onClick={() =>
            ctx.editor.revealRange({
              startLine: (sym.selectionRange?.start?.line ?? 0) + 1,
              startColumn: (sym.selectionRange?.start?.character ?? 0) + 1,
            })
          }
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            width: "100%",
            textAlign: "left",
            background: "transparent",
            border: 0,
            color: "var(--wb-text)",
            padding: `3px 6px 3px ${6 + depth * 12}px`,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          <span style={{ color: "var(--wb-accent)" }}>{sym.name}</span>
          {sym.detail && (
            <span style={{ color: "var(--wb-muted)", fontSize: 11 }}>{sym.detail}</span>
          )}
        </button>
        {sym.children?.length ? renderNodes(sym.children, depth + 1) : null}
      </div>
    ));

  return (
    <div className="wb-ext-pane" aria-label="Document outline">
      <div style={{ fontSize: 11, color: "var(--wb-muted)" }}>
        {filePath ?? "No active document"}
      </div>
      {symbols.length > 0 ? (
        renderNodes(symbols)
      ) : (
        <div style={{ fontSize: 12, color: "var(--wb-muted)" }}>
          No symbols detected in current file.
        </div>
      )}
    </div>
  );
}

export function createOutlineExtension(): WorkbenchExtension {
  return {
    id: "builtin.outline",
    name: "Outline",
    requires: ["readCode"],
    activate(ctx) {
      const paneSub = ctx.ui.registerDockPane({
        id: "outline",
        title: "Outline",
        icon: <ListTree size={14} />,
        defaultZone: "left",
        render: () => <OutlinePane ctx={ctx} />,
      });
      const cmdSub = ctx.ui.registerCommand({
        id: "workbench.outline.focus",
        title: "Go to Symbol in Editor",
        category: "Go",
        keybinding: "Mod+Shift+O",
        run: () => ctx.ui.openPane("outline"),
      });
      return () => {
        paneSub();
        cmdSub();
      };
    },
  };
}
