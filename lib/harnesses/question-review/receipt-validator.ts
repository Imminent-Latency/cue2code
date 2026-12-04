import type { z } from "zod";
import {
  questionJudgmentOutputSchema,
  type QuestionAnswer,
  type QuestionRefs,
  type QuestionReview,
} from "../../question-review";
import {
  buildAttemptLearnerAliases,
  buildAttemptLearnersMap,
} from "../../reflection";
import type { ResearchSource } from "../../research-types";
import type { Attempt } from "../../types";

type QuestionJudgmentOutput = z.infer<typeof questionJudgmentOutputSchema>;

function normQuote(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Collects deduplicated verified ResearchSources across prior Question Review state,
 * pre-completed solvingChunks, prior delivered/attached Java/C++ help lookups, and stage research.
 */
export function collectVerifiedReviewSources(
  attempt: Attempt,
  previous?: QuestionReview,
  stageSources: ResearchSource[] = [],
): ResearchSource[] {
  const deduped = new Map<string, ResearchSource>();
  const push = (s?: ResearchSource) => {
    if (!s?.url) return;
    const key = `${s.url}:${s.digest ?? ""}`;
    if (!deduped.has(key)) {
      deduped.set(key, s);
    }
  };
  for (const s of previous?.sources ?? []) push(s);
  for (const chunk of attempt.solvingChunks ?? []) {
    for (const s of chunk.sources ?? []) push(s);
  }
  for (const help of attempt.javaHelp ?? []) {
    if (!help.deliveredAt) continue;
    for (const s of help.research?.sources ?? []) push(s);
  }
  for (const s of stageSources) push(s);
  return [...deduped.values()];
}

export function collectVerifiedReviewUrls(
  attempt: Attempt,
  previous?: QuestionReview,
  stageSources: ResearchSource[] = [],
): Set<string> {
  const urls = new Set(
    collectVerifiedReviewSources(attempt, previous, stageSources).map((s) => s.url),
  );
  for (const help of attempt.javaHelp ?? []) {
    if (!help.deliveredAt) continue;
    for (const url of help.sources ?? []) {
      if (url) urls.add(url);
    }
  }
  return urls;
}

/**
 * Resolves a Java/C++ assistance reference ID or alias (`H1`..`Hn`) to its canonical
 * `attempt.javaHelp[].id`, or `undefined` if no match exists.
 */
export function resolveAssistanceId(
  attempt: Attempt,
  idOrAlias: string,
): string | undefined {
  const clean = idOrAlias.trim();
  if (!clean) return undefined;
  const helpItems = attempt.javaHelp ?? [];
  for (let idx = 0; idx < helpItems.length; idx++) {
    const item = helpItems[idx]!;
    if (item.id === clean || `H${idx + 1}` === clean) {
      return item.id;
    }
  }
  return undefined;
}

/**
 * Resolves learner quote citations against user reflection messages (including aliases U1..Un
 * and intake text) as well as learner help questions (raw id or H1..Hn), while strictly rejecting
 * assistant messages, delivered help answers, or ungrounded quotes.
 */
export function resolveLearnerQuoteMatch(
  attempt: Attempt,
  messageId: string,
  quote: string,
): { matched: boolean; canonicalId?: string } {
  const cleanId = messageId.trim();
  const cleanQuote = normQuote(quote);
  if (!cleanId || !cleanQuote) return { matched: false };

  const helpItems = attempt.javaHelp ?? [];
  const helpAliasMap = new Map<string, { id: string; question: string }>();
  helpItems.forEach((h, idx) => {
    helpAliasMap.set(h.id, { id: h.id, question: h.question });
    helpAliasMap.set(`H${idx + 1}`, { id: h.id, question: h.question });
  });
  const helpHit = helpAliasMap.get(cleanId);
  if (helpHit) {
    if (normQuote(helpHit.question).includes(cleanQuote)) {
      return { matched: true, canonicalId: helpHit.id };
    }
    return { matched: false };
  }

  // Strictly block assistant reflection messages (raw IDs or A1..An aliases).
  const messages = attempt.reflection?.messages ?? [];
  const assistantIds = new Set<string>();
  let aIdx = 0;
  for (const m of messages) {
    if (m.role === "assistant") {
      aIdx++;
      assistantIds.add(m.id);
      assistantIds.add(`A${aIdx}`);
    }
  }
  if (assistantIds.has(cleanId)) {
    return { matched: false };
  }

  const learnersMap = buildAttemptLearnersMap(attempt);
  const aliases = buildAttemptLearnerAliases(attempt);
  const canonicalId = aliases.get(cleanId) ?? cleanId;
  const learnerText = learnersMap.get(canonicalId);
  if (learnerText !== undefined && normQuote(learnerText).includes(cleanQuote)) {
    return { matched: true, canonicalId };
  }

  return { matched: false };
}

/**
 * Sanitizes `technicalClaims` emitted inside internal Question Review stages (`question-analysis` /
 * `question-judgment`) against the merged verified source bundle before `validateOutput()` and
 * `research.finish()` run, resolving URL-as-sourceId slips and downgrading unsupported basis/use.
 */
export function sanitizeTechnicalClaimsForReview(
  value: unknown,
  verifiedSources: ResearchSource[],
): { value: unknown; notes: string[] } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { value, notes: [] };
  }
  const obj = value as Record<string, unknown>;
  if (!Array.isArray(obj.technicalClaims)) {
    return { value, notes: [] };
  }

  const byId = new Map(verifiedSources.map((s) => [s.id, s]));
  const byUrl = new Map(verifiedSources.map((s) => [s.url, s]));
  const notes: string[] = [];
  const cloned = structuredClone(obj) as Record<string, any>;

  cloned.technicalClaims = cloned.technicalClaims.map((rawClaim: any) => {
    if (!rawClaim || typeof rawClaim !== "object") return rawClaim;
    const claim = { ...rawClaim };
    const rawIds: string[] = Array.isArray(claim.sourceIds)
      ? claim.sourceIds.map((x: unknown) => String(x ?? "").trim()).filter(Boolean)
      : [];
    const resolvedSources: ResearchSource[] = [];
    const resolvedIds: string[] = [];

    for (const sid of rawIds) {
      const matched = byId.get(sid) ?? byUrl.get(sid);
      if (matched) {
        resolvedSources.push(matched);
        resolvedIds.push(matched.id);
      } else {
        notes.push(`Removed unknown technicalClaim sourceId "${sid}".`);
      }
    }
    claim.sourceIds = [...new Set(resolvedIds)];

    if (
      claim.basis === "documented" &&
      !resolvedSources.some((s) => s.kind === "official-docs")
    ) {
      claim.basis = "unverified";
      notes.push("Downgraded documented claim without official-docs receipt to unverified.");
    }
    if (
      claim.basis === "implementation-derived" &&
      !resolvedSources.some((s) => s.kind === "official-source")
    ) {
      claim.basis = "unverified";
      notes.push(
        "Downgraded implementation-derived claim without official-source receipt to unverified.",
      );
    }
    if (
      claim.use === "assessment" &&
      (claim.basis === "unverified" ||
        !resolvedSources.some((s) => s.kind !== "secondary"))
    ) {
      claim.use = "context";
      notes.push("Demoted unverified/secondary assessment technicalClaim to context.");
    }
    return claim;
  });

  return { value: cloned, notes };
}

