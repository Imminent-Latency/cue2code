"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { FileTypeIcon } from "../index";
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
      <div className="wb-ext-row">
        <input
          type="search"
          className="wb-ext-input"
          aria-label="Search files"
          placeholder="Search across files…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          className="wb-ext-toggle"
          aria-pressed={caseSensitive}
          aria-label="Match case"
          onClick={() => setCaseSensitive((v) => !v)}
          title="Match case"
        >
          Aa
        </button>
        <button
          type="button"
          className="wb-ext-toggle"
          aria-pressed={useRegex}
          aria-label="Use regular expression"
          onClick={() => setUseRegex((v) => !v)}
          title="Use regular expression"
        >
          .*
        </button>
      </div>
      <p className="wb-ext-meta" role="status">
        {query.trim()
          ? matches.length === 0
            ? "No matches in workspace files."
            : `${matches.length} match${matches.length === 1 ? "" : "es"}`
          : "Type to search workspace files."}
      </p>
      {matches.length > 0 && (
        <div className="wb-search-results">
          {matches.map((m, idx) => (
            <button
              key={`${m.path}:${m.line}:${idx}`}
              type="button"
              className="wb-search-result"
              title={`${m.path}:${m.line}  ${m.preview}`}
              onClick={() => {
                ctx.workspace.openFile(m.path);
                ctx.editor.revealRange({
                  startLine: m.line,
                  startColumn: m.column,
                });
              }}
            >
              <span className="wb-search-result-path">
                <FileTypeIcon filePath={m.path} size={13} />
                <span>
                  {m.path}
                  <span>:{m.line}</span>
                </span>
              </span>
              <span className="wb-search-result-preview">{m.preview}</span>
            </button>
          ))}
        </div>
      )}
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
        title: "Search across workspace",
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
