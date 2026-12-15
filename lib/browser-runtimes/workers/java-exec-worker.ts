/// <reference lib="webworker" />
import {
  inferJavaMainClass,
  normalizeProjectPath,
} from "../../aoc-project";
import { fetchCachedRuntimeAsset, workerRuntimeAssetUrl } from "../asset-cache";

const ctx =
  typeof self !== "undefined" ? (self as DedicatedWorkerGlobalScope) : null;

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const TEAVM_BASE_URL = `${workerRuntimeAssetUrl("/runtimes/java/dist/teavm")}/`;

type DiagnosticItem = {
  type: string | null;
  severity: string | null;
  fileName: string | null;
  lineNumber: string | number | null;
  message: string | null;
};

let compilerPromise: Promise<{
  load: (source: any, opts?: any) => Promise<any>;
  compiler: any;
  diagnostics: DiagnosticItem[];
}> | null = null;

function ensureJavaCompiler() {
  if (!compilerPromise) {
    compilerPromise = (async () => {
      const compilerWasmUrl = `${TEAVM_BASE_URL}compiler.wasm`;
      const sdkUrl = `${TEAVM_BASE_URL}compile-classlib-teavm.bin`;
      const classlibUrl = `${TEAVM_BASE_URL}runtime-classlib-teavm.bin`;
      const [mod, compilerBuf, sdkBuf, classlibBuf] = await Promise.all([
        dynamicImport(`${TEAVM_BASE_URL}compiler.wasm-runtime.js`),
        fetchCachedRuntimeAsset(compilerWasmUrl).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch ${compilerWasmUrl} (${r.status})`);
          return r.arrayBuffer();
        }),
        fetchCachedRuntimeAsset(sdkUrl).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch ${sdkUrl} (${r.status})`);
          return r.arrayBuffer();
        }),
        fetchCachedRuntimeAsset(classlibUrl).then((r) => {
          if (!r.ok) throw new Error(`Failed to fetch ${classlibUrl} (${r.status})`);
          return r.arrayBuffer();
        }),
      ]);
      const load = mod.load as (source: any, opts?: any) => Promise<any>;
      const compilerMod = await load(compilerBuf);
      const compiler = compilerMod.exports.createCompiler();
      compiler.setSdk(new Int8Array(sdkBuf));
      compiler.setTeaVMClasslib(new Int8Array(classlibBuf));
      const diagnostics: DiagnosticItem[] = [];
      compiler.onDiagnostic((d: any) => {
        const readStr = (k: string): string | null => {
          try {
            const v = d[k];
            return v == null ? null : String(v);
          } catch {
            return null;
          }
        };
        const readLine = (): string | number | null => {
          try {
            const v = d.lineNumber;
            return typeof v === "number" || typeof v === "string"
              ? v
              : v == null
                ? null
                : String(v);
          } catch {
            return null;
          }
        };
        diagnostics.push({
          type: readStr("type"),
          severity: readStr("severity"),
          fileName: readStr("fileName"),
          lineNumber: readLine(),
          message: readStr("message"),
        });
      });
      return { load, compiler, diagnostics };
    })();
  }
  return compilerPromise;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return out;
}

function toU8(value: any): Uint8Array {
  if (value == null) return new Uint8Array(0);
  if (value instanceof Uint8Array) return value;
  if (value instanceof Int8Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(0);
}

/**
 * Serialize non-Java workspace files into TeaVM's `TEAVMFS1` host payload
 * loaded via `teavmFile.loadFileSystem()` at WasmGC startup.
 */
export function encodeTeavmFs(files: Record<string, string>): string | null {
  const entries: Array<[string, string]> = [];
  const dirs = new Set<string>(["tmp"]);

  for (const [rawPath, body] of Object.entries(files ?? {})) {
    const clean = normalizeProjectPath(rawPath);
    if (!clean) continue;
    const parts = clean.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      dirs.add(parts.slice(0, i).join("/"));
    }
    entries.push([parts.join("/"), String(body ?? "")]);
  }

  if (entries.length === 0) return null;

  const sortedDirs = [...dirs].sort(
    (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
  );
  let out = "TEAVMFS1\n";
  for (const d of sortedDirs) {
    const db = encoder.encode(d);
    out += `D:${db.length}:0\n${bytesToLatin1(db)}`;
  }
  entries.sort(([a], [b]) => a.localeCompare(b));
  for (const [p, body] of entries) {
    const pb = encoder.encode(p);
    const bb = encoder.encode(body);
    out += `F:${pb.length}:${bb.length}\n${bytesToLatin1(pb)}${bytesToLatin1(bb)}`;
  }
  return out;
}

function formatJavaErrors(diagnostics: DiagnosticItem[]): string {
  return diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => {
      const loc = d.fileName
        ? `${d.fileName}${d.lineNumber ? `:${d.lineNumber}` : ""}: `
        : "";
      return `${loc}${d.message ?? ""}`;
    })
    .join("\n");
}

