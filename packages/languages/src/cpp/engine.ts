"use client";

import { RequestQueue, type DocumentTransform, type FallbackLspTransport, type LanguageLspEngine } from "@cue2code/intellisense";
import { runtimeWorkerUrl } from "@cue2code/runtimes";

export const CPP_SLEEPING_STATE = "C++23 sleeping";
export const CPP_SLEEPING_DETAIL =
  "Paused while window was inactive · warms automatically when active";
export const CPP_CHECKING_STATE = "Checking C++23…";

export const BROWSER_CPP_PRELUDE = `#include <algorithm>
#include <array>
#include <bitset>
#include <cmath>
#include <concepts>
#include <cstdint>
#include <deque>
#include <functional>
#include <initializer_list>
#include <iostream>
#include <iterator>
#include <limits>
#include <list>
#include <map>
#include <memory>
#include <numeric>
#include <optional>
#include <queue>
#include <ranges>
#include <set>
#include <span>
#include <stack>
#include <string>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>
using namespace std;
`;

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

type BrowserClangdSession = {
  session: any;
  prelude: string;
  uri: string;
  opened: boolean;
  version: number;
  lastText: string;
  nextRpcId: number;
  pending: Map<number, { resolve: (val: any) => void; reject: (err: Error) => void; timer: any }>;
  latestDiagnostics: Map<string, any>;
  diagWaiters: Array<{ predicate: (p: any) => boolean; resolve: (p: any) => void }>;
};

export type BrowserCppPreludeCache = {
  key: string;
  code: string;
  definedTypes: string[];
};

const INCLUDE_EDIT_RE = /^\s*#include\s+<[^>]+>\s*$/;

function stripCppCommentsAndStrings(source: string): string {
  return source
    .replace(/R"([^()\s\\]{0,16})\([\s\S]*?\)\1"/g, " ")
    .replace(/"(?:\\[\s\S]|[^"\\\r\n])*"/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\r\n]*/g, " ");
}

export function resolveStableBrowserCppPreludeWithExtractor(
  text: string,
  supportContext?: { initialSource?: string; supportCode?: string; content?: string },
  cache?: BrowserCppPreludeCache | null,
  extractSupport?: (
    source: string,
    ctx?: { initialSource?: string; supportCode?: string; content?: string },
  ) => { code: string; definedTypes: string[] },
): { prelude: string; cache: BrowserCppPreludeCache } {
  const key = JSON.stringify([
    supportContext?.initialSource ?? "",
    supportContext?.supportCode ?? "",
    supportContext?.content ?? "",
  ]);
  const nextCache: BrowserCppPreludeCache =
    cache && cache.key === key
      ? cache
      : {
          key,
          ...(supportContext && extractSupport
            ? extractSupport(supportContext.initialSource ?? "", supportContext)
            : { code: "", definedTypes: [] }),
        };

  if (nextCache.definedTypes.length > 0 && supportContext && extractSupport) {
    const activeDefined = new Set<string>();
    const nonComment = stripCppCommentsAndStrings(text);
    for (const m of nonComment.matchAll(/\b(?:struct|class)\s+([A-Za-z_]\w*)\b/g)) {
      if (m[1] !== "Solution") activeDefined.add(m[1]);
    }
    if (nextCache.definedTypes.some((name) => activeDefined.has(name))) {
      return {
        prelude: BROWSER_CPP_PRELUDE + extractSupport(text, supportContext).code,
        cache: nextCache,
      };
    }
  }

  return { prelude: BROWSER_CPP_PRELUDE + nextCache.code, cache: nextCache };
}

export function sanitizeBrowserCppCompletionResult(
  result: any,
  isWorkspaceFile: boolean,
): any {
  if (!result || isWorkspaceFile) return result;
  const sanitizeItem = (item: any) => {
    if (!item || !Array.isArray(item.additionalTextEdits)) return item;
    return {
      ...item,
      additionalTextEdits: item.additionalTextEdits.filter(
        (e: any) => !INCLUDE_EDIT_RE.test(String(e?.newText ?? "")),
      ),
    };
  };
  if (Array.isArray(result)) return result.map(sanitizeItem);
  if (Array.isArray(result.items)) {
    return { ...result, items: result.items.map(sanitizeItem) };
  }
  return result;
}

