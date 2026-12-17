import {
  execFileSync,
  spawn,
} from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { c2cEnv } from "./env.mjs";
import { hasCapability } from "./platform/capabilities";
import type { LanguageId } from "./languages";
import { CPP_PREAMBLE } from "./cpp-lsp";
import {
  defaultEntryPath,
  inferJavaMainClass,
  normalizeProjectPath,
  selectCppCompileSources,
} from "./aoc-project";
import type {
  AocCppToolchainInfo,
  AocJavaToolchainInfo,
  AocRunResult,
  AocSimpleToolchainInfo,
  AocToolchainStatus,
} from "./aoc-types";

const MAX_OUTPUT_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const COMPILE_TIMEOUT_MS = 30_000;

export type AocRunTarget = {
  kind: "example" | "puzzle";
  id?: string;
  label: string;
  input: string;
  expected?: string;
};

export type AocRunBatchRequest = {
  runId: string;
  language: LanguageId;
  part: number;
  day?: number;
  source?: string;
  files?: Record<string, string>;
  entryPath?: string;
  targets: AocRunTarget[];
  timeoutMs?: number;
  optimization?: "O2" | "O0";
  signal?: AbortSignal;
};

type ActiveRunController = {
  aborted: boolean;
  kill: () => void;
};

const sharedRunner = globalThis as typeof globalThis & {
  duoAocActiveRuns?: Map<string, ActiveRunController>;
};

const activeRuns = (sharedRunner.duoAocActiveRuns ??= new Map<
  string,
  ActiveRunController
>());

export function stopAocRun(runId: string): boolean {
  const entry = activeRuns.get(runId);
  if (!entry) return false;
  entry.aborted = true;
  entry.kill();
  return true;
}

function parseJavaMajor(versionOut: string): { version?: string; major?: number } {
  const m = /(?:javac|java)\s+([0-9]+(?:\.[0-9._+-]+)?)/i.exec(versionOut);
  if (!m) return {};
  const ver = m[1];
  const parts = ver.split(".");
  const first = Number.parseInt(parts[0], 10);
  const major =
    first === 1 && parts[1] ? Number.parseInt(parts[1], 10) : first;
  return {
    version: ver,
    major: Number.isFinite(major) ? major : undefined,
  };
}

function tryJavac(javacBin: string): { version?: string; major?: number } | null {
  try {
    const out = execFileSync(/* turbopackIgnore: true */ javacBin, ["-version"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    const parsed = parseJavaMajor(out);
    return parsed.major ? parsed : { version: out || "javac" };
  } catch {
    return null;
  }
}

export function findJavaToolchain(): AocJavaToolchainInfo {
  const candidates: string[] = [];
  const pushHome = (home?: string | null) => {
    const trimmed = home?.trim();
    if (!trimmed) return;
    candidates.push(path.join(trimmed, "bin", "javac"));
  };

  pushHome(c2cEnv("JAVA_HOME"));
  pushHome(process.env.JAVA_HOME);

  // Scan SDKMAN candidates first for JDK 25+ since PATH may default to an older JDK.
  const sdkmanDir = path.join(os.homedir(), ".sdkman", "candidates", "java");
  if (existsSync(/* turbopackIgnore: true */ sdkmanDir)) {
    try {
      const dirs = readdirSync(/* turbopackIgnore: true */ sdkmanDir, {
        withFileTypes: true,
      })
        .filter((d) => d.isDirectory() && d.name !== "current")
        .map((d) => d.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const name of dirs) {
        candidates.push(path.join(sdkmanDir, name, "bin", "javac"));
      }
    } catch {
      /* Ignore unreadable SDKMAN dir. */
    }
  }

  if (process.platform === "darwin") {
    try {
      const home25 = execFileSync(
        /* turbopackIgnore: true */ "/usr/libexec/java_home",
        ["-v", "25"],
        { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
      pushHome(home25);
    } catch {
      /* No JDK 25 registered via java_home. */
    }
  }

  candidates.push(
    "/opt/homebrew/opt/openjdk@25/bin/javac",
    "/opt/homebrew/opt/openjdk/bin/javac",
    "/usr/local/opt/openjdk/bin/javac",
    "javac",
  );

  const seen = new Set<string>();
  let bestFallback: AocJavaToolchainInfo | undefined;

  for (const javacBin of candidates) {
    if (seen.has(javacBin)) continue;
    seen.add(javacBin);
    if (path.isAbsolute(javacBin) && !existsSync(/* turbopackIgnore: true */ javacBin)) {
      continue;
    }
    const probe = tryJavac(javacBin);
    if (!probe) continue;
    const javaBin =
      javacBin === "javac"
        ? "java"
        : path.join(path.dirname(javacBin), "java");
    if (path.isAbsolute(javaBin) && !existsSync(/* turbopackIgnore: true */ javaBin)) {
      continue;
    }
    const major = probe.major;
    const isJava25 = typeof major === "number" && major >= 25;
    const info: AocJavaToolchainInfo = {
      available: true,
      javacBin,
      javaBin,
      version: probe.version,
      major,
      isJava25,
      detail: `JDK ${probe.version ?? major ?? "unknown"}${isJava25 ? " (--enable-preview --release 25)" : ""}`,
    };
    if (isJava25) return info;
    if (!bestFallback) bestFallback = info;
  }

  if (bestFallback) return bestFallback;

  return {
    available: false,
    javacBin: "javac",
    javaBin: "java",
    isJava25: false,
    detail: "No local JDK (javac/java) found on PATH or in ~/.sdkman.",
  };
}

export function findCppToolchain(): AocCppToolchainInfo {
  const candidates = [
    c2cEnv("CXX_BIN")?.trim(),
    "/opt/homebrew/opt/llvm/bin/clang++",
    "/usr/local/opt/llvm/bin/clang++",
    "/usr/bin/clang++",
    "clang++",
    "g++",
  ].filter((c): c is string => Boolean(c));

  const seen = new Set<string>();
  for (const cxxBin of candidates) {
    if (seen.has(cxxBin)) continue;
    seen.add(cxxBin);
    if (path.isAbsolute(cxxBin) && !existsSync(/* turbopackIgnore: true */ cxxBin)) {
      continue;
    }
    try {
      const out = execFileSync(/* turbopackIgnore: true */ cxxBin, ["--version"], {
        encoding: "utf8",
        timeout: 5000,
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
      const firstLine = out.split(/\r?\n/)[0]?.trim() || cxxBin;
      return {
        available: true,
        cxxBin,
        version: firstLine,
        standard: "c++23",
        detail: `${firstLine} · -std=c++23`,
      };
    } catch {
      /* Try next compiler candidate. */
    }
  }

  return {
    available: false,
    cxxBin: "clang++",
    standard: "c++23",
    detail: "No local C++ compiler (clang++/g++) found.",
  };
}

function findSimpleToolchain(
  candidates: string[],
  versionArgs: string[],
  missingDetail: string,
  suffix = "",
): AocSimpleToolchainInfo {
  const seen = new Set<string>();
  for (const bin of candidates) {
    if (!bin || seen.has(bin)) continue;
    seen.add(bin);
    if (path.isAbsolute(bin) && !existsSync(/* turbopackIgnore: true */ bin)) {
      continue;
    }
    try {
      const out = execFileSync(/* turbopackIgnore: true */ bin, versionArgs, {
        encoding: "utf8",
        timeout: 4000,
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
      const firstLine = out.split(/\r?\n/)[0]?.trim() || bin;
      return {
        available: true,
        bin,
        version: firstLine,
        detail: suffix ? `${firstLine} · ${suffix}` : firstLine,
      };
    } catch {
      /* Try next candidate. */
    }
  }
  return {
    available: false,
    bin: candidates[0] ?? "",
    detail: missingDetail,
  };
}

export function findPythonToolchain(): AocSimpleToolchainInfo {
  return findSimpleToolchain(
    [
      c2cEnv("PYTHON_BIN")?.trim() ?? "",
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
      "python3",
    ],
    ["--version"],
    "No local python3 found (browser Pyodide 3.14 still works).",
  );
}

export function findNodeToolchain(): AocSimpleToolchainInfo {
  return findSimpleToolchain(
    [c2cEnv("NODE_BIN")?.trim() ?? "", process.execPath, "node"],
    ["--version"],
    "No local Node.js runtime found (browser QuickJS-NG WASM still works).",
  );
}

export function findTsxToolchain(): AocSimpleToolchainInfo {
  const localTsx = path.join(/* turbopackIgnore: true */ process.cwd(), "node_modules", ".bin", "tsx");
  const tsxInfo = findSimpleToolchain(
    [c2cEnv("TSX_BIN")?.trim() ?? "", localTsx, "tsx"],
    ["--version"],
    "",
  );
  if (tsxInfo.available) return tsxInfo;
  const nodeInfo = findNodeToolchain();
  if (nodeInfo.available) {
    const major = Number.parseInt(
      nodeInfo.version?.replace(/^v/i, "").split(".")[0] ?? "0",
      10,
    );
    if (major >= 23) {
      return {
        available: true,
        bin: nodeInfo.bin,
        version: nodeInfo.version,
        detail: `${nodeInfo.version ?? "Node"} (--experimental-strip-types)`,
      };
    }
  }
  return {
    available: false,
    bin: "tsx",
    detail: "No local tsx or Node >=23 found (browser TS7 + QuickJS-NG WASM still works).",
  };
}

export function findRustToolchain(): AocSimpleToolchainInfo {
  return findSimpleToolchain(
    [
      c2cEnv("RUSTC_BIN")?.trim() ?? "",
      path.join(os.homedir(), ".cargo", "bin", "rustc"),
      "/opt/homebrew/bin/rustc",
      "rustc",
    ],
    ["--version"],
    "No local rustc found.",
  );
}

export function findDotNetToolchain(): AocSimpleToolchainInfo {
  return findSimpleToolchain(
    [
      c2cEnv("DOTNET_BIN")?.trim() ?? "",
      path.join(os.homedir(), ".dotnet", "dotnet"),
      "/usr/local/share/dotnet/dotnet",
      "/opt/homebrew/bin/dotnet",
      "dotnet",
    ],
    ["--version"],
    "No local dotnet SDK found (browser .NET 10 WASM still works).",
  );
}

export function probeAocToolchains(): AocToolchainStatus {
  if (!hasCapability("localRunners")) {
    const disabledDetail = "Local toolchains disabled in this runtime.";
    return {
      java: {
        available: false,
        javacBin: "",
        javaBin: "",
        isJava25: false,
        detail: disabledDetail,
      },
      cpp: {
        available: false,
        cxxBin: "",
        standard: "c++23",
        detail: disabledDetail,
      },
      python: { available: false, bin: "", detail: disabledDetail },
      javascript: { available: false, bin: "", detail: disabledDetail },
      typescript: { available: false, bin: "", detail: disabledDetail },
      rust: { available: false, bin: "", detail: disabledDetail },
      csharp: { available: false, bin: "", detail: disabledDetail },
    };
  }
  return {
    java: findJavaToolchain(),
    cpp: findCppToolchain(),
    python: findPythonToolchain(),
    javascript: findNodeToolchain(),
    typescript: findTsxToolchain(),
    rust: findRustToolchain(),
    csharp: findDotNetToolchain(),
  };
}

function killProcessGroup(proc: {
  pid?: number;
  kill: (signal?: NodeJS.Signals) => boolean;
}) {
  const pid = proc.pid;
  if (pid && process.platform !== "win32") {
    try {
      process.kill(-pid, "SIGKILL");
      return;
    } catch {
      /* Fall back to direct kill if process group already exited. */
    }
  }
  try {
    proc.kill("SIGKILL");
  } catch {
    /* Process already exited. */
  }
}

type ExecOutput = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  aborted: boolean;
  elapsedMs: number;
};

function runProcess(
  command: string,
  args: string[],
  opts: {
    cwd: string;
    stdinText?: string;
    stdinFilePath?: string;
    env?: Record<string, string | undefined>;
    timeoutMs: number;
    runEntry: ActiveRunController;
    signal?: AbortSignal;
    onStdout?: (chunk: string) => void;
    onStderr?: (chunk: string) => void;
  },
): Promise<ExecOutput> {
  return new Promise((resolve, reject) => {
    if (opts.runEntry.aborted || opts.signal?.aborted) {
      resolve({
        code: null,
        signal: "SIGKILL",
        stdout: "",
        stderr: "Run stopped by user.",
        stdoutTruncated: false,
        stderrTruncated: false,
        timedOut: false,
        aborted: true,
        elapsedMs: 0,
      });
      return;
    }

    const startedAt = performance.now();
    let openedFd: number | undefined;
    let proc;
    try {
      if (opts.stdinFilePath) {
        openedFd = openSync(opts.stdinFilePath, "r");
      }
      proc = spawn(/* turbopackIgnore: true */ command, args, {
        cwd: opts.cwd,
        env: opts.env ? { ...process.env, ...opts.env } : process.env,
        detached: process.platform !== "win32",
        stdio: [
          openedFd !== undefined ? openedFd : "pipe",
          "pipe",
          "pipe",
        ],
      });
    } catch (err) {
      if (openedFd !== undefined) {
        try {
          closeSync(openedFd);
        } catch {}
      }
      reject(err);
      return;
    }
    if (openedFd !== undefined) {
      try {
        closeSync(openedFd);
      } catch {}
    }

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const prevKill = opts.runEntry.kill;
    opts.runEntry.kill = () => {
      aborted = true;
      killProcessGroup(proc);
      prevKill();
    };

    const onAbortSignal = () => {
      aborted = true;
      opts.runEntry.aborted = true;
      killProcessGroup(proc);
    };
    opts.signal?.addEventListener("abort", onAbortSignal, { once: true });

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessGroup(proc);
    }, opts.timeoutMs);
    timer.unref?.();

    proc.stdout?.on("data", (chunk: Buffer) => {
      if (stdoutBytes < MAX_OUTPUT_BYTES) {
        const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stdoutBytes);
        stdoutChunks.push(slice);
        stdoutBytes += slice.length;
        if (slice.length > 0 && opts.onStdout) {
          const text = stdoutDecoder.write(slice);
          if (text) opts.onStdout(text);
        }
        if (slice.length < chunk.length) stdoutTruncated = true;
      } else {
        stdoutTruncated = true;
      }
    });

    proc.stderr?.on("data", (chunk: Buffer) => {
      if (stderrBytes < MAX_OUTPUT_BYTES) {
        const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stderrBytes);
        stderrChunks.push(slice);
        stderrBytes += slice.length;
        if (slice.length > 0 && opts.onStderr) {
          const text = stderrDecoder.write(slice);
          if (text) opts.onStderr(text);
        }
        if (slice.length < chunk.length) stderrTruncated = true;
      } else {
        stderrTruncated = true;
      }
    });

    proc.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbortSignal);
      reject(err);
    });

    proc.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbortSignal);
      const tailOut = stdoutDecoder.end();
      if (tailOut && opts.onStdout) opts.onStdout(tailOut);
      const tailErr = stderrDecoder.end();
      if (tailErr && opts.onStderr) opts.onStderr(tailErr);
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        stdoutTruncated,
        stderrTruncated,
        timedOut,
        aborted: aborted || opts.runEntry.aborted,
        elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
      });
    });

    if (openedFd === undefined && proc.stdin) {
      if (opts.stdinText !== undefined) {
        proc.stdin.write(opts.stdinText, "utf8");
      }
      proc.stdin.end();
    }
  });
}