function refsEvidenceCount(r: QuestionRefs): number {
  return (
    r.sequences.length +
    r.learner.length +
    r.assistanceIds.length +
    r.sourceUrls.length
  );
}

function sanitizeRefsInPlace(
  attempt: Attempt,
  refs: QuestionRefs,
  verifiedUrls: Set<string>,
  label: string,
  notes: string[],
) {
  refs.learner = refs.learner.map((c) => {
    const res = resolveLearnerQuoteMatch(attempt, c.messageId, c.quote);
    return res.matched && res.canonicalId
      ? { ...c, messageId: res.canonicalId }
      : c;
  });
  refs.assistanceIds = [
    ...new Set(
      refs.assistanceIds.map((id) => resolveAssistanceId(attempt, id) ?? id),
    ),
  ];
  const keptUrls: string[] = [];
  for (const url of refs.sourceUrls) {
    if (verifiedUrls.has(url)) {
      keptUrls.push(url);
    } else {
      notes.push(`${label}: stripped unretrieved sourceUrl "${url}".`);
    }
  }
  refs.sourceUrls = [...new Set(keptUrls)];
}

/**
 * Normalizes Stage-2 candidate answers against verified receipts and fills missing
 * provisional `uncertainty` instead of crashing after 120s of multi-stage work.
 */
