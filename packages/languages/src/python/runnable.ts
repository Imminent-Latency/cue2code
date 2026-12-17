import {
  dedupAndSortTargets,
  maskSourceWithOptions,
  type RunnableTarget,
} from "@cue2code/intellisense";

export function maskPythonSource(source: string): string {
  return maskSourceWithOptions(source, {
    hashComments: true,
    slashComments: false,
    tripleDoubleQuotes: true,
    tripleSingleQuotes: true,
  });
}

export function findPythonRunnableLines(source: string): RunnableTarget[] {
  const masked = maskPythonSource(source);
  const lines = masked.split("\n");
  const targets: RunnableTarget[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fnMatch = /^(?:async\s+)?def\s+(main|part1|part2)\s*\(/.exec(line);
    if (fnMatch) {
      const sym = fnMatch[1]!;
      targets.push({
        line: i + 1,
        kind: "method",
        symbol: sym,
        label: `Run '${sym}()'`,
      });
    } else if (/^if\s+__name__\s*==\s*['"]__main__['"]\s*:/.test(source.split("\n")[i]?.trim() ?? "")) {
      targets.push({
        line: i + 1,
        kind: "method",
        symbol: "__main__",
        label: "Run '__main__'",
      });
    }
  }
  return dedupAndSortTargets(targets);
}