function stripTempDir(text: string, tempDir: string): string {
  const escaped = tempDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .replace(new RegExp(escaped + "[/\\\\]?", "g"), "")
    .replace(/\.\/solution\.cpp:/g, "solution.cpp:");
}

function lastNonEmptyLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (trimmed.length > 0) return trimmed;
  }
  return undefined;
}

function clampTimeout(ms?: number): number {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return DEFAULT_TIMEOUT_MS;
  return Math.min(300_000, Math.max(1000, Math.round(ms)));
}

function stripJavaCommentsAndStrings(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

function materializeFiles(
  tempDir: string,
  rawFiles: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(rawFiles)) {
    const norm = normalizeProjectPath(rawPath);
    const dest = path.resolve(tempDir, norm);
    if (dest !== tempDir && !dest.startsWith(tempDir + path.sep)) {
      throw new Error(`Unsafe project file path: ${rawPath}`);
    }
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, content, "utf8");
    out[norm] = content;
  }
  return out;
}

function generateJavaRunnerSource(): string {
  return `import java.io.*;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

public class AocRunner {
    private static String extractLastLine(String text) {
        String[] lines = text.split("\\\\R");
        for (int i = lines.length - 1; i >= 0; i--) {
            String t = lines[i].trim();
            if (!t.isEmpty()) return t;
        }
        return "";
    }

    public static void main(String[] args) throws Exception {
        String entryClassName = args[0];
        String partMethod = args[1];
        Path inputPath = Path.of(args[2]);
        Path answerPath = Path.of(args[3]);
        Path metricsPath = Path.of(args[4]);

        Class<?> entryClass = Class.forName(entryClassName);

        // Prefer standard main(String[] args) / Java 25 main() so multi-file freeform solutions run naturally.
        Method mainMethod = null;
        boolean mainTakesArgs = false;
        try {
            mainMethod = entryClass.getDeclaredMethod("main", String[].class);
            mainTakesArgs = true;
        } catch (NoSuchMethodException ignored) {
            try {
                mainMethod = entryClass.getDeclaredMethod("main");
                mainTakesArgs = false;
            } catch (NoSuchMethodException ignored2) {}
        }

        if (mainMethod != null) {
            mainMethod.setAccessible(true);
            Object instance = null;
            if (!Modifier.isStatic(mainMethod.getModifiers())) {
                Constructor<?> ctor = entryClass.getDeclaredConstructor();
                ctor.setAccessible(true);
                instance = ctor.newInstance();
            }

            String inputText = Files.readString(inputPath, StandardCharsets.UTF_8);
            PrintStream origOut = System.out;
            InputStream origIn = System.in;
            ByteArrayOutputStream captured = new ByteArrayOutputStream();
            PrintStream tee = new PrintStream(new OutputStream() {
                @Override public void write(int b) throws IOException {
                    origOut.write(b);
                    captured.write(b);
                }
                @Override public void write(byte[] b, int off, int len) throws IOException {
                    origOut.write(b, off, len);
                    captured.write(b, off, len);
                }
                @Override public void flush() throws IOException {
                    origOut.flush();
                }
            }, true, StandardCharsets.UTF_8);
            System.setOut(tee);
            System.setIn(new ByteArrayInputStream(inputText.getBytes(StandardCharsets.UTF_8)));

            long t0 = System.nanoTime();
            try {
                if (mainTakesArgs) {
                    mainMethod.invoke(instance, (Object) new String[] { inputPath.toString() });
                } else {
                    mainMethod.invoke(instance);
                }
            } catch (InvocationTargetException ite) {
                Throwable cause = ite.getCause() != null ? ite.getCause() : ite;
                cause.printStackTrace(System.err);
                System.exit(2);
                return;
            } finally {
                tee.flush();
                System.setOut(origOut);
                System.setIn(origIn);
            }
            long elapsedMs = Math.max(0L, Math.round((System.nanoTime() - t0) / 1_000_000.0));
            String answer = extractLastLine(captured.toString(StandardCharsets.UTF_8));
            Files.writeString(answerPath, answer, StandardCharsets.UTF_8);
            Files.writeString(metricsPath, "{\\"runMs\\":" + elapsedMs + "}", StandardCharsets.UTF_8);
            return;
        }

        // Backward-compatible part1(String) / part2(String) entry point.
        Method method = null;
        boolean acceptsInput = true;
        for (Class<?> paramType : new Class<?>[] { String.class, CharSequence.class, Object.class }) {
            try {
                method = entryClass.getDeclaredMethod(partMethod, paramType);
                break;
            } catch (NoSuchMethodException ignored) {}
        }
        if (method == null) {
            try {
                method = entryClass.getDeclaredMethod(partMethod);
                acceptsInput = false;
            } catch (NoSuchMethodException ignored) {}
        }

        if (method == null) {
            System.err.println(entryClassName + " must define main(String[] args) or " + partMethod + "(String input).");
            System.exit(3);
            return;
        }

        String input = Files.readString(inputPath, StandardCharsets.UTF_8);
        method.setAccessible(true);
        Object instance = null;
        if (!Modifier.isStatic(method.getModifiers())) {
            Constructor<?> ctor = entryClass.getDeclaredConstructor();
            ctor.setAccessible(true);
            instance = ctor.newInstance();
        }
        long t0 = System.nanoTime();
        Object result;
        try {
            result = acceptsInput ? method.invoke(instance, input) : method.invoke(instance);
        } catch (InvocationTargetException ite) {
            Throwable cause = ite.getCause() != null ? ite.getCause() : ite;
            cause.printStackTrace(System.err);
            System.exit(2);
            return;
        }
        long elapsedMs = Math.max(0L, Math.round((System.nanoTime() - t0) / 1_000_000.0));
        String answer = Objects.toString(result, "").trim();
        Files.writeString(answerPath, answer, StandardCharsets.UTF_8);
        Files.writeString(metricsPath, "{\\"runMs\\":" + elapsedMs + "}", StandardCharsets.UTF_8);
    }
}
`;
}

