import { z } from "zod";
import type {
  Attempt,
  Evaluation,
  ReflectionCheck,
  ReplayFocus,
} from "./types";
import { solvingTime } from "./assessment-time";
import { questionReviewSchema } from "./question-review";
import {
  latestDevelopment,
  reflectionDevelopmentSchema,
} from "./reflection-development";
import {
  isDebriefReady,
  reflectionTurnEvaluationOutputSchema,
  type ReflectionTurnOutput,
} from "./harnesses/reflection-turn/schema";

export { isDebriefReady };

const citation = z.object({
  messageId: z.string(),
  quote: z.string().trim().min(1).max(3000),
});
const finding = z.object({
  skill: z.string().min(1),
  observation: z.string().min(1),
  evidence: z.array(z.number().int()).max(8),
  learnerEvidence: z.array(citation).max(6),
});
const check = z.object({
  status: z.enum(["open", "explained", "inferred", "needs-practice"]),
  evidence: z.array(citation).max(6),
  recordingEvidence: z.array(z.number().int().nonnegative()).max(8),
  assessment: z.string().trim().min(1).max(800),
  uncertainty: z.string().trim().min(1).max(800).nullable(),
});
export const replayFocusSchema = z.object({
  startSeq: z.number().int().nonnegative(),
  endSeq: z.number().int().nonnegative(),
  mode: z.enum(["snapshot", "range", "loop"]),
  label: z.string().min(1).max(160),
  pauseSeq: z.number().int().nonnegative().nullable().optional(),
});
export const reflectionResultSchema = z.object({
  askedQuestionIds: z.array(z.string()).max(4).optional(),
  surfacedQuestionIds: z.array(z.string()).max(12).optional(),
  coachingSelectionNote: z.string().trim().min(1).max(400).optional(),
  message: z.string().trim().min(1).max(10000),
  status: z.enum(["exploring", "ready"]),
  focus: replayFocusSchema.nullable(),
  checks: z.object({
    approach: check,
    timeComplexity: check,
    spaceComplexity: check,
  }),
  evaluation: z.object({
    questionReview: questionReviewSchema.optional(),
    development: reflectionDevelopmentSchema.optional(),
    summary: z.string().max(3000).default(""),
    strengths: z.array(finding).max(3).default([]),
    gaps: z.array(finding).max(2).default([]),
    moments: z
      .array(
        z.object({
          seq: z.number().int().nonnegative(),
          endSeq: z.number().int().nonnegative().nullable(),
          label: z.string(),
          observation: z.string(),
          interpretation: z.string(),
          question: z.string(),
          confidence: z.enum(["low", "medium", "high"]),
        }),
      )
      .max(5)
      .default([]),
    exercise: z
      .object({
        skill: z.string(),
        title: z.string(),
        prompt: z.string(),
        rubric: z.string(),
      })
      .default({ skill: "", title: "", prompt: "", rubric: "" }),
  }),
});
export type ReflectionResult = z.infer<typeof reflectionResultSchema>;
// Inference requires all output keys, while saved/API focus objects remain
// compatible with earlier conversations that did not include a pause point.
// Keep persisted schemas permissive for older records; constrain new output to
// the same status/evidence relationships enforced by validateReflection.
const outputCheck = z.union([
  check.extend({
    status: z.literal("open"),
    uncertainty: z.string().trim().min(1).max(800),
  }),
  check.extend({
    status: z.literal("explained"),
    evidence: z.array(citation).min(1).max(6),
    uncertainty: z.null(),
  }),
  check.extend({
    status: z.literal("inferred"),
    evidence: z.array(citation).max(6),
    recordingEvidence: z.array(z.number().int().nonnegative()).min(1).max(8),
    uncertainty: z.null(),
  }),
  check.extend({
    status: z.literal("needs-practice"),
    evidence: z.array(citation).min(1).max(6),
  }),
]);
export const reflectionOutputSchema = reflectionResultSchema.extend({
  askedQuestionIds: z.array(z.string()).max(4),
  surfacedQuestionIds: z.array(z.string()).max(12),
  coachingSelectionNote: z.string().trim().min(1).max(400),
  evaluation: reflectionTurnEvaluationOutputSchema,
  checks: z.object({
    approach: outputCheck,
    timeComplexity: outputCheck,
    spaceComplexity: outputCheck,
  }),
  focus: replayFocusSchema
    .extend({ pauseSeq: z.number().int().nonnegative().nullable() })
    .nullable(),
});
export const latestReflection = (a: Attempt) =>
  a.reflection?.messages.findLast((m) => m.role === "assistant");
export const pendingReflection = (a: Attempt) =>
  a.reflection?.messages.at(-1)?.role === "user"
    ? a.reflection.messages.at(-1)
    : undefined;
export const reflectionReady = (a: Attempt) =>
  !pendingReflection(a) && latestReflection(a)?.status === "ready";

export type ReflectionTopicKey =
  | "approach"
  | "timeComplexity"
  | "spaceComplexity";
