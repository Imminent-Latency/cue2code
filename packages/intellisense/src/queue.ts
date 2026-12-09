import type { CoordinateMap, LspPosition, LspRange } from "./types";

export class RequestQueue {
  private chain: Promise<unknown> = Promise.resolve();

  enqueue<T>(
    task: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new Error("Request aborted"));
    }
    const run = this.chain.then(async () => {
      if (signal?.aborted) {
        throw new Error("Request aborted");
      }
      return await task();
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export function identityCoordinateMap(): CoordinateMap {
  return {
    toEnginePosition: (p) => p,
    toUserPosition: (p) => p,
    toEngineRange: (r) => r,
    toUserRange: (r) => r,
    isSyntheticLine: () => false,
  };
}

export function createLineOffsetMap(lineOffset: number): CoordinateMap {
  if (lineOffset <= 0) return identityCoordinateMap();
  const shiftPos = (p: LspPosition, delta: number): LspPosition => ({
    line: Math.max(0, p.line + delta),
    character: p.character,
  });
  return {
    toEnginePosition: (p) => shiftPos(p, lineOffset),
    toUserPosition: (p) => shiftPos(p, -lineOffset),
    toEngineRange: (r) => ({
      start: shiftPos(r.start, lineOffset),
      end: shiftPos(r.end, lineOffset),
    }),
    toUserRange: (r) => ({
      start: shiftPos(r.start, -lineOffset),
      end: shiftPos(r.end, -lineOffset),
    }),
    isSyntheticLine: (line) => line < lineOffset,
  };
}

export function createInsertLineMap(
  insertLine: number,
  addedLines: number,
): CoordinateMap {
  if (addedLines <= 0) return identityCoordinateMap();
  const toEngineLine = (line: number) =>
    line >= insertLine ? line + addedLines : line;
  const toUserLine = (line: number) =>
    line >= insertLine + addedLines ? line - addedLines : line;
  return {
    toEnginePosition: (p) => ({ line: toEngineLine(p.line), character: p.character }),
    toUserPosition: (p) => ({ line: toUserLine(p.line), character: p.character }),
    toEngineRange: (r) => ({
      start: { line: toEngineLine(r.start.line), character: r.start.character },
      end: { line: toEngineLine(r.end.line), character: r.end.character },
    }),
    toUserRange: (r) => ({
      start: { line: toUserLine(r.start.line), character: r.start.character },
      end: { line: toUserLine(r.end.line), character: r.end.character },
    }),
    isSyntheticLine: (line) =>
      line >= insertLine && line < insertLine + addedLines,
  };
}
