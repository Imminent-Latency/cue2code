import {
  buildLineStarts,
  dedupAndSortTargets,
  lineAtOffset,
  maskSourceWithOptions,
  type RunnableTarget,
} from "@cue2code/intellisense";

type JavaTypeKind = "class" | "record" | "enum" | "interface";

type JavaScope =
  | {
      kind: "type";
      typeKind: JavaTypeKind;
      isAbstract: boolean;
      name: string;
      declLine: number;
      hasDirectMain: boolean;
    }
  | { kind: "block" };

const JAVA_TYPE_MODIFIER_RE =
  /^(?:(?:public|protected|private|abstract|static|final|sealed|non-sealed|strictfp)\s+)*/;

function blankJavaAnnotations(header: string): string {
  const out = header.split("");
  let i = 0;
  const n = out.length;

  while (i < n) {
    while (i < n && /\s/.test(out[i])) i++;
    if (i >= n || out[i] !== "@") break;

    const atIdx = i;
    i++;
    while (i < n && /[\w.$]/.test(out[i])) i++;
    while (i < n && /\s/.test(out[i])) i++;
    if (i < n && out[i] === "(") {
      let depth = 1;
      i++;
      while (i < n && depth > 0) {
        if (out[i] === "(") depth++;
        else if (out[i] === ")") depth--;
        i++;
      }
    }
    for (let k = atIdx; k < i; k++) {
      if (out[k] !== "\n") out[k] = " ";
    }
  }

  return out.join("");
}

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

function isRunnableJavaMainParams(rawParams: string): boolean {
  let inner = rawParams.trim();
  if (!inner) return true;
  inner = blankJavaAnnotations(inner).trim();
  inner = inner.replace(/^(?:final\s+)+/, "").trim();
  return (
    /^(?:java\s*\.\s*lang\s*\.\s*)?String\s*(?:\[\s*\]|\.\.\.)\s+[A-Za-z_$][\w$]*$/.test(
      inner,
    ) ||
    /^(?:java\s*\.\s*lang\s*\.\s*)?String\s+[A-Za-z_$][\w$]*\s*\[\s*\]$/.test(
      inner,
    )
  );
}

