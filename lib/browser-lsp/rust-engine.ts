"use client";

import { wrapRustForLsp, type SupportContext } from "../leetcode-support";
import { WorkerLspEngine } from "./worker-rpc";

export const RUST_SLEEPING_STATE = "Rust sleeping";
export const RUST_READY_STATE = "Rust ready";
export const RUST_UNAVAILABLE_STATE = "Rust unavailable";

let instance: WorkerLspEngine | undefined;

export function rust(): WorkerLspEngine {
  return (instance ??= new WorkerLspEngine({
    name: "Rust LSP",
    workerUrl: "/runtimes/rust/lsp-worker.js",
    readyState: RUST_READY_STATE,
    readyDetail: "Rust 2024 · stdlib completions, hover & syntax diagnostics",
    warmingState: "Warming Rust…",
    warmingDetail: "Starting browser Rust language service…",
    checkingState: "Checking Rust…",
    sleepingState: RUST_SLEEPING_STATE,
    sleepingDetail: "Paused while window was inactive · warms automatically when active",
    unavailableState: RUST_UNAVAILABLE_STATE,
    idleDetail: "Rust 2024 · browser stdlib LSP (MIT OR Apache-2.0)",
    transformRequest(method, data) {
      const text = String(data.text ?? "");
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ?? undefined;
      const supportContext = data.supportContext as SupportContext | undefined;

      const wrap =
        supportContext && (!workspaceFiles || Object.keys(workspaceFiles).length <= 1)
          ? wrapRustForLsp(text, supportContext)
          : { text, lineOffset: 0, definedTypes: [] };

      const pos = data.position as { line: number; character: number } | undefined;
      const shiftedPos =
        pos && wrap.lineOffset > 0
          ? { line: pos.line + wrap.lineOffset, character: pos.character }
          : pos;

      return {
        payload: {
          content: wrap.text,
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
                range: {
                  start: {
                    line: Math.max(0, d.range.start.line - wrap.lineOffset),
                    character: d.range.start.character,
                  },
                  end: {
                    line: Math.max(0, d.range.end.line - wrap.lineOffset),
                    character: d.range.end.character,
                  },
                },
              }));
          }
          if (method === "completion" && res && Array.isArray(res.items)) {
            return res.items;
          }
          return res;
        },
      };
    },
  }));
}
