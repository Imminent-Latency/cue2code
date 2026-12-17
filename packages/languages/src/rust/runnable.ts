import {
  dedupAndSortTargets,
  maskSourceWithOptions,
  type RunnableTarget,
} from "@cue2code/intellisense";

export function maskRustSource(source: string): string {
  return maskSourceWithOptions(source, { rustLifetimes: true });
}

export function findRustRunnableLines(source: string): RunnableTarget[] {
  const masked = maskRustSource(source);
  const lines = masked.split("\n");
  const targets: RunnableTarget[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m =
      /^(?:pub(?:\s*\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+(main|part1|part2)\s*\(/.exec(
        lines[i].trim(),
      );
    if (m) {
      targets.push({
        line: i + 1,
        kind: "method",
        symbol: m[1],
        label: `Run '${m[1]}()'`,
      });
    }
  }
  return dedupAndSortTargets(targets);
}