function parseJavaTypeHeader(
  rawHeader: string,
  segmentStart: number,
  lineStarts: number[],
) {
  const cleanHeader = blankJavaAnnotations(rawHeader);
  if (/\bnew\s+[\w.$<>]+\s*\(/.test(cleanHeader)) return null;

  const trimmedStartMatch = /\S/.exec(cleanHeader);
  if (!trimmedStartMatch) return null;
  const startOff = trimmedStartMatch.index;
  const tail = cleanHeader.slice(startOff);

  const modMatch = JAVA_TYPE_MODIFIER_RE.exec(tail);
  const mods = modMatch ? modMatch[0] : "";
  const afterMods = tail.slice(mods.length);

  const kwMatch =
    /^(class|record|enum|interface)\s+([A-Za-z_$][\w$]*)\b/.exec(afterMods);
  if (!kwMatch) return null;

  const rest = afterMods.slice(kwMatch[0].length);
  if (/[;=]/.test(rest)) return null;

  const keywordOffset = segmentStart + startOff + mods.length;
  return {
    typeKind: kwMatch[1] as JavaTypeKind,
    isAbstract: /\babstract\b/.test(mods),
    name: kwMatch[2],
    declLine: lineAtOffset(lineStarts, keywordOffset),
  };
}

function parseJavaMainMethodHeader(
  rawHeader: string,
  segmentStart: number,
  lineStarts: number[],
  enclosingType: Extract<JavaScope, { kind: "type" }> | null,
) {
  const cleanHeader = blankJavaAnnotations(rawHeader);
  const modListMatch = /^\s*((?:[a-z]+\s+)*)void\s+(main)\s*\(/.exec(cleanHeader);
  if (!modListMatch) return null;

  const modifiersRaw = modListMatch[1].trim();
  const modifierTokens = modifiersRaw ? modifiersRaw.split(/\s+/) : [];
  const allowed = new Set([
    "public",
    "protected",
    "static",
    "final",
    "synchronized",
    "strictfp",
  ]);
  for (const mod of modifierTokens) {
    if (!allowed.has(mod)) return null;
  }

  const isStatic = modifierTokens.includes("static");
  if (
    enclosingType &&
    !isStatic &&
    (enclosingType.typeKind === "interface" || enclosingType.isAbstract)
  ) {
    return null;
  }

  const openParenIdx = cleanHeader.indexOf("(", modListMatch.index);
  if (openParenIdx < 0) return null;
  const closeParenIdx = findMatchingParen(cleanHeader, openParenIdx);
  if (closeParenIdx < 0) return null;

  const paramsText = cleanHeader.slice(openParenIdx + 1, closeParenIdx);
  if (!isRunnableJavaMainParams(paramsText)) return null;

  const trailing = cleanHeader.slice(closeParenIdx + 1).trim();
  if (trailing && !/^throws\s+[\w.$,\s]+$/.test(trailing)) return null;

  const mainOffsetInHeader = cleanHeader.indexOf("main", modListMatch.index);
  return {
    methodLine: lineAtOffset(lineStarts, segmentStart + mainOffsetInHeader),
  };
}

function qualifiedJavaTypeName(stack: JavaScope[], leaf?: string): string {
  const names: string[] = [];
  for (const scope of stack) {
    if (scope.kind === "type") names.push(scope.name);
  }
  if (leaf) names.push(leaf);
  return names.join(".");
}

export function maskJavaSource(source: string): string {
  return maskSourceWithOptions(source, { tripleDoubleQuotes: true });
}

export function findJavaRunnableLines(source: string): RunnableTarget[] {
  const masked = maskJavaSource(source);
  const lineStarts = buildLineStarts(source);
  const targets: RunnableTarget[] = [];
  const stack: JavaScope[] = [];
  let segmentStart = 0;
  let parenDepth = 0;

  const emitTypeIfRunnable = (scope: JavaScope) => {
    if (scope.kind === "type" && scope.hasDirectMain) {
      const qual = qualifiedJavaTypeName(stack, scope.name);
      targets.push({
        line: scope.declLine,
        kind: "class",
        symbol: qual,
        label: `Run '${qual}.main()'`,
      });
    }
  };

  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "(") parenDepth++;
    else if (ch === ")") {
      if (parenDepth > 0) parenDepth--;
    } else if (parenDepth > 0) continue;
    else if (ch === "{") {
      const header = masked.slice(segmentStart, i);
      const top = stack.length > 0 ? stack[stack.length - 1] : null;
      const typeInfo = parseJavaTypeHeader(header, segmentStart, lineStarts);

      if (typeInfo) {
        stack.push({
          kind: "type",
          typeKind: typeInfo.typeKind,
          isAbstract: typeInfo.isAbstract,
          name: typeInfo.name,
          declLine: typeInfo.declLine,
          hasDirectMain: false,
        });
      } else if (stack.length === 0 || top?.kind === "type") {
        const enclosingType = top?.kind === "type" ? top : null;
        const mainInfo = parseJavaMainMethodHeader(
          header,
          segmentStart,
          lineStarts,
          enclosingType,
        );
        if (mainInfo) {
          if (enclosingType) {
            enclosingType.hasDirectMain = true;
            const qual = qualifiedJavaTypeName(stack);
            targets.push({
              line: mainInfo.methodLine,
              kind: "method",
              symbol: `${qual}.main`,
              label: `Run '${qual}.main()'`,
            });
          } else {
            targets.push({
              line: mainInfo.methodLine,
              kind: "method",
              symbol: "main",
              label: "Run 'main()'",
            });
          }
        }
        stack.push({ kind: "block" });
      } else {
        stack.push({ kind: "block" });
      }
      segmentStart = i + 1;
    } else if (ch === "}") {
      const popped = stack.pop();
      if (popped) emitTypeIfRunnable(popped);
      segmentStart = i + 1;
    } else if (ch === ";") {
      segmentStart = i + 1;
    }
  }

  while (stack.length > 0) {
    const popped = stack.pop();
    if (popped) emitTypeIfRunnable(popped);
  }

  return dedupAndSortTargets(targets);
}
