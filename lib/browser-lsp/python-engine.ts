"use client";

import { wrapPythonForLsp, type SupportContext } from "../leetcode-support";
import { WorkerLspEngine } from "./worker-rpc";

export const PYTHON_SLEEPING_STATE = "Python sleeping";
export const PYTHON_READY_STATE = "Python 3.14 ready";
export const PYTHON_UNAVAILABLE_STATE = "Python unavailable";

export const PYTHON_ERROR_RE = /unavailable|failed/i;
export const PYTHON_IDLE_STATES = new Set(["Not loaded", PYTHON_SLEEPING_STATE]);

function shiftPosDown(pos: { line: number; character: number }, lineOffset: number) {
  return { line: pos.line + lineOffset, character: pos.character };
}

function unshiftRangeUp(
  range: { start: { line: number; character: number }; end: { line: number; character: number } },
  lineOffset: number,
) {
  if (lineOffset <= 0) return range;
  return {
    start: {
      line: Math.max(0, range.start.line - lineOffset),
      character: range.start.character,
    },
    end: {
      line: Math.max(0, range.end.line - lineOffset),
      character: range.end.character,
    },
  };
}

let instance: WorkerLspEngine | undefined;

export function python(): WorkerLspEngine {
  return (instance ??= new WorkerLspEngine({
    name: "Python ty_wasm",
    workerUrl: "/runtimes/python/lsp-worker.js",
    readyState: PYTHON_READY_STATE,
    readyDetail: "Python 3.14 · ty_wasm + ruff-wasm browser LSP",
    warmingState: "Warming Python…",
    warmingDetail: "Starting browser ty_wasm Python 3.14 LSP…",
    checkingState: "Checking Python…",
    sleepingState: PYTHON_SLEEPING_STATE,
    sleepingDetail: "Paused while window was inactive · warms automatically when active",
    unavailableState: PYTHON_UNAVAILABLE_STATE,
    idleDetail: "Python 3.14 · ty_wasm browser LSP · loaded on demand",
    transformRequest(method, data) {
      const text = String(data.text ?? "");
      const filePath = typeof data.filePath === "string" ? data.filePath : "/solution.py";
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ?? undefined;
      const supportContext = data.supportContext as SupportContext | undefined;

      // Single-file LeetCode problems get automatic typing/collections/ListNode preamble injection.
      const wrap =
        supportContext && (!workspaceFiles || Object.keys(workspaceFiles).length <= 1)
          ? wrapPythonForLsp(text, supportContext)
          : { text, lineOffset: 0, definedTypes: [] };

      const pos = data.position as { line: number; character: number } | undefined;
      const shiftedPos =
        pos && wrap.lineOffset > 0 ? shiftPosDown(pos, wrap.lineOffset) : pos;

      return {
        payload: {
          path: filePath,
          content: wrap.text,
          ...(workspaceFiles ? { workspaceFiles } : {}),
          ...(shiftedPos
            ? { line: shiftedPos.line, character: shiftedPos.character }
            : {}),
        },
        unshift(res) {
          if (method === "diagnostics" && res && Array.isArray(res.diagnostics)) {
            return res.diagnostics
              .filter(
                (d: any) =>
                  wrap.lineOffset === 0 || (d?.range?.start?.line ?? 0) >= wrap.lineOffset,
              )
              .map((d: any) => ({
                ...d,
                range: unshiftRangeUp(d.range, wrap.lineOffset),
              }));
          }
          if (method === "completion" && res && Array.isArray(res.items)) {
            if (wrap.lineOffset <= 0) return res.items;
            return res.items.map((item: any) => {
              if (!Array.isArray(item?.additionalTextEdits)) return item;
              return {
                ...item,
                additionalTextEdits: item.additionalTextEdits
                  .filter(
                    (e: any) => (e?.range?.start?.line ?? 0) >= wrap.lineOffset,
                  )
                  .map((e: any) => ({
                    ...e,
                    range: unshiftRangeUp(e.range, wrap.lineOffset),
                  })),
              };
            });
          }
          if (method === "inspect" && res?.hover?.range && wrap.lineOffset > 0) {
            return {
              ...res,
              hover: {
                ...res.hover,
                range:
                  (res.hover.range.start?.line ?? 0) >= wrap.lineOffset
                    ? unshiftRangeUp(res.hover.range, wrap.lineOffset)
                    : undefined,
              },
            };
          }
          return res;
        },
      };
    },
  }));
}
