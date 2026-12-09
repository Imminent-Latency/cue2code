import {
  buildLineStarts,
  dedupAndSortTargets,
  lineAtOffset,
  maskSourceWithOptions,
  type RunnableTarget,
} from "@cue2code/intellisense";

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stripCppLeadingAttributes(text: string): string {
  let s = text.trimStart();
  while (s.startsWith("[[")) {
    const end = s.indexOf("]]");
    if (end < 0) break;
    s = s.slice(end + 2).trimStart();
  }
  return s;
}

function parseCppMainHeader(
  rawHeader: string,
  segmentStart: number,
  lineStarts: number[],
): { methodLine: number } | null {
  const cleanedLeading = stripCppLeadingAttributes(rawHeader);
  const leadingOffset = rawHeader.length - cleanedLeading.length;

  const intMatch =
    /^(?:(?:inline|static|constexpr|consteval)\s+)*int\s+(main)\s*\(/.exec(
      cleanedLeading,
    );
  const autoMatch =
    /^(?:(?:inline|static|constexpr|consteval)\s+)*auto\s+(main)\s*\(/.exec(
      cleanedLeading,
    );
  const match = intMatch ?? autoMatch;
  if (!match) return null;

  const openParenIdx = cleanedLeading.indexOf("(", match.index);
  if (openParenIdx < 0) return null;
  const closeParenIdx = findMatchingParen(cleanedLeading, openParenIdx);
  if (closeParenIdx < 0) return null;

  let trailing = cleanedLeading.slice(closeParenIdx + 1).trim();
  if (trailing.startsWith("noexcept")) {
    trailing = trailing.slice("noexcept".length).trim();
    if (trailing.startsWith("(")) {
      const endExc = findMatchingParen(trailing, 0);
      if (endExc < 0) return null;
      trailing = trailing.slice(endExc + 1).trim();
    }
  }

  if (autoMatch) {
    if (!/^->\s*int(?:\s+noexcept(?:\s*\([\s\S]*\))?)?\s*$/.test(trailing)) {
      return null;
    }
  } else if (trailing.length > 0) {
    return null;
  }

  const mainOffsetInCleaned = cleanedLeading.indexOf("main", match.index);
  return {
    methodLine: lineAtOffset(
      lineStarts,
      segmentStart + leadingOffset + mainOffsetInCleaned,
    ),
  };
}

export function maskCppSource(source: string): string {
  return maskSourceWithOptions(source, {
    preprocessor: true,
    cppRawStrings: true,
  });
}

export function findCppRunnableLines(source: string): RunnableTarget[] {
  const masked = maskCppSource(source);
  const lineStarts = buildLineStarts(source);
  const targets: RunnableTarget[] = [];
  const scopeStack: Array<"extern" | "block"> = [];
  let nonExternDepth = 0;
  let segmentStart = 0;

  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "{") {
      const header = masked.slice(segmentStart, i);
      const isExternBlock = nonExternDepth === 0 && /^\s*extern\s*$/.test(header);
      if (isExternBlock) {
        scopeStack.push("extern");
      } else {
        if (nonExternDepth === 0) {
          const mainInfo = parseCppMainHeader(header, segmentStart, lineStarts);
          if (mainInfo) {
            targets.push({
              line: mainInfo.methodLine,
              kind: "method",
              symbol: "main",
              label: "Run 'main()'",
            });
          }
        }
        scopeStack.push("block");
        nonExternDepth++;
      }
      segmentStart = i + 1;
    } else if (ch === "}") {
      const popped = scopeStack.pop();
      if (popped === "block" && nonExternDepth > 0) {
        nonExternDepth--;
      }
      segmentStart = i + 1;
    } else if (ch === ";") {
      segmentStart = i + 1;
    }
  }

  return dedupAndSortTargets(targets);
}
