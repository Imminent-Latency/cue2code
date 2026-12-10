import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z, type ZodType } from "zod";
import { c2cEnv } from "./env.mjs";
import { AgentInterruptedError, throwIfAborted } from "./agent-abort";
import { ensureAgySandboxAgent, extractStructuredJson } from "./acp-runtime";
import { redact } from "./agent-traces";
import { judgeOutputSchema, type JudgeScore } from "./coaching-eval";
import { sanitizeJsonSchemaForOpenAi } from "./openai-compat-runtime";

export const DEFAULT_AGY_JUDGE_MODEL = "gemini-4-neon-low";
export const DEFAULT_AGY_SIMULATOR_MODEL = "gemini-4-neon-low";

export type ParsedAgyJudgeSpec = {
  model: string;
  effort?: string;
  canonical: string;
};

export type AgyJudgeUsage = {
  inputTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  cacheReadTokens: number;
  totalTokens: number;
};

export function isAgyJudgeSpec(spec?: string): boolean {
  const trimmed = spec?.trim().toLowerCase() ?? "";
  return trimmed === "agy" || trimmed.startsWith("agy/");
}

export function parseAgyJudgeSpec(spec: string): ParsedAgyJudgeSpec {
  const trimmed = spec.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "agy") {
    return {
      model: DEFAULT_AGY_JUDGE_MODEL,
      canonical: `agy/${DEFAULT_AGY_JUDGE_MODEL}`,
    };
  }
  if (!lower.startsWith("agy/")) {
    throw new Error(`Not an agy judge spec: ${spec}`);
  }
  const rest = trimmed.slice(4).trim();
  if (!rest) {
    return {
      model: DEFAULT_AGY_JUDGE_MODEL,
      canonical: `agy/${DEFAULT_AGY_JUDGE_MODEL}`,
    };
  }
  const match = /^(.+)@(low|medium|high|xhigh|max)$/i.exec(rest);
  if (match) {
    const model = match[1].trim();
    const effort = match[2].toLowerCase();
    return {
      model,
      effort,
      canonical: `agy/${model}@${effort}`,
    };
  }
  return {
    model: rest,
    canonical: `agy/${rest}`,
  };
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.max(0, Math.round(v))
    : 0;
}

function parseJsonEnvelope(stdout: string): any {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error("agy returned empty stdout");
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return extractStructuredJson(trimmed);
  }
}

