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
  for (let i = 0; i < lines.length; i++) {
    const m = fnRe.exec(lines[i].trim());
    const symbol = m?.[1] ?? m?.[2] ?? m?.[3];
    if (symbol) {
      targets.push({
        line: i + 1,
        kind: "method",
        symbol,
        label: `Run '${symbol}()'`,
      });
    }
  }
  return dedupAndSortTargets(targets);
}