export type OpenReflectionTopic = {
  key: ReflectionTopicKey;
  label: string;
  status: "open" | "needs-practice";
  prompt: string;
};
export function openReflectionChecks(
  checks?: Partial<Record<ReflectionTopicKey, Pick<ReflectionCheck, "status">>>,
): OpenReflectionTopic[] {
  if (!checks) return [];
  const meta: Record<ReflectionTopicKey, { label: string; prompt: string }> = {
    approach: {
      label: "Approach and trade-offs",
      prompt: "Let's talk through my approach and trade-offs next.",
    },
    timeComplexity: {
      label: "Time complexity",
      prompt: "Let's check the time complexity next.",
    },
    spaceComplexity: {
      label: "Space complexity",
      prompt: "Let's check the space complexity next.",
    },
  };
  return (["approach", "timeComplexity", "spaceComplexity"] as const)
    .filter((key) => {
      const status = checks[key]?.status;
      return status === "open" || status === "needs-practice";
    })
    .map((key) => ({
      key,
      status: checks[key]!.status as "open" | "needs-practice",
      ...meta[key],
    }));
}

export function hasDirectCoachQuestion(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return /\*\*Question(?::|\*\*)/i.test(trimmed) || /\?\s*$/.test(trimmed);
}

export function hasCompletionPermission(text: string): boolean {
  return /\b(?:you can (?:finish|move on|wrap up|stop)|nothing else you need to answer|ready to move on|all set to move on|wrap up here)\b/i.test(
    text,
  );
}

export function revisitCoversTopic(
  revisit: { skill: string; reason: string; status: string },
  key: ReflectionTopicKey,
): boolean {
  if (revisit.status !== "open") return false;
  const text = `${revisit.skill} ${revisit.reason}`;
  if (key === "spaceComplexity") {
    return /space|storage|memory|copy|copied|array|tochararray|allocat|traversal/i.test(
      text,
    );
  }
  if (key === "timeComplexity") {
    return /time|runtime|complexity|quadratic|linear|pass|loop count/i.test(
      text,
    );
  }
  return /approach|invariant|trade-?off|algorithm|strategy/i.test(text);
}

export type OptionalRevisitAction = {
  id: string;
  label: string;
  skill: string;
  prompt: string;
};

export type ReflectionControlsState = {
  allOpenChecks: OpenReflectionTopic[];
  discussedRevisitTopics: OpenReflectionTopic[];
  unansweredChecks: OpenReflectionTopic[];
  coachConfirmedDone: boolean;
  directQuestionActive: boolean;
  showOptimizationCard: boolean;
  showContinuationCard: boolean;
  finishPrimary: boolean;
  showFinishButton: boolean;
  suggestInlineRevisit: boolean;
  optionalRevisitActions: OptionalRevisitAction[];
  takeawaysStillToDiscuss: OpenReflectionTopic[];
};

export function buildReflectionControlsState(args: {
  last?: Attempt["reflection"] extends infer R
    ? R extends { messages: (infer M)[] }
      ? M
      : never
    : never;
  evaluation?: Evaluation;
  ready: boolean;
  closed: boolean;
  busy: boolean;
  pending: boolean;
  optimizationDeferredAt?: number;
  incomplete?: boolean;
}): ReflectionControlsState {
  const {
    last,
    evaluation,
    ready,
    closed,
    busy,
    pending,
    optimizationDeferredAt = 0,
    incomplete = false,
  } = args;
  const openRevisits = (evaluation?.development?.revisits ?? []).filter(
    (r) => r.status === "open",
  );
  const allOpenChecks = openReflectionChecks(last?.checks);
  const lastText = last?.text ?? "";
  const completionPermitted = hasCompletionPermission(lastText);
  const directQuestionActive = Boolean(last) && hasDirectCoachQuestion(lastText);
  const revisitDiscussed =
    evaluation?.development?.optimization.status === "explained" ||
    openRevisits.some((r) => r.learnerEvidence.length > 0) ||
    completionPermitted;
  const discussedRevisitTopics = revisitDiscussed
    ? allOpenChecks.filter((topic) =>
        openRevisits.some((r) => revisitCoversTopic(r, topic.key)),
      )
    : [];
  const discussedKeys = new Set(discussedRevisitTopics.map((t) => t.key));
  const unansweredChecks = allOpenChecks.filter(
    (topic) => !discussedKeys.has(topic.key),
  );
  const coachConfirmedDone =
    !ready && Boolean(last) && completionPermitted && !directQuestionActive;
  const showOptimizationCard =
    !closed &&
    evaluation?.development?.optimization.status === "offered" &&
    optimizationDeferredAt < (last?.createdAt ?? 0);
  const optStatus = evaluation?.development?.optimization.status;
  const hasActiveOptimization =
    optStatus === "offered" ||
    optStatus === "exploring" ||
    optStatus === "explained";
  const hasCodeRevisitTarget = openRevisits.some(
    (r) => r.kind !== "independent-recall",
  );
  const suggestInlineRevisit = Boolean(
    incomplete || hasActiveOptimization || hasCodeRevisitTarget,
  );
  const optionalRevisitActions: OptionalRevisitAction[] =
    coachConfirmedDone || discussedRevisitTopics.length > 0
      ? openRevisits.map((r) => {
          const isArrayCopy =
            /copy|copied|array|tochararray|traversal/i.test(
              `${r.skill} ${r.reason}`,
            );
          return {
            id: r.id,
            label: isArrayCopy
              ? "Revisit the array-copy example"
              : `Revisit: ${r.skill}`,
            skill: r.skill,
            prompt: isArrayCopy
              ? "Let's revisit the array-copy example as optional practice."
              : `Let's revisit ${r.skill} as optional practice.`,
          };
        })
      : [];
  const finishPrimary = coachConfirmedDone && unansweredChecks.length === 0;
  const showFinishButton = finishPrimary && !showOptimizationCard;
  const hasContinuationActions =
    showFinishButton ||
    unansweredChecks.length > 0 ||
    optionalRevisitActions.length > 0;
  const showContinuationCard =
    !ready &&
    !closed &&
    !busy &&
    !pending &&
    Boolean(last) &&
    !directQuestionActive &&
    hasContinuationActions;

  return {
    allOpenChecks,
    discussedRevisitTopics,
    unansweredChecks,
    coachConfirmedDone,
    directQuestionActive,
    showOptimizationCard,
    showContinuationCard,
    finishPrimary,
    showFinishButton,
    suggestInlineRevisit,
    optionalRevisitActions,
    takeawaysStillToDiscuss: unansweredChecks,
  };
}

