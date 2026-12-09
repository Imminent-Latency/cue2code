"use client";

import { LEETCODE_JS_TS_DTS } from "../leetcode-support";
import type { LanguageLspEngine } from "./types";
import { WorkerLspEngine } from "./worker-rpc";

export const JS_READY_STATE = "JS ready";
export const TS_READY_STATE = "TS 7 ready";

class JsMonacoEngine implements LanguageLspEngine {
  state = JS_READY_STATE;
  detail = "ES2024 · Monaco TypeScript 5.9.3 LanguageService (allowJs)";
  ready = true;
  lastError = "";
  listeners = new Set<() => void>();

  isError = () => false;
  isIdle = () => false;

  prepare() {
    this.ready = true;
    this.state = JS_READY_STATE;
    return Promise.resolve();
  }

  verify() {
    this.ready = true;
    this.state = JS_READY_STATE;
    return Promise.resolve();
  }

  cooldown() {}
  stop() {}

  async request() {
    return [];
  }
}

let jsInstance: JsMonacoEngine | undefined;
let tsInstance: WorkerLspEngine | undefined;

export function javascriptEngine(): LanguageLspEngine {
  return (jsInstance ??= new JsMonacoEngine());
}

export function typescriptEngine(): WorkerLspEngine {
  return (tsInstance ??= new WorkerLspEngine({
    name: "TypeScript 7 (@tsrs/wasm)",
    workerUrl: "/runtimes/ts/check-worker.js",
    readyState: TS_READY_STATE,
    readyDetail: "TS 7.0 (--strict false) · @tsrs/wasm + Monaco LSP",
    warmingState: "Warming TS 7…",
    warmingDetail: "Loading @tsrs/wasm TypeScript 7 checker…",
    checkingState: "Checking TS 7…",
    sleepingState: "TS 7 sleeping",
    sleepingDetail: "Paused while window was inactive · warms automatically when active",
    unavailableState: "TS 7 unavailable",
    idleDetail: "TypeScript 7 · Monaco LSP + @tsrs/wasm diagnostics",
    transformRequest(_method, data) {
      const text = String(data.text ?? "");
      const filePath =
        typeof data.filePath === "string" && data.filePath.trim()
          ? data.filePath
          : "/solution.ts";
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ?? {};
      const files: Record<string, string> = {
        ...workspaceFiles,
        [filePath]: text,
        "/types/leetcode.d.ts": LEETCODE_JS_TS_DTS,
      };
      return {
        payload: {
          entryPath: filePath,
          files,
        },
        unshift(res) {
          return Array.isArray(res?.diagnostics) ? res.diagnostics : [];
        },
      };
    },
  }));
}
