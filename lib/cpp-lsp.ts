import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { c2cEnv } from "./env.mjs";
import { normalizeProjectPath } from "./aoc-project";
import {
  extractCppSupportTypes,
  wrapCppForLsp as wrapCppSupportForLsp,
  type LspPosition,
  type LspRange,
  type SupportContext,
} from "./leetcode-support";

export type { LspPosition, LspRange, SupportContext };
export type LspDiagnostic = {
  range: LspRange;
  severity?: number;
  code?: string | number;
  source?: string;
  message: string;
};
export type LspTextEdit = { range: LspRange; newText: string };

export const CPP_PREAMBLE = `#pragma once
#include <algorithm>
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
#include <sstream>
#include <stack>
#include <string>
#include <string_view>
#include <tuple>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>
#if __has_include(<expected>)
#include <expected>
#endif
#if __has_include(<flat_map>)
#include <flat_map>
#endif
#if __has_include(<flat_set>)
#include <flat_set>
#endif
#if __has_include(<format>)
#include <format>
#endif
#if __has_include(<generator>)
#include <generator>
#endif
#if __has_include(<mdspan>)
#include <mdspan>
#endif
#if __has_include(<print>)
#include <print>
#endif
#if __has_include(<spanstream>)
#include <spanstream>
#endif
#if __has_include(<stacktrace>)
#include <stacktrace>
#endif
using namespace std;
`;

/**
 * Extract LeetCode's helper types (e.g., struct ListNode, struct TreeNode,
 * class Node, class NestedInteger) and commented API declarations so clangd
 * can type-check starters without errors.
 */
export function extractLeetCodeCommentedTypes(
  source: string,
  opts?: SupportContext,
): string {
  return extractCppSupportTypes(source, opts).code;
}

export function wrapCppForLsp(
  source: string,
  opts?: SupportContext,
): { text: string; lineOffset: number } {
  const { text, lineOffset } = wrapCppSupportForLsp(source, opts);
  return { text, lineOffset };
}

export function shiftLspRange(range: LspRange, delta: number): LspRange {
  return {
    start: { line: range.start.line + delta, character: range.start.character },
    end: { line: range.end.line + delta, character: range.end.character },
  };
}

export function shiftLspEdit(edit: LspTextEdit, delta: number): LspTextEdit {
  return { ...edit, range: shiftLspRange(edit.range, delta) };
}

export function findClangdBinary(): string {
  const explicit = c2cEnv("CLANGD_BIN")?.trim();
  if (explicit) return explicit;
  for (const candidate of [
    "/opt/homebrew/opt/llvm/bin/clangd",
    "/usr/local/opt/llvm/bin/clangd",
    "/usr/bin/clangd",
  ]) {
    if (existsSync(/* turbopackIgnore: true */ candidate)) return candidate;
  }
  return "clangd";
}

export type CppLspStatus = {
  ready: boolean;
  state: string;
  version?: string;
  binary?: string;
  standard: "c++23";
  detail?: string;
};

type PendingRpc = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type CppWorkspaceContext = {
  filePath: string;
  files?: Record<string, string>;
};

export class CppLspServer {
  private proc?: ChildProcessWithoutNullStreams;
  private tempDir?: string;
  private projectDir?: string;
  private solutionPath?: string;
  private inspectPath?: string;
  private solutionUri = "";
  private inspectUri = "";
  private startup?: Promise<CppLspStatus>;
  private queue: Promise<unknown> = Promise.resolve();
  private nextId = 0;
  private pending = new Map<number, PendingRpc>();
  private readBuffer = Buffer.alloc(0);
  private version = 0;
  private inspectVersion = 0;
  private inspectOpened = false;
  private currentSolutionText?: string;
  private publishedDiagnostics?: { version: number; diagnostics: LspDiagnostic[] };
  private projectFiles = new Map<string, string>();
  private openProjectDocs = new Map<string, { version: number; text: string }>();
  private projectDiagnostics = new Map<
    string,
    { version: number; diagnostics: LspDiagnostic[] }
  >();
  private diagWaiter?: {
    uri: string;
    minVersion: number;
    resolve: (diags: LspDiagnostic[]) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  };
  private latestStatus: CppLspStatus = {
    ready: false,
    state: "Not loaded",
    standard: "c++23",
  };
  private readyAt = 0;
  private lastActivityAt = 0;
  private cleanupRegistered = false;

  status(): CppLspStatus {
    return { ...this.latestStatus };
  }