export function buildAttemptLearnersMap(a: Attempt): Map<string, string> {
  return new Map([
    ...(a.reflection?.messages ?? [])
      .filter((m) => m.role === "user")
      .map((m) => [m.id, m.text] as const),
    ...(a.javaHelp ?? []).map((h) => [h.id, h.question] as const),
  ]);
}

/**
 * Maps short positional aliases (U1..Un for learner reflection messages, H1..Hn
 * for timed reference help questions) to their full message UUIDs.
 */
export function buildAttemptLearnerAliases(a: Attempt): Map<string, string> {
  const aliases = new Map<string, string>();
  let uIdx = 0;
  for (const m of a.reflection?.messages ?? []) {
    if (m.role === "user") {
      aliases.set(`U${++uIdx}`, m.id);
    }
  }
  let hIdx = 0;
  for (const h of a.javaHelp ?? []) {
    aliases.set(`H${++hIdx}`, h.id);
  }
  return aliases;
}

function isPlainRecord(v: unknown): v is Record<string, any> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function parseNonNegInt(v: unknown): number | null {
  if (typeof v === "number") {
    return Number.isInteger(v) && v >= 0 ? v : null;
  }
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return Number.isSafeInteger(n) && n >= 0 ? n : null;
    }
    return null;
  }
  if (isPlainRecord(v) && "seq" in v) {
    return parseNonNegInt(v.seq);
  }
  return null;
}

function normalizeSeqArray(arr: unknown, maxLen: number): unknown {
  if (arr === undefined || arr === null) return [];
  if (!Array.isArray(arr)) return arr;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of arr) {
    const n = parseNonNegInt(item);
    if (n === null || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= maxLen) break;
  }
  return out;
}

function normalizeQuoteTypography(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function buildTextNormMap(text: string): {
  norm: string;
  startIdx: number[];
  endIdx: number[];
} {
  let norm = "";
  const startIdx: number[] = [];
  const endIdx: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (norm.length > 0 && !prevSpace) {
        norm += " ";
        startIdx.push(i);
        endIdx.push(i + 1);
        prevSpace = true;
      } else if (prevSpace && endIdx.length > 0) {
        endIdx[endIdx.length - 1] = i + 1;
      }
      continue;
    }
    prevSpace = false;
    const mapped =
      ch === "\u2018" || ch === "\u2019"
        ? "'"
        : ch === "\u201C" || ch === "\u201D"
          ? '"'
          : ch;
    norm += mapped;
    startIdx.push(i);
    endIdx.push(i + 1);
  }
  if (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    startIdx.pop();
    endIdx.pop();
  }
  return { norm, startIdx, endIdx };
}