function generateCppRunnerSource(
  part: number,
  hasSolutionClass: boolean,
  entryIncludePath = "solution.cpp",
): string {
  const fnName = `part${part}`;
  const solveSection = hasSolutionClass
    ? `template <typename S>
concept has_member_solve = requires(S s, const std::string& in) {
    s.${fnName}(in);
};

template <typename S>
concept has_member_solve_noarg = requires(S s) {
    s.${fnName}();
};

template <typename S = Solution>
inline std::string invoke_solve(const std::string& input) {
    if constexpr (has_member_solve<S>) {
        S s;
        return format_answer(s.${fnName}(input));
    } else if constexpr (has_member_solve_noarg<S>) {
        S s;
        return format_answer(s.${fnName}());
    } else {
        static_assert(has_member_solve<S>, "Solution must define ${fnName}(string_view input) or ${fnName}(const string& input).");
        return "";
    }
}`
    : `inline std::string invoke_solve(const std::string& input) {
    return format_answer(${fnName}(input));
}`;
  return `#include "${entryIncludePath}"
#include <algorithm>
#include <chrono>
#include <fstream>
#include <sstream>
#include <string>
#include <string_view>
#include <type_traits>

namespace aoc_harness {

inline std::string trim_copy(std::string s) {
    size_t a = 0;
    while (a < s.size() && (s[a] == ' ' || s[a] == '\\t' || s[a] == '\\r' || s[a] == '\\n')) ++a;
    size_t b = s.size();
    while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\\t' || s[b - 1] == '\\r' || s[b - 1] == '\\n')) --b;
    return s.substr(a, b - a);
}

template <typename T>
std::string format_answer(T&& val) {
    using D = std::decay_t<T>;
    if constexpr (std::is_same_v<D, std::string>) {
        return trim_copy(val);
    } else if constexpr (std::is_same_v<D, std::string_view>) {
        return trim_copy(std::string(val));
    } else if constexpr (std::is_same_v<D, const char*> || std::is_same_v<D, char*>) {
        return val ? trim_copy(std::string(val)) : std::string();
    } else if constexpr (std::is_same_v<D, bool>) {
        return val ? "true" : "false";
    } else if constexpr (std::is_same_v<D, __int128>) {
        if (val == 0) return "0";
        bool neg = val < 0;
        unsigned __int128 u = neg ? -static_cast<unsigned __int128>(val) : static_cast<unsigned __int128>(val);
        std::string s;
        while (u > 0) { s.push_back(static_cast<char>('0' + (u % 10))); u /= 10; }
        if (neg) s.push_back('-');
        std::reverse(s.begin(), s.end());
        return s;
    } else if constexpr (std::is_same_v<D, unsigned __int128>) {
        if (val == 0) return "0";
        unsigned __int128 u = val;
        std::string s;
        while (u > 0) { s.push_back(static_cast<char>('0' + (u % 10))); u /= 10; }
        std::reverse(s.begin(), s.end());
        return s;
    } else {
        std::ostringstream oss;
        oss << val;
        return trim_copy(oss.str());
    }
}

${solveSection}

} // namespace aoc_harness

int main(int argc, char** argv) {
    std::ifstream ifs(argv[1], std::ios::binary);
    std::ostringstream buf;
    buf << ifs.rdbuf();
    std::string input = buf.str();

    auto t0 = std::chrono::steady_clock::now();
    std::string answer = aoc_harness::invoke_solve(input);
    auto t1 = std::chrono::steady_clock::now();
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count();

    std::ofstream ans_out(argv[2], std::ios::binary);
    ans_out << answer;
    std::ofstream met_out(argv[3], std::ios::binary);
    met_out << "{\\"runMs\\":" << ms << "}";
    return 0;
}
`;
}

function stripCppComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ");
}

