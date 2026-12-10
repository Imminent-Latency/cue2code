/**
 * In-process WASI runner and metadata type-checker for WebAssembly-compiled `rustc`.
 */

import {
  Directory,
  Fd,
  File,
  OpenFile,
  PreopenDirectory,
  WASI,
  type Inode,
} from "@bjorn3/browser_wasi_shim";
import {
  formatRustCompileError,
  parseRustcJsonDiagnostics,
  type RustDiagnostic,
} from "./diagnostics";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type RustCompileAndRunOptions = {
  rustcModule: WebAssembly.Module;
  sysrootFiles: Map<string, Uint8Array>;
  code: string;
  entryPath?: string;
  files?: Record<string, string>;
  stdinText?: string;
  args?: string[];
  optimization?: "O0" | "O2";
};

export type RustCompileAndRunResult = {
  ok: boolean;
  exitCode: number;
  compileMs: number;
  runMs: number;
  stdout: string;
  stderr: string;
  compileError?: string;
  diagnostics: RustDiagnostic[];
};

export type RustCheckOptions = {
  rustcModule: WebAssembly.Module;
  sysrootFiles: Map<string, Uint8Array>;
  code: string;
  entryPath?: string;
  files?: Record<string, string>;
};

export type RustCheckResult = {
  ok: boolean;
  compileMs: number;
  diagnostics: RustDiagnostic[];
};

export function normalizeRustRelPath(rawPath: string): string {
  const parts = String(rawPath ?? "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..");
  return parts.join("/");
}

/**
 * Construct nested `@bjorn3/browser_wasi_shim` `Directory` nodes from flat path-keyed entries.
 */
export function buildWasiDirMap(
  entries: Iterable<[string, string | Uint8Array]>,
): Map<string, Inode> {
  type DirNode = Map<string, File | DirNode>;
  const root: DirNode = new Map();

  for (const [rawPath, body] of entries) {
    const clean = normalizeRustRelPath(rawPath);
    if (!clean) continue;
    const parts = clean.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]!;
      const existing = cur.get(seg);
      if (existing instanceof Map) {
        cur = existing;
      } else {
        const next: DirNode = new Map();
        cur.set(seg, next);
        cur = next;
      }
    }
    const bytes = typeof body === "string" ? encoder.encode(body) : new Uint8Array(body);
    cur.set(parts[parts.length - 1]!, new File(bytes));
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

/** Build a fresh `/sysroot` WASI preopen from parsed `RIWB1` sysroot files. */
export function buildSysrootPreopen(sysrootFiles: Map<string, Uint8Array>): PreopenDirectory {
  return new PreopenDirectory("/sysroot", buildWasiDirMap(sysrootFiles.entries()));
}

class CaptureFd extends Fd {
  private readonly chunks: Uint8Array[] = [];
  private text = "";
  private readonly streamDecoder = new TextDecoder();

  override fd_write(data: Uint8Array): { ret: number; nwritten: number } {
    this.text += this.streamDecoder.decode(data, { stream: true });
    this.chunks.push(new Uint8Array(data));
    return { ret: 0, nwritten: data.byteLength };
  }

  output(): string {
    return this.text + this.streamDecoder.decode();
  }
}

function readWorkFile(preopen: PreopenDirectory, relPath: string): Uint8Array | null {
  const parts = normalizeRustRelPath(relPath).split("/").filter(Boolean);
  let cur: any = preopen.dir;
  for (let i = 0; i < parts.length; i++) {
    const next = cur?.contents?.get(parts[i]!);
    if (!next) return null;
    if (i === parts.length - 1) {
      return next.data instanceof Uint8Array ? next.data : null;
    }
    cur = next;
  }
  return null;
}

function buildWorkEntries(
  code: string,
  entryPath: string,
  files: Record<string, string> = {},
): Array<[string, string]> {
  const map = new Map<string, string>();
  for (const [rawPath, body] of Object.entries(files)) {
    const norm = normalizeRustRelPath(rawPath);
    if (norm) map.set(norm, String(body ?? ""));
  }
  map.set(entryPath, String(code ?? ""));
  return [...map.entries()];
}