  private ensureTempWorkspace() {
    if (this.tempDir && existsSync(this.tempDir)) return;
    this.tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-clangd-"));
    this.projectDir = path.join(this.tempDir, "project");
    mkdirSync(this.projectDir, { recursive: true });
    mkdirSync(path.join(this.projectDir, "src"), { recursive: true });
    const preamblePath = path.join(this.tempDir, "leetcode_preamble.hpp");
    this.solutionPath = path.join(this.tempDir, "solution.cpp");
    this.inspectPath = path.join(this.tempDir, "inspect.cpp");
    this.solutionUri = "file://" + this.solutionPath;
    this.inspectUri = "file://" + this.inspectPath;
    writeFileSync(preamblePath, CPP_PREAMBLE, "utf8");
    writeFileSync(
      path.join(this.tempDir, "compile_flags.txt"),
      [
        "-std=c++23",
        "-Wall",
        "-Wextra",
        "-Wno-unused-parameter",
        "-I",
        this.projectDir,
        "-I",
        path.join(this.projectDir, "src"),
        "-include",
        preamblePath,
      ].join("\n") + "\n",
      "utf8",
    );
    writeFileSync(this.solutionPath, "", "utf8");
    writeFileSync(this.inspectPath, "", "utf8");
    if (!this.cleanupRegistered) {
      this.cleanupRegistered = true;
      process.once("exit", () => {
        this.closeSync();
      });
    }
  }

  private handleStdout(chunk: Buffer) {
    this.readBuffer = Buffer.concat([this.readBuffer, chunk]);
    for (;;) {
      const headerEnd = this.readBuffer.indexOf("\r\n\r\n");
      const sepLen = headerEnd >= 0 ? 4 : 2;
      const altEnd = headerEnd >= 0 ? headerEnd : this.readBuffer.indexOf("\n\n");
      if (altEnd < 0) break;
      const headerText = this.readBuffer.subarray(0, altEnd).toString("ascii");
      const match = /content-length:\s*(\d+)/i.exec(headerText);
      if (!match) {
        this.readBuffer = this.readBuffer.subarray(altEnd + sepLen);
        continue;
      }
      const length = Number(match[1]);
      const bodyStart = altEnd + sepLen;
      if (this.readBuffer.length < bodyStart + length) break;
      const body = this.readBuffer.subarray(bodyStart, bodyStart + length).toString("utf8");
      this.readBuffer = this.readBuffer.subarray(bodyStart + length);
      try {
        this.onMessage(JSON.parse(body));
      } catch {
        // Ignore malformed JSON frames.
      }
    }
  }

