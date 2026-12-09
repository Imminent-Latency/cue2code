import type { LanguageId } from "./languages";

export type RunnableGutterTarget = {
  line: number;
  kind: "class" | "method";
  symbol: string;
  label: string;
};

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

/**
 * Strip leading `@Annotation` and `@Annotation(...)` modifiers cleanly,
 * respecting nested parentheses, while preserving exact character count.
 */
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

/**
 * Mask comments, strings, char literals, text blocks, raw strings, and C++
 * preprocessor lines with spaces while strictly preserving `\n` offsets.
 */
export function maskCommentsAndLiterals(
  source: string,
  language: LanguageId,
): string {
  const n = source.length;
  const out = new Array<string>(n);
  let i = 0;

  const blank = (idx: number) => {
    out[idx] = source[idx] === "\n" ? "\n" : " ";
  };

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    // Line comment # ... for Python
    if (language === "python" && ch === "#") {
      while (i < n && source[i] !== "\n") {
        blank(i++);
      }
      continue;
    }

    // Line comment // ...
    if (language !== "python" && ch === "/" && next === "/") {
      blank(i++);
      blank(i++);
      while (i < n && source[i] !== "\n") {
        blank(i++);
      }
      continue;
    }

    // Block comment /* ... */
    if (language !== "python" && ch === "/" && next === "*") {
      blank(i++);
      blank(i++);
      while (i < n) {
        if (source[i] === "*" && source[i + 1] === "/") {
          blank(i++);
          blank(i++);
          break;
        }
        blank(i++);
      }
      continue;
    }

    // C++ preprocessor directive at start of line (#..., including \-continued lines)
    if (language === "cpp" && ch === "#") {
      let j = i - 1;
      while (j >= 0 && (source[j] === " " || source[j] === "\t" || source[j] === "\r")) {
        j--;
      }
      if (j < 0 || source[j] === "\n") {
        while (i < n) {
          const cur = source[i];
          if (cur === "\n") {
            let prev = i - 1;
            if (prev >= 0 && source[prev] === "\r") prev--;
            out[i] = "\n";
            i++;
            if (prev >= 0 && source[prev] === "\\") {
              continue;
            }
            break;
          }
          blank(i++);
        }
        continue;
      }
    }

    // C++ raw string literal R"delim(...)delim"
    if (language === "cpp" && ch === "R" && next === '"') {
      const openParen = source.indexOf("(", i + 2);
      if (openParen >= 0) {
        const delim = source.slice(i + 2, openParen);
        if (/^[^\s()\\]{0,16}$/.test(delim)) {
          const closeSeq = `)${delim}"`;
          const closeIdx = source.indexOf(closeSeq, openParen + 1);
          const endIdx = closeIdx >= 0 ? closeIdx + closeSeq.length : n;
          while (i < endIdx) {
            blank(i++);
          }
          continue;
        }
      }
    }

    // Triple-quoted strings (Java """...""", Python """...""" and '''...''')
    if (
      (language === "java" || language === "python") &&
      ((ch === '"' && source[i + 1] === '"' && source[i + 2] === '"') ||
        (language === "python" &&
          ch === "'" &&
          source[i + 1] === "'" &&
          source[i + 2] === "'"))
    ) {
      const quote = ch;
      blank(i++);
      blank(i++);
      blank(i++);
      while (i < n) {
        if (source[i] === "\\") {
          blank(i++);
          if (i < n) blank(i++);
          continue;
        }
        if (
          source[i] === quote &&
          source[i + 1] === quote &&
          source[i + 2] === quote
        ) {
          blank(i++);
          blank(i++);
          blank(i++);
          break;
        }
        blank(i++);
      }
      continue;
    }

    // JS/TS template literal ` ... `
    if ((language === "javascript" || language === "typescript") && ch === "`") {
      blank(i++);
      while (i < n) {
        if (source[i] === "\\") {
          blank(i++);
          if (i < n) blank(i++);
          continue;
        }
        const cur = source[i];
        blank(i++);
        if (cur === "`") break;
      }
      continue;
    }

    // String literal "..."
    if (ch === '"') {
      blank(i++);
      while (i < n) {
        if (source[i] === "\\") {
          blank(i++);
          if (i < n) blank(i++);
          continue;
        }
        const cur = source[i];
        blank(i++);
        if (cur === '"' || cur === "\n") break;
      }
      continue;
    }

    // Char literal '...' (distinguish Rust lifetimes/labels like 'a or 'static from closed char literals)
    if (ch === "'") {
      if (language === "rust") {
        const charMatch =
          /^'(?:\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})|[^'\\\r\n])'/.exec(
            source.slice(i, i + 16),
          );
        if (charMatch) {
          for (let k = 0; k < charMatch[0].length; k++) blank(i++);
        } else {
          out[i] = ch;
          i++;
        }
        continue;
      }
      blank(i++);
      while (i < n) {
        if (source[i] === "\\") {
          blank(i++);
          if (i < n) blank(i++);
          continue;
        }
        const cur = source[i];
        blank(i++);
        if (cur === "'" || cur === "\n") break;
      }
      continue;
    }

    out[i] = ch;
    i++;
  }

  return out.join("");
}

