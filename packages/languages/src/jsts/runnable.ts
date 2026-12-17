import {
  dedupAndSortTargets,
  maskSourceWithOptions,
  type RunnableTarget,
} from "@cue2code/intellisense";

export function maskJsTsSource(source: string): string {
  return maskSourceWithOptions(source, { backtickStrings: true });
}

export function findJsTsRunnableLines(source: string): RunnableTarget[] {
  const masked = maskJsTsSource(source);
  const lines = masked.split("\n");
  const targets: RunnableTarget[] = [];
  const fnRe =
    /^(?:export\s+(?:default\s+)?)?(?:(?:async\s+)?function\s+(main|part1|part2)\s*\(|(?:const|let|var)\s+(main|part1|part2)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:(?:\([^)]*\)(?:\s*:\s*(?:[^={]|=(?!>))+?)?|[A-Za-z_$][\w$]*)\s*=>|function\b))/;
  const classRe =
    /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)\b/;
  const staticMethodRe =
    /^(?:(?:public|private|protected)\s+)?static\s+(?:async\s+)?(main|part1|part2)\s*\(/;

  let depth = 0;
  let pendingClass: { name: string; declLine: number } | null = null;
  const classStack: Array<{
    name: string;
    declLine: number;
    depthAtOpen: number;
    hasMain: boolean;
  }> = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();
    if (trimmed.length > 0) {
      const clsMatch = classRe.exec(trimmed);
      if (clsMatch) {
        pendingClass = { name: clsMatch[1]!, declLine: i + 1 };
      } else {
        const activeClass = classStack.at(-1);
        const staticMatch =
          activeClass && depth === activeClass.depthAtOpen + 1
            ? staticMethodRe.exec(trimmed)
            : null;
        if (staticMatch && activeClass) {
          const sym = staticMatch[1]!;
          if (sym === "main") activeClass.hasMain = true;
          targets.push({
            line: i + 1,
            kind: "method",
            symbol: `${activeClass.name}.${sym}`,
            label: `Run '${activeClass.name}.${sym}()'`,
          });
        } else if (depth === 0) {
          const m = fnRe.exec(trimmed);
          const symbol = m?.[1] ?? m?.[2];
          if (symbol) {
            targets.push({
              line: i + 1,
              kind: "method",
              symbol,
              label: `Run '${symbol}()'`,
            });
          }
        }
      }
    }

    for (const ch of rawLine) {
      if (ch === "{") {
        if (pendingClass) {
          classStack.push({
            ...pendingClass,
            depthAtOpen: depth,
            hasMain: false,
          });
          pendingClass = null;
        }
        depth++;
      } else if (ch === "}") {
        depth = Math.max(0, depth - 1);
        while (
          classStack.length > 0 &&
          depth <= classStack[classStack.length - 1]!.depthAtOpen
        ) {
          const closed = classStack.pop()!;
          if (closed.hasMain) {
            targets.push({
              line: closed.declLine,
              kind: "class",
              symbol: closed.name,
              label: `Run '${closed.name}.main()'`,
            });
          }
        }
      }
    }
  }

  while (classStack.length > 0) {
    const remaining = classStack.pop()!;
    if (remaining.hasMain) {
      targets.push({
        line: remaining.declLine,
        kind: "class",
        symbol: remaining.name,
        label: `Run '${remaining.name}.main()'`,
      });
    }
  }

  return dedupAndSortTargets(targets);
}
