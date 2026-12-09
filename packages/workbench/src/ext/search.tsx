"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import type { WorkbenchExtension, WorkbenchExtensionContext } from "../extensions";

export type WorkspaceSearchMatch = {
  path: string;
  line: number;
  column: number;
  preview: string;
};

export function searchFiles(
  files: Record<string, string>,
  query: string,
  options: { caseSensitive?: boolean; regex?: boolean; maxResults?: number } = {},
): WorkspaceSearchMatch[] {
  const q = query.trim();
  if (!q) return [];
  const limit = options.maxResults ?? 200;
  const results: WorkspaceSearchMatch[] = [];

  let re: RegExp | null = null;
  if (options.regex) {
    try {
      re = new RegExp(q, options.caseSensitive ? "g" : "gi");
    } catch {
      return [];
    }
  }

  const needle = options.caseSensitive ? q : q.toLowerCase();

  for (const filePath of Object.keys(files).sort()) {
    const content = files[filePath] ?? "";
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i] ?? "";
      if (re) {
        re.lastIndex = 0;
        const m = re.exec(lineText);
        if (m) {
          results.push({
            path: filePath,
            line: i + 1,
            column: m.index + 1,
            preview: lineText.trim().slice(0, 120),
          });
        }
      } else {
        const hay = options.caseSensitive ? lineText : lineText.toLowerCase();
        const idx = hay.indexOf(needle);
        if (idx >= 0) {
          results.push({
            path: filePath,
            line: i + 1,
            column: idx + 1,
            preview: lineText.trim().slice(0, 120),
          });
        }
      }
      if (results.length >= limit) return results;
    }
  }
  return results;
}

function SearchPane({ ctx }: { ctx: WorkbenchExtensionContext }) {
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [matches, setMatches] = useState<WorkspaceSearchMatch[]>([]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const files = await ctx.workspace.listFiles();
      if (cancelled) return;
      setMatches(searchFiles(files, query, { caseSensitive, regex: useRegex }));
    };
    void run();
    const unsub = ctx.editor.onDidChangeContent(() => void run());
    return () => {
      cancelled = true;
      unsub();
    };
  }, [ctx, query, caseSensitive, useRegex]);

  return (
    <div className="wb-ext-pane" aria-label="Workspace search">
      <div style={{ display: "flex", gap: 6 }}>
        <input
          type="search"
          aria-label="Search files"
          placeholder="Search across files…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{
            flex: 1,
            background: "#0d1418",
            color: "var(--wb-text)",
            border: "1px solid var(--wb-border)",
            borderRadius: 4,
            padding: "4px 8px",
            fontSize: 12,
          }}
        />
        <button
          type="button"
          className="wb-rail-util-btn"
          aria-pressed={caseSensitive}
          onClick={() => setCaseSensitive((v) => !v)}
          title="Match case"
        >
          Aa
        </button>
        <button
          type="button"
          className="wb-rail-util-btn"
          aria-pressed={useRegex}
          onClick={() => setUseRegex((v) => !v)}
          title="Use regular expression"
        >
          .*
        </button>
      </div>
      <div style={{ fontSize: 11, color: "var(--wb-muted)" }}>
        {query.trim() ? `${matches.length} match${matches.length === 1 ? "" : "es"}` : "Type to search workspace files"}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {matches.map((m, idx) => (
          <button
            key={`${m.path}:${m.line}:${idx}`}
            type="button"
            onClick={() => {
              ctx.workspace.openFile(m.path);
              ctx.editor.revealRange({
                startLine: m.line,
                startColumn: m.column,
              });
            }}
            style={{
              textAlign: "left",
              background: "transparent",
              border: "1px solid transparent",
              borderRadius: 4,
              padding: "4px 6px",
              cursor: "pointer",
              color: "var(--wb-text)",
            }}
          >
            <div style={{ fontSize: 11, color: "var(--wb-accent)" }}>
              {m.path}:{m.line}
            </div>
            <div style={{ fontSize: 12, color: "var(--wb-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {m.preview}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function createSearchExtension(): WorkbenchExtension {
  return {
    id: "builtin.search",
    name: "Search",
    requires: ["readCode"],
    activate(ctx) {
      const paneSub = ctx.ui.registerDockPane({
        id: "search",
        title: "Search",
        icon: <Search size={14} />,
        defaultZone: "left",
        render: () => <SearchPane ctx={ctx} />,
      });
      const cmdSub = ctx.ui.registerCommand({
        id: "workbench.search.focus",
        title: "Search Across Workspace",
        category: "View",
        keybinding: "Mod+Shift+F",
        run: () => ctx.ui.openPane("search"),
      });
      return () => {
        paneSub();
        cmdSub();
      };
    },
  };
}
