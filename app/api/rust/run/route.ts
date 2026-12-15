import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { normalizeProjectPath } from "@/lib/aoc-project";
import { findRustToolchain } from "@/lib/aoc-runner";
import { failure, json, localRequest } from "@/lib/http";
import { assertCapability } from "@/lib/platform/capabilities";

export const runtime = "nodejs";

const bodySchema = z.object({
  code: z.string().max(200_000),
  entryPath: z.string().max(180).optional(),
  files: z.record(z.string(), z.string().max(500_000)).optional(),
  stdin: z.string().max(2_000_000).optional(),
  args: z.array(z.string().max(200)).max(32).optional(),
  timeoutMs: z.number().int().min(1000).max(300_000).optional(),
});

function runChildProcess(
  command: string,
  args: string[],
  opts: { cwd: string; stdin?: string; timeoutMs: number },
): Promise<{
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  elapsedMs: number;
}> {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    const proc = spawn(/* turbopackIgnore: true */ command, args, {
      cwd: opts.cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill("SIGKILL");
      } catch {}
    }, opts.timeoutMs);

    proc.stdout?.on("data", (chunk) => {
      if (stdout.length < 256 * 1024) stdout += chunk.toString("utf8");
    });
    proc.stderr?.on("data", (chunk) => {
      if (stderr.length < 256 * 1024) stderr += chunk.toString("utf8");
    });
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout,
        stderr,
        timedOut,
        elapsedMs: Math.round(performance.now() - t0),
      });
    });

    if (opts.stdin) {
      proc.stdin?.write(opts.stdin);
    }
    proc.stdin?.end();
  });
}

export async function GET(req: Request) {
  try {
    await localRequest(req);
    assertCapability("localRunners", "Local Rust runner is disabled in this runtime.");
    return json({ toolchain: findRustToolchain() });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  let tempDir = "";
  try {
    await localRequest(req);
    assertCapability("localRunners", "Local Rust runner is disabled in this runtime.");
    const body = bodySchema.parse(await req.json());
    const rustTool = findRustToolchain();
    if (!rustTool.available) {
      return json({
        ok: false,
        status: "compile-error",
        exitCode: 1,
        stdout: "",
        stderr: "",
        compileError: rustTool.detail,
        compileMs: 0,
        runMs: 0,
        engine: "local rustc (unavailable)",
      });
    }

    tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-ide-rust-"));
    const entryPath = normalizeProjectPath(body.entryPath || "main.rs") || "main.rs";
    const files = { ...(body.files ?? {}) };
    files[entryPath] = body.code;

    for (const [rawPath, content] of Object.entries(files)) {
      const clean = normalizeProjectPath(rawPath);
      if (!clean) continue;
      const target = path.resolve(tempDir, clean);
      if (!target.startsWith(tempDir + path.sep)) continue;
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, String(content ?? ""), "utf8");
    }

    const binPath = path.join(
      tempDir,
      process.platform === "win32" ? "solution.exe" : "solution",
    );
    const compile = await runChildProcess(
      rustTool.bin,
      ["--edition", "2024", "-O", entryPath, "-o", binPath],
      { cwd: tempDir, timeoutMs: 30_000 },
    );

    if (compile.timedOut || compile.code !== 0) {
      const msg = compile.timedOut
        ? "Local rustc compiler timed out."
        : (compile.stderr || compile.stdout || "Local rustc compilation failed.")
            .replaceAll(`${tempDir}${path.sep}`, "")
            .trim();
      return json({
        ok: false,
        status: compile.timedOut ? "timeout" : "compile-error",
        exitCode: compile.code ?? 1,
        stdout: "",
        stderr: "",
        compileError: msg,
        compileMs: compile.elapsedMs,
        runMs: 0,
        engine: "local rustc",
      });
    }

    const run = await runChildProcess(binPath, body.args ?? [], {
      cwd: tempDir,
      stdin: body.stdin ?? "",
      timeoutMs: body.timeoutMs ?? 15_000,
    });
    const ok = !run.timedOut && run.code === 0;
    return json({
      ok,
      status: run.timedOut ? "timeout" : ok ? "ok" : "runtime-error",
      exitCode: run.code ?? (run.timedOut ? null : 1),
      stdout: run.stdout,
      stderr: run.timedOut
        ? `Timed out after ${body.timeoutMs ?? 15_000}ms in local rustc.`
        : run.stderr.replaceAll(`${tempDir}${path.sep}`, ""),
      compileMs: compile.elapsedMs,
      runMs: run.elapsedMs,
      engine: "local rustc",
    });
  } catch (e) {
    return failure(e);
  } finally {
    if (tempDir) {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {}
    }
  }
}
