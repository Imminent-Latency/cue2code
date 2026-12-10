/// <reference lib="webworker" />
import {
  ConsoleStdout,
  Directory,
  File,
  type Inode,
  OpenFile,
  PreopenDirectory,
  WASI,
} from "@bjorn3/browser_wasi_shim";
import {
  normalizeProjectPath,
  selectCppCompileSources,
} from "../../aoc-project";
import { maskCommentsAndLiterals } from "../../runnable-lines";
import { workerRuntimeAssetUrl } from "../asset-cache";

const ctx =
  typeof self !== "undefined" ? (self as DedicatedWorkerGlobalScope) : null;
const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

const decoder = new TextDecoder();
const encoder = new TextEncoder();

let commandsPromise: Promise<any> | null = null;

function ensureClang() {
  if (!commandsPromise) {
    commandsPromise = dynamicImport(
      workerRuntimeAssetUrl("/runtimes/cpp/yowasp/bundle.js"),
    ).then((mod) => mod.commands);
  }
  return commandsPromise;
}

export function hasCppExceptionSyntax(source: string): boolean {
  const masked = maskCommentsAndLiterals(source, "cpp");
  return /\bthrow\b|\btry\s*\{|\bcatch\s*\(/.test(masked);
}

export function buildWasiDirectoryMap(
  files: Record<string, string | Uint8Array>,
): Map<string, Inode> {
  type DirNode = Map<string, File | DirNode>;
  const root: DirNode = new Map();

  for (const [rawPath, content] of Object.entries(files ?? {})) {
    const clean = normalizeProjectPath(rawPath);
    if (!clean) continue;
    const parts = clean.split("/").filter(Boolean);
    if (parts.length === 0) continue;
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      const existing = cur.get(seg);
      if (existing instanceof Map) {
        cur = existing;
      } else {
        const next: DirNode = new Map();
        cur.set(seg, next);
        cur = next;
      }
    }
    const bytes = typeof content === "string" ? encoder.encode(content) : content;
    cur.set(parts[parts.length - 1], new File(bytes));
  }

  const materialize = (node: DirNode): Map<string, Inode> => {
    const map = new Map<string, Inode>();
    for (const [name, child] of node.entries()) {
      map.set(name, child instanceof Map ? new Directory(materialize(child)) : child);
    }
    return map;
  };

  return materialize(root);
}

function toTree(flatFiles: Record<string, string>) {
  const root: Record<string, any> = {};
  for (const [rawPath, content] of Object.entries(flatFiles || {})) {
    const parts = rawPath.split("/").filter(Boolean);
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!cur[parts[i]] || typeof cur[parts[i]] !== "object") {
        cur[parts[i]] = {};
      }
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = content;
  }
  return root;
}