  private onMessage(msg: any) {
    if (msg.id != null && !msg.method) {
      const p = this.pending.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || "clangd request failed"));
        else p.resolve(msg.result);
      }
      return;
    }
    if (msg.method === "textDocument/publishDiagnostics" && msg.params) {
      const { uri, diagnostics, version } = msg.params;
      const list = Array.isArray(diagnostics) ? diagnostics : [];
      const diagVersion =
        typeof version === "number" ? version : this.version;
      if (uri === this.solutionUri) {
        this.publishedDiagnostics = {
          version: diagVersion,
          diagnostics: list,
        };
      } else if (typeof uri === "string") {
        this.projectDiagnostics.set(uri, {
          version: diagVersion,
          diagnostics: list,
        });
      }
      if (
        this.diagWaiter &&
        this.diagWaiter.uri === uri &&
        diagVersion >= this.diagWaiter.minVersion
      ) {
        const waiter = this.diagWaiter;
        this.diagWaiter = undefined;
        clearTimeout(waiter.timer);
        waiter.resolve(list);
      }
    }
  }

  private writeFrame(payload: unknown) {
    if (!this.proc || !this.proc.stdin.writable) {
      throw new Error("C++23 language server is not running.");
    }
    const json = JSON.stringify(payload);
    const bytes = Buffer.byteLength(json, "utf8");
    this.proc.stdin.write(`Content-Length: ${bytes}\r\n\r\n${json}`, "utf8");
  }

  private notify(method: string, params: unknown) {
    this.writeFrame({ jsonrpc: "2.0", method, params });
  }

  private requestRpc<T = any>(method: string, params: unknown, timeoutMs = 15000): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`clangd timed out on ${method}`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.writeFrame({ jsonrpc: "2.0", id, method, params });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  private teardownProcess(reason = "C++23 language server stopped") {
    if (this.diagWaiter) {
      const waiter = this.diagWaiter;
      this.diagWaiter = undefined;
      clearTimeout(waiter.timer);
      waiter.reject(new Error(reason));
    }
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
    if (this.proc) {
      try {
        // clangd sometimes ignores SIGTERM and then keeps this process alive. It only
        // has temporary files and an in-memory cache, so there is nothing to clean up.
        this.proc.kill("SIGKILL");
      } catch {}
      this.proc = undefined;
    }
    this.readBuffer = Buffer.alloc(0);
    this.inspectOpened = false;
    this.currentSolutionText = undefined;
    this.publishedDiagnostics = undefined;
    this.openProjectDocs.clear();
    this.projectDiagnostics.clear();
    this.readyAt = 0;
    this.startup = undefined;
  }

  async prepare(): Promise<CppLspStatus> {
    if (this.startup) return this.startup;
    const job = (async (): Promise<CppLspStatus> => {
      try {
        const binary = findClangdBinary();
        let versionLine = "clangd";
        try {
          const out = execFileSync(/* turbopackIgnore: true */ binary, ["--version"], {
            encoding: "utf8",
            timeout: 5000,
          }).trim();
          versionLine = out.split(/\r?\n/)[0]?.trim() || "clangd";
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          this.latestStatus = {
            ready: false,
            state: "C++23 unavailable",
            standard: "c++23",
            binary,
            detail: `Could not launch ${binary}: ${detail}`,
          };
          throw new Error(this.latestStatus.detail);
        }

        this.ensureTempWorkspace();
        this.latestStatus = {
          ready: false,
          state: "Warming C++23…",
          version: versionLine,
          binary,
          standard: "c++23",
        };

        const proc = spawn(
          /* turbopackIgnore: true */ binary,
          [
            "--background-index=false",
            "--clang-tidy=false",
            "--pch-storage=memory",
            "--header-insertion=iwyu",
            "--log=error",
          ],
          { cwd: this.tempDir, stdio: "pipe" },
        );
        this.proc = proc;
        proc.stdout.on("data", (chunk: Buffer) => this.handleStdout(chunk));
        proc.stderr.on("data", () => {});
        proc.on("exit", () => {
          if (this.proc === proc) {
            this.teardownProcess("clangd process exited");
            this.latestStatus = {
              ready: false,
              state: "C++23 unavailable",
              version: versionLine,
              binary,
              standard: "c++23",
              detail: "clangd process exited unexpectedly.",
            };
          }
        });
        proc.on("error", (err) => {
          if (this.proc === proc) {
            this.teardownProcess(err.message);
            this.latestStatus = {
              ready: false,
              state: "C++23 unavailable",
              version: versionLine,
              binary,
              standard: "c++23",
              detail: err.message,
            };
          }
        });

        await this.requestRpc(
          "initialize",
          {
            processId: process.pid,
            rootUri: "file://" + this.tempDir,
            capabilities: {
              textDocument: {
                publishDiagnostics: {
                  versionSupport: true,
                },
                codeAction: {
                  codeActionLiteralSupport: {
                    codeActionKind: {
                      valueSet: ["quickfix"],
                    },
                  },
                },
                completion: {
                  completionItem: {
                    snippetSupport: true,
                    documentationFormat: ["markdown", "plaintext"],
                    resolveSupport: {
                      properties: ["documentation", "detail", "additionalTextEdits"],
                    },
                  },
                },
                hover: {
                  contentFormat: ["markdown", "plaintext"],
                },
                signatureHelp: {
                  signatureInformation: {
                    documentationFormat: ["markdown", "plaintext"],
                    parameterInformation: { labelOffsetSupport: true },
                  },
                },
              },
            },
          },
          20000,
        );
        this.notify("initialized", {});
        this.version = 1;
        this.currentSolutionText =
          "class Solution { public: int warm() { vector<int> v{1}; return (int)v.size(); } };\n";
        this.notify("textDocument/didOpen", {
          textDocument: {
            uri: this.solutionUri,
            languageId: "cpp",
            version: this.version,
            text: this.currentSolutionText,
          },
        });
        // Wait briefly for initial preamble warm-up via a hover request.
        await this.requestRpc(
          "textDocument/hover",
          {
            textDocument: { uri: this.solutionUri },
            position: { line: 0, character: 62 },
          },
          20000,
        ).catch(() => null);

        this.readyAt = Date.now();
        this.lastActivityAt = this.readyAt;
        this.latestStatus = {
          ready: true,
          state: "C++23 ready",
          version: versionLine,
          binary,
          standard: "c++23",
          detail: `${versionLine} · -std=c++23`,
        };
        return this.status();
      } catch (err) {
        if (this.latestStatus.state === "C++23 sleeping") {
          throw err;
        }
        this.teardownProcess();
        const detail = err instanceof Error ? err.message : String(err);
        this.latestStatus = {
          ready: false,
          state: "C++23 unavailable",
          standard: "c++23",
          detail,
        };
        throw err;
      }
    })();
    this.startup = job;
    void job.catch(() => {
      if (this.startup === job) this.startup = undefined;
    });
    return job;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => {}).then(async () => {
      await this.prepare();
      this.lastActivityAt = Date.now();
      return fn();
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private syncSolutionDoc(wrapped: string): number {
    if (this.currentSolutionText === wrapped) {
      return this.version;
    }
    const nextVer = ++this.version;
    this.currentSolutionText = wrapped;
    this.notify("textDocument/didChange", {
      textDocument: { uri: this.solutionUri, version: nextVer },
      contentChanges: [{ text: wrapped }],
    });
    return nextVer;
  }

  private syncProjectFiles(
    rawFiles: Record<string, string>,
    activeRelPath: string,
  ) {
    if (!this.projectDir) return;
    const normMap = new Map<string, string>();
    for (const [rawPath, content] of Object.entries(rawFiles)) {
      if (!/\.(cpp|cc|cxx|hpp|hh|hxx|h)$/i.test(rawPath)) {
        continue;
      }
      try {
        const norm = normalizeProjectPath(rawPath);
        normMap.set(norm, content);
      } catch {
        /* Ignore invalid paths cleanly. */
      }
    }

    for (const [oldPath] of this.projectFiles) {
      if (!normMap.has(oldPath)) {
        this.projectFiles.delete(oldPath);
        const dest = path.resolve(this.projectDir, oldPath);
        if (dest.startsWith(this.projectDir + path.sep)) {
          try {
            rmSync(dest, { force: true });
          } catch {}
        }
        const uri = "file://" + dest;
        if (this.openProjectDocs.has(uri)) {
          this.openProjectDocs.delete(uri);
          this.projectDiagnostics.delete(uri);
          this.notify("textDocument/didClose", {
            textDocument: { uri },
          });
        }
      }
    }

    for (const [relPath, content] of normMap) {
      const prev = this.projectFiles.get(relPath);
      if (prev === content) continue;
      const dest = path.resolve(this.projectDir, relPath);
      if (!dest.startsWith(this.projectDir + path.sep)) continue;
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, content, "utf8");
      this.projectFiles.set(relPath, content);

      const uri = "file://" + dest;
      if (relPath !== activeRelPath && this.openProjectDocs.has(uri)) {
        const nextVer = ++this.version;
        this.openProjectDocs.set(uri, { version: nextVer, text: content });
        this.notify("textDocument/didChange", {
          textDocument: { uri, version: nextVer },
          contentChanges: [{ text: content }],
        });
      }
    }
  }

  private ensureProjectDoc(
    rawFilePath: string,
    text: string,
  ): { uri: string; targetVersion: number; changed: boolean } {
    if (!this.projectDir) throw new Error("C++23 workspace is not initialized.");
    const norm = normalizeProjectPath(rawFilePath);
    const dest = path.resolve(this.projectDir, norm);
    if (!dest.startsWith(this.projectDir + path.sep)) {
      throw new Error(`Unsafe project file path: ${rawFilePath}`);
    }
    if (this.projectFiles.get(norm) !== text) {
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, text, "utf8");
      this.projectFiles.set(norm, text);
    }
    const uri = "file://" + dest;
    const existing = this.openProjectDocs.get(uri);
    if (!existing) {
      const nextVer = ++this.version;
      this.openProjectDocs.set(uri, { version: nextVer, text });
      this.notify("textDocument/didOpen", {
        textDocument: {
          uri,
          languageId: "cpp",
          version: nextVer,
          text,
        },
      });
      return { uri, targetVersion: nextVer, changed: true };
    }
    if (existing.text !== text) {
      const nextVer = ++this.version;
      this.openProjectDocs.set(uri, { version: nextVer, text });
      this.notify("textDocument/didChange", {
        textDocument: { uri, version: nextVer },
        contentChanges: [{ text }],
      });
      return { uri, targetVersion: nextVer, changed: true };
    }
    return { uri, targetVersion: existing.version, changed: false };
  }

  async diagnostics(
    text: string,
    supportContext?: SupportContext,
    workspace?: CppWorkspaceContext,
  ): Promise<LspDiagnostic[]> {
    return this.enqueue(async () => {
      if (workspace?.filePath) {
        const activeRel = normalizeProjectPath(workspace.filePath);
        const filesMap = {
          ...(workspace.files ?? {}),
          [activeRel]: text,
        };
        this.syncProjectFiles(filesMap, activeRel);
        const dest = path.resolve(this.projectDir!, activeRel);
        const uri = "file://" + dest;
        const existing = this.openProjectDocs.get(uri);
        const willChange = !existing || existing.text !== text;
        const targetVersion = willChange ? this.version + 1 : existing.version;
        const cached = this.projectDiagnostics.get(uri);
        if (!willChange && cached && cached.version >= targetVersion) {
          return cached.diagnostics;
        }
        const wait = new Promise<LspDiagnostic[]>((resolve, reject) => {
          if (this.diagWaiter) {
            const prev = this.diagWaiter;
            this.diagWaiter = undefined;
            clearTimeout(prev.timer);
            prev.reject(new Error("Superseded by newer diagnostics request"));
          }
          const timer = setTimeout(() => {
            if (
              this.diagWaiter?.uri === uri &&
              this.diagWaiter?.minVersion === targetVersion
            ) {
              this.diagWaiter = undefined;
              reject(new Error("clangd timed out publishing diagnostics"));
            }
          }, 12000);
          timer.unref?.();
          this.diagWaiter = {
            uri,
            minVersion: targetVersion,
            resolve,
            reject,
            timer,
          };
        });
        this.ensureProjectDoc(activeRel, text);
        return await wait;
      }

      const { text: wrapped, lineOffset } = wrapCppForLsp(text, supportContext);
      const willChange = this.currentSolutionText !== wrapped;
      const targetVersion = willChange ? this.version + 1 : this.version;
      if (
        !willChange &&
        this.publishedDiagnostics &&
        this.publishedDiagnostics.version >= targetVersion
      ) {
        return this.publishedDiagnostics.diagnostics
          .filter((d) => d.range.start.line >= lineOffset)
          .map((d) => ({
            ...d,
            range: shiftLspRange(d.range, -lineOffset),
          }));
      }
      const wait = new Promise<LspDiagnostic[]>((resolve, reject) => {
        if (this.diagWaiter) {
          const prev = this.diagWaiter;
          this.diagWaiter = undefined;
          clearTimeout(prev.timer);
          prev.reject(new Error("Superseded by newer diagnostics request"));
        }
        const timer = setTimeout(() => {
          if (this.diagWaiter?.minVersion === targetVersion) {
            this.diagWaiter = undefined;
            reject(new Error("clangd timed out publishing diagnostics"));
          }
        }, 12000);
        timer.unref?.();
        this.diagWaiter = {
          uri: this.solutionUri,
          minVersion: targetVersion,
          resolve,
          reject,
          timer,
        };
      });
      this.syncSolutionDoc(wrapped);
      const raw = await wait;
      return raw
        .filter((d) => d.range.start.line >= lineOffset)
        .map((d) => ({
          ...d,
          range: shiftLspRange(d.range, -lineOffset),
        }));
    });
  }

  async completion(
    text: string,
    position: LspPosition,
    supportContext?: SupportContext,
    workspace?: CppWorkspaceContext,
  ) {
    return this.enqueue(async () => {
      let targetUri = this.solutionUri;
      let lineOffset = 0;
      if (workspace?.filePath) {
        const activeRel = normalizeProjectPath(workspace.filePath);
        this.syncProjectFiles(
          { ...(workspace.files ?? {}), [activeRel]: text },
          activeRel,
        );
        targetUri = this.ensureProjectDoc(activeRel, text).uri;
      } else {
        const wrappedInfo = wrapCppForLsp(text, supportContext);
        lineOffset = wrappedInfo.lineOffset;
        this.syncSolutionDoc(wrappedInfo.text);
      }
      const extractRawItems = (res: any): any[] =>
        Array.isArray(res) ? res : Array.isArray(res?.items) ? res.items : [];

      let result = await this.requestRpc(
        "textDocument/completion",
        {
          textDocument: { uri: targetUri },
          position: { line: position.line + lineOffset, character: position.character },
          context: { triggerKind: 1 },
        },
        15000,
      );
      let rawItems = extractRawItems(result);
      if (rawItems.length === 0 && Date.now() - this.readyAt < 5000) {
        await new Promise((r) => setTimeout(r, 250));
        result = await this.requestRpc(
          "textDocument/completion",
          {
            textDocument: { uri: targetUri },
            position: {
              line: position.line + lineOffset,
              character: position.character,
            },
            context: { triggerKind: 1 },
          },
          15000,
        );
        rawItems = extractRawItems(result);
      }
      const items = rawItems.map((item) => {
        const mapped: any = { ...item };
        if (mapped.textEdit?.range) {
          mapped.textEdit = shiftLspEdit(mapped.textEdit, -lineOffset);
        }
        if (Array.isArray(mapped.additionalTextEdits)) {
          mapped.additionalTextEdits = mapped.additionalTextEdits
            .map((e: LspTextEdit) => shiftLspEdit(e, -lineOffset))
            .filter(
              (e: LspTextEdit) =>
                e.range.start.line >= 0 &&
                (Boolean(workspace?.filePath) ||
                  !/^\s*#include\s+<[^>]+>\s*$/.test(e.newText)),
            );
        }
        return mapped;
      });
      return {
        items,
        isIncomplete: Array.isArray(result) ? false : Boolean(result?.isIncomplete),
      };
    });
  }

  async codeActions(
    text: string,
    range: LspRange,
    diagnostics: LspDiagnostic[],
    supportContext?: SupportContext,
    workspace?: CppWorkspaceContext,
  ) {
    return this.enqueue(async () => {
      let targetUri = this.solutionUri;
      let lineOffset = 0;
      if (workspace?.filePath) {
        const activeRel = normalizeProjectPath(workspace.filePath);
        this.syncProjectFiles(
          { ...(workspace.files ?? {}), [activeRel]: text },
          activeRel,
        );
        targetUri = this.ensureProjectDoc(activeRel, text).uri;
      } else {
        const wrappedInfo = wrapCppForLsp(text, supportContext);
        lineOffset = wrappedInfo.lineOffset;
        this.syncSolutionDoc(wrappedInfo.text);
      }
      const result = await this.requestRpc(
        "textDocument/codeAction",
        {
          textDocument: { uri: targetUri },
          range: shiftLspRange(range, lineOffset),
          context: {
            diagnostics: diagnostics.map((d) => ({
              ...d,
              range: shiftLspRange(d.range, lineOffset),
            })),
            only: ["quickfix"],
          },
        },
        15000,
      );
      const actions = Array.isArray(result) ? result : [];
      return actions
        .map((action: any) => {
          const editsByUri = action?.edit?.changes?.[targetUri];
          const docChanges = Array.isArray(action?.edit?.documentChanges)
            ? action.edit.documentChanges
                .filter((dc: any) => dc?.textDocument?.uri === targetUri)
                .flatMap((dc: any) => dc.edits ?? [])
            : [];
          const rawEdits: LspTextEdit[] = Array.isArray(editsByUri)
            ? editsByUri
            : docChanges;
          const shiftedEdits = rawEdits
            .filter((e) => e.range.start.line >= lineOffset)
            .map((e) => shiftLspEdit(e, -lineOffset));
          if (!shiftedEdits.length) return null;
          return {
            title: String(action.title || "Apply fix"),
            kind: action.kind || "quickfix",
            edits: shiftedEdits,
          };
        })
        .filter(Boolean);
    });
  }

  async inspect(
    text: string,
    position: LspPosition,
    supportContext?: SupportContext,
    workspace?: CppWorkspaceContext,
  ) {
    return this.enqueue(async () => {
      let targetUri = this.inspectUri;
      let lineOffset = 0;
      if (workspace?.filePath) {
        const activeRel = normalizeProjectPath(workspace.filePath);
        this.syncProjectFiles(
          { ...(workspace.files ?? {}), [activeRel]: text },
          activeRel,
        );
        targetUri = this.ensureProjectDoc(activeRel, text).uri;
      } else {
        const wrappedInfo = wrapCppForLsp(text, supportContext);
        lineOffset = wrappedInfo.lineOffset;
        const nextVer = ++this.inspectVersion;
        if (!this.inspectOpened) {
          this.inspectOpened = true;
          this.notify("textDocument/didOpen", {
            textDocument: {
              uri: this.inspectUri,
              languageId: "cpp",
              version: nextVer,
              text: wrappedInfo.text,
            },
          });
        } else {
          this.notify("textDocument/didChange", {
            textDocument: { uri: this.inspectUri, version: nextVer },
            contentChanges: [{ text: wrappedInfo.text }],
          });
        }
      }
      const pos = { line: position.line + lineOffset, character: position.character };
      const params = { textDocument: { uri: targetUri }, position: pos };
      const hoverRaw = await this.requestRpc("textDocument/hover", params, 15000).catch(
        () => null,
      );
      const sigRaw = await this.requestRpc(
        "textDocument/signatureHelp",
        params,
        15000,
      ).catch(() => null);
      const defRaw = await this.requestRpc("textDocument/definition", params, 15000).catch(
        () => null,
      );
      const hover =
        hoverRaw?.range && hoverRaw.range.start.line >= lineOffset
          ? { ...hoverRaw, range: shiftLspRange(hoverRaw.range, -lineOffset) }
          : hoverRaw ?? null;
      const projectPrefix = this.projectDir ? "file://" + this.projectDir + "/" : "";
      const sanitizeDef = (loc: any) => {
        if (!loc || typeof loc !== "object") return loc;
        const out = { ...loc };
        if (projectPrefix && typeof out.uri === "string" && out.uri.startsWith(projectPrefix)) {
          out.uri = "file:///" + out.uri.slice(projectPrefix.length);
        } else if (out.uri === this.inspectUri || out.uri === this.solutionUri) {
          out.uri = "file:///solution.cpp";
          if (out.range && out.range.start.line >= lineOffset) {
            out.range = shiftLspRange(out.range, -lineOffset);
          }
        }
        return out;
      };
      const definition = Array.isArray(defRaw)
        ? defRaw.map(sanitizeDef)
        : sanitizeDef(defRaw ?? null);
      return {
        hover,
        signatures: sigRaw ?? null,
        definition: definition ?? null,
      };
    });
  }

  async queryMethod(
    method:
      | "hover"
      | "signatureHelp"
      | "definition"
      | "references"
      | "documentSymbols"
      | "format"
      | "prepareRename"
      | "rename",
    text: string,
    params: {
      position?: LspPosition;
      includeDeclaration?: boolean;
      options?: { tabSize?: number; insertSpaces?: boolean };
      newName?: string;
    } = {},
    supportContext?: SupportContext,
    workspace?: CppWorkspaceContext,
  ) {
    return this.enqueue(async () => {
      let targetUri = this.solutionUri;
      let lineOffset = 0;
      if (workspace?.filePath) {
        const activeRel = normalizeProjectPath(workspace.filePath);
        this.syncProjectFiles(
          { ...(workspace.files ?? {}), [activeRel]: text },
          activeRel,
        );
        targetUri = this.ensureProjectDoc(activeRel, text).uri;
      } else {
        const wrappedInfo = wrapCppForLsp(text, supportContext);
        lineOffset = wrappedInfo.lineOffset;
        this.syncSolutionDoc(wrappedInfo.text);
      }
      const pos = params.position
        ? {
            line: params.position.line + lineOffset,
            character: params.position.character,
          }
        : undefined;
      const projectPrefix = this.projectDir
        ? "file://" + this.projectDir + "/"
        : "";
      const mapUriAndRange = (loc: any) => {
        if (!loc || typeof loc !== "object") return loc;
        const out = { ...loc };
        if (
          projectPrefix &&
          typeof out.uri === "string" &&
          out.uri.startsWith(projectPrefix)
        ) {
          out.uri = "file:///" + out.uri.slice(projectPrefix.length);
        } else if (out.uri === this.inspectUri || out.uri === this.solutionUri) {
          out.uri = "file:///solution.cpp";
          if (out.range && out.range.start.line >= lineOffset) {
            out.range = shiftLspRange(out.range, -lineOffset);
          }
        }
        return out;
      };

      if (method === "hover") {
        const raw = await this.requestRpc(
          "textDocument/hover",
          { textDocument: { uri: targetUri }, position: pos },
          15000,
        ).catch(() => null);
        return raw?.range && raw.range.start.line >= lineOffset
          ? { ...raw, range: shiftLspRange(raw.range, -lineOffset) }
          : (raw ?? null);
      }
      if (method === "signatureHelp") {
        return this.requestRpc(
          "textDocument/signatureHelp",
          { textDocument: { uri: targetUri }, position: pos },
          15000,
        ).catch(() => null);
      }
      if (method === "definition" || method === "references") {
        const rpcName =
          method === "definition"
            ? "textDocument/definition"
            : "textDocument/references";
        const rpcParams =
          method === "definition"
            ? { textDocument: { uri: targetUri }, position: pos }
            : {
                textDocument: { uri: targetUri },
                position: pos,
                context: {
                  includeDeclaration: Boolean(params.includeDeclaration),
                },
              };
        const raw = await this.requestRpc(rpcName, rpcParams, 15000).catch(
          () => [],
        );
        return Array.isArray(raw) ? raw.map(mapUriAndRange) : raw ? mapUriAndRange(raw) : null;
      }
      if (method === "documentSymbols") {
        const raw = await this.requestRpc(
          "textDocument/documentSymbol",
          { textDocument: { uri: targetUri } },
          15000,
        ).catch(() => []);
        if (!Array.isArray(raw)) return [];
        const shiftSym = (sym: any): any => {
          if (!sym) return null;
          const r = sym.range ?? sym.location?.range;
          if (r?.start?.line < lineOffset) return null;
          return {
            ...sym,
            ...(sym.range ? { range: shiftLspRange(sym.range, -lineOffset) } : {}),
            ...(sym.selectionRange
              ? { selectionRange: shiftLspRange(sym.selectionRange, -lineOffset) }
              : {}),
            ...(Array.isArray(sym.children)
              ? { children: sym.children.map(shiftSym).filter(Boolean) }
              : {}),
          };
        };
        return raw.map(shiftSym).filter(Boolean);
      }
      if (method === "format") {
        const raw = await this.requestRpc(
          "textDocument/formatting",
          {
            textDocument: { uri: targetUri },
            options: {
              tabSize: Number(params.options?.tabSize ?? 4),
              insertSpaces: params.options?.insertSpaces !== false,
            },
          },
          15000,
        ).catch(() => []);
        if (!Array.isArray(raw)) return [];
        return raw
          .filter((e: any) => e?.range?.start?.line >= lineOffset)
          .map((e: any) => shiftLspEdit(e, -lineOffset));
      }
      if (method === "prepareRename") {
        const raw = await this.requestRpc(
          "textDocument/prepareRename",
          { textDocument: { uri: targetUri }, position: pos },
          15000,
        ).catch(() => null);
        return raw?.range && raw.range.start.line >= lineOffset
          ? { ...raw, range: shiftLspRange(raw.range, -lineOffset) }
          : (raw ?? null);
      }
      if (method === "rename") {
        const raw = await this.requestRpc(
          "textDocument/rename",
          {
            textDocument: { uri: targetUri },
            position: pos,
            newName: String(params.newName ?? ""),
          },
          15000,
        ).catch(() => null);
        if (!raw?.changes) return raw ?? null;
        const changes: Record<string, any[]> = {};
        for (const [uri, edits] of Object.entries(raw.changes)) {
          if (!Array.isArray(edits)) continue;
          const cleanUri =
            projectPrefix && uri.startsWith(projectPrefix)
              ? "file:///" + uri.slice(projectPrefix.length)
              : uri;
          changes[cleanUri] = edits
            .filter((e: any) => e?.range?.start?.line >= lineOffset)
            .map((e: any) => shiftLspEdit(e, -lineOffset));
        }
        return { ...raw, changes };
      }
      return null;
    });
  }

  async ping(): Promise<CppLspStatus> {
    if (
      !this.proc ||
      this.proc.killed ||
      this.proc.exitCode !== null ||
      !this.latestStatus.ready
    ) {
      this.teardownProcess("clangd not running during health check");
      return this.prepare();
    }
    const run = this.queue.catch(() => {}).then(async () => {
      if (
        !this.proc ||
        this.proc.killed ||
        this.proc.exitCode !== null ||
        !this.latestStatus.ready
      ) {
        this.teardownProcess("clangd not running during health check");
        return this.prepare();
      }
      try {
        await this.requestRpc(
          "textDocument/documentSymbol",
          { textDocument: { uri: this.solutionUri } },
          5000,
        );
        this.lastActivityAt = Date.now();
        return this.status();
      } catch {
        this.teardownProcess("clangd unresponsive during health check");
        return this.prepare();
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  cooldown(minIdleMs = 0): CppLspStatus {
    if (!this.proc && !this.startup) {
      return this.status();
    }
    if (
      minIdleMs > 0 &&
      this.lastActivityAt > 0 &&
      Date.now() - this.lastActivityAt < minIdleMs
    ) {
      return this.status();
    }
    this.teardownProcess("C++23 paused while window was inactive");
    this.latestStatus = {
      ready: false,
      state: "C++23 sleeping",
      standard: "c++23",
      detail: "Paused while window was inactive · warms automatically when active",
    };
    return this.status();
  }

  async restart(): Promise<CppLspStatus> {
    this.teardownProcess("Restarting clangd");
    return this.prepare();
  }

  private closeSync() {
    this.teardownProcess("C++23 language server closed");
    if (this.tempDir) {
      try {
        rmSync(this.tempDir, { recursive: true, force: true });
      } catch {}
      this.tempDir = undefined;
    }
  }

  async close() {
    this.closeSync();
  }
}

const holder = globalThis as typeof globalThis & { duoCppLsp?: CppLspServer };
export function cppLsp(): CppLspServer {
  const instance = (holder.duoCppLsp ??= new CppLspServer());
  if (Object.getPrototypeOf(instance) !== CppLspServer.prototype) {
    Object.setPrototypeOf(instance, CppLspServer.prototype);
  }
  return instance;
}