export function resolveVerbatimSubstring(msgText: string, quote: string): string {
  if (msgText.includes(quote)) return quote;
  const trimmed = quote.trim();
  if (!trimmed) return quote;

  const map = buildTextNormMap(msgText);
  if (!map.norm) return quote;

  const edgeStripped = trimmed
    .replace(/^(?:\.\.\.|\u2026)+\s*/, "")
    .replace(/\s*(?:\.\.\.|\u2026)+$/, "")
    .trim();
  if (!edgeStripped) return quote;

  const hasInteriorEllipsis =
    edgeStripped.includes("...") || edgeStripped.includes("\u2026");
  if (!hasInteriorEllipsis) {
    const needle = normalizeQuoteTypography(edgeStripped);
    if (!needle) return quote;
    if (trimmed !== edgeStripped && needle.length < 6) return quote;
    const pos = map.norm.indexOf(needle);
    if (pos >= 0) {
      const exact = msgText.slice(
        map.startIdx[pos],
        map.endIdx[pos + needle.length - 1],
      );
      if (exact.length > 0 && exact.length <= 3000) return exact;
    }
    return quote;
  }

  const segments = edgeStripped
    .split(/\s*(?:\.\.\.|\u2026)\s*/)
    .map(normalizeQuoteTypography)
    .filter(Boolean);
  const totalSegChars = segments.reduce((n, seg) => n + seg.length, 0);
  if (
    segments.length < 2 ||
    segments.some((seg) => seg.length < 6) ||
    totalSegChars < 16
  ) {
    return quote;
  }

  let cursor = 0;
  let firstStart = -1;
  let lastEnd = -1;
  for (const seg of segments) {
    const pos = map.norm.indexOf(seg, cursor);
    if (pos < 0) return quote;
    if (firstStart < 0) firstStart = map.startIdx[pos];
    lastEnd = map.endIdx[pos + seg.length - 1];
    cursor = pos + seg.length;
  }
  if (firstStart >= 0 && lastEnd > firstStart && lastEnd - firstStart <= 3000) {
    return msgText.slice(firstStart, lastEnd);
  }
  return quote;
}

/**
 * Coerces common LLM JSON-shape mistakes (nulls, omitted defaults, swapped or
 * mode-mismatched replay ranges, ellipsis-abbreviated citations) without
 * weakening `validateReflection`'s evidence-grounding invariants.
 */
