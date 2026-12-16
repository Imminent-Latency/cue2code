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

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed.length > 0) {
      const mainMatch =
        /\b(?:(?:public|private|internal|protected|static|async|unsafe)\s+)*(?:void|int|Task(?:<\s*int\s*>)?)\s+Main\s*\(/.exec(
          trimmed,
        );
      if (mainMatch) {
        foundMain = true;
        targets.push({
          line: i + 1,
          kind: "method",
          symbol: "Main",
          label: "Run 'Main()'",
        });
      } else if (depth === 0 && firstTopLevelLine < 0 && !TOP_LEVEL_DECL_RE.test(trimmed)) {
        // C# 14 top-level statements (Program.cs style)
        if (!/^[\{\}\(\)\[\];]+$/.test(trimmed)) {
          firstTopLevelLine = i + 1;
        }
      }
    }

    for (const ch of line) {
      if (ch === "{") depth++;
      else if (ch === "}") depth = Math.max(0, depth - 1);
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
