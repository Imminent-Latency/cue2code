import type { RunnableTarget } from "./types";

export function buildLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

export function lineAtOffset(lineStarts: number[], offset: number): number {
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
  return lo;
}

export function dedupAndSortTargets(
  targets: RunnableTarget[],
): RunnableTarget[] {
  const byLine = new Map<number, RunnableTarget>();
  for (const target of targets) {
    const prev = byLine.get(target.line);
    if (!prev || (prev.kind === "class" && target.kind === "method")) {
      byLine.set(target.line, target);
    }
  }
  return [...byLine.values()].sort((a, b) => a.line - b.line);
}

export type LexicalMaskOptions = {
  hashComments?: boolean;
  slashComments?: boolean;
  preprocessor?: boolean;
  cppRawStrings?: boolean;
  tripleDoubleQuotes?: boolean;
  tripleSingleQuotes?: boolean;
  backtickStrings?: boolean;
  rustLifetimes?: boolean;
};

/**
 * Mask comments, strings, char literals, and raw/preprocessor constructs with spaces
 * while strictly preserving `\n` character offsets.
 */
export function maskSourceWithOptions(
  source: string,
  opts: LexicalMaskOptions,
): string {
  const n = source.length;
  const out = new Array<string>(n);
  let i = 0;
  const slashComments = opts.slashComments ?? true;

  const blank = (idx: number) => {
    out[idx] = source[idx] === "\n" ? "\n" : " ";
  };

  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];

    if (opts.hashComments && ch === "#") {
      while (i < n && source[i] !== "\n") blank(i++);
      continue;
    }

    if (slashComments && ch === "/" && next === "/") {
      blank(i++);
      blank(i++);
      while (i < n && source[i] !== "\n") blank(i++);
      continue;
    }

    if (slashComments && ch === "/" && next === "*") {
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

    if (opts.preprocessor && ch === "#") {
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
            if (prev >= 0 && source[prev] === "\\") continue;
            break;
          }
          blank(i++);
        }
        continue;
      }
    }

    if (opts.cppRawStrings && ch === "R" && next === '"') {
      const openParen = source.indexOf("(", i + 2);
      if (openParen >= 0) {
        const delim = source.slice(i + 2, openParen);
        if (/^[^\s()\\]{0,16}$/.test(delim)) {
          const closeSeq = `)${delim}"`;
          const closeIdx = source.indexOf(closeSeq, openParen + 1);
          const endIdx = closeIdx >= 0 ? closeIdx + closeSeq.length : n;
          while (i < endIdx) blank(i++);
          continue;
        }
      }
    }

    if (
      (opts.tripleDoubleQuotes &&
        ch === '"' &&
        source[i + 1] === '"' &&
        source[i + 2] === '"') ||
      (opts.tripleSingleQuotes &&
        ch === "'" &&
        source[i + 1] === "'" &&
        source[i + 2] === "'")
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

    if (opts.backtickStrings && ch === "`") {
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

    if (ch === "'") {
      if (opts.rustLifetimes) {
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
