import {
  buildAttemptLearnerAliases,
  buildAttemptLearnersMap,
} from "../../reflection";
import type { Attempt } from "../../types";
import { resolveLearnerQuoteMatch } from "../question-review/receipt-validator";
import type { DebriefOutput } from "./schema";

function isPlainRecord(v: unknown): v is Record<string, any> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function parseNonNegInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) {
    const n = Number(v.trim());
    if (Number.isInteger(n) && n >= 0) return n;
  }
  return null;
}

function normalizeSeqArray(arr: unknown, maxLen: number): number[] {
  if (!Array.isArray(arr)) return [];
  const out: number[] = [];
  for (const item of arr) {
    const seq = isPlainRecord(item)
      ? parseNonNegInt(item.seq)
      : parseNonNegInt(item);
    if (seq === null) continue;
    if (!out.includes(seq)) out.push(seq);
    if (out.length >= maxLen) break;
  }
  return out;
}

const RUBRIC_LEAK_RE =
  /\b(?:rubric\s*:|expected\s+answer\s*:|model\s+answer\s*:|grading\s+criteria\s*:|answer\s+key\s*:)/i;

/**
 * Normalizes minor JSON formatting quirks (stringified JSON, `U1` aliases, `{ seq }` objects,
 * slightly off-quote whitespace) WITHOUT weakening sequence or fabricated-quote validation.
 */
export function normalizeDebriefOutput(a: Attempt, raw: unknown): unknown {
  let candidate: unknown = raw;
  if (typeof candidate === "string") {
    try {
      const parsed = JSON.parse(candidate.trim());
      if (isPlainRecord(parsed)) candidate = parsed;
    } catch {}
  }
  if (!isPlainRecord(candidate)) return raw;

  const out: Record<string, any> = structuredClone(candidate);
  const learnersMap = buildAttemptLearnersMap(a);
  const aliasesMap = buildAttemptLearnerAliases(a);
  const learnerKeys = [...learnersMap.keys()];

  const normalizeCitations = (arr: unknown, maxLen: number) => {
    if (!Array.isArray(arr)) return [];
    const items: Array<{ messageId: string; quote: string }> = [];
    for (const c of arr) {
      if (!isPlainRecord(c)) continue;
      const rawId = typeof c.messageId === "string" ? c.messageId.trim() : "";
      const quote = typeof c.quote === "string" ? c.quote.trim() : "";
      if (!quote) continue;
      let resolvedId = aliasesMap.get(rawId) ?? rawId;
      if (resolvedId && !learnersMap.has(resolvedId)) {
        const prefixMatches = learnerKeys.filter((k) => k.startsWith(resolvedId));
        if (prefixMatches.length === 1) resolvedId = prefixMatches[0]!;
      }
      let finalQuote = quote.slice(0, 3000);
      const match = resolveLearnerQuoteMatch(a, resolvedId || "__bare__", quote);
      if (match.matched && match.canonicalId) {
        resolvedId = match.canonicalId;
        finalQuote = (match.canonicalQuote ?? finalQuote).slice(0, 3000);
      }
      if (!resolvedId) continue;
      items.push({ messageId: resolvedId, quote: finalQuote });
      if (items.length >= maxLen) break;
    }
    return items;
  };

  if (typeof out.summary === "string") {
    out.summary = out.summary.trim().slice(0, 3000);
  }

  for (const [field, cap] of [
    ["strengths", 3],
    ["gaps", 2],
  ] as const) {
    if (!Array.isArray(out[field])) {
      out[field] = [];
    } else {
      out[field] = out[field]
        .filter((f: unknown) => isPlainRecord(f))
        .slice(0, cap)
        .map((f: Record<string, any>) => ({
          skill: typeof f.skill === "string" ? f.skill.trim().slice(0, 160) : "",
          observation:
            typeof f.observation === "string"
              ? f.observation.trim().slice(0, 1200)
              : "",
          evidence: normalizeSeqArray(f.evidence, 8),
          learnerEvidence: normalizeCitations(f.learnerEvidence, 6),
        }));
    }
  }

  if (!Array.isArray(out.moments)) {
    out.moments = [];
  } else {
    const cleanMoments: any[] = [];
    for (const m of out.moments) {
      if (!isPlainRecord(m)) continue;
      const seq = parseNonNegInt(m.seq);
      if (seq === null) continue;
      let endSeq =
        m.endSeq === undefined || m.endSeq === null
          ? null
          : parseNonNegInt(m.endSeq);
      if (endSeq !== null && endSeq < seq) endSeq = null;
      cleanMoments.push({
        seq,
        endSeq,
        label: typeof m.label === "string" ? m.label.trim().slice(0, 160) : "Moment",
        observation:
          typeof m.observation === "string"
            ? m.observation.trim().slice(0, 900)
            : "",
        interpretation:
          typeof m.interpretation === "string"
            ? m.interpretation.trim().slice(0, 900)
            : "",
        question:
          typeof m.question === "string" ? m.question.trim().slice(0, 500) : "",
        confidence:
          m.confidence === "low" ||
          m.confidence === "medium" ||
          m.confidence === "high"
            ? m.confidence
            : "medium",
      });
      if (cleanMoments.length >= 5) break;
    }
    out.moments = cleanMoments;
  }

  if (isPlainRecord(out.exercise)) {
    out.exercise = {
      skill:
        typeof out.exercise.skill === "string"
          ? out.exercise.skill.trim().slice(0, 160)
          : "",
      title:
        typeof out.exercise.title === "string"
          ? out.exercise.title.trim().slice(0, 160)
          : "",
      prompt:
        typeof out.exercise.prompt === "string"
          ? out.exercise.prompt.trim().slice(0, 6000)
          : "",
      rubric:
        typeof out.exercise.rubric === "string"
          ? out.exercise.rubric.trim().slice(0, 3000)
          : "",
    };
  }

  return out;
}

export function hasExerciseRubricLeak(prompt: string): boolean {
  return RUBRIC_LEAK_RE.test(prompt);
}

/**
 * Validates sequence bounds, verbatim learner quote citations, non-empty takeaway
 * evidence, and prompt/rubric separation for `debrief-synthesizer` outputs.
 */
export function validateDebriefOutput(a: Attempt, parsed: DebriefOutput): void {
  const validSeqs = new Set([0, ...a.events.map((e) => e.seq)]);
  const learners = buildAttemptLearnersMap(a);

  for (const f of [...parsed.strengths, ...parsed.gaps]) {
    if (!f.evidence.length && !f.learnerEvidence.length) {
      throw new Error("A takeaway finding is missing supporting evidence.");
    }
    if (f.evidence.some((seq) => !validSeqs.has(seq))) {
      throw new Error("The debrief cited an unknown recording sequence.");
    }
    for (const c of f.learnerEvidence) {
      if (!learners.get(c.messageId)?.includes(c.quote)) {
        throw new Error(
          "The debrief cited missing or altered learner evidence.",
        );
      }
    }
  }

  for (const m of parsed.moments) {
    if (
      !validSeqs.has(m.seq) ||
      (m.endSeq !== null && (!validSeqs.has(m.endSeq) || m.endSeq < m.seq))
    ) {
      throw new Error("The debrief flagged an unknown recording moment.");
    }
  }

  if (hasExerciseRubricLeak(parsed.exercise.prompt)) {
    throw new Error(
      "Keep grading criteria and answer key out of exercise.prompt.",
    );
  }
}
