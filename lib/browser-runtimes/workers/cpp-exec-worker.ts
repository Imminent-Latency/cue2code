/// <reference lib="webworker" />
import {
  ConsoleStdout,
  File,
  OpenFile,
  PreopenDirectory,
  WASI,
} from "@bjorn3/browser_wasi_shim";

const ctx = self as DedicatedWorkerGlobalScope;
const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

const decoder = new TextDecoder();
const encoder = new TextEncoder();

let commandsPromise: Promise<any> | null = null;

function ensureClang() {
  if (!commandsPromise) {
    commandsPromise = dynamicImport("/runtimes/cpp/yowasp/bundle.js").then(
      (mod) => mod.commands,
    );
  }
  return commandsPromise;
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
  const rootEntries: [string, any][] = [];
  for (const [name, content] of Object.entries(files)) {
    const bytes = typeof content === "string" ? encoder.encode(content) : content;
    rootEntries.push([name, new File(bytes)]);
  }
  const fds = [
    new OpenFile(new File(encoder.encode(stdinText))),
    ConsoleStdout.lineBuffered((line: string) => { stdout += `${line}\n`; }),
    ConsoleStdout.lineBuffered((line: string) => { stderr += `${line}\n`; }),
    new PreopenDirectory(".", new Map(rootEntries)),
  ];
  const wasi = new WASI(["app.wasm", ...args], [], fds);
  const mod = await WebAssembly.compile(wasmBytes.slice());
  const inst = await WebAssembly.instantiate(mod, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  const exitCode = wasi.start(inst as any);
  return { exitCode, stdout, stderr };
}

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

      const allFiles: Record<string, string> = { ...(files ?? {}), [entryPath]: code };
      const cppInputs = Object.keys(allFiles)
        .filter((f) => /\.(cpp|cc|cxx)$/i.test(f))
        .sort((a, b) => (a === entryPath ? -1 : b === entryPath ? 1 : a.localeCompare(b)));

      // Guard cleanly against C++ try/throw/catch because @yowasp/clang libc++abi omits __cxa_throw.
      for (const f of cppInputs) {
        if (/\bthrow\b|\btry\s*\{|\bcatch\s*\(/.test(allFiles[f] ?? "")) {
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
        files: files ?? {},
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
