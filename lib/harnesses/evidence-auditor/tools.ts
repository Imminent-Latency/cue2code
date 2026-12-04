import { CollectString } from "@pydantic/monty";
import { z } from "zod";
import type { DynamicToolSpec } from "../../acp-runtime";
import type { AgentEvidence } from "../../agent-evidence";
import { solvingTime } from "../../assessment-time";
import { replay } from "../../recording";
import {
  checkoutNotebookSession,
  getNotebookPool,
  normalizeMontyValue,
} from "../../reflection-notebook";
import type { Attempt } from "../../types";

export const AUDITOR_MAX_ROUNDS = 3;

export const auditorToolDefinitions: DynamicToolSpec[] = [
  {
    type: "function",
    name: "replay_seq",
    description:
      "Inspect exact buffer state and event metadata for one or more recording sequence numbers (batch read-only).",
    inputSchema: z.toJSONSchema(
      z.object({
        seqs: z.array(z.number().int().positive()).min(1).max(8),
      }),
    ) as Record<string, unknown>,
  },
  {
    type: "function",
    name: "diff_seqs",
    description:
      "Compute line-level unified diffs between pairs of recording sequence numbers (batch read-only).",
    inputSchema: z.toJSONSchema(
      z.object({
        pairs: z
          .array(
            z.object({
              from: z.number().int().nonnegative(),
              to: z.number().int().nonnegative(),
            }),
          )
          .min(1)
          .max(6),
      }),
    ) as Record<string, unknown>,
  },
  {
    type: "function",
    name: "read_jobs",
    description:
      "Inspect exact run and submit verdicts, seqs, and failure outputs recorded on the attempt.",
    inputSchema: z.toJSONSchema(
      z.object({
        kind: z.enum(["all", "run", "submit"]),
      }),
    ) as Record<string, unknown>,
  },
  {
    type: "function",
    name: "verify_trace_math",
    description:
      "Execute a short pure-Python dry-run or arithmetic check in isolated Monty sandbox to verify loop/index/complexity claims (no filesystem or network).",
    inputSchema: z.toJSONSchema(
      z.object({
        code: z.string().min(1).max(2000),
      }),
    ) as Record<string, unknown>,
  },
];

function simpleLineDiff(before: string, after: string): string {
  const aLines = before.split("\n");
  const bLines = after.split("\n");
  const maxLen = Math.max(aLines.length, bLines.length);
  const diff: string[] = [];
  for (let i = 0; i < maxLen; i++) {
    const a = aLines[i];
    const b = bLines[i];
    if (a === b) continue;
    if (a !== undefined) diff.push(`-${i + 1}: ${a}`);
    if (b !== undefined) diff.push(`+${i + 1}: ${b}`);
  }
  return diff.slice(0, 120).join("\n") || "(no textual difference)";
}

/** Evaluates a short isolated read-only Python snippet in Monty to check trace/math claims. */
export async function runAuditorTraceMath(code: string): Promise<{
  ok: boolean;
  stdout: string;
  result?: unknown;
  error?: string;
}> {
  const pool = await getNotebookPool("native");
  const session = await checkoutNotebookSession(pool);
  const collector = new CollectString(32 * 1024);
  try {
    const raw = await session.feedRun(code, {
      printCallback: collector,
    });
    return {
      ok: true,
      stdout: collector.output,
      result: normalizeMontyValue(raw),
    };
  } catch (err) {
    return {
      ok: false,
      stdout: collector.output,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await session.close().catch(() => {});
  }
}

export function createAuditorTools(
  attempt: Attempt,
  evidence: AgentEvidence,
): {
  definitions: DynamicToolSpec[];
  handle: (name: string, args: unknown) => Promise<unknown>;
} {
  return {
    definitions: auditorToolDefinitions,
    handle: async (name: string, rawArgs: unknown) => {
      if (name === "replay_seq") {
        const parsed = z
          .object({ seqs: z.array(z.number().int().positive()).min(1).max(8) })
          .parse(rawArgs);
        const snapshots = parsed.seqs.map((seq) => {
          const snap = evidence.read(seq);
          return {
            seq,
            receiptId: snap.receiptId,
            eventType: snap.event.type,
            elapsedMs: snap.event.elapsedMs,
            code: snap.after,
          };
        });
        return { snapshots };
      }

      if (name === "diff_seqs") {
        const parsed = z
          .object({
            pairs: z
              .array(
                z.object({
                  from: z.number().int().nonnegative(),
                  to: z.number().int().nonnegative(),
                }),
              )
              .min(1)
              .max(6),
          })
          .parse(rawArgs);
        const diffs = parsed.pairs.map((pair) => {
          if (pair.from > attempt.lastSeq || pair.to > attempt.lastSeq) {
            return { ...pair, error: `Sequence out of range (lastSeq=${attempt.lastSeq})` };
          }
          const before = replay(attempt, pair.from);
          const after = replay(attempt, pair.to);
          const diff = simpleLineDiff(before, after);
          const receiptId = evidence.capture("diff_seqs", pair, { diff });
          return { ...pair, receiptId, diff };
        });
        return { diffs };
      }

      if (name === "read_jobs") {
        const parsed = z
          .object({ kind: z.enum(["all", "run", "submit"]).optional() })
          .parse(rawArgs ?? {});
        const kindFilter = parsed.kind && parsed.kind !== "all" ? parsed.kind : undefined;
        const jobs = attempt.jobs
          .filter((j) => !kindFilter || j.kind === kindFilter)
          .map((j) => ({
            id: j.id,
            kind: j.kind,
            state: j.state,
            seq: j.seq,
            elapsedMs: solvingTime(attempt, j.createdAt),
            summary: j.summary,
            result: j.result,
            error: j.error,
          }));
        const receiptId = evidence.capture("read_jobs", parsed, jobs);
        return { receiptId, jobs };
      }

      if (name === "verify_trace_math") {
        const parsed = z.object({ code: z.string().min(1).max(2000) }).parse(rawArgs);
        return await runAuditorTraceMath(parsed.code);
      }

      throw new Error(`Unsupported auditor tool: ${name}`);
    },
  };
}