function hasCppMain(source: string): boolean {
  return /\b(?:int|auto)\s+main\s*\(/.test(stripCppComments(source));
}

function hasCppSolutionClass(source: string): boolean {
  return /\b(?:class|struct)\s+Solution\b/.test(stripCppComments(source));
}

function makeCompileErrorResult(
  target: AocRunTarget,
  part: number,
  language: LanguageId,
  compileError: string,
  compileMs: number,
): AocRunResult {
  return {
    id: crypto.randomUUID(),
    targetKind: target.kind,
    targetId: target.id,
    targetLabel: target.label,
    part,
    language,
    status: "compile-error",
    expected: target.expected,
    stdout: "",
    stderr: "",
    compileError,
    compileMs,
    ranAt: Date.now(),
  };
}

async function runJavaBatch(
  req: AocRunBatchRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult[]> {
  const javaTool = findJavaToolchain();
  if (!javaTool.available) {
    return req.targets.map((t) =>
      makeCompileErrorResult(t, req.part, "java", javaTool.detail, 0),
    );
  }

  const rawFiles: Record<string, string> | undefined = req.files;
  let entryPath = req.entryPath
    ? normalizeProjectPath(req.entryPath)
    : rawFiles
      ? defaultEntryPath("java", req.day ?? 1)
      : "Solution.java";

  if (!rawFiles) {
    const withoutComments = stripJavaCommentsAndStrings(req.source ?? "");
    if (/\bpackage\s+[A-Za-z_][\w.]*\s*;/.test(withoutComments)) {
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "java",
          "Remove the `package` declaration from Solution.java or use the project tree.",
          0,
        ),
      );
    }
  }

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-java-"));
  const timeoutMs = clampTimeout(req.timeoutMs);
  const partMethod = `part${req.part}`;
  const runEnv: Record<string, string> = {
    AOC_PART: String(req.part),
    ...(req.day !== undefined ? { AOC_DAY: String(req.day) } : {}),
  };

  try {
    const fileMap = materializeFiles(
      tempDir,
      rawFiles ?? { [entryPath]: req.source ?? "" },
    );
    const entrySource = fileMap[entryPath];
    if (entrySource === undefined) {
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "java",
          `Entry file "${entryPath}" was not found in the project.`,
          0,
        ),
      );
    }

    const javaFiles = Object.keys(fileMap).filter((p) =>
      p.toLowerCase().endsWith(".java"),
    );
    if (!javaFiles.includes(entryPath)) {
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "java",
          `Entry file "${entryPath}" must be a .java file.`,
          0,
        ),
      );
    }

    const classesDir = path.join(tempDir, "_classes");
    mkdirSync(classesDir, { recursive: true });
    writeFileSync(
      path.join(tempDir, "AocRunner.java"),
      generateJavaRunnerSource(),
      "utf8",
    );

    const javacArgs = [
      ...(javaTool.isJava25 ? ["--enable-preview", "--release", "25"] : []),
      "-encoding",
      "UTF-8",
      "-d",
      classesDir,
      ...javaFiles,
      "AocRunner.java",
    ];

    const compileOut = await runProcess(javaTool.javacBin, javacArgs, {
      cwd: tempDir,
      timeoutMs: COMPILE_TIMEOUT_MS,
      runEntry,
      signal: req.signal,
    });

    if (compileOut.aborted) {
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "java",
          "Compilation stopped by user.",
          compileOut.elapsedMs,
        ),
      );
    }

    if (compileOut.timedOut || compileOut.code !== 0) {
      const msg = compileOut.timedOut
        ? `javac timed out compiling ${entryPath}.`
        : stripTempDir(
            (compileOut.stderr || compileOut.stdout || "Compilation failed.").trim(),
            tempDir,
          );
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "java",
          msg,
          compileOut.elapsedMs,
        ),
      );
    }

    const entryClass = inferJavaMainClass(entryPath, entrySource);
    const results: AocRunResult[] = [];
    for (let i = 0; i < req.targets.length; i++) {
      const target = req.targets[i];
      if (runEntry.aborted || req.signal?.aborted) break;

      const inputFile = path.join(tempDir, "input.txt");
      const answerFile = path.join(tempDir, `answer-${i}.txt`);
      const metricsFile = path.join(tempDir, `metrics-${i}.json`);
      writeFileSync(inputFile, target.input, "utf8");

      const javaArgs = [
        ...(javaTool.isJava25 ? ["--enable-preview"] : []),
        "-Xmx1024m",
        "-cp",
        classesDir,
        "AocRunner",
        entryClass,
        partMethod,
        "input.txt",
        answerFile,
        metricsFile,
      ];

      const execOut = await runProcess(javaTool.javaBin, javaArgs, {
        cwd: tempDir,
        env: runEnv,
        timeoutMs,
        runEntry,
        signal: req.signal,
      });

      const cleanStderr = stripTempDir(execOut.stderr, tempDir).trim();
      if (execOut.timedOut) {
        results.push({
          id: crypto.randomUUID(),
          targetKind: target.kind,
          targetId: target.id,
          targetLabel: target.label,
          part: req.part,
          language: "java",
          status: "timeout",
          expected: target.expected,
          stdout: execOut.stdout,
          stderr:
            cleanStderr || `Execution timed out after ${timeoutMs / 1000}s.`,
          compileMs: compileOut.elapsedMs,
          runMs: execOut.elapsedMs,
          stdoutTruncated: execOut.stdoutTruncated,
          stderrTruncated: execOut.stderrTruncated,
          ranAt: Date.now(),
        });
        continue;
      }

      if (execOut.aborted) {
        results.push({
          id: crypto.randomUUID(),
          targetKind: target.kind,
          targetId: target.id,
          targetLabel: target.label,
          part: req.part,
          language: "java",
          status: "runtime-error",
          expected: target.expected,
          stdout: execOut.stdout,
          stderr: "Execution stopped by user.",
          compileMs: compileOut.elapsedMs,
          runMs: execOut.elapsedMs,
          stdoutTruncated: execOut.stdoutTruncated,
          stderrTruncated: execOut.stderrTruncated,
          ranAt: Date.now(),
        });
        continue;
      }

      if (execOut.code !== 0) {
        results.push({
          id: crypto.randomUUID(),
          targetKind: target.kind,
          targetId: target.id,
          targetLabel: target.label,
          part: req.part,
          language: "java",
          status: "runtime-error",
          expected: target.expected,
          stdout: execOut.stdout,
          stderr: cleanStderr || `Java exited with code ${execOut.code}.`,
          compileMs: compileOut.elapsedMs,
          runMs: execOut.elapsedMs,
          stdoutTruncated: execOut.stdoutTruncated,
          stderrTruncated: execOut.stderrTruncated,
          ranAt: Date.now(),
        });
        continue;
      }

      const answer = existsSync(answerFile)
        ? readFileSync(answerFile, "utf8").trim()
        : "";
      let runMs = execOut.elapsedMs;
      if (existsSync(metricsFile)) {
        try {
          const metrics = JSON.parse(readFileSync(metricsFile, "utf8")) as {
            runMs?: number;
          };
          if (typeof metrics.runMs === "number") runMs = metrics.runMs;
        } catch {
          /* Keep process elapsedMs. */
        }
      }

      const expected = target.expected?.trim();
      const matched =
        expected && expected.length > 0 ? answer === expected : undefined;

      results.push({
        id: crypto.randomUUID(),
        targetKind: target.kind,
        targetId: target.id,
        targetLabel: target.label,
        part: req.part,
        language: "java",
        status: "ok",
        answer,
        ...(expected ? { expected, matched } : {}),
        stdout: execOut.stdout,
        stderr: cleanStderr,
        compileMs: compileOut.elapsedMs,
        runMs,
        stdoutTruncated: execOut.stdoutTruncated,
        stderrTruncated: execOut.stderrTruncated,
        ranAt: Date.now(),
      });
    }

    return results;
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* Ignore temp cleanup failures. */
    }
  }
}

async function runCppBatch(
  req: AocRunBatchRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult[]> {
  const cppTool = findCppToolchain();
  if (!cppTool.available) {
    return req.targets.map((t) =>
      makeCompileErrorResult(t, req.part, "cpp", cppTool.detail, 0),
    );
  }

  const rawFiles: Record<string, string> | undefined = req.files;
  const entryPath = req.entryPath
    ? normalizeProjectPath(req.entryPath)
    : rawFiles
      ? defaultEntryPath("cpp", req.day ?? 1)
      : "solution.cpp";

  const tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-cpp-"));
  const timeoutMs = clampTimeout(req.timeoutMs);
  const optFlag = req.optimization === "O0" ? "-O0" : "-O2";
  const runEnv: Record<string, string> = {
    AOC_PART: String(req.part),
    ...(req.day !== undefined ? { AOC_DAY: String(req.day) } : {}),
  };

  try {
    const fileMap = materializeFiles(
      tempDir,
      rawFiles ?? { [entryPath]: req.source ?? "" },
    );
    const entrySource = fileMap[entryPath];
    if (entrySource === undefined) {
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "cpp",
          `Entry file "${entryPath}" was not found in the project.`,
          0,
        ),
      );
    }

    const standaloneMain = hasCppMain(entrySource);
    const preamblePath = path.join(tempDir, "aoc_preamble.hpp");
    const binaryPath = path.join(tempDir, "aoc_runner");
    writeFileSync(preamblePath, CPP_PREAMBLE, "utf8");

    const cppSources = selectCppCompileSources(entryPath, fileMap);
    let compileTargets = cppSources;
    if (!standaloneMain) {
      const runnerFile = "aoc_runner.cpp";
      writeFileSync(
        path.join(tempDir, runnerFile),
        generateCppRunnerSource(
          req.part,
          hasCppSolutionClass(entrySource),
          entryPath,
        ),
        "utf8",
      );
      compileTargets = [
        runnerFile,
        ...cppSources.filter((s) => s !== entryPath),
      ];
    }

    const compileArgs = [
      "-std=c++23",
      optFlag,
      "-Wall",
      "-Wextra",
      "-Wno-unused-parameter",
      "-I",
      tempDir,
      "-include",
      preamblePath,
      ...compileTargets,
      "-o",
      binaryPath,
    ];

    const compileOut = await runProcess(cppTool.cxxBin, compileArgs, {
      cwd: tempDir,
      timeoutMs: COMPILE_TIMEOUT_MS,
      runEntry,
      signal: req.signal,
    });

    if (compileOut.aborted) {
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "cpp",
          "Compilation stopped by user.",
          compileOut.elapsedMs,
        ),
      );
    }

    if (compileOut.timedOut || compileOut.code !== 0) {
      const msg = compileOut.timedOut
        ? "C++ compiler timed out."
        : stripTempDir(
            (compileOut.stderr || compileOut.stdout || "Compilation failed.").trim(),
            tempDir,
          );
      return req.targets.map((t) =>
        makeCompileErrorResult(
          t,
          req.part,
          "cpp",
          msg,
          compileOut.elapsedMs,
        ),
      );
    }

    const results: AocRunResult[] = [];
    for (let i = 0; i < req.targets.length; i++) {
      const target = req.targets[i];
      if (runEntry.aborted || req.signal?.aborted) break;

      const inputFile = path.join(tempDir, "input.txt");
      const answerFile = path.join(tempDir, `answer-${i}.txt`);
      const metricsFile = path.join(tempDir, `metrics-${i}.json`);
      writeFileSync(inputFile, target.input, "utf8");

      const execOut = await runProcess(
        binaryPath,
        standaloneMain ? ["input.txt"] : [inputFile, answerFile, metricsFile],
        {
          cwd: tempDir,
          stdinText: standaloneMain ? target.input : undefined,
          env: runEnv,
          timeoutMs,
          runEntry,
          signal: req.signal,
        },
      );

      const cleanStderr = stripTempDir(execOut.stderr, tempDir).trim();
      if (execOut.timedOut) {
        results.push({
          id: crypto.randomUUID(),
          targetKind: target.kind,
          targetId: target.id,
          targetLabel: target.label,
          part: req.part,
          language: "cpp",
          status: "timeout",
          expected: target.expected,
          stdout: execOut.stdout,
          stderr:
            cleanStderr || `Execution timed out after ${timeoutMs / 1000}s.`,
          compileMs: compileOut.elapsedMs,
          runMs: execOut.elapsedMs,
          stdoutTruncated: execOut.stdoutTruncated,
          stderrTruncated: execOut.stderrTruncated,
          ranAt: Date.now(),
        });
        continue;
      }

      if (execOut.aborted) {
        results.push({
          id: crypto.randomUUID(),
          targetKind: target.kind,
          targetId: target.id,
          targetLabel: target.label,
          part: req.part,
          language: "cpp",
          status: "runtime-error",
          expected: target.expected,
          stdout: execOut.stdout,
          stderr: "Execution stopped by user.",
          compileMs: compileOut.elapsedMs,
          runMs: execOut.elapsedMs,
          stdoutTruncated: execOut.stdoutTruncated,
          stderrTruncated: execOut.stderrTruncated,
          ranAt: Date.now(),
        });
        continue;
      }

      if (execOut.code !== 0) {
        const sigMsg = execOut.signal ? `Terminated by ${execOut.signal}` : "";
        results.push({
          id: crypto.randomUUID(),
          targetKind: target.kind,
          targetId: target.id,
          targetLabel: target.label,
          part: req.part,
          language: "cpp",
          status: "runtime-error",
          expected: target.expected,
          stdout: execOut.stdout,
          stderr:
            cleanStderr ||
            sigMsg ||
            `Executable exited with code ${execOut.code}.`,
          compileMs: compileOut.elapsedMs,
          runMs: execOut.elapsedMs,
          stdoutTruncated: execOut.stdoutTruncated,
          stderrTruncated: execOut.stderrTruncated,
          ranAt: Date.now(),
        });
        continue;
      }

      const answer = standaloneMain
        ? (lastNonEmptyLine(execOut.stdout) ?? "")
        : existsSync(answerFile)
          ? readFileSync(answerFile, "utf8").trim()
          : "";
      let runMs = execOut.elapsedMs;
      if (!standaloneMain && existsSync(metricsFile)) {
        try {
          const metrics = JSON.parse(readFileSync(metricsFile, "utf8")) as {
            runMs?: number;
          };
          if (typeof metrics.runMs === "number") runMs = metrics.runMs;
        } catch {
          /* Keep process elapsedMs. */
        }
      }

      const expected = target.expected?.trim();
      const matched =
        expected && expected.length > 0 ? answer === expected : undefined;

      results.push({
        id: crypto.randomUUID(),
        targetKind: target.kind,
        targetId: target.id,
        targetLabel: target.label,
        part: req.part,
        language: "cpp",
        status: "ok",
        answer,
        ...(expected ? { expected, matched } : {}),
        stdout: execOut.stdout,
        stderr: cleanStderr,
        compileMs: compileOut.elapsedMs,
        runMs,
        stdoutTruncated: execOut.stdoutTruncated,
        stderrTruncated: execOut.stderrTruncated,
        ranAt: Date.now(),
      });
    }

    return results;
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* Ignore temp cleanup failures. */
    }
  }
}

