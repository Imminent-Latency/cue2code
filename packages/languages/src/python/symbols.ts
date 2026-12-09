import type { LspDocumentSymbol } from "@cue2code/intellisense";

function stripCommentsAndStringsForLines(source: string): string[] {
  // Replace string literals and comments with spaces while preserving line structure.
  const blank = (m: string) => m.replace(/[^\r\n]/g, " ");
  const masked = source.replace(
    /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|#[^\r\n]*/g,
    blank,
  );
  return masked.split("\n");
}

function leadingSpaces(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === " ") count += 1;
    else if (line[i] === "\t") count += 4;
    else break;
  }
  return count;
}

export function extractPythonDocumentSymbols(
  source: string,
  lineOffset = 0,
): LspDocumentSymbol[] {
  const rawLines = source.split("\n");
  const cleanLines = stripCommentsAndStringsForLines(source);
  const stack: Array<{ indent: number; sym: LspDocumentSymbol; rawIdx: number }> = [];
  const roots: LspDocumentSymbol[] = [];

  for (let i = 0; i < cleanLines.length; i++) {
    const line = cleanLines[i] ?? "";
    const trimmed = line.trim();
    if (!trimmed) continue;

    const indent = leadingSpaces(line);
    while (stack.length > 0 && indent <= stack[stack.length - 1]!.indent) {
      const closed = stack.pop()!;
      const endLine = Math.max(closed.sym.selectionRange.start.line, i - 1);
      closed.sym.range = {
        start: closed.sym.selectionRange.start,
        end: { line: endLine, character: (rawLines[endLine + lineOffset] ?? "").length },
      };
    }

    const classMatch = /^(?:@\w+.*\n)?\s*class\s+([A-Za-z_]\w*)(?:\s*\(([^)]*)\))?\s*:/.exec(line);
    const defMatch = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)/.exec(line);
    if (!classMatch && !defMatch) continue;

    const userLine = i - lineOffset;
    if (userLine < 0) continue;

    const name = classMatch ? classMatch[1]! : defMatch![1]!;
    const col = line.indexOf(name);
    const isInsideClass = stack.some((s) => s.sym.kind === 5);
    const kind = classMatch ? 5 : isInsideClass ? 6 : 12;
    const detail = classMatch
      ? classMatch[2]
        ? `(${classMatch[2].trim()})`
        : "class"
      : `(${(defMatch![2] ?? "").replace(/:\s*$/, "").trim()})`;

    const selRange = {
      start: { line: userLine, character: Math.max(0, col) },
      end: { line: userLine, character: Math.max(0, col) + name.length },
    };
    const sym: LspDocumentSymbol = {
      name,
      detail,
      kind,
      range: { ...selRange },
      selectionRange: selRange,
      children: [],
    };

    if (stack.length > 0) {
      stack[stack.length - 1]!.sym.children!.push(sym);
    } else {
      roots.push(sym);
    }
    stack.push({ indent, sym, rawIdx: i });
  }

  const lastUserLine = Math.max(0, cleanLines.length - 1 - lineOffset);
  while (stack.length > 0) {
    const closed = stack.pop()!;
    const endLine = Math.max(closed.sym.selectionRange.start.line, lastUserLine);
    closed.sym.range = {
      start: closed.sym.selectionRange.start,
      end: { line: endLine, character: (rawLines[endLine + lineOffset] ?? "").length },
    };
  }

  return roots;
}
