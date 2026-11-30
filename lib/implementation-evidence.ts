import type { Attempt, JudgeJob } from "./types";
import { replay } from "./recording";
import { pauseAt, solvingTime } from "./assessment-time";

const PROMPT_ERROR_TEXT_LIMIT = 2400;
const PROMPT_FIELD_TEXT_LIMIT = 1200;
const PROMPT_ARRAY_ITEM_LIMIT = 16;
const ERROR_RESULT_KEYS = new Set([
  "compile_error",
  "full_compile_error",
  "runtime_error",
  "full_runtime_error",
]);

function truncatePromptText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const headLen = Math.max(0, limit - 200);
  return `${text.slice(0, headLen)} ... [truncated: ${text.length} chars total; tail: ${text.slice(-120)}]`;
}

function compactPromptValue(
  value: unknown,
  key: string | undefined,
  depth: number,
): unknown {
  if (typeof value === "string") {
    const limit =
      key && ERROR_RESULT_KEYS.has(key)
        ? PROMPT_ERROR_TEXT_LIMIT
        : PROMPT_FIELD_TEXT_LIMIT;
    return truncatePromptText(value, limit);
  }
  if (!value || typeof value !== "object") return value;
  if (depth >= 6) return "[truncated: max depth reached]";
  if (Array.isArray(value)) {
    const items = value
      .slice(0, PROMPT_ARRAY_ITEM_LIMIT)
      .map((item) => compactPromptValue(item, undefined, depth + 1));
    if (value.length > PROMPT_ARRAY_ITEM_LIMIT) {
      items.push(`... [truncated: ${value.length - PROMPT_ARRAY_ITEM_LIMIT} more items]`);
    }
    return items;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = compactPromptValue(v, k, depth + 1);
  }
  return out;
}

/**
 * Compact oversized judge job inputs and result fields (e.g. 350 KB TLE testcases)
 * before serializing attempts into LLM prompts or notebook globals, without mutating input jobs.
 */
export function compactJobsForPrompt(jobs: JudgeJob[]): JudgeJob[] {
  return jobs.map((job) => ({
    ...job,
    ...(job.input !== undefined
      ? { input: truncatePromptText(job.input, PROMPT_FIELD_TEXT_LIMIT) }
      : {}),
    ...(job.result
      ? {
          result: compactPromptValue(
            job.result,
            undefined,
            0,
          ) as Record<string, unknown>,
        }
      : {}),
  }));
}

/** Deterministic retrieval hints, not guesses about algorithms or learner intent. */
export function implementationEvidence(a: Attempt) {
  const edits = a.events.filter((e) => e.type === "edit" && !pauseAt(a, e.at));
  const changes = edits.filter(
    (e) => (e.edits?.reduce((n, c) => n + c.length, 0) ?? 0) >= 60,
  );
  const assistanceLinks = (a.javaHelp ?? []).map((h) => {
    const deliveredSeq = h.deliveredAt ? h.responseSeq : undefined;
    const nearby = changes.find(
      (e) =>
        e.seq > h.requestSeq &&
        solvingTime(a, e.at) - solvingTime(a, h.askedAt) <= 300000,
    );
    return {
      assistanceId: h.id,
      requestSeq: h.requestSeq,
      responseSeq: deliveredSeq ?? null,
      askedElapsedMs: solvingTime(a, h.askedAt),
      deliveredElapsedMs: h.deliveredAt ? solvingTime(a, h.deliveredAt) : null,
      previousEditSeq: edits.findLast((e) => e.seq < h.requestSeq)?.seq ?? null,
      nextEditSeq:
        edits.find((e) => e.seq > (deliveredSeq ?? h.requestSeq))?.seq ?? null,
      nearbyChangeSeq: nearby?.seq ?? null,
    };
  });
  // Prioritize changes linked to reference questions, then large edits. Full
  // history remains accessible through read_evidence; no synthetic events.
  const selected = [
    ...new Set([
      ...assistanceLinks
        .map((h) => h.nearbyChangeSeq)
        .filter((s): s is number => s !== null),
      ...changes.map((e) => e.seq),
    ]),
  ]
    .slice(0, 6)
    .sort((x, y) => x - y);
  return {
    meaning:
      "Temporal associations are retrieval hints, not intent or evidence that an answer was applied. Times exclude pauses. Use read_evidence for omitted or truncated source.",
    assistanceLinks,
    totalChanges: changes.length,
    checkpoints: selected.map((seq) => {
      const before = replay(a, seq - 1),
        after = replay(a, seq);
      return {
        seq,
        elapsedMs: solvingTime(a, a.events.find((e) => e.seq === seq)!.at),
        before: before.slice(0, 10000),
        after: after.slice(0, 10000),
        truncated: before.length > 10000 || after.length > 10000,
      };
    }),
  };
}