export type AocTerminalStreamEvent =
  | {
      type: "status";
      phase: "compiling" | "running";
      command?: string;
      compileMs?: number;
    }
  | { type: "stdout"; chunk: string }
  | { type: "stderr"; chunk: string };

export type AocTerminalRunRequest = {
  runId: string;
  day: number;
  part: number;
  language: LanguageId;
  projectDir: string;
  entryPath: string;
  args?: string[];
  timeoutMs?: number;
  optimization?: "O2" | "O0";
  signal?: AbortSignal;
  onEvent?: (event: AocTerminalStreamEvent) => void;
};

const TERMINAL_SKIP_DIRS = new Set([".git", ".cue2code", "node_modules"]);

function listProjectRelativeFiles(projectDir: string, prefix = ""): string[] {
  const dir = prefix ? path.join(projectDir, prefix) : projectDir;
  let entries: string[];
  try {
    entries = readdirSync(dir).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of entries) {
    if (name === ".DS_Store" || TERMINAL_SKIP_DIRS.has(name)) continue;
    const rel = prefix ? `${prefix}/${name}` : name;
    const abs = path.join(dir, name);
    let stat;
    try {
      stat = lstatSync(abs);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      out.push(...listProjectRelativeFiles(projectDir, rel));
    } else if (stat.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

function resolveTerminalStdinFile(
  projectDir: string,
  args: string[],
): string | undefined {
  const root = path.resolve(projectDir);
  const candidateArg = args[0];
  if (candidateArg) {
    const resolved = path.resolve(root, candidateArg);
    if (
      resolved.startsWith(root + path.sep) &&
      existsSync(resolved) &&
      lstatSync(resolved).isFile()
    ) {
      return resolved;
    }
  }
  const defaultInput = path.join(root, "input.txt");
  if (existsSync(defaultInput) && lstatSync(defaultInput).isFile()) {
    return defaultInput;
  }
  return undefined;
}

async function runJavaTerminal(
  req: AocTerminalRunRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult> {
  const javaTool = findJavaToolchain();
  const entryPath = normalizeProjectPath(req.entryPath);
  const args = req.args ?? [];
  if (!javaTool.available) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "java",
      status: "compile-error",
      command: `java ${entryPath}`,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: javaTool.detail,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }

  const projectDir = path.resolve(req.projectDir);
  const allFiles = listProjectRelativeFiles(projectDir);
  const javaFiles = allFiles.filter((p) => p.toLowerCase().endsWith(".java"));
  const entryAbs = path.resolve(projectDir, entryPath);

  if (!entryPath.toLowerCase().endsWith(".java")) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "java",
      status: "compile-error",
      command: `java ${entryPath}`,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: `Entry file "${entryPath}" must be a .java file.`,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }

  if (!existsSync(entryAbs) || !lstatSync(entryAbs).isFile()) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "java",
      status: "compile-error",
      command: `java ${entryPath}`,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: `Entry file "${entryPath}" was not found in the workspace.`,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }

  const entrySource = readFileSync(entryAbs, "utf8");
  const entryClass = inferJavaMainClass(entryPath, entrySource);
  const command = `java ${entryClass}${args.length > 0 ? " " + args.join(" ") : ""}`;
  const buildDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-build-"));
  const timeoutMs = clampTimeout(req.timeoutMs);
  const runEnv: Record<string, string> = {
    AOC_PART: String(req.part),
    AOC_DAY: String(req.day),
  };

  try {
    req.onEvent?.({ type: "status", phase: "compiling", command });
    const srcRoot = existsSync(path.join(projectDir, "src"))
      ? `src${path.delimiter}.`
      : ".";
    const javacArgs = [
      ...(javaTool.isJava25 ? ["--enable-preview", "--release", "25"] : []),
      "-encoding",
      "UTF-8",
      "-d",
      buildDir,
      "-sourcepath",
      srcRoot,
      ...javaFiles,
    ];

    const compileOut = await runProcess(javaTool.javacBin, javacArgs, {
      cwd: projectDir,
      timeoutMs: COMPILE_TIMEOUT_MS,
      runEntry,
      signal: req.signal,
    });

    if (compileOut.aborted) {
      return {
        id: crypto.randomUUID(),
        targetKind: "terminal",
        targetLabel: entryPath,
        part: req.part,
        language: "java",
        status: "compile-error",
        command,
        args,
        entryPath,
        exitCode: compileOut.code,
        stdout: "",
        stderr: "",
        compileError: "Compilation stopped by user.",
        compileMs: compileOut.elapsedMs,
        ranAt: Date.now(),
      };
    }

    if (compileOut.timedOut || compileOut.code !== 0) {
      const msg = compileOut.timedOut
        ? `javac timed out compiling ${entryPath}.`
        : stripTempDir(
            (
              compileOut.stderr ||
              compileOut.stdout ||
              "Compilation failed."
            ).trim(),
            projectDir,
          );
      return {
        id: crypto.randomUUID(),
        targetKind: "terminal",
        targetLabel: entryPath,
        part: req.part,
        language: "java",
        status: "compile-error",
        command,
        args,
        entryPath,
        exitCode: compileOut.code,
        stdout: "",
        stderr: "",
        compileError: msg,
        compileMs: compileOut.elapsedMs,
        ranAt: Date.now(),
      };
    }

    req.onEvent?.({
      type: "status",
      phase: "running",
      command,
      compileMs: compileOut.elapsedMs,
    });

    const stdinFile = resolveTerminalStdinFile(projectDir, args);
    const javaArgs = [
      ...(javaTool.isJava25 ? ["--enable-preview"] : []),
      "-Xmx1024m",
      "-cp",
      buildDir,
      entryClass,
      ...args,
    ];

    const execOut = await runProcess(javaTool.javaBin, javaArgs, {
      cwd: projectDir,
      env: runEnv,
      stdinFilePath: stdinFile,
      timeoutMs,
      runEntry,
      signal: req.signal,
      onStdout: (chunk) => req.onEvent?.({ type: "stdout", chunk }),
      onStderr: (chunk) => req.onEvent?.({ type: "stderr", chunk }),
    });

    const cleanStderr = stripTempDir(execOut.stderr, buildDir).trim();
    const status = execOut.timedOut
      ? "timeout"
      : execOut.aborted || execOut.code !== 0
        ? "runtime-error"
        : "ok";
    const answer =
      status === "ok" ? (lastNonEmptyLine(execOut.stdout) ?? "") : undefined;

    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "java",
      status,
      command,
      args,
      entryPath,
      exitCode: execOut.code,
      ...(answer !== undefined ? { answer } : {}),
      stdout: execOut.stdout,
      stderr: execOut.aborted
        ? "Execution stopped by user."
        : execOut.timedOut
          ? cleanStderr || `Execution timed out after ${timeoutMs / 1000}s.`
          : cleanStderr ||
            (status === "runtime-error"
              ? `Java exited with code ${execOut.code}.`
              : ""),
      compileMs: compileOut.elapsedMs,
      runMs: execOut.elapsedMs,
      stdoutTruncated: execOut.stdoutTruncated,
      stderrTruncated: execOut.stderrTruncated,
      ranAt: Date.now(),
    };
  } finally {
    try {
      rmSync(buildDir, { recursive: true, force: true });
    } catch {
      /* Ignore temp cleanup failures. */
    }
  }
}