/**
 * Ranks C++23 completions so in-scope variables appear ahead of stdlib functions,
 * preserves clangd's relevance order, demotes parallel `ExecutionPolicy` overloads
 * and `*_t` tag structs, and stops `ranges::to` from hijacking `"to"` via `filterText`.
 */
export function rankCppCompletionItems(
  result: any,
  isMemberOrPathAccess = false,
): any {
  if (!result) return result;
  const rankItem = (item: any) => {
    if (!item || typeof item !== "object") return item;
    const cleanLabel = String(item.label ?? "").replace(/^\s*(?:•\s*)?/, "");
    const kind = Number(item.kind ?? 0);
    const detail = String(item.detail ?? "");

    let filterText = item.filterText;
    if (
      cleanLabel.includes("::") &&
      typeof filterText === "string" &&
      filterText.length > 0 &&
      !filterText.includes("::")
    ) {
      filterText = cleanLabel.replace(/[<(\s].*$/, "");
    }

    const isReserved = cleanLabel.startsWith("_");
    const isExecPolicy =
      /\bExecutionPolicy\b/.test(cleanLabel) || /\bExecutionPolicy\b/.test(detail);
    const isTagType =
      (/_t(?:<|$|\s)/.test(cleanLabel) && (kind === 7 || kind === 22)) ||
      (kind === 6 && /^const\s+[A-Za-z0-9_:]*_t\b/.test(detail));
    const isLocalVar =
      !isMemberOrPathAccess &&
      (kind === 6 || kind === 5 || kind === 21) &&
      !isReserved &&
      !isTagType;

    const tier = isReserved
      ? "5"
      : isExecPolicy
        ? "4"
        : isTagType
          ? "3"
          : isLocalVar
            ? "0"
            : "1";
    const baseSort = String(item.sortText ?? cleanLabel);

    return {
      ...item,
      ...(filterText !== undefined ? { filterText } : {}),
      sortText: `${tier}_${baseSort}`,
    };
  };
  if (Array.isArray(result)) return result.map(rankItem);
  if (Array.isArray(result.items)) {
    return { ...result, items: result.items.map(rankItem) };
  }
  return result;
}

export function extractBrowserCppCodeActionEdits(
  action: any,
  targetUri: string,
): any[] {
  const direct = action?.edit?.changes?.[targetUri];
  if (Array.isArray(direct)) return direct;
  const docChanges = action?.edit?.documentChanges;
  if (Array.isArray(docChanges)) {
    const edits: any[] = [];
    for (const dc of docChanges) {
      if (dc?.textDocument?.uri === targetUri && Array.isArray(dc.edits)) {
        edits.push(...dc.edits);
      }
    }
    return edits;
  }
  return [];
}

export type CppEngineOptions = {
  browserModuleUrl?: string;
  fallbackTransport?: FallbackLspTransport;
  preludeTransform?: DocumentTransform;
};

export class CppEngine implements LanguageLspEngine {
  state = "Not loaded";
  detail = "C++23 · browser clangd-wasm + local fallback";
  lastError = "";
  ready = false;
  lastVerifiedAt = 0;
  startup?: Promise<void>;
  private verifying?: Promise<void>;
  private generation = 0;
  private mode: "none" | "browser" | "server" = "none";
  private browserSession: BrowserClangdSession | null = null;
  private readonly browserQueue = new RequestQueue();
  private preludeCache: BrowserCppPreludeCache | null = null;
  private readonly browserModuleUrl: string;
  private readonly fallbackTransport?: FallbackLspTransport;
  private readonly preludeTransform?: DocumentTransform;
  listeners = new Set<() => void>();

  constructor(opts: CppEngineOptions = {}) {
    this.browserModuleUrl =
      opts.browserModuleUrl ??
      runtimeWorkerUrl("/runtimes/cpp/clangd/browser.mjs");
    this.fallbackTransport = opts.fallbackTransport;
    this.preludeTransform = opts.preludeTransform;
  }

  update(state: string, detail?: string) {
    this.state = state;
    if (detail !== undefined) this.detail = detail;
    for (const listener of this.listeners) listener();
  }

  isError = () => /unavailable|failed/i.test(this.state);
  isIdle = () => this.state === "Not loaded" || this.state === CPP_SLEEPING_STATE;

  private async startBrowserSession(
    prelude = BROWSER_CPP_PRELUDE,
  ): Promise<BrowserClangdSession> {
    const mod = await dynamicImport(this.browserModuleUrl);
    if (!mod?.isClangdWasmSupported?.()) {
      throw new Error("Browser JSPI / SharedWorker clangd-wasm unsupported");
    }
    const uri = "file:///workspace/main.cpp";
    const session = await mod.openClangdSession({
      uri,
      compilerArguments: ["-std=c++23", "-Wall", "-Wextra"],
      prelude,
    });

    const state: BrowserClangdSession = {
      session,
      prelude,
      uri,
      opened: false,
      version: 0,
      lastText: "",
      nextRpcId: 1,
      pending: new Map(),
      latestDiagnostics: new Map(),
      diagWaiters: [],
    };

    const port: MessagePort = session.port;
    port.addEventListener("message", (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return;
      if ("id" in msg && state.pending.has(msg.id)) {
        const entry = state.pending.get(msg.id)!;
        state.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if ("error" in msg && msg.error) {
          entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        } else {
          entry.resolve(msg.result);
        }
        return;
      }
      if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
        state.latestDiagnostics.set(msg.params.uri, msg.params);
        for (let i = state.diagWaiters.length - 1; i >= 0; i--) {
          const w = state.diagWaiters[i];
          if (w.predicate(msg.params)) {
            state.diagWaiters.splice(i, 1);
            w.resolve(msg.params);
          }
        }
      }
    });
    port.start();

    await this.rpcBrowser(state, "initialize", {
      processId: null,
      rootUri: null,
      capabilities: {
        textDocument: {
          completion: { completionItem: { snippetSupport: true } },
          hover: { contentFormat: ["markdown", "plaintext"] },
          codeAction: {
            codeActionLiteralSupport: {
              codeActionKind: { valueSet: ["quickfix"] },
            },
          },
          publishDiagnostics: { versionSupport: true, relatedInformation: true },
        },
      },
    });
    port.postMessage({ jsonrpc: "2.0", method: "initialized", params: {} });

    this.browserSession = state;
    return state;
  }

  private rpcBrowser(
    state: BrowserClangdSession,
    method: string,
    params: unknown,
    timeoutMs = 25_000,
  ): Promise<any> {
    const id = state.nextRpcId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        state.pending.delete(id);
        reject(new Error(`Browser clangd timeout for ${method}`));
      }, timeoutMs);
      state.pending.set(id, { resolve, reject, timer });
      state.session.port.postMessage({ jsonrpc: "2.0", id, method, params });
    });
  }

  private syncBrowserDocument(state: BrowserClangdSession, text: string) {
    if (!state.opened) {
      state.opened = true;
      state.version = 1;
      state.lastText = text;
      state.session.port.postMessage({
        jsonrpc: "2.0",
        method: "textDocument/didOpen",
        params: {
          textDocument: { uri: state.uri, languageId: "cpp", version: 1, text },
        },
      });
      return;
    }
    if (state.lastText !== text) {
      state.version += 1;
      state.lastText = text;
      state.session.port.postMessage({
        jsonrpc: "2.0",
        method: "textDocument/didChange",
        params: {
          textDocument: { uri: state.uri, version: state.version },
          contentChanges: [{ text }],
        },
      });
    }
  }

  private waitBrowserDiagnostics(
    state: BrowserClangdSession,
    minVersion: number,
    timeoutMs = 25_000,
  ): Promise<any[]> {
    const cur = state.latestDiagnostics.get(state.uri);
    if (cur && (cur.version ?? 0) >= minVersion) {
      return Promise.resolve(cur.diagnostics ?? []);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Browser clangd diagnostics v${minVersion} timed out`));
      }, timeoutMs);
      state.diagWaiters.push({
        predicate: (p) => p.uri === state.uri && (p.version ?? 0) >= minVersion,
        resolve: (p) => {
          clearTimeout(timer);
          resolve(p.diagnostics ?? []);
        },
      });
    });
  }

  private disposeBrowserSession() {
    const s = this.browserSession;
    this.browserSession = null;
    if (!s) return;
    for (const p of s.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("C++23 browser session closed"));
    }
    s.pending.clear();
    try {
      s.session.dispose();
    } catch {
      /* Ignore dispose errors */
    }
  }

  prepare() {
    if (this.verifying) return this.verifying;
    if (this.ready) return Promise.resolve();
    if (this.startup) return this.startup;
    const startup = (async () => {
      this.lastError = "";
      this.update("Warming C++23…", "Starting clangd-wasm (-std=c++23)…");
      try {
        await this.startBrowserSession(BROWSER_CPP_PRELUDE);
        this.mode = "browser";
        this.ready = true;
        this.lastVerifiedAt = Date.now();
        this.update("C++23 ready", "Browser clangd-wasm (-std=c++23)");
        return;
      } catch {
        this.disposeBrowserSession();
      }
      if (!this.fallbackTransport) {
        const msg = "C++23 browser clangd-wasm unsupported and no fallback configured";
        this.mode = "none";
        this.ready = false;
        this.lastError = msg;
        this.update("C++23 unavailable", msg);
        throw new Error(msg);
      }
      try {
        const res = await this.fallbackTransport("prepare", {});
        const status = res?.status;
        if (status?.ready) {
          this.mode = "server";
          this.ready = true;
          this.lastVerifiedAt = Date.now();
          this.update(status.state || "C++23 ready", status.detail);
        } else {
          this.mode = "none";
          this.ready = false;
          this.update(status?.state || "C++23 unavailable", status?.detail);
          throw new Error(status?.detail || "C++23 language server unavailable");
        }
      } catch (e) {
        this.mode = "none";
        this.ready = false;
        const msg = e instanceof Error ? e.message : String(e);
        this.lastError = msg;
        this.update("C++23 unavailable", msg);
        throw e;
      }
    })();
    this.startup = startup;
    void startup.then(
      () => {
        if (this.startup === startup) this.startup = undefined;
      },
      () => {
        if (this.startup === startup) this.startup = undefined;
      },
    );
    return startup;
  }

  stop() {
    this.generation++;
    this.verifying = undefined;
    this.lastVerifiedAt = 0;
    this.ready = false;
    this.mode = "none";
    this.startup = undefined;
    this.preludeCache = null;
    this.disposeBrowserSession();
    this.update("Not loaded");
  }

  verify(opts: { force?: boolean; maxAgeMs?: number } = {}): Promise<void> {
    if (this.verifying) return this.verifying;
    if (this.startup) return this.startup;
    if (!this.ready) return this.prepare();
    if (
      !opts.force &&
      opts.maxAgeMs !== undefined &&
      this.lastVerifiedAt > 0 &&
      Date.now() - this.lastVerifiedAt < opts.maxAgeMs
    ) {
      return Promise.resolve();
    }
    if (this.mode === "browser" && this.browserSession) {
      this.lastVerifiedAt = Date.now();
      this.update("C++23 ready", "Browser clangd-wasm (-std=c++23)");
      return Promise.resolve();
    }
    if (!this.fallbackTransport) return Promise.resolve();
    const fallback = this.fallbackTransport;
    const gen = this.generation;
    this.ready = false;
    this.update(CPP_CHECKING_STATE, "Verifying local clangd process…");
    const job = (async () => {
      try {
        const res = await fallback("ping", {});
        if (this.generation !== gen) return;
        const status = res?.status;
        if (status?.ready) {
          this.ready = true;
          this.lastVerifiedAt = Date.now();
          this.update(status.state || "C++23 ready", status.detail);
        } else {
          this.ready = false;
          this.update(status?.state || "C++23 unavailable", status?.detail);
          throw new Error(status?.detail || "C++23 language server unavailable");
        }
      } catch (e) {
        if (this.generation === gen) {
          this.ready = false;
          const msg = e instanceof Error ? e.message : String(e);
          this.lastError = msg;
          this.update("C++23 unavailable", msg);
        }
        throw e;
      }
    })();
    this.verifying = job;
    void job.then(
      () => {
        if (this.verifying === job) this.verifying = undefined;
      },
      () => {
        if (this.verifying === job) this.verifying = undefined;
      },
    );
    return job;
  }

  async cooldown(minIdleMs = 0): Promise<void> {
    if (!this.ready && !this.startup && !this.verifying) return;
    this.generation++;
    this.verifying = undefined;
    if (this.mode === "browser") {
      this.disposeBrowserSession();
      this.ready = false;
      this.mode = "none";
      this.startup = undefined;
      this.lastVerifiedAt = 0;
      this.update(CPP_SLEEPING_STATE, CPP_SLEEPING_DETAIL);
      return;
    }
    if (!this.fallbackTransport) return;
    try {
      const res = await this.fallbackTransport("cooldown", { minIdleMs });
      const status = res?.status;
      const isReady = Boolean(status?.ready);
      this.ready = isReady;
      if (!isReady) {
        this.startup = undefined;
        this.lastVerifiedAt = 0;
      }
      this.update(
        status?.state || CPP_SLEEPING_STATE,
        status?.detail || CPP_SLEEPING_DETAIL,
      );
    } catch {
      this.ready = false;
      this.startup = undefined;
      this.lastVerifiedAt = 0;
      this.update(CPP_SLEEPING_STATE, CPP_SLEEPING_DETAIL);
    }
  }

  async request(
    method: string,
    data: Record<string, unknown> = {},
    signal?: AbortSignal,
  ) {
    if (signal?.aborted) throw new Error("C++23 request aborted");
    if (method === "restart") {
      this.stop();
      await this.prepare();
      return { ready: this.ready };
    }

    const workspaceFiles = data.workspaceFiles as Record<string, string> | undefined;
    const isMultiFile = workspaceFiles && Object.keys(workspaceFiles).length > 1;
    const isMemberOrPathAccess = (() => {
      if (method !== "completion") return false;
      const pos = data.position as { line?: number; character?: number } | undefined;
      const lines = String(data.text ?? "").split(/\r?\n/);
      const linePrefix = (lines[pos?.line ?? 0] ?? "").slice(0, pos?.character ?? 0);
      return /(?:\.|->|::)\s*[A-Za-z_0-9]*$/.test(linePrefix);
    })();

    if (isMultiFile && this.fallbackTransport) {
      try {
        const res = await this.fallbackTransport(method, data, signal);
        if (res !== undefined) {
          this.lastVerifiedAt = Date.now();
          return method === "completion"
            ? rankCppCompletionItems(res.result, isMemberOrPathAccess)
            : res.result;
        }
      } catch {
        /* Fall back cleanly to active-file browser clangd */
      }
    }

    if (method !== "prepare") {
      await this.prepare();
    }

    if (this.mode === "browser" && this.browserSession) {
      const gen = this.generation;
      const isWorkspaceFile = Boolean(isMultiFile || data.filePath);
      return await this.browserQueue.enqueue(async () => {
        if (this.generation !== gen || this.mode !== "browser" || !this.browserSession) {
          throw new Error("C++23 browser session closed");
        }
        const text = String(data.text ?? "");
        const supportContext = data.supportContext as
          | { initialSource?: string; supportCode?: string; content?: string }
          | undefined;
        const extractor = this.preludeTransform
          ? (src: string, ctx?: any) => {
              const out = this.preludeTransform!.transform({
                text: src,
                hostContext: ctx,
              });
              return {
                code: out.text,
                definedTypes: Array.isArray(out.meta?.definedTypes)
                  ? (out.meta.definedTypes as string[])
                  : [],
              };
            }
          : undefined;
        const resolved = resolveStableBrowserCppPreludeWithExtractor(
          text,
          supportContext,
          this.preludeCache,
          extractor,
        );
        this.preludeCache = resolved.cache;

        if (resolved.prelude !== this.browserSession.prelude) {
          this.disposeBrowserSession();
          await this.startBrowserSession(resolved.prelude);
        }

        const s = this.browserSession!;
        this.syncBrowserDocument(s, text);
        this.lastVerifiedAt = Date.now();

        if (method === "diagnostics") {
          return await this.waitBrowserDiagnostics(s, s.version);
        }
        if (method === "completion") {
          const res = await this.rpcBrowser(s, "textDocument/completion", {
            textDocument: { uri: s.uri },
            position: data.position,
          });
          return rankCppCompletionItems(
            sanitizeBrowserCppCompletionResult(res, isWorkspaceFile),
            isMemberOrPathAccess,
          );
        }
        if (method === "hover" || method === "inspect") {
          const hover = await this.rpcBrowser(s, "textDocument/hover", {
            textDocument: { uri: s.uri },
            position: data.position,
          });
          if (method === "hover") return hover ?? null;
          return { hover, signatures: null, definition: null };
        }
        if (method === "signatureHelp") {
          return await this.rpcBrowser(s, "textDocument/signatureHelp", {
            textDocument: { uri: s.uri },
            position: data.position,
          }).catch(() => null);
        }
        if (method === "definition") {
          return await this.rpcBrowser(s, "textDocument/definition", {
            textDocument: { uri: s.uri },
            position: data.position,
          }).catch(() => null);
        }
        if (method === "references") {
          return await this.rpcBrowser(s, "textDocument/references", {
            textDocument: { uri: s.uri },
            position: data.position,
            context: { includeDeclaration: Boolean(data.includeDeclaration) },
          }).catch(() => []);
        }
        if (method === "documentSymbols") {
          return await this.rpcBrowser(s, "textDocument/documentSymbol", {
            textDocument: { uri: s.uri },
          }).catch(() => []);
        }
        if (method === "prepareRename") {
          return await this.rpcBrowser(s, "textDocument/prepareRename", {
            textDocument: { uri: s.uri },
            position: data.position,
          }).catch(() => null);
        }
        if (method === "rename") {
          return await this.rpcBrowser(s, "textDocument/rename", {
            textDocument: { uri: s.uri },
            position: data.position,
            newName: String(data.newName ?? ""),
          }).catch(() => null);
        }
        if (method === "format") {
          return await this.rpcBrowser(s, "textDocument/formatting", {
            textDocument: { uri: s.uri },
            options: {
              tabSize: Number((data.options as any)?.tabSize ?? 4),
              insertSpaces: (data.options as any)?.insertSpaces !== false,
            },
          }).catch(() => []);
        }
        if (method === "codeActions") {
          const actions = await this.rpcBrowser(s, "textDocument/codeAction", {
            textDocument: { uri: s.uri },
            range: data.range,
            context: { diagnostics: data.diagnostics ?? [] },
          });
          return Array.isArray(actions)
            ? actions.map((a: any) => ({
                title: a.title,
                edits: extractBrowserCppCodeActionEdits(a, s.uri),
              }))
            : [];
        }
        return null;
      }, signal);
    }

    if (!this.fallbackTransport) {
      throw new Error("C++23 language server unavailable");
    }
    const res = await this.fallbackTransport(method, data, signal);
    if (res !== undefined) {
      this.lastVerifiedAt = Date.now();
    }
    return method === "completion"
      ? rankCppCompletionItems(res?.result, isMemberOrPathAccess)
      : res?.result;
  }
}