function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function lineAtOffset(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return lo; // 1-based line number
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
  if (!inner) return true; // Java 25 parameterless void main()

  // Strip parameter annotations and optional final modifier.
  inner = blankJavaAnnotations(inner).trim();
  inner = inner.replace(/^(?:final\s+)+/, "").trim();

  // Single String[] args, String... args, String args[], with optional java.lang.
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
): {
  typeKind: JavaTypeKind;
  isAbstract: boolean;
  name: string;
  declLine: number;
} | null {
  const cleanHeader = blankJavaAnnotations(rawHeader);
  // Ignore anonymous class creations like `new Runnable() {`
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
  // Sanity-check there isn't a stray `;` or `=` meaning it wasn't a type header.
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
): { methodLine: number } | null {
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

function findJavaRunnableLines(source: string): RunnableGutterTarget[] {
  const masked = maskCommentsAndLiterals(source, "java");
  const lineStarts = buildLineStarts(source);
  const targets: RunnableGutterTarget[] = [];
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
    if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      if (parenDepth > 0) parenDepth--;
    } else if (parenDepth > 0) {
      continue;
    } else if (ch === "{") {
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

  // Drain unclosed scopes so mid-typing edits preserve class gutter icons.
  while (stack.length > 0) {
    const popped = stack.pop();
    if (popped) emitTypeIfRunnable(popped);
  }

  return dedupAndSortTargets(targets);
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

function findCppRunnableLines(source: string): RunnableGutterTarget[] {
  const masked = maskCommentsAndLiterals(source, "cpp");
  const lineStarts = buildLineStarts(source);
  const targets: RunnableGutterTarget[] = [];
  const scopeStack: Array<"extern" | "block"> = [];
  let nonExternDepth = 0;
  let segmentStart = 0;

  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "{") {
      const header = masked.slice(segmentStart, i);
      const isExternBlock =
        nonExternDepth === 0 && /^\s*extern\s*$/.test(header);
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

function dedupAndSortTargets(
  targets: RunnableGutterTarget[],
): RunnableGutterTarget[] {
  const byLine = new Map<number, RunnableGutterTarget>();
  for (const target of targets) {
    const existing = byLine.get(target.line);
    if (!existing || (existing.kind === "class" && target.kind === "method")) {
      byLine.set(target.line, target);
    }
  }
  return Array.from(byLine.values()).sort((a, b) => a.line - b.line);
}

function findPythonRunnableLines(source: string): RunnableGutterTarget[] {
  const masked = maskCommentsAndLiterals(source, "python");
  const lines = masked.split("\n");
  const targets: RunnableGutterTarget[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^def\s+(main|part1|part2)\s*\(/.test(line)) {
      const sym = /^def\s+(main|part1|part2)\b/.exec(line)![1];
      targets.push({
        line: i + 1,
        kind: "method",
        symbol: sym,
        label: `Run '${sym}()'`,
      });
    } else if (/^if\s+__name__\s*==\s*/.test(line) && /__main__/.test(source.split("\n")[i] ?? "")) {
      targets.push({
        line: i + 1,
        kind: "method",
        symbol: "main",
        label: "Run '__main__'",
      });
    }
  }
  return dedupAndSortTargets(targets);
}

function findJsTsRunnableLines(
  source: string,
  language: "javascript" | "typescript",
): RunnableGutterTarget[] {
  const masked = maskCommentsAndLiterals(source, language);
  const lines = masked.split("\n");
  const targets: RunnableGutterTarget[] = [];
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

function findRustRunnableLines(source: string): RunnableGutterTarget[] {
  const masked = maskCommentsAndLiterals(source, "rust");
  const lines = masked.split("\n");
  const targets: RunnableGutterTarget[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:pub\s+)?(?:async\s+)?fn\s+(main|part1|part2)\s*\(/.exec(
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

/**
 * Identify IntelliJ-style runnable class and method declaration lines for the
 * editor gutter. Returns 1-based line numbers sorted ascending.
 */
export function findRunnableGutterLines(
  source: string,
  language: LanguageId,
  filePath?: string,
): RunnableGutterTarget[] {
  if (!source) return [];

  if (filePath) {
    const lower = filePath.toLowerCase();
    if (language === "java") {
      if (!lower.endsWith(".java")) return [];
    } else if (language === "cpp") {
      if (
        !lower.endsWith(".cpp") &&
        !lower.endsWith(".cc") &&
        !lower.endsWith(".cxx")
      ) {
        return [];
      }
    } else if (language === "python") {
      if (!lower.endsWith(".py") && !lower.endsWith(".pyw")) return [];
    } else if (language === "javascript") {
      if (!lower.endsWith(".js") && !lower.endsWith(".mjs") && !lower.endsWith(".cjs")) return [];
    } else if (language === "typescript") {
      if (!lower.endsWith(".ts") && !lower.endsWith(".mts") && !lower.endsWith(".cts")) return [];
    } else if (language === "rust") {
      if (!lower.endsWith(".rs")) return [];
    } else {
      return [];
    }
  }

  switch (language) {
    case "java":
      return findJavaRunnableLines(source);
    case "cpp":
      return findCppRunnableLines(source);
    case "python":
      return findPythonRunnableLines(source);
    case "javascript":
    case "typescript":
      return findJsTsRunnableLines(source, language);
    case "rust":
      return findRustRunnableLines(source);
    default:
      return [];
  }
}