function hasRustMainFn(source: string): boolean {
  return /\bfn\s+main\s*\(/.test(source);
}

/** Compile and execute a Rust workspace inside WASM using `rustc.wasm` + `riwl` + WASI. */
export async function compileAndRunRustWasm(
  opts: RustCompileAndRunOptions,
): Promise<RustCompileAndRunResult> {
  const normEntry = normalizeRustRelPath(opts.entryPath || "main.rs") || "main.rs";
  const workEntries = buildWorkEntries(opts.code, normEntry, opts.files);
  const workDir = new PreopenDirectory("/work", buildWasiDirMap(workEntries));
  const workEntryPath = `/work/${normEntry}`;

  const capErr = new CaptureFd();
  const capOut = new CaptureFd();
  const optFlag = opts.optimization === "O0" ? "-Copt-level=0" : "-O";
  const args = [
    "rustc",
    workEntryPath,
    "--sysroot",
    "/sysroot",
    "-Zunstable-options",
    "--target",
    "wasm32-wasip1",
    "--edition",
    "2024",
    optFlag,
    "-Cpanic=abort",
    "--error-format=json",
    "-o",
    "/work/prog.wasm",
  ];
  const fds = [
    new OpenFile(new File(new Uint8Array(0))),
    capOut,
    capErr,
    new PreopenDirectory("/tmp", new Map()),
    buildSysrootPreopen(opts.sysrootFiles),
    workDir,
  ];
  const wasi = new WASI(args, ["CLIF2WASM_OBJECT=1", "RIWL_TIMINGS=1"], fds, {
    debug: false,
  });

  const tCompile0 = performance.now();
  const rustcInst = await WebAssembly.instantiate(opts.rustcModule, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });

  let exit = 0;
  let trapNote = "";
  try {
    exit = wasi.start(rustcInst as any);
  } catch (err) {
    trapNote = err instanceof Error ? err.message : String(err);
    exit = 1;
  }
  const compileMs = Math.round(performance.now() - tCompile0);

  const combinedLog = [capErr.output(), capOut.output(), trapNote].filter(Boolean).join("\n");
  const parsed = parseRustcJsonDiagnostics(combinedLog, {
    workPath: workEntryPath,
    entryAlias: normEntry,
  });

  const bin = readWorkFile(workDir, "prog.wasm");
  if (exit !== 0 || !bin || bin.byteLength === 0) {
    return {
      ok: false,
      exitCode: exit || 1,
      compileMs,
      runMs: 0,
      stdout: "",
      stderr: "",
      compileError: formatRustCompileError(parsed, exit, {
        workPath: workEntryPath,
        entryAlias: normEntry,
      }),
      diagnostics: parsed.diagnostics,
    };
  }

  const progOut = new CaptureFd();
  const progErr = new CaptureFd();
  const stdinBytes = encoder.encode(opts.stdinText ?? "");
  const progFds = [
    new OpenFile(new File(stdinBytes)),
    progOut,
    progErr,
    new PreopenDirectory(".", buildWasiDirMap(workEntries)),
  ];
  const pw = new WASI(["prog.wasm", ...(opts.args ?? [])], [], progFds, { debug: false });

  const tRun0 = performance.now();
  try {
    const mod = await WebAssembly.compile(new Uint8Array(bin).buffer);
    const inst = await WebAssembly.instantiate(mod, {
      wasi_snapshot_preview1: pw.wasiImport,
    });
    const rc = pw.start(inst as any);
    const runMs = Math.round(performance.now() - tRun0);
    return {
      ok: rc === 0,
      exitCode: rc,
      compileMs,
      runMs,
      stdout: progOut.output(),
      stderr: progErr.output().replaceAll(workEntryPath, normEntry),
      diagnostics: parsed.diagnostics,
    };
  } catch (err) {
    const runMs = Math.round(performance.now() - tRun0);
    const errText = err instanceof Error ? err.message : String(err);
    const existingErr = progErr.output().replaceAll(workEntryPath, normEntry);
    const combinedErr = [existingErr, errText].filter(Boolean).join("\n");
    return {
      ok: false,
      exitCode: 101,
      compileMs,
      runMs,
      stdout: progOut.output(),
      stderr: combinedErr,
      diagnostics: parsed.diagnostics,
    };
  }
}

/**
 * Type-check and borrow-check Rust code using `rustc.wasm --emit metadata` without linking.
 * Automatically uses `--crate-type lib` when `fn main` is absent (for LeetCode snippets).
 */
export async function checkRustWasm(opts: RustCheckOptions): Promise<RustCheckResult> {
  const normEntry = normalizeRustRelPath(opts.entryPath || "main.rs") || "main.rs";
  const workEntries = buildWorkEntries(opts.code, normEntry, opts.files);
  const workDir = new PreopenDirectory("/work", buildWasiDirMap(workEntries));
  const workEntryPath = `/work/${normEntry}`;

  const capErr = new CaptureFd();
  const capOut = new CaptureFd();
  const isLib = !hasRustMainFn(opts.code);
  const args = [
    "rustc",
    workEntryPath,
    "--sysroot",
    "/sysroot",
    "--target",
    "wasm32-wasip1",
    "--edition",
    "2024",
    ...(isLib ? ["--crate-type", "lib"] : []),
    "--emit",
    "metadata",
    "-o",
    "/work/libprog.rmeta",
    "--error-format=json",
  ];
  const fds = [
    new OpenFile(new File(new Uint8Array(0))),
    capOut,
    capErr,
    new PreopenDirectory("/tmp", new Map()),
    buildSysrootPreopen(opts.sysrootFiles),
    workDir,
  ];
  const wasi = new WASI(args, [], fds, { debug: false });

  const t0 = performance.now();
  const inst = await WebAssembly.instantiate(opts.rustcModule, {
    wasi_snapshot_preview1: wasi.wasiImport,
  });

  let exit = 0;
  try {
    exit = wasi.start(inst as any);
  } catch {
    exit = 1;
  }
  const compileMs = Math.round(performance.now() - t0);

  const parsed = parseRustcJsonDiagnostics([capErr.output(), capOut.output()].join("\n"), {
    workPath: workEntryPath,
    entryAlias: normEntry,
  });

  return {
    ok: exit === 0 && parsed.diagnostics.every((d) => d.severity !== 1),
    compileMs,
    diagnostics: parsed.diagnostics,
  };
}
