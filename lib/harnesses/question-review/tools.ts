import { z } from "zod";
import type { DynamicToolSpec } from "../../acp-runtime";
import type { AgentEvidence } from "../../agent-evidence";
import { solvingTime } from "../../assessment-time";
import { compactJobsForPrompt } from "../../implementation-evidence";
import { replay } from "../../recording";
import type { Attempt } from "../../types";

export const QUESTION_GEN_MAX_ROUNDS = 8;
export const QUESTION_STAGE_MAX_ROUNDS = 10;

export const questionReviewToolDefinitions: DynamicToolSpec[] = [
  {
    type: "function",
    name: "replay_seq",
    description:
      "Inspect exact buffer state and event metadata for up to 8 recording sequences in one parallel batch.",
    inputSchema: z.toJSONSchema(
      z.object({
        seqs: z.array(z.number().int().nonnegative()).min(1).max(8),
      }),
    ) as Record<string, unknown>,
  },
  {
    type: "function",
    name: "diff_seqs",
    description:
      "Compute line-level unified diffs between pairs of recording sequence numbers (up to 6 pairs in one parallel batch).",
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
    name: "search_edits",
    description:
      "Search inserted edit payloads case-insensitively across the attempt to locate sequence numbers for specific identifiers or APIs.",
    inputSchema: z.toJSONSchema(
      z.object({
        query: z.string().trim().min(1).max(160),
        limit: z.number().int().positive().max(25).optional(),
      }),
    ) as Record<string, unknown>,
  },
  {
    type: "function",
    name: "read_jobs",
    description:
      "Inspect compacted LeetCode run and submit verdicts, sequence numbers, and failure summaries.",
    inputSchema: z.toJSONSchema(
      z.object({
        kind: z.enum(["all", "run", "submit"]).optional(),
      }),
    ) as Record<string, unknown>,
  },
  {
    type: "function",
    name: "read_evidence",
    description:
      "Inspect one saved recording event and its before/after source snapshot (compatibility alias for single seq).",
    inputSchema: z.toJSONSchema(
      z.object({
        seq: z.number().int().nonnegative(),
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

/**
 * Parallel read-only recording tools for Question Review stages (`replay_seq`, `diff_seqs`,
 * `search_edits`, `read_jobs`, and `read_evidence`).
 */
export function createQuestionReviewTools(
  attempt: Attempt,
  evidenceOrGetter: AgentEvidence | (() => AgentEvidence),
): {
  definitions: DynamicToolSpec[];
  handle: (name: string, args: unknown) => Promise<unknown>;
} {
  const getEvidence = () =>
    typeof evidenceOrGetter === "function"
      ? evidenceOrGetter()
      : evidenceOrGetter;

  return {
    definitions: questionReviewToolDefinitions,
    handle: async (name: string, rawArgs: unknown) => {
      const evidence = getEvidence();

      if (name === "read_evidence") {
        const parsed = z
          .object({ seq: z.number().int().nonnegative() })
          .parse(rawArgs);
        if (parsed.seq === 0) {
          const receiptId = evidence.capture("read_evidence", parsed, {
            seq: 0,
            source: attempt.source,
          });
          return {
            seq: 0,
            receiptId,
            event: { seq: 0, type: "final-source", elapsedMs: 0 },
            after: attempt.source,
          };
        }
        return evidence.read(parsed.seq);
      }

      if (name === "replay_seq") {
        const parsed = z
          .object({
            seqs: z.array(z.number().int().nonnegative()).min(1).max(8),
          })
          .parse(rawArgs);
        const snapshots = parsed.seqs.map((seq) => {
          if (seq === 0) {
            const receiptId = evidence.capture("replay_seq", { seq: 0 }, { seq: 0 });
            return {
              seq: 0,
              receiptId,
              eventType: "initial-or-final-snapshot",
              elapsedMs: 0,
              code: attempt.initialSource,
            };
          }
          if (seq > attempt.lastSeq) {
            return {
              seq,
              error: `Sequence out of range (lastSeq=${attempt.lastSeq})`,
            };
          }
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
            return {
              ...pair,
              error: `Sequence out of range (lastSeq=${attempt.lastSeq})`,
            };
          }
          const before = replay(attempt, pair.from);
          const after = replay(attempt, pair.to);
          const diff = simpleLineDiff(before, after);
          const receiptId = evidence.capture("diff_seqs", pair, { diff });
          return { ...pair, receiptId, diff };
        });
        return { diffs };
      }

      if (name === "search_edits") {
        const parsed = z
          .object({
            query: z.string().trim().min(1).max(160),
            limit: z.number().int().positive().max(25).optional(),
          })
          .parse(rawArgs);
        const needle = parsed.query.toLowerCase();
        const limit = parsed.limit ?? 12;
        const matches: Array<{
          seq: number;
          elapsedMs: number;
          insertedPreview: string;
          removedChars: number;
        }> = [];
        for (const e of attempt.events) {
          if (e.type !== "edit" || !e.edits?.length) continue;
          const inserted = e.edits.map((c) => c.text).join("");
          if (!inserted.toLowerCase().includes(needle)) continue;
          matches.push({
            seq: e.seq,
            elapsedMs: solvingTime(attempt, e.at),
            insertedPreview: inserted.slice(0, 180),
            removedChars: e.edits.reduce((n, c) => n + c.length, 0),
          });
          if (matches.length >= limit) break;
        }
        const receiptId = evidence.capture("search_edits", parsed, matches);
        return { receiptId, query: parsed.query, matches };
      }

      if (name === "read_jobs") {
        const parsed = z
          .object({ kind: z.enum(["all", "run", "submit"]).optional() })
          .parse(rawArgs ?? {});
        const kindFilter =
          parsed.kind && parsed.kind !== "all" ? parsed.kind : undefined;
        const jobs = compactJobsForPrompt(
          (attempt.jobs ?? []).filter(
            (j) => !kindFilter || j.kind === kindFilter,
          ),
        ).map((j) => ({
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

      throw new Error(`Unsupported question-review tool: ${name}`);
    },
  };
}