export function normalizeReflectionOutput(a: Attempt, raw: unknown): unknown {
  let candidate: unknown = raw;
  if (typeof candidate === "string") {
    try {
      const parsed = JSON.parse(candidate.trim());
      if (isPlainRecord(parsed)) candidate = parsed;
    } catch {}
  }
  if (!isPlainRecord(candidate)) return raw;

  const out: Record<string, any> = structuredClone(candidate);
  const validSeqs = new Set([0, ...a.events.map((e) => e.seq)]);
  const learnersMap = buildAttemptLearnersMap(a);
  const aliasesMap = buildAttemptLearnerAliases(a);
  const learnerKeys = [...learnersMap.keys()];

  const normalizeStringArray = (arr: unknown, maxLen: number): string[] => {
    if (!Array.isArray(arr)) return [];
    const items: string[] = [];
    for (const item of arr) {
      if (typeof item !== "string") continue;
      const t = item.trim();
      if (t) items.push(t);
      if (items.length >= maxLen) break;
    }
    return items;
  };

  out.askedQuestionIds = normalizeStringArray(out.askedQuestionIds, 4);
  out.surfacedQuestionIds = normalizeStringArray(out.surfacedQuestionIds, 12);
  if (out.technicalClaims === undefined || out.technicalClaims === null) {
    out.technicalClaims = [];
  }

  // Some smaller models duplicate or hoist evaluation subkeys at top level.
  if (isPlainRecord(out.evaluation)) {
    for (const k of [
      "summary",
      "strengths",
      "gaps",
      "moments",
      "exercise",
    ] as const) {
      if (out.evaluation[k] === undefined && out[k] !== undefined) {
        out.evaluation[k] = out[k];
      }
      if (k in out) delete out[k];
    }
  }

  if (
    typeof out.coachingSelectionNote !== "string" ||
    !out.coachingSelectionNote.trim()
  ) {
    const evalSummary =
      isPlainRecord(out.evaluation) &&
      typeof out.evaluation.summary === "string" &&
      out.evaluation.summary.trim()
        ? out.evaluation.summary.trim()
        : "Selected coaching focus from evaluation.";
    out.coachingSelectionNote = evalSummary.slice(0, 390);
  } else {
    out.coachingSelectionNote = out.coachingSelectionNote.trim().slice(0, 400);
  }

  const normalizeFocus = (f: unknown): unknown => {
    if (f === undefined || f === null) return null;
    if (!isPlainRecord(f)) return f;
    const copy: Record<string, any> = { ...f };
    let startSeq = parseNonNegInt(copy.startSeq);
    let endSeq = parseNonNegInt(copy.endSeq);
    if (startSeq !== null && endSeq !== null && startSeq > endSeq) {
      [startSeq, endSeq] = [endSeq, startSeq];
    }
    if (startSeq !== null) copy.startSeq = startSeq;
    if (endSeq !== null) copy.endSeq = endSeq;

    let pauseSeq =
      copy.pauseSeq === undefined ? null : parseNonNegInt(copy.pauseSeq);
    if (
      pauseSeq !== null &&
      startSeq !== null &&
      endSeq !== null &&
      (!validSeqs.has(pauseSeq) || pauseSeq < startSeq || pauseSeq > endSeq)
    ) {
      pauseSeq = null;
    }
    copy.pauseSeq = pauseSeq;

    if (startSeq !== null && endSeq !== null) {
      if (startSeq === endSeq) {
        copy.mode = "snapshot";
      } else if (
        copy.mode === "snapshot" ||
        !["range", "loop"].includes(copy.mode)
      ) {
        copy.mode = "range";
      }
    }

    copy.label =
      typeof copy.label === "string" && copy.label.trim()
        ? copy.label.trim().slice(0, 160)
        : "Recorded snapshot";
    return copy;
  };

  const resolveMessageId = (rawId: unknown): string => {
    if (typeof rawId !== "string") return "";
    const id = rawId.trim();
    const fromAlias = aliasesMap.get(id) ?? aliasesMap.get(id.toUpperCase());
    if (fromAlias && learnersMap.has(fromAlias)) return fromAlias;
    if (learnersMap.has(id)) return id;
    if (id.length >= 8) {
      const matches = learnerKeys.filter((k) => k.startsWith(id));
      if (matches.length === 1) return matches[0];
    }
    return id;
  };

  const normalizeCitations = (list: unknown, maxLen: number): unknown => {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) return list;
    const outCits: any[] = [];
    for (const entry of list) {
      if (!isPlainRecord(entry)) {
        outCits.push(entry);
        continue;
      }
      let messageId = resolveMessageId(entry.messageId);
      const quote =
        typeof entry.quote === "string" ? entry.quote : String(entry.quote ?? "");
      if (!messageId && !quote.trim()) continue;
      let msgText = learnersMap.get(messageId);
      let resolvedQuote =
        msgText && quote.trim()
          ? resolveVerbatimSubstring(msgText, quote)
          : quote;

      // Recover garbled UUIDs ONLY when quote (>= 8 chars) resolves uniquely to one learner message.
      if (!msgText && quote.trim().length >= 8) {
        const uniqueMatches: { id: string; quote: string }[] = [];
        for (const [candId, candText] of learnersMap.entries()) {
          const candQuote = resolveVerbatimSubstring(candText, quote);
          if (candQuote && candText.includes(candQuote)) {
            uniqueMatches.push({ id: candId, quote: candQuote });
          }
        }
        if (uniqueMatches.length === 1) {
          messageId = uniqueMatches[0].id;
          resolvedQuote = uniqueMatches[0].quote;
          msgText = learnersMap.get(messageId);
        }
      }

      outCits.push({
        messageId,
        quote: resolvedQuote,
      });
      if (outCits.length >= maxLen) break;
    }
    return outCits;
  };

  out.focus = normalizeFocus(out.focus);

  if (isPlainRecord(out.checks)) {
    for (const key of ["approach", "timeComplexity", "spaceComplexity"] as const) {
      const c = out.checks[key];
      if (!isPlainRecord(c)) continue;
      c.evidence = normalizeCitations(c.evidence, 6);
      c.recordingEvidence = normalizeSeqArray(c.recordingEvidence, 8);
      if (typeof c.assessment === "string") {
        c.assessment = c.assessment.trim().slice(0, 800);
      }
      if (c.status === "explained" || c.status === "inferred") {
        const uStr =
          typeof c.uncertainty === "string" ? c.uncertainty.trim() : "";
        if (
          c.uncertainty === undefined ||
          uStr === "" ||
          /^(?:none|n\/a|null)$/i.test(uStr)
        ) {
          c.uncertainty = null;
        }
      } else if (c.status === "open") {
        const uStr =
          typeof c.uncertainty === "string" ? c.uncertainty.trim() : "";
        if (!uStr) {
          if (typeof c.assessment === "string" && c.assessment.trim()) {
            c.uncertainty = c.assessment.trim().slice(0, 800);
          }
        } else {
          c.uncertainty = uStr.slice(0, 800);
        }
      } else if (c.status === "needs-practice") {
        if (c.uncertainty === undefined || c.uncertainty === "") {
          c.uncertainty = null;
        } else if (typeof c.uncertainty === "string") {
          c.uncertainty = c.uncertainty.trim().slice(0, 800) || null;
        }
      }
    }
  }

  if (isPlainRecord(out.evaluation)) {
    const ev = out.evaluation;
    if (typeof ev.summary === "string") {
      ev.summary = ev.summary.trim().slice(0, 3000);
    }
    for (const [field, cap] of [
      ["strengths", 3],
      ["gaps", 2],
    ] as const) {
      if (field in ev) {
        if (ev[field] === undefined || ev[field] === null) {
          ev[field] = [];
        } else if (Array.isArray(ev[field])) {
          ev[field] = ev[field].slice(0, cap).map((f: any) => {
            if (!isPlainRecord(f)) return f;
            return {
              ...f,
              evidence: normalizeSeqArray(f.evidence, 8),
              learnerEvidence: normalizeCitations(f.learnerEvidence, 6),
            };
          });
        }
      }
    }

    if ("moments" in ev) {
      if (ev.moments === undefined || ev.moments === null) {
        ev.moments = [];
      } else if (Array.isArray(ev.moments)) {
        const normalizedMoments: any[] = [];
        for (const m of ev.moments) {
          if (!isPlainRecord(m)) continue;
          const seq = parseNonNegInt(m.seq);
          if (seq === null) continue;
          let endSeq =
            m.endSeq === undefined || m.endSeq === null
              ? null
              : parseNonNegInt(m.endSeq);
          if (endSeq !== null && endSeq < seq) endSeq = null;
          normalizedMoments.push({
            ...m,
            seq,
            endSeq,
            label: typeof m.label === "string" ? m.label : "",
            observation: typeof m.observation === "string" ? m.observation : "",
            interpretation:
              typeof m.interpretation === "string" ? m.interpretation : "",
            question: typeof m.question === "string" ? m.question : "",
          });
          if (normalizedMoments.length >= 5) break;
        }
        ev.moments = normalizedMoments;
      }
    }

    if ("exercise" in ev) {
      if (!isPlainRecord(ev.exercise)) {
        ev.exercise = { skill: "", title: "", prompt: "", rubric: "" };
      } else {
        ev.exercise = {
          ...ev.exercise,
          skill: typeof ev.exercise.skill === "string" ? ev.exercise.skill : "",
          title: typeof ev.exercise.title === "string" ? ev.exercise.title : "",
          prompt:
            typeof ev.exercise.prompt === "string" ? ev.exercise.prompt : "",
          rubric:
            typeof ev.exercise.rubric === "string" ? ev.exercise.rubric : "",
        };
      }
    }

    if (isPlainRecord(ev.development)) {
      const dev = ev.development;
      dev.baselineCorrection = normalizeCitations(dev.baselineCorrection, 4);

      if (dev.approaches === undefined || dev.approaches === null) {
        dev.approaches = [];
      } else if (Array.isArray(dev.approaches)) {
        dev.approaches = dev.approaches.slice(0, 6).map((p: any) => {
          if (!isPlainRecord(p)) return p;
          const next: Record<string, any> = {
            ...p,
            focus: normalizeFocus(p.focus),
            assistanceIds: normalizeStringArray(p.assistanceIds, 8),
            learnerEvidence: normalizeCitations(p.learnerEvidence, 4),
            label:
              typeof p.label === "string" ? p.label.trim().slice(0, 120) : p.label,
            observation:
              typeof p.observation === "string"
                ? p.observation.trim().slice(0, 900)
                : p.observation,
          };
          if (isPlainRecord(next.intent)) {
            const intentCopy = { ...next.intent };
            intentCopy.evidence = normalizeCitations(intentCopy.evidence, 4);
            intentCopy.statement =
              typeof intentCopy.statement === "string" &&
              intentCopy.statement.trim()
                ? intentCopy.statement.trim().slice(0, 600)
                : "Learner intent not yet stated.";
            if (
              (intentCopy.status === "confirmed" ||
                intentCopy.status === "corrected") &&
              Array.isArray(intentCopy.evidence) &&
              intentCopy.evidence.length === 0
            ) {
              intentCopy.status = "hypothesis";
            }
            next.intent = intentCopy;
          }
          return next;
        });
      }

      const approachIds = new Set<string>();
      const approachByLower = new Map<string, string>();
      if (Array.isArray(dev.approaches)) {
        for (const p of dev.approaches) {
          if (isPlainRecord(p) && typeof p.id === "string" && p.id) {
            approachIds.add(p.id);
            approachByLower.set(p.id.toLowerCase(), p.id);
          }
        }
      }
      const resolveApproachId = (id: unknown): string | null => {
        if (typeof id !== "string" || !id.trim()) return null;
        const trimmed = id.trim();
        if (approachIds.has(trimmed)) return trimmed;
        return approachByLower.get(trimmed.toLowerCase()) ?? null;
      };

      const resolvedBaseline = resolveApproachId(dev.baselineApproachId);
      if (resolvedBaseline !== null || out.status !== "ready") {
        dev.baselineApproachId = resolvedBaseline;
      } else if (dev.baselineApproachId === undefined) {
        dev.baselineApproachId = null;
      }
      dev.activeApproachId = resolveApproachId(dev.activeApproachId);
      if (isPlainRecord(dev.optimization)) {
        dev.optimization.approachId = resolveApproachId(
          dev.optimization.approachId,
        );
      }

      if (dev.revisits === undefined || dev.revisits === null) {
        dev.revisits = [];
      } else if (Array.isArray(dev.revisits)) {
        dev.revisits = dev.revisits.slice(0, 6).map((r: any) => {
          if (!isPlainRecord(r)) return r;
          return {
            ...r,
            approachId: resolveApproachId(r.approachId),
            skill:
              typeof r.skill === "string" ? r.skill.trim().slice(0, 140) : r.skill,
            reason:
              typeof r.reason === "string"
                ? r.reason.trim().slice(0, 900)
                : r.reason,
            evidence: normalizeSeqArray(r.evidence, 8),
            learnerEvidence: normalizeCitations(r.learnerEvidence, 4),
          };
        });
      }
    }
  }

  return out;
}