export async function runAgyStructuredPrompt<T>(options: {
  spec: string;
  policy: string;
  payload: unknown;
  zodSchema: ZodType<T>;
  schema?: unknown;
  label?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  agyBin?: string;
}): Promise<{
  value: T;
  model: string;
  durationMs: number;
  usage: AgyJudgeUsage;
}> {
  throwIfAborted(options.signal);
  const parsed = parseAgyJudgeSpec(options.spec);
  const timeoutMs = options.timeoutMs ?? 90_000;
  const bin = options.agyBin ?? c2cEnv("AGY_BIN") ?? "agy";
  const label = options.label ?? "agy judge";
  const cleanSchema = sanitizeJsonSchemaForOpenAi(
    options.schema ?? z.toJSONSchema(options.zodSchema),
  );

  const basePrompt = `${options.policy}

INPUT PAYLOAD (JSON):
${JSON.stringify(options.payload, null, 2)}

OUTPUT JSON SCHEMA:
${JSON.stringify(cleanSchema)}

CRITICAL: Do not call any tools or read any files. Return ONLY a single raw JSON object (no markdown fences, no prose) matching the OUTPUT JSON SCHEMA above.`;

  const isolatedCwd = mkdtempSync(path.join(tmpdir(), "c2c-agy-judge-"));
  ensureAgySandboxAgent(isolatedCwd);
  const startedAt = Date.now();
  let repairNote = "";
  const totalUsage: AgyJudgeUsage = {
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
  };

  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      throwIfAborted(options.signal);
      const attemptPrompt = repairNote
        ? `${basePrompt}\n\n${repairNote}`
        : basePrompt;
      const args = [
        "--model",
        parsed.model,
        ...(parsed.effort ? ["--effort", parsed.effort] : []),
        "--agent",
        "cue2code-sandbox",
        "--sandbox",
        "--output-format",
        "json",
        "--disable-slash-commands",
        "--print-timeout",
        `${Math.max(15, Math.ceil(timeoutMs / 1000))}s`,
        `-p=${attemptPrompt}`,
      ];

      const { stdout, stderr, exitCode } = await new Promise<{
        stdout: string;
        stderr: string;
        exitCode: number | null;
      }>((resolve, reject) => {
        const child = spawn(bin, args, {
          cwd: isolatedCwd,
          stdio: ["ignore", "pipe", "pipe"],
        });

        let stdoutBuf = "";
        let stderrBuf = "";
        let settled = false;
        let abortedByCaller = false;
        let timedOut = false;
        let killTimer: ReturnType<typeof setTimeout> | undefined;

        const terminateChild = () => {
          try {
            child.kill("SIGTERM");
          } catch {}
          killTimer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {}
          }, 2000);
          killTimer.unref?.();
        };

        const cleanup = () => {
          clearTimeout(hardTimer);
          if (options.signal) {
            options.signal.removeEventListener("abort", onAbort);
          }
        };

        const onAbort = () => {
          abortedByCaller = true;
          terminateChild();
        };

        if (options.signal) {
          if (options.signal.aborted) {
            terminateChild();
            reject(new AgentInterruptedError("Stopped by user.", true));
            return;
          }
          options.signal.addEventListener("abort", onAbort, { once: true });
        }

        const hardTimer = setTimeout(() => {
          timedOut = true;
          terminateChild();
        }, timeoutMs + 10_000);
        hardTimer.unref?.();

        child.stdout.on("data", (chunk) => {
          stdoutBuf += String(chunk);
        });
        child.stderr.on("data", (chunk) => {
          stderrBuf += String(chunk);
        });
        child.on("error", (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          clearTimeout(killTimer);
          reject(err);
        });
        child.on("close", (code) => {
          if (settled) return;
          settled = true;
          cleanup();
          clearTimeout(killTimer);
          if (abortedByCaller || options.signal?.aborted) {
            reject(new AgentInterruptedError("Stopped by user.", true));
            return;
          }
          if (timedOut) {
            reject(
              new Error(`agy judge timed out after ${timeoutMs + 10_000}ms`),
            );
            return;
          }
          resolve({ stdout: stdoutBuf, stderr: stderrBuf, exitCode: code });
        });
      });

      let envelope: any;
      try {
        envelope = parseJsonEnvelope(stdout);
      } catch (parseErr) {
        const snippet = String(
          redact((stderr || stdout || "").trim().slice(0, 320)),
        );
        throw new Error(
          `${label} failed (exit ${exitCode ?? "?"}): ${parseErr instanceof Error ? parseErr.message : String(parseErr)}${snippet ? ` — ${snippet}` : ""}`,
        );
      }

      if (
        (exitCode !== null && exitCode !== 0) ||
        (envelope?.status && envelope.status !== "SUCCESS")
      ) {
        const detail = String(
          redact(
            envelope?.error ||
              stderr.trim().slice(0, 320) ||
              stdout.trim().slice(0, 320),
          ),
        );
        throw new Error(
          `${label} returned status ${envelope?.status ?? exitCode ?? "error"}: ${detail}`,
        );
      }

      const u = envelope?.usage ?? {};
      const inputTokens = num(u.input_tokens ?? u.inputTokens);
      const outputTokens = num(u.output_tokens ?? u.outputTokens);
      const thinkingTokens = num(u.thinking_tokens ?? u.thinkingTokens);
      const cacheReadTokens = num(u.cache_read_tokens ?? u.cacheReadTokens);
      const totalTokens =
        num(u.total_tokens ?? u.totalTokens) || inputTokens + outputTokens;

      totalUsage.inputTokens += inputTokens;
      totalUsage.outputTokens += outputTokens;
      totalUsage.thinkingTokens += thinkingTokens;
      totalUsage.cacheReadTokens += cacheReadTokens;
      totalUsage.totalTokens += totalTokens;

      try {
        const rawOutput =
          envelope?.structured_output !== undefined
            ? envelope.structured_output
            : extractStructuredJson(String(envelope?.response ?? ""));
        const value = options.zodSchema.parse(rawOutput);
        return {
          value,
          model: parsed.canonical,
          durationMs: Date.now() - startedAt,
          usage: totalUsage,
        };
      } catch (validationErr) {
        const errMsg =
          validationErr instanceof Error
            ? validationErr.message
            : String(validationErr);
        if (attempt === 0) {
          repairNote = `Previous attempt returned invalid JSON or failed schema validation (${errMsg.slice(0, 240)}). Output ONLY a valid raw JSON object matching the schema.`;
          continue;
        }
        throw validationErr;
      }
    }
    throw new Error(`${label} failed after retry.`);
  } finally {
    rmSync(isolatedCwd, { recursive: true, force: true });
  }
}

export async function runAgyStructuredJudge(options: {
  spec: string;
  policy: string;
  payload: unknown;
  schema: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
  agyBin?: string;
}): Promise<{
  score: JudgeScore;
  model: string;
  durationMs: number;
  usage: AgyJudgeUsage;
}> {
  const res = await runAgyStructuredPrompt({
    spec: options.spec,
    policy: options.policy,
    payload: options.payload,
    zodSchema: judgeOutputSchema,
    schema: options.schema,
    label: "agy judge",
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    agyBin: options.agyBin,
  });
  return {
    score: res.value,
    model: res.model,
    durationMs: res.durationMs,
    usage: res.usage,
  };
}
