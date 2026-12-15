export type IndentRainbowDecoration = {
  lineNumber: number;
  startColumn: number;
  endColumn: number;
  level: number;
  misaligned?: boolean;
};

/**
 * Computes subtle theme-aware rainbow indentation bands across leading tabs
 * and tab-sized space groups, marking unexpected partial space indents.
 */
export function computeIndentRainbowDecorations(
  lines: readonly string[],
  tabSize: number,
  maxLines = 4000,
): IndentRainbowDecoration[] {
  const step = Math.max(1, Math.min(16, Math.round(tabSize || 4)));
  const limit = Math.min(lines.length, maxLines);
  const out: IndentRainbowDecoration[] = [];

  for (let i = 0; i < limit; i++) {
    const line = lines[i]!;
    const wsMatch = /^[ \t]+/.exec(line);
    if (!wsMatch) continue;

    const leading = wsMatch[0];
    const trimmedRest = line.slice(leading.length);
    const hasTab = leading.includes("\t");
    const isWhitespaceOnly = trimmedRest.length === 0;
    if (isWhitespaceOnly && !hasTab && leading.length < step) continue;

    const allowPartial = !isWhitespaceOnly && !trimmedRest.startsWith("*");
    const lineNumber = i + 1;
    let level = 0;
    let col = 1;
    let spaceRun = 0;

    const flushSpaces = (endCol: number) => {
      while (spaceRun >= step) {
        out.push({
          lineNumber,
          startColumn: col,
          endColumn: col + step,
          level: level % 4,
        });
        col += step;
        spaceRun -= step;
        level++;
      }
      if (spaceRun > 0 && allowPartial) {
        out.push({
          lineNumber,
          startColumn: col,
          endColumn: col + spaceRun,
          level: level % 4,
          misaligned: true,
        });
      }
      col = endCol;
      spaceRun = 0;
    };

    for (let j = 0; j < leading.length; j++) {
      if (leading[j] === "\t") {
        if (spaceRun > 0) {
          flushSpaces(j + 1);
        } else {
          col = j + 1;
        }
        out.push({
          lineNumber,
          startColumn: j + 1,
          endColumn: j + 2,
          level: level % 4,
        });
        level++;
        col = j + 2;
      } else {
        spaceRun++;
      }
    }

    if (spaceRun > 0) {
      flushSpaces(leading.length + 1);
    }
  }

  return out;
}
