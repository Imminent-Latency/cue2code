import {
  dedupAndSortTargets,
  maskSourceWithOptions,
  type RunnableTarget,
} from "@cue2code/intellisense";

/**
 * Masks comments, string/char literals, verbatim @"..." strings, and raw """...""" literals
 * while preserving UTF-16 line/column offsets.
 */
export function maskCSharpSource(source: string): string {
  // Replace verbatim strings (@"..." including "" escapes) first so standard masking doesn't trip on quotes.
  const withoutVerbatim = source.replace(
    /\$?@"(?:""|[^"])*"/g,
    (m) => m.replace(/[^\n]/g, " "),
  );
  return maskSourceWithOptions(withoutVerbatim, { tripleDoubleQuotes: true });
}

const TOP_LEVEL_DECL_RE =
  /^(?:using\b|namespace\b|#|\[|(?:public|internal|private|protected|static|abstract|sealed|partial|readonly|file)\s+(?:class|struct|record|interface|enum|namespace)\b|(?:class|struct|record|interface|enum)\b)/;

const TYPE_DECL_RE =
  /^(?:(?:public|internal|private|protected|static|abstract|sealed|partial|readonly|file)\s+)*(?:record\s+(?:class|struct)|class|struct|record)\s+([A-Za-z_][A-Za-z0-9_]*)\b/;

export function findCSharpRunnableLines(
  source: string,
  filePath?: string,
): RunnableTarget[] {
  const masked = maskCSharpSource(source);
  const lines = masked.split("\n");
  const targets: RunnableTarget[] = [];

  let depth = 0;
  let foundMain = false;
  let firstTopLevelLine = -1;
  let pendingType: { name: string; declLine: number } | null = null;
  const typeStack: Array<{
    name: string;
    declLine: number;
    depthAtOpen: number;
    hasDirectMain: boolean;
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed.length > 0) {
      const mainMatch =
        /\b(?:(?:public|private|internal|protected|static|async|unsafe)\s+)*(?:void|int|Task(?:<\s*(?:int\s*)?>)?)\s+Main\s*\(/.exec(
          trimmed,
        );
      const typeMatch = !mainMatch ? TYPE_DECL_RE.exec(trimmed) : null;
      if (typeMatch && (!trimmed.includes(";") || trimmed.includes("{"))) {
        pendingType = { name: typeMatch[1]!, declLine: i + 1 };
      }

      if (mainMatch) {
        foundMain = true;
        const activeType = typeStack.at(-1);
        if (activeType && depth === activeType.depthAtOpen + 1) {
          activeType.hasDirectMain = true;
          targets.push({
            line: i + 1,
            kind: "method",
            symbol: `${activeType.name}.Main`,
            label: `Run '${activeType.name}.Main()'`,
          });
        } else {
          targets.push({
            line: i + 1,
            kind: "method",
            symbol: "Main",
            label: "Run 'Main()'",
          });
        }
      } else if (
        depth === 0 &&
        !pendingType &&
        firstTopLevelLine < 0 &&
        !TOP_LEVEL_DECL_RE.test(trimmed)
      ) {
        // C# 14 top-level statements (Program.cs style)
        if (!/^[\{\}\(\)\[\];]+$/.test(trimmed)) {
          firstTopLevelLine = i + 1;
        }
      }
    }

    for (const ch of line) {
      if (ch === "{") {
        if (pendingType) {
          typeStack.push({
            ...pendingType,
            depthAtOpen: depth,
            hasDirectMain: false,
          });
          pendingType = null;
        }
        depth++;
      } else if (ch === "}") {
        depth = Math.max(0, depth - 1);
        while (
          typeStack.length > 0 &&
          depth <= typeStack[typeStack.length - 1]!.depthAtOpen
        ) {
          const closed = typeStack.pop()!;
          if (closed.hasDirectMain) {
            targets.push({
              line: closed.declLine,
              kind: "class",
              symbol: closed.name,
              label: `Run '${closed.name}.Main()'`,
            });
          }
        }
      } else if (ch === ";" && pendingType) {
        pendingType = null;
      }
    }
  }

  while (typeStack.length > 0) {
    const remaining = typeStack.pop()!;
    if (remaining.hasDirectMain) {
      targets.push({
        line: remaining.declLine,
        kind: "class",
        symbol: remaining.name,
        label: `Run '${remaining.name}.Main()'`,
      });
    }
  }

  if (!foundMain && firstTopLevelLine > 0) {
    const baseName = filePath?.split("/").pop() || "Program.cs";
    targets.push({
      line: firstTopLevelLine,
      kind: "method",
      symbol: "<top-level>",
      label: `Run ${baseName}`,
    });
  }

  return dedupAndSortTargets(targets);
}