async function runCppTerminal(
  req: AocTerminalRunRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult> {
  const cppTool = findCppToolchain();
  const entryPath = normalizeProjectPath(req.entryPath);
  const args = req.args ?? [];
  const baseBin = path.basename(entryPath, path.extname(entryPath)) || "main";
  const command = `./${baseBin}${args.length > 0 ? " " + args.join(" ") : ""}`;

  if (!cppTool.available) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "cpp",
      status: "compile-error",
      command,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: cppTool.detail,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }

  const projectDir = path.resolve(req.projectDir);
  const entryAbs = path.resolve(projectDir, entryPath);
  if (!existsSync(entryAbs) || !lstatSync(entryAbs).isFile()) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "cpp",
      status: "compile-error",
      command,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: `Entry file "${entryPath}" was not found in the workspace.`,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }

  const lowerEntry = entryPath.toLowerCase();
  if (
    !lowerEntry.endsWith(".cpp") &&
    !lowerEntry.endsWith(".cc") &&
    !lowerEntry.endsWith(".cxx")
  ) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "cpp",
      status: "compile-error",
      command,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: `Entry file "${entryPath}" must be a .cpp, .cc, or .cxx source file.`,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }

  const allFiles = listProjectRelativeFiles(projectDir);
  const cppFileMap: Record<string, string> = {};
  for (const rel of allFiles) {
    const l = rel.toLowerCase();
    if (l.endsWith(".cpp") || l.endsWith(".cc") || l.endsWith(".cxx")) {
      cppFileMap[rel] = readFileSync(path.join(projectDir, rel), "utf8");
    }
  }
  const cppSources = selectCppCompileSources(entryPath, cppFileMap);

  const buildDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-build-"));
  const binaryPath = path.join(buildDir, baseBin);
  const timeoutMs = clampTimeout(req.timeoutMs);
  const optFlag = req.optimization === "O0" ? "-O0" : "-O2";
  const runEnv: Record<string, string> = {
    AOC_PART: String(req.part),
    AOC_DAY: String(req.day),
  };

  try {
    req.onEvent?.({ type: "status", phase: "compiling", command });
    const includeArgs = [
      "-I",
      projectDir,
      ...(existsSync(path.join(projectDir, "src"))
        ? ["-I", path.join(projectDir, "src")]
        : []),
    ];
    const compileArgs = [
      "-std=c++23",
      optFlag,
      "-Wall",
      "-Wextra",
      "-Wno-unused-parameter",
      ...includeArgs,
      ...cppSources,
      "-o",
      binaryPath,
    ];

    const compileOut = await runProcess(cppTool.cxxBin, compileArgs, {
      cwd: projectDir,
      timeoutMs: COMPILE_TIMEOUT_MS,
      runEntry,
      signal: req.signal,
    });

    if (compileOut.aborted) {
      return {
        id: crypto.randomUUID(),
        targetKind: "terminal",
        targetLabel: entryPath,
        part: req.part,
        language: "cpp",
        status: "compile-error",
        command,
        args,
        entryPath,
        exitCode: compileOut.code,
        stdout: "",
        stderr: "",
        compileError: "Compilation stopped by user.",
        compileMs: compileOut.elapsedMs,
        ranAt: Date.now(),
      };
    }

    if (compileOut.timedOut || compileOut.code !== 0) {
      const msg = compileOut.timedOut
        ? "C++ compiler timed out."
        : stripTempDir(
            (
              compileOut.stderr ||
              compileOut.stdout ||
              "Compilation failed."
            ).trim(),
            projectDir,
          );
      return {
        id: crypto.randomUUID(),
        targetKind: "terminal",
        targetLabel: entryPath,
        part: req.part,
        language: "cpp",
        status: "compile-error",
        command,
        args,
        entryPath,
        exitCode: compileOut.code,
        stdout: "",
        stderr: "",
        compileError: msg,
        compileMs: compileOut.elapsedMs,
        ranAt: Date.now(),
      };
    }

    req.onEvent?.({
      type: "status",
      phase: "running",
      command,
      compileMs: compileOut.elapsedMs,
    });

    const stdinFile = resolveTerminalStdinFile(projectDir, args);
    const execOut = await runProcess(binaryPath, args, {
      cwd: projectDir,
      env: runEnv,
      stdinFilePath: stdinFile,
      timeoutMs,
      runEntry,
      signal: req.signal,
      onStdout: (chunk) => req.onEvent?.({ type: "stdout", chunk }),
      onStderr: (chunk) => req.onEvent?.({ type: "stderr", chunk }),
    });

    const cleanStderr = stripTempDir(execOut.stderr, buildDir).trim();
    const sigMsg = execOut.signal ? `Terminated by ${execOut.signal}` : "";
    const status = execOut.timedOut
      ? "timeout"
      : execOut.aborted || execOut.code !== 0
        ? "runtime-error"
        : "ok";
    const answer =
      status === "ok" ? (lastNonEmptyLine(execOut.stdout) ?? "") : undefined;

    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "cpp",
      status,
      command,
      args,
      entryPath,
      exitCode: execOut.code,
      ...(answer !== undefined ? { answer } : {}),
      stdout: execOut.stdout,
      stderr: execOut.aborted
        ? "Execution stopped by user."
        : execOut.timedOut
          ? cleanStderr || `Execution timed out after ${timeoutMs / 1000}s.`
          : cleanStderr ||
            sigMsg ||
            (status === "runtime-error"
              ? `Executable exited with code ${execOut.code}.`
              : ""),
      compileMs: compileOut.elapsedMs,
      runMs: execOut.elapsedMs,
      stdoutTruncated: execOut.stdoutTruncated,
      stderrTruncated: execOut.stderrTruncated,
      ranAt: Date.now(),
    };
  } finally {
    try {
      rmSync(buildDir, { recursive: true, force: true });
    } catch {
      /* Ignore temp cleanup failures. */
    }
  }
}

function buildLocalTerminalCommand(
  language: LanguageId,
  entryPath: string,
): { available: boolean; bin: string; baseArgs: string[]; label: string; missingDetail: string } {
  if (language === "python") {
    const tool = findPythonToolchain();
    return {
      available: tool.available,
      bin: tool.bin,
      baseArgs: [entryPath],
      label: `python3 ${entryPath}`,
      missingDetail: tool.detail,
    };
  }
  if (language === "javascript") {
    const tool = findNodeToolchain();
    return {
      available: tool.available,
      bin: tool.bin,
      baseArgs: [entryPath],
      label: `node ${entryPath}`,
      missingDetail: tool.detail,
    };
  }
  const tool = findTsxToolchain();
  const isNodeStrip = path.basename(tool.bin).startsWith("node");
  return {
    available: tool.available,
    bin: tool.bin,
    baseArgs: isNodeStrip ? ["--experimental-strip-types", entryPath] : [entryPath],
    label: `${isNodeStrip ? "node --experimental-strip-types" : "tsx"} ${entryPath}`,
    missingDetail: tool.detail,
  };
}

function materializeRequestWorkspace(
  req: Pick<AocRunBatchRequest, "language" | "day" | "source" | "files" | "entryPath">,
  tempDir: string,
): string {
  const defaultPath = defaultEntryPath(req.language, req.day ?? 1);
  const entryPath = normalizeProjectPath(req.entryPath || defaultPath);
  const rawFiles: Record<string, string> =
    req.files && Object.keys(req.files).length > 0
      ? { ...req.files }
      : { [entryPath]: req.source ?? "" };
  if (!(entryPath in rawFiles) && req.source !== undefined) {
    rawFiles[entryPath] = req.source;
  }
  materializeFiles(tempDir, rawFiles);
  return entryPath;
}

async function runScriptTerminal(
  req: AocTerminalRunRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult> {
  const entryPath = normalizeProjectPath(req.entryPath);
  const args = req.args ?? [];
  const cmdSpec = buildLocalTerminalCommand(req.language, entryPath);
  if (!cmdSpec.available) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: req.language,
      status: "compile-error",
      command: cmdSpec.label,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: cmdSpec.missingDetail,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }
  const projectDir = path.resolve(/* turbopackIgnore: true */ req.projectDir);
  if (!existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ projectDir, entryPath))) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: req.language,
      status: "compile-error",
      command: cmdSpec.label,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: `Entry file "${entryPath}" was not found in the workspace.`,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }

  req.onEvent?.({ type: "status", phase: "running", command: cmdSpec.label });
  const timeoutMs = clampTimeout(req.timeoutMs);
  const stdinFile = resolveTerminalStdinFile(projectDir, args);
  const execOut = await runProcess(cmdSpec.bin, [...cmdSpec.baseArgs, ...args], {
    cwd: projectDir,
    env: {
      AOC_PART: String(req.part),
      AOC_DAY: String(req.day),
    },
    stdinFilePath: stdinFile,
    timeoutMs,
    runEntry,
    signal: req.signal,
    onStdout: (chunk) => req.onEvent?.({ type: "stdout", chunk }),
    onStderr: (chunk) => req.onEvent?.({ type: "stderr", chunk }),
  });
  const status = execOut.timedOut
    ? "timeout"
    : execOut.aborted || execOut.code !== 0
      ? "runtime-error"
      : "ok";
  return {
    id: crypto.randomUUID(),
    targetKind: "terminal",
    targetLabel: entryPath,
    part: req.part,
    language: req.language,
    status,
    command: cmdSpec.label,
    args,
    entryPath,
    exitCode: execOut.code,
    ...(status === "ok" ? { answer: lastNonEmptyLine(execOut.stdout) ?? "" } : {}),
    stdout: execOut.stdout,
    stderr: execOut.aborted
      ? "Execution stopped by user."
      : execOut.timedOut
        ? execOut.stderr.trim() || `Execution timed out after ${timeoutMs / 1000}s.`
        : execOut.stderr.trim(),
    runMs: execOut.elapsedMs,
    stdoutTruncated: execOut.stdoutTruncated,
    stderrTruncated: execOut.stderrTruncated,
    ranAt: Date.now(),
  };
}