export function sanitizeStageAnswers(
  attempt: Attempt,
  answers: QuestionAnswer[],
  verifiedUrls: Set<string>,
): { answers: QuestionAnswer[]; notes: string[] } {
  const cloned = structuredClone(answers);
  const notes: string[] = [];

  for (const ans of cloned) {
    sanitizeRefsInPlace(attempt, ans.supporting, verifiedUrls, ans.questionId, notes);
    sanitizeRefsInPlace(attempt, ans.conflicting, verifiedUrls, ans.questionId, notes);

    if (
      (ans.classification === "plausible" || ans.classification === "unresolved") &&
      !ans.uncertainty
    ) {
      ans.uncertainty =
        ans.alternatives[0] ??
        "Further evidence is needed to confirm this interpretation.";
      notes.push(`${ans.questionId}: populated missing provisional uncertainty.`);
    }

    if (
      (ans.classification === "observed" ||
        ans.classification === "supported-inference") &&
      refsEvidenceCount(ans.supporting) === 0
    ) {
      ans.classification = "unresolved";
      ans.uncertainty =
        "Official documentation source was not retrieved during this review.";
      notes.push(
        `${ans.questionId}: downgraded unsupported observed/inferred answer to unresolved.`,
      );
    }
  }

  return { answers: cloned, notes };
}

/**
 * Normalizes Stage-3 judge verdicts against verified receipts and safely demotes
 * unsupported `worth-sharing` findings to `background`/`deferred` rather than discarding the review.
 */
export function sanitizeStageJudgment(
  attempt: Attempt,
  judgment: QuestionJudgmentOutput,
  verifiedUrls: Set<string>,
): { judgment: QuestionJudgmentOutput; notes: string[] } {
  const cloned = structuredClone(judgment);
  const notes: string[] = [];

  for (const v of cloned.verdicts) {
    sanitizeRefsInPlace(attempt, v.supporting, verifiedUrls, v.questionId, notes);
    sanitizeRefsInPlace(attempt, v.conflicting, verifiedUrls, v.questionId, notes);

    if (
      (v.classification === "plausible" || v.classification === "unresolved") &&
      !v.uncertainty
    ) {
      v.uncertainty =
        v.alternatives[0] ??
        "Further evidence is needed to confirm this interpretation.";
      notes.push(`${v.questionId}: populated missing provisional uncertainty.`);
    }

    if (
      (v.classification === "observed" ||
        v.classification === "supported-inference") &&
      refsEvidenceCount(v.supporting) === 0
    ) {
      v.classification = "unresolved";
      v.decision = "needs-evidence";
      v.missingEvidence = "technical";
      v.disposition = "deferred";
      v.coachingRole = "background";
      v.uncertainty =
        "Official documentation source was not retrieved during this review.";
      notes.push(
        `${v.questionId}: demoted verdict without verified receipt to deferred/background.`,
      );
    }

    if (
      v.coachingRole === "worth-sharing" &&
      (v.disposition !== "resolved-internally" ||
        (v.decision !== "accept" && v.decision !== "qualify"))
    ) {
      v.coachingRole = "background";
      v.disposition = "deferred";
      notes.push(
        `${v.questionId}: demoted unverified worth-sharing verdict to background/deferred.`,
      );
    }
  }

  return { judgment: cloned, notes };
}