function createTeavmFileImport(
  initialFsPayload: string | null,
  onAsyncOpenComplete: (reqId: number, resId: number) => void,
) {
  const opBytes = new Map<number, Uint8Array | Int8Array>();
  const vfsBytes = new Map<string, Uint8Array>();
  let nextOpId = 0;

  const okRes = (data?: Uint8Array) => {
    const u = data ?? new Uint8Array(0);
    const r = new Int8Array(u.length + 1);
    r[0] = 0;
    r.set(u, 1);
    return r;
  };
  const errRes = (err: any) => {
    const u = encoder.encode(String(err?.message ?? err ?? "File error"));
    const r = new Int8Array(u.length + 1);
    r[0] = 1;
    r.set(u, 1);
    return r;
  };
  const emptyRes = () => okRes(new Uint8Array(0));
  const storeOp = (data: Uint8Array | Int8Array) => {
    const id = ++nextOpId;
    opBytes.set(id, data);
    return id;
  };
  const readOp = (idOrBuf: number | Uint8Array) =>
    typeof idOrBuf === "number"
      ? (opBytes.get(idOrBuf | 0) ??
        errRes(new Error("file operation result was released")))
      : toU8(idOrBuf);

  return {
    loadFileSystem: () => initialFsPayload,
    saveFileSystem: () => {},
    setActiveProgram: (prog: any) => {
      (globalThis as any).__teavmActiveProgram = prog;
    },
    errorResult: (err: any) => errRes(err),
    storeOperationBytes: (bytes: any) => storeOp(toU8(bytes)),
    operationBytes: (idOrBuf: any) => readOp(idOrBuf),
    operationByteLength: (idOrBuf: any) => readOp(idOrBuf).length | 0,
    operationByteAt: (idOrBuf: any, idx: number) => readOp(idOrBuf)[idx | 0] | 0,
    releaseOperationBytes: (id: number) => {
      opBytes.delete(id | 0);
    },
    open: (pathRaw: any, modeRaw: any) => {
      const p = decoder.decode(toU8(pathRaw));
      const mode = decoder.decode(toU8(modeRaw)) || "read";
      const found = vfsBytes.get(p);
      return found
        ? okRes(found)
        : mode === "write" || mode === "append"
          ? okRes()
          : errRes(new Error(`File not found: ${p}`));
    },
    openAsyncStart: (reqId: number, pathRaw: any, modeRaw: any) => {
      const p = decoder.decode(toU8(pathRaw));
      const mode = decoder.decode(toU8(modeRaw)) || "read";
      const found = vfsBytes.get(p);
      if (found || mode === "write" || mode === "append") {
        onAsyncOpenComplete(reqId, storeOp(okRes(found)));
        return;
      }
      onAsyncOpenComplete(reqId, storeOp(errRes(new Error(`File not found: ${p}`))));
    },
    write: (pathRaw: any, bytes: any) => {
      vfsBytes.set(decoder.decode(toU8(pathRaw)), toU8(bytes));
      return emptyRes();
    },
    writeSync: (pathRaw: any, bytes: any) => {
      vfsBytes.set(decoder.decode(toU8(pathRaw)), toU8(bytes));
      return storeOp(emptyRes());
    },
    close: (pathRaw: any, _mode: any, bytes: any) => {
      if (bytes != null) vfsBytes.set(decoder.decode(toU8(pathRaw)), toU8(bytes));
      return emptyRes();
    },
    closeSync: (pathRaw: any, _mode: any, bytes: any) => {
      if (bytes != null) vfsBytes.set(decoder.decode(toU8(pathRaw)), toU8(bytes));
      return storeOp(emptyRes());
    },
    loadImageAsyncStart: (reqId: number) =>
      onAsyncOpenComplete(reqId, storeOp(errRes(new Error("assets are not supported")))),
    loadFontAsyncStart: (reqId: number) =>
      onAsyncOpenComplete(reqId, storeOp(errRes(new Error("assets are not supported")))),
  };
}