async function runScriptBatch(
  req: AocRunBatchRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult[]> {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-script-"));
  const entryPath = materializeRequestWorkspace(req, tempDir);
  const cmdSpec = buildLocalTerminalCommand(req.language, entryPath);
  if (!cmdSpec.available) {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {}
    return req.targets.map((t) =>
      makeCompileErrorResult(t, req.part, req.language, cmdSpec.missingDetail, 0),
    );
  }
  const timeoutMs = clampTimeout(req.timeoutMs);
  try {
    const results: AocRunResult[] = [];
    for (const target of req.targets) {
      if (runEntry.aborted || req.signal?.aborted) break;
      const execOut = await runProcess(cmdSpec.bin, cmdSpec.baseArgs, {
        cwd: tempDir,
        env: {
          AOC_PART: String(req.part),
          ...(req.day ? { AOC_DAY: String(req.day) } : {}),
        },
        stdinText: target.input,
        timeoutMs,
        runEntry,
        signal: req.signal,
      });
      const cleanStderr = stripTempDir(execOut.stderr, tempDir).trim();
      const status = execOut.timedOut
        ? "timeout"
        : execOut.aborted || execOut.code !== 0
          ? "runtime-error"
          : "ok";
      const answer = status === "ok" ? (lastNonEmptyLine(execOut.stdout) ?? "") : undefined;
      const expected = target.expected?.trim();
      const matched =
        status === "ok" && expected && expected.length > 0
          ? answer === expected
          : undefined;
      results.push({
        id: crypto.randomUUID(),
        targetKind: target.kind,
        targetId: target.id,
        targetLabel: target.label,
        part: req.part,
        language: req.language,
        status,
        ...(answer !== undefined ? { answer } : {}),
        ...(expected ? { expected, matched } : {}),
        stdout: execOut.stdout,
        stderr: execOut.aborted
          ? "Run stopped by user."
          : execOut.timedOut
            ? cleanStderr || `Execution timed out after ${timeoutMs / 1000}s.`
            : cleanStderr ||
              (status === "runtime-error" ? `Exited with code ${execOut.code}.` : ""),
        runMs: execOut.elapsedMs,
        stdoutTruncated: execOut.stdoutTruncated,
        stderrTruncated: execOut.stderrTruncated,
        ranAt: Date.now(),
      });
    }
    return results;
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

async function compileRustBinary(
  cwd: string,
  entryPath: string,
  opt: "O0" | "O2" | undefined,
  runEntry: ActiveRunController,
  signal?: AbortSignal,
): Promise<{
  ok: true;
  binaryPath: string;
  buildDir: string;
  compileMs: number;
} | {
  ok: false;
  error: string;
  code: number | null;
  compileMs: number;
  buildDir: string;
}> {
  const rustTool = findRustToolchain();
  const buildDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-rust-"));
  if (!rustTool.available) {
    return {
      ok: false,
      error: rustTool.detail,
      code: null,
      compileMs: 0,
      buildDir,
    };
  }
  const binaryPath = path.join(buildDir, process.platform === "win32" ? "solution.exe" : "solution");
  const optFlag = opt === "O0" ? ["-C", "opt-level=0"] : ["-O"];
  const compileOut = await runProcess(
    rustTool.bin,
    ["--edition", "2024", ...optFlag, entryPath, "-o", binaryPath],
    {
      cwd,
      timeoutMs: COMPILE_TIMEOUT_MS,
      runEntry,
      signal,
    },
  );
  if (compileOut.aborted) {
    return {
      ok: false,
      error: "Compilation stopped by user.",
      code: compileOut.code,
      compileMs: compileOut.elapsedMs,
      buildDir,
    };
  }
  if (compileOut.timedOut || compileOut.code !== 0) {
    return {
      ok: false,
      error: compileOut.timedOut
        ? "Rust compiler timed out."
        : stripTempDir((compileOut.stderr || compileOut.stdout || "Compilation failed.").trim(), cwd),
      code: compileOut.code,
      compileMs: compileOut.elapsedMs,
      buildDir,
    };
  }
  return { ok: true, binaryPath, buildDir, compileMs: compileOut.elapsedMs };
}

async function runRustTerminal(
  req: AocTerminalRunRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult> {
  const entryPath = normalizeProjectPath(req.entryPath);
  const args = req.args ?? [];
  const command = `rustc ${entryPath} && ./solution`;
  const projectDir = path.resolve(/* turbopackIgnore: true */ req.projectDir);
  if (!existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ projectDir, entryPath))) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "rust",
      status: "compile-error",
      command,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: `Entry file "${entryPath}" was not found in the workspace.`,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }
  req.onEvent?.({ type: "status", phase: "compiling", command });
  const compiled = await compileRustBinary(projectDir, entryPath, req.optimization, runEntry, req.signal);
  try {
    if (!compiled.ok) {
      return {
        id: crypto.randomUUID(),
        targetKind: "terminal",
        targetLabel: entryPath,
        part: req.part,
        language: "rust",
        status: "compile-error",
        command,
        args,
        entryPath,
        exitCode: compiled.code,
        stdout: "",
        stderr: "",
        compileError: compiled.error,
        compileMs: compiled.compileMs,
        ranAt: Date.now(),
      };
    }
    req.onEvent?.({
      type: "status",
      phase: "running",
      command,
      compileMs: compiled.compileMs,
    });
    const timeoutMs = clampTimeout(req.timeoutMs);
    const stdinFile = resolveTerminalStdinFile(projectDir, args);
    const execOut = await runProcess(compiled.binaryPath, args, {
      cwd: projectDir,
      env: { AOC_PART: String(req.part), AOC_DAY: String(req.day) },
      stdinFilePath: stdinFile,
      timeoutMs,
      runEntry,
      signal: req.signal,
      onStdout: (chunk) => req.onEvent?.({ type: "stdout", chunk }),
      onStderr: (chunk) => req.onEvent?.({ type: "stderr", chunk }),
    });
    const status = execOut.timedOut
      ? "timeout"
      : execOut.aborted || execOut.code !== 0
        ? "runtime-error"
        : "ok";
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "rust",
      status,
      command,
      args,
      entryPath,
      exitCode: execOut.code,
      ...(status === "ok" ? { answer: lastNonEmptyLine(execOut.stdout) ?? "" } : {}),
      stdout: execOut.stdout,
      stderr: execOut.aborted
        ? "Execution stopped by user."
        : execOut.timedOut
          ? execOut.stderr.trim() || `Execution timed out after ${timeoutMs / 1000}s.`
          : execOut.stderr.trim(),
      compileMs: compiled.compileMs,
      runMs: execOut.elapsedMs,
      stdoutTruncated: execOut.stdoutTruncated,
      stderrTruncated: execOut.stderrTruncated,
      ranAt: Date.now(),
    };
  } finally {
    try {
      rmSync(compiled.buildDir, { recursive: true, force: true });
    } catch {}
  }
}