export function findLeakedInternalMachinery(text: string): string[] {
  const withoutCodeFences = text.replace(/```[\s\S]*?```/g, " ");
  const matches = withoutCodeFences.match(/\bseq(?:uence)?\s*#?\s*\d+\b/gi) ?? [];
  return Array.from(new Set(matches.map((m) => m.trim())));
}

export function validateReflection<
  T extends ReflectionResult | ReflectionTurnOutput,
>(a: Attempt, result: T): T {
  const leakedMachinery = findLeakedInternalMachinery(result.message);
  if (leakedMachinery.length > 0) {
    throw new Error(
      `Do not cite raw recording sequence numbers (${leakedMachinery.join(", ")}) in learner-facing prose. Refer to moments naturally (e.g. "your earlier draft", "your first run", "the final code") and keep numeric sequence numbers strictly in structured JSON fields.`,
    );
  }
  const seqs = new Set([0, ...a.events.map((e) => e.seq)]);
  const learners = buildAttemptLearnersMap(a);
  const validateCitations = (citations: z.infer<typeof citation>[]) => {
    for (const c of citations)
      if (!learners.get(c.messageId)?.includes(c.quote))
        throw new Error(
          "The reflection cited missing learner evidence. Retry the reply.",
        );
  };
  if (result.focus) validateReplayFocus(a, result.focus);
  const development = result.evaluation.development;
  if (development) {
    const ids = new Set(development.approaches.map((p) => p.id));
    const helpIds = new Set((a.javaHelp ?? []).map((h) => h.id));
    if (ids.size !== development.approaches.length)
      throw new Error("Approach IDs must be unique and stable.");
    for (const id of [
      development.baselineApproachId,
      development.activeApproachId,
      development.optimization.approachId,
      ...development.revisits.map((r) => r.approachId),
    ])
      if (id !== null && !ids.has(id))
        throw new Error("An approach reference is missing from development.");
    if (result.status === "ready" && !development.baselineApproachId)
      throw new Error(
        "Name the baseline approach supported by the ready checks.",
      );
    for (const p of development.approaches) {
      if (p.focus) validateReplayFocus(a, p.focus);
      if (p.origin === "recorded" && !p.focus)
        throw new Error("A recorded approach needs a replay anchor.");
      if (p.assistanceIds.some((id) => !helpIds.has(id)))
        throw new Error("An approach cited an unknown Java help question.");
      validateCitations(p.learnerEvidence);
      validateCitations(p.intent.evidence);
      if (p.origin === "learner-proposed" && !p.learnerEvidence.length)
        throw new Error("A proposed approach needs the learner's description.");
      if (
        ["confirmed", "corrected"].includes(p.intent.status) &&
        !p.intent.evidence.length
      )
        throw new Error(
          "Confirmed or corrected intent needs learner evidence; otherwise label it a hypothesis.",
        );
    }
    const revisits = new Map(development.revisits.map((r) => [r.id, r]));
    if (
      development.optimization.status === "demonstrated" &&
      !development.approaches.find(
        (p) => p.id === development.optimization.approachId,
      )?.learnerEvidence.length
    )
      throw new Error(
        "A demonstrated optimization needs learner evidence for that approach; a coach explanation alone is not demonstration.",
      );
    if (revisits.size !== development.revisits.length)
      throw new Error("Revisit IDs must be unique and stable.");
    for (const r of development.revisits) {
      validateCitations(r.learnerEvidence);
      if (
        (!r.evidence.length && !r.learnerEvidence.length) ||
        r.evidence.some((s) => !seqs.has(s))
      )
        throw new Error("A revisit needs valid recording or learner evidence.");
      if (r.status !== "open" && !r.learnerEvidence.length)
        throw new Error(
          "Resolving or dismissing a revisit requires learner evidence.",
        );
    }
    const previous =
      latestDevelopment(a) ?? a.reflection?.analysis?.development;
    for (const r of previous?.revisits ?? []) {
      if (r.status === "open" && !revisits.has(r.id))
        throw new Error(
          "Preserve outstanding revisit targets; resolve or dismiss them explicitly with evidence.",
        );
    }
    if (
      development.optimization.status === "offered" &&
      !development.revisits.some(
        (r) =>
          r.status === "open" &&
          ["optimization", "independent-recall"].includes(r.kind),
      )
    )
      throw new Error(
        "An optional optimization offer needs a saved future revisit target.",
      );
    validateCitations(development.baselineCorrection);
    const prior = latestReflection(a);
    if (
      prior?.status === "ready" &&
      previous &&
      (result.status !== "ready" ||
        development.baselineApproachId !== previous.baselineApproachId)
    ) {
      const newLearners = new Set(
        (a.reflection?.messages ?? [])
          .slice(
            (a.reflection?.messages ?? []).findIndex((m) => m.id === prior.id) +
              1,
          )
          .filter((m) => m.role === "user")
          .map((m) => m.id),
      );
      if (
        !development.baselineCorrection.some((c) =>
          newLearners.has(c.messageId),
        )
      )
        throw new Error(
          "Keep the established baseline ready during optional exploration; only new contradictory learner evidence can change it.",
        );
    }
  }
  const evalObj = result.evaluation as Partial<ReflectionResult["evaluation"]>;
  for (const m of evalObj.moments ?? [])
    if (
      !seqs.has(m.seq) ||
      (m.endSeq !== null && (!seqs.has(m.endSeq) || m.endSeq < m.seq))
    )
      throw new Error("The coach flagged an unknown recording moment.");
  for (const f of [...(evalObj.strengths ?? []), ...(evalObj.gaps ?? [])]) {
    if (!f.evidence.length && !f.learnerEvidence.length)
      throw new Error("A takeaway is missing evidence.");
    if (f.evidence.some((seq) => !seqs.has(seq)))
      throw new Error("A takeaway cited an unknown recording event.");
    validateCitations(f.learnerEvidence);
  }
  for (const [topic, c] of Object.entries(result.checks)) {
    validateCitations(c.evidence);
    if (c.recordingEvidence.some((seq) => !seqs.has(seq)))
      throw new Error("An explanation check cited an unknown recording event.");
    if (["explained", "needs-practice"].includes(c.status) && !c.evidence.length)
      throw new Error("An explanation check needs learner evidence.");
    if (c.status === "inferred" && !c.recordingEvidence.length)
      throw new Error("An inference needs supporting recording evidence.");
    if (c.status === "open" && !c.uncertainty?.trim())
      throw new Error(
        `The ${topic} explanation check is open: name the material uncertainty that remains.`,
      );
    if (["explained", "inferred"].includes(c.status) && c.uncertainty !== null)
      throw new Error(
        `The ${topic} explanation check is ${c.status}: set uncertainty to null, or leave it open if material uncertainty remains.`,
      );
  }
  if (
    result.status === "ready" &&
    Object.values(result.checks).some(
      (c) => !["explained", "inferred"].includes(c.status),
    )
  )
    throw new Error("The reflection still has unanswered explanation checks.");
  return result;
}

// Playback excludes pauses without rewriting the original recording.
export function recordingDuration(a: Attempt) {
  return a.events.reduce(
    (end, e) => Math.max(end, solvingTime(a, e.at)),
    Math.max(1, solvingTime(a, a.endedAt ?? a.deadline)),
  );
}
export function timeAtSequence(a: Attempt, seq: number) {
  return seq === 0
    ? 0
    : solvingTime(a, a.events.find((e) => e.seq === seq)?.at ?? a.createdAt);
}
export function focusTimes(a: Attempt, focus: ReplayFocus): [number, number] {
  return [timeAtSequence(a, focus.startSeq), timeAtSequence(a, focus.endSeq)];
}
export function validateReplayFocus(a: Attempt, focus: ReplayFocus) {
  const seqs = new Set([0, ...a.events.map((e) => e.seq)]);
  if (
    !seqs.has(focus.startSeq) ||
    !seqs.has(focus.endSeq) ||
    focus.endSeq < focus.startSeq ||
    (focus.mode === "snapshot"
      ? focus.startSeq !== focus.endSeq
      : focus.startSeq === focus.endSeq)
  )
    throw new Error("The coach selected an invalid recording range.");
  if (
    focus.pauseSeq != null &&
    (!seqs.has(focus.pauseSeq) ||
      focus.pauseSeq < focus.startSeq ||
      focus.pauseSeq > focus.endSeq)
  )
    throw new Error(
      "The pause point must be a recorded snapshot within the selected range.",
    );
  return focus;
}
// Older replies did not nominate a pause point. Prefer the last changed code
// in their range, then the end snapshot if the range contains no edits.
export function replayPauseSequence(a: Attempt, focus: ReplayFocus) {
  if (
    focus.pauseSeq != null &&
    focus.pauseSeq >= focus.startSeq &&
    focus.pauseSeq <= focus.endSeq &&
    (focus.pauseSeq === 0 || a.events.some((e) => e.seq === focus.pauseSeq))
  )
    return focus.pauseSeq;
  return (
    a.events.findLast(
      (e) =>
        e.type === "edit" && e.seq >= focus.startSeq && e.seq <= focus.endSeq,
    )?.seq ?? focus.endSeq
  );
}
export function coachReplayState(a: Attempt, focus: ReplayFocus) {
  const range = focusTimes(a, focus),
    pauseSeq = replayPauseSequence(a, focus);
  const playing = focus.mode !== "snapshot" && range[1] > range[0];
  const seq = playing ? focus.startSeq : pauseSeq;
  return {
    range,
    pauseSeq,
    seq,
    at: timeAtSequence(a, seq),
    playing,
    loop: playing,
  };
}
export function playbackPosition(
  from: number,
  elapsed: number,
  start: number,
  end: number,
  loop: boolean,
) {
  if (end <= start) return { at: start, playing: false };
  const at = Math.max(start, from) + Math.max(0, elapsed);
  return loop
    ? {
        at: Math.min(end, start + ((at - start) % (end - start + 800))),
        playing: true,
      }
    : { at: Math.min(at, end), playing: at < end };
}