if (ctx) {
  ctx.onmessage = async (event: MessageEvent) => {
    const msg = event.data;
    try {
      const { load, compiler, diagnostics } = await ensureJavaCompiler();

      if (msg.type === "init" || msg.type === "ping") {
        ctx.postMessage({ id: msg.id, ok: true, result: { ready: true } });
        return;
      }

      if (msg.type === "run") {
        const {
          code = "",
          entryPath = "Main.java",
          files = {},
          stdinText = "",
          args = [],
          timeoutMs = 15_000,
        } = msg;

        const normEntry = normalizeProjectPath(entryPath || "Main.java");
        const allFiles: Record<string, string> = {};
        for (const [rawPath, content] of Object.entries(
          (files ?? {}) as Record<string, string>,
        )) {
          const norm = normalizeProjectPath(rawPath);
          if (norm) allFiles[norm] = String(content ?? "");
        }
        allFiles[normEntry] = String(code ?? "");

        const javaSourcesByBase = new Map<string, string>();
        const nonJavaFiles: Record<string, string> = {};
        for (const [relPath, content] of Object.entries(allFiles)) {
          if (relPath.toLowerCase().endsWith(".java")) {
            const base = relPath.split("/").pop() || "Main.java";
            // Entry file wins if multiple subdirectories ever share a filename.
            if (relPath === normEntry || !javaSourcesByBase.has(base)) {
              javaSourcesByBase.set(base, content);
            }
          } else {
            nonJavaFiles[relPath] = content;
          }
        }

        const c0 = performance.now();
        compiler.clearSourceFiles();
        diagnostics.length = 0;
        for (const [baseName, src] of javaSourcesByBase.entries()) {
          compiler.addSourceFile(baseName, src);
        }

        const compiled = Boolean(compiler.compile());
        let generated = false;
        let wasmBin: Uint8Array | null = null;
        if (compiled) {
          const mainClass = inferJavaMainClass(normEntry, String(code ?? ""));
          generated = Boolean(
            compiler.generateWebAssembly({
              outputName: "app",
              mainClass,
              optimizationLevel: "SIMPLE",
            }),
          );
          if (generated) {
            wasmBin = compiler.getWebAssemblyOutputFile("app.wasm");
          }
        }
        const compileMs = Math.round(performance.now() - c0);

        if (!compiled || !generated || !wasmBin) {
          const compileError =
            formatJavaErrors(diagnostics) || "Java compilation failed in TeaVM runtime.";
          ctx.postMessage({
            id: msg.id,
            ok: true,
            result: {
              ok: false,
              exitCode: 1,
              compileMs,
              runMs: 0,
              stdout: "",
              stderr: "",
              compileError,
            },
          });
          return;
        }

        const stdinBytes = encoder.encode(String(stdinText ?? ""));
        let stdinOffset = 0;
        let stdout = "";
        let stderr = "";
        const initialFsPayload = encodeTeavmFs(nonJavaFiles);
        let activeProg: any = null;

        const prog = await load(wasmBin, {
          stackDeobfuscator: {
            enabled: true,
            infoLocation: "embedded",
            path: `${TEAVM_BASE_URL}compiler.wasm-deobfuscator.wasm`,
          },
          installImports(imports: Record<string, any>) {
            const consoleImp =
              imports.teavmConsole ?? (imports.teavmConsole = {});
            consoleImp.readStdin = () =>
              stdinOffset < stdinBytes.length ? stdinBytes[stdinOffset++] : -1;
            consoleImp.putcharStdout = (ch: number) => {
              stdout += String.fromCharCode(ch & 65535);
            };
            consoleImp.putcharStderr = (ch: number) => {
              stderr += String.fromCharCode(ch & 65535);
            };
            const fileImp = createTeavmFileImport(
              initialFsPayload,
              (reqId, resId) => {
                const target =
                  (globalThis as any).__teavmActiveProgram ?? activeProg;
                const cb =
                  target?.exports?.teavm_file_open_complete ??
                  target?.instance?.exports?.teavm_file_open_complete;
                if (typeof cb === "function") cb(reqId | 0, resId | 0);
              },
            );
            imports.teavmFile = fileImp;
            (globalThis as any).teavmFile = fileImp;
          },
        });
        activeProg = prog;
        if (typeof prog?.exports?.main !== "function") {
          throw new Error("Generated Java WebAssembly program did not export main()");
        }

        const execLimitMs = Math.max(1000, Number(timeoutMs || 15_000));
        const r0 = performance.now();
        let done = false;
        let timedOut = false;
        let runtimeErr: string | null = null;
        const isStopped = () =>
          typeof prog.instance?.exports?.teavm_stopped === "function"
            ? Boolean(prog.instance.exports.teavm_stopped())
            : false;

        try {
          const cliArgs = Array.isArray(args) ? args.map(String) : [];
          prog.exports.main(cliArgs, () => {
            done = true;
          });
          while (!done && !isStopped()) {
            if (performance.now() - r0 > execLimitMs) {
              timedOut = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
          }
        } catch (err: any) {
          runtimeErr = String(err?.message ?? err ?? "Java runtime error");
        }
        const runMs = Math.round(performance.now() - r0);
        const fullStderr =
          runtimeErr != null
            ? `${stderr}${stderr ? "\n" : ""}${runtimeErr}`
            : timedOut
              ? `${stderr}${stderr ? "\n" : ""}Timed out after ${execLimitMs}ms in browser TeaVM runtime.`
              : stderr;

        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: {
            ok: runtimeErr == null && !timedOut,
            timedOut,
            exitCode: runtimeErr == null && !timedOut ? 0 : 1,
            compileMs,
            runMs,
            stdout,
            stderr: fullStderr,
          },
        });
        return;
      }

      ctx.postMessage({
        id: msg.id,
        ok: false,
        error: `Unknown java-exec message: ${msg.type}`,
      });
    } catch (err) {
      ctx.postMessage({
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}