async function runRustBatch(
  req: AocRunBatchRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult[]> {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-rust-src-"));
  const entryPath = materializeRequestWorkspace(req, tempDir);
  const compiled = await compileRustBinary(tempDir, entryPath, req.optimization, runEntry, req.signal);
  const timeoutMs = clampTimeout(req.timeoutMs);
  try {
    if (!compiled.ok) {
      return req.targets.map((t) =>
        makeCompileErrorResult(t, req.part, "rust", compiled.error, compiled.compileMs),
      );
    }
    const results: AocRunResult[] = [];
    for (const target of req.targets) {
      if (runEntry.aborted || req.signal?.aborted) break;
      const execOut = await runProcess(compiled.binaryPath, [], {
        cwd: tempDir,
        env: {
          AOC_PART: String(req.part),
          ...(req.day ? { AOC_DAY: String(req.day) } : {}),
        },
        stdinText: target.input,
        timeoutMs,
        runEntry,
        signal: req.signal,
      });
      const status = execOut.timedOut
        ? "timeout"
        : execOut.aborted || execOut.code !== 0
          ? "runtime-error"
          : "ok";
      const answer = status === "ok" ? (lastNonEmptyLine(execOut.stdout) ?? "") : undefined;
      const expected = target.expected?.trim();
      const matched =
        status === "ok" && expected && expected.length > 0 ? answer === expected : undefined;
      results.push({
        id: crypto.randomUUID(),
        targetKind: target.kind,
        targetId: target.id,
        targetLabel: target.label,
        part: req.part,
        language: "rust",
        status,
        ...(answer !== undefined ? { answer } : {}),
        ...(expected ? { expected, matched } : {}),
        stdout: execOut.stdout,
        stderr: execOut.aborted
          ? "Run stopped by user."
          : execOut.timedOut
            ? execOut.stderr.trim() || `Execution timed out after ${timeoutMs / 1000}s.`
            : execOut.stderr.trim(),
        compileMs: compiled.compileMs,
        runMs: execOut.elapsedMs,
        stdoutTruncated: execOut.stdoutTruncated,
        stderrTruncated: execOut.stderrTruncated,
        ranAt: Date.now(),
      });
    }
    return results;
  } finally {
    try {
      rmSync(compiled.buildDir, { recursive: true, force: true });
    } catch {}
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

function collectCSharpCompileFiles(cwd: string, absEntry: string): string[] {
  const results = new Set<string>([absEntry]);
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(/* turbopackIgnore: true */ dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "bin" || entry.name === "obj" || entry.name.startsWith(".")) {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".cs")) {
        if (path.resolve(full) === absEntry) continue;
        try {
          const text = readFileSync(/* turbopackIgnore: true */ full, "utf8");
          const clean = stripCommentsAndStringsForCSharpScan(text);
          // Skip extra runnable files that declare Main or top-level executable statements.
          if (/\bstatic\b[\s\S]*\bMain\s*\(/.test(clean) || /^Part\d*\.cs$/i.test(entry.name) || entry.name.toLowerCase() === "program.cs") {
            continue;
          }
          results.add(path.resolve(full));
        } catch {
          /* skip unreadable file */
        }
      }
    }
  };
  walk(cwd);
  return [...results];
}

function stripCommentsAndStringsForCSharpScan(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

async function compileCSharpAssembly(
  cwd: string,
  entryPath: string,
  opt: "O0" | "O2" | undefined,
  runEntry: ActiveRunController,
  signal?: AbortSignal,
): Promise<
  | { ok: true; dllPath: string; buildDir: string; dotnetBin: string; compileMs: number }
  | { ok: false; error: string; code: number | null; compileMs: number; buildDir: string }
> {
  const dotnetTool = findDotNetToolchain();
  const buildDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-csharp-"));
  if (!dotnetTool.available) {
    return { ok: false, error: dotnetTool.detail, code: null, compileMs: 0, buildDir };
  }
  const absEntry = path.resolve(cwd, entryPath);
  const csFiles = collectCSharpCompileFiles(cwd, absEntry);
  const compileItems = csFiles
    .map((f) => `    <Compile Include="${f.replace(/"/g, "&quot;")}" />`)
    .join("\n");
  const csprojPath = path.join(buildDir, "Cue2CodeRun.csproj");
  const csproj = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <LangVersion>14</LangVersion>
    <Nullable>annotations</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>
  </PropertyGroup>
  <ItemGroup>
${compileItems}
  </ItemGroup>
</Project>`;
  writeFileSync(csprojPath, csproj, "utf8");
  const cfg = opt === "O0" ? "Debug" : "Release";
  const outDir = path.join(buildDir, "out");
  const compileOut = await runProcess(
    dotnetTool.bin,
    ["build", csprojPath, "-c", cfg, "-o", outDir, "--nologo"],
    { cwd: buildDir, timeoutMs: COMPILE_TIMEOUT_MS, runEntry, signal },
  );
  if (compileOut.aborted) {
    return {
      ok: false,
      error: "Compilation stopped by user.",
      code: compileOut.code,
      compileMs: compileOut.elapsedMs,
      buildDir,
    };
  }
  if (compileOut.timedOut || compileOut.code !== 0) {
    return {
      ok: false,
      error: compileOut.timedOut
        ? ".NET compiler timed out."
        : stripTempDir((compileOut.stderr || compileOut.stdout || "Compilation failed.").trim(), cwd),
      code: compileOut.code,
      compileMs: compileOut.elapsedMs,
      buildDir,
    };
  }
  return {
    ok: true,
    dllPath: path.join(outDir, "Cue2CodeRun.dll"),
    buildDir,
    dotnetBin: dotnetTool.bin,
    compileMs: compileOut.elapsedMs,
  };
}

async function runCSharpTerminal(
  req: AocTerminalRunRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult> {
  const entryPath = normalizeProjectPath(req.entryPath);
  const args = req.args ?? [];
  const command = `dotnet run ${entryPath}`;
  const projectDir = path.resolve(/* turbopackIgnore: true */ req.projectDir);
  if (!existsSync(/* turbopackIgnore: true */ path.join(/* turbopackIgnore: true */ projectDir, entryPath))) {
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "csharp",
      status: "compile-error",
      command,
      args,
      entryPath,
      stdout: "",
      stderr: "",
      compileError: `Entry file "${entryPath}" was not found in the workspace.`,
      compileMs: 0,
      ranAt: Date.now(),
    };
  }
  req.onEvent?.({ type: "status", phase: "compiling", command });
  const compiled = await compileCSharpAssembly(projectDir, entryPath, req.optimization, runEntry, req.signal);
  try {
    if (!compiled.ok) {
      return {
        id: crypto.randomUUID(),
        targetKind: "terminal",
        targetLabel: entryPath,
        part: req.part,
        language: "csharp",
        status: "compile-error",
        command,
        args,
        entryPath,
        exitCode: compiled.code,
        stdout: "",
        stderr: "",
        compileError: compiled.error,
        compileMs: compiled.compileMs,
        ranAt: Date.now(),
      };
    }
    req.onEvent?.({
      type: "status",
      phase: "running",
      command,
      compileMs: compiled.compileMs,
    });
    const timeoutMs = clampTimeout(req.timeoutMs);
    const stdinFile = resolveTerminalStdinFile(projectDir, args);
    const execOut = await runProcess(compiled.dotnetBin, [compiled.dllPath, ...args], {
      cwd: projectDir,
      env: { AOC_PART: String(req.part), AOC_DAY: String(req.day) },
      stdinFilePath: stdinFile,
      timeoutMs,
      runEntry,
      signal: req.signal,
      onStdout: (chunk) => req.onEvent?.({ type: "stdout", chunk }),
      onStderr: (chunk) => req.onEvent?.({ type: "stderr", chunk }),
    });
    const status = execOut.timedOut
      ? "timeout"
      : execOut.aborted || execOut.code !== 0
        ? "runtime-error"
        : "ok";
    return {
      id: crypto.randomUUID(),
      targetKind: "terminal",
      targetLabel: entryPath,
      part: req.part,
      language: "csharp",
      status,
      command,
      args,
      entryPath,
      exitCode: execOut.code,
      ...(status === "ok" ? { answer: lastNonEmptyLine(execOut.stdout) ?? "" } : {}),
      stdout: execOut.stdout,
      stderr: execOut.aborted
        ? "Execution stopped by user."
        : execOut.timedOut
          ? execOut.stderr.trim() || `Execution timed out after ${timeoutMs / 1000}s.`
          : execOut.stderr.trim(),
      compileMs: compiled.compileMs,
      runMs: execOut.elapsedMs,
      stdoutTruncated: execOut.stdoutTruncated,
      stderrTruncated: execOut.stderrTruncated,
      ranAt: Date.now(),
    };
  } finally {
    try {
      rmSync(compiled.buildDir, { recursive: true, force: true });
    } catch {}
  }
}

async function runCSharpBatch(
  req: AocRunBatchRequest,
  runEntry: ActiveRunController,
): Promise<AocRunResult[]> {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-csharp-src-"));
  const entryPath = materializeRequestWorkspace(req, tempDir);
  const compiled = await compileCSharpAssembly(tempDir, entryPath, req.optimization, runEntry, req.signal);
  const timeoutMs = clampTimeout(req.timeoutMs);
  try {
    if (!compiled.ok) {
      return req.targets.map((t) =>
        makeCompileErrorResult(t, req.part, "csharp", compiled.error, compiled.compileMs),
      );
    }
    const results: AocRunResult[] = [];
    for (const target of req.targets) {
      if (runEntry.aborted || req.signal?.aborted) break;
      const execOut = await runProcess(compiled.dotnetBin, [compiled.dllPath], {
        cwd: tempDir,
        env: {
          AOC_PART: String(req.part),
          ...(req.day ? { AOC_DAY: String(req.day) } : {}),
        },
        stdinText: target.input,
        timeoutMs,
        runEntry,
        signal: req.signal,
      });
      const status = execOut.timedOut
        ? "timeout"
        : execOut.aborted || execOut.code !== 0
          ? "runtime-error"
          : "ok";
      const answer = status === "ok" ? (lastNonEmptyLine(execOut.stdout) ?? "") : undefined;
      const expected = target.expected?.trim();
      const matched =
        status === "ok" && expected && expected.length > 0 ? answer === expected : undefined;
      results.push({
        id: crypto.randomUUID(),
        targetKind: target.kind,
        targetId: target.id,
        targetLabel: target.label,
        part: req.part,
        language: "csharp",
        status,
        ...(answer !== undefined ? { answer } : {}),
        ...(expected ? { expected, matched } : {}),
        stdout: execOut.stdout,
        stderr: execOut.aborted
          ? "Run stopped by user."
          : execOut.timedOut
            ? execOut.stderr.trim() || `Execution timed out after ${timeoutMs / 1000}s.`
            : execOut.stderr.trim(),
        compileMs: compiled.compileMs,
        runMs: execOut.elapsedMs,
        stdoutTruncated: execOut.stdoutTruncated,
        stderrTruncated: execOut.stderrTruncated,
        ranAt: Date.now(),
      });
    }
    return results;
  } finally {
    try {
      rmSync(compiled.buildDir, { recursive: true, force: true });
    } catch {}
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {}
  }
}

export async function runAocTerminal(
  req: AocTerminalRunRequest,
): Promise<AocRunResult> {
  const entry: ActiveRunController = {
    aborted: false,
    kill: () => {},
  };
  activeRuns.set(req.runId, entry);
  try {
    if (req.language === "cpp") return await runCppTerminal(req, entry);
    if (req.language === "java") return await runJavaTerminal(req, entry);
    if (req.language === "rust") return await runRustTerminal(req, entry);
    if (req.language === "csharp") return await runCSharpTerminal(req, entry);
    return await runScriptTerminal(req, entry);
  } finally {
    if (activeRuns.get(req.runId) === entry) {
      activeRuns.delete(req.runId);
    }
  }
}

export async function runAocBatch(
  req: AocRunBatchRequest,
): Promise<AocRunResult[]> {
  if (!req.targets.length) {
    throw new Error("Select at least one example or puzzle input to run.");
  }
  const entry: ActiveRunController = {
    aborted: false,
    kill: () => {},
  };
  activeRuns.set(req.runId, entry);
  try {
    if (req.language === "cpp") return await runCppBatch(req, entry);
    if (req.language === "java") return await runJavaBatch(req, entry);
    if (req.language === "rust") return await runRustBatch(req, entry);
    if (req.language === "csharp") return await runCSharpBatch(req, entry);
    return await runScriptBatch(req, entry);
  } finally {
    if (activeRuns.get(req.runId) === entry) {
      activeRuns.delete(req.runId);
    }
  }
}