async function executeWasi(
  wasmBytes: Uint8Array,
  { args = [], files = {}, stdinText = "" }: { args?: string[]; files?: Record<string, string | Uint8Array>; stdinText?: string },
) {
  let stdout = "";
  let stderr = "";
  const rootMap = buildWasiDirectoryMap(files);
  const fds = [
    new OpenFile(new File(encoder.encode(stdinText))),
    ConsoleStdout.lineBuffered((line: string) => { stdout += `${line}\n`; }),
    ConsoleStdout.lineBuffered((line: string) => { stderr += `${line}\n`; }),
    new PreopenDirectory(".", rootMap),
  ];
  const wasi = new WASI(["app.wasm", ...args], [], fds);
  const mod = await WebAssembly.compile(wasmBytes.slice());
  const inst = await WebAssembly.instantiate(mod, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  const exitCode = wasi.start(inst as any);
  return { exitCode, stdout, stderr };
}

if (ctx) {
  ctx.onmessage = async (event: MessageEvent) => {
    const msg = event.data;
    try {
      const commands = await ensureClang();

      if (msg.type === "init" || msg.type === "ping") {
        const t0 = performance.now();
        await commands["clang++"](
          ["-std=c++23", "-fno-exceptions", "warm.cpp", "-o", "warm.wasm"],
          { "warm.cpp": '#include <iostream>\nint main(){ std::cout << "warm\\n"; return 0; }\n' },
        );
        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: { ready: true, warmMs: Math.round(performance.now() - t0) },
        });
        return;
      }

      if (msg.type === "run") {
        const {
          code = "",
          entryPath = "main.cpp",
          files = {},
          stdinText = "",
          args = [],
          optimization = "O2",
        } = msg;

        const normEntry = normalizeProjectPath(entryPath || "main.cpp") || "main.cpp";
        const allFiles: Record<string, string> = {};
        for (const [rawPath, body] of Object.entries(
          (files ?? {}) as Record<string, string>,
        )) {
          const norm = normalizeProjectPath(rawPath);
          if (norm) allFiles[norm] = String(body ?? "");
        }
        allFiles[normEntry] = String(code ?? "");

        const cppInputs = selectCppCompileSources(normEntry, allFiles);
        const headerInputs = Object.keys(allFiles).filter((f) =>
          /\.(h|hpp|hh|hxx)$/i.test(f),
        );

        // Guard cleanly against C++ try/throw/catch because @yowasp/clang libc++abi omits __cxa_throw.
        for (const f of [...cppInputs, ...headerInputs]) {
          if (hasCppExceptionSyntax(allFiles[f] ?? "")) {
            ctx.postMessage({
              id: msg.id,
              ok: true,
              result: {
                ok: false,
                exitCode: 1,
                compileMs: 0,
                runMs: 0,
                stdout: "",
                stderr: "",
                compileError:
                  "Browser C++23 WASM runtime (@yowasp/clang) compiles with -fno-exceptions because its libc++abi omits __cxa_throw. Remove try/throw/catch or switch runner to Local C++23 toolchain.",
              },
            });
            return;
          }
        }

      const clangArgs = [
        "-std=c++23",
        optimization === "O0" ? "-O0" : "-O2",
        "-fno-exceptions",
        "-I.",
        "-Isrc",
        ...cppInputs,
        "-o",
        "app.wasm",
      ];

      const c0 = performance.now();
      let compileStdout = "";
      let compileStderr = "";
      let outFiles: any;
      let compileCode = 0;
      try {
        outFiles = await commands["clang++"](clangArgs, toTree(allFiles), {
          stdout: (b: Uint8Array) => { if (b) compileStdout += decoder.decode(b); },
          stderr: (b: Uint8Array) => { if (b) compileStderr += decoder.decode(b); },
        });
      } catch (err: any) {
        compileCode = typeof err?.code === "number" ? err.code : 1;
        outFiles = err?.files;
        if (!compileStderr) compileStderr = err?.message || String(err);
      }
      const compileMs = Math.round(performance.now() - c0);
      const wasmBin = outFiles?.["app.wasm"] as Uint8Array | undefined;

      if (compileCode !== 0 || !wasmBin) {
        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: {
            ok: false,
            exitCode: compileCode || 1,
            compileMs,
            runMs: 0,
            stdout: compileStdout,
            stderr: "",
            compileError: compileStderr || "C++23 compilation failed",
          },
        });
        return;
      }

      const r0 = performance.now();
      const execRes = await executeWasi(wasmBin, {
        args: Array.isArray(args) ? args : [],
        files: allFiles,
        stdinText: String(stdinText ?? ""),
      });
      const runMs = Math.round(performance.now() - r0);
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: {
          ok: execRes.exitCode === 0,
          exitCode: execRes.exitCode,
          compileMs,
          runMs,
          stdout: execRes.stdout,
          stderr: execRes.stderr,
        },
      });
      return;
    }

    ctx.postMessage({ id: msg.id, ok: false, error: `Unknown cpp-exec message: ${msg.type}` });
  } catch (err) {
    ctx.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  };
}
