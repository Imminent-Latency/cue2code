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

function boundedLevenshtein(a: string, b: string, maxDist = 2): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = new Array<number>(n + 1).fill(maxDist + 1);
    curr[0] = i;
    const jStart = Math.max(1, i - maxDist);
    const jEnd = Math.min(n, i + maxDist);
    let rowMin = curr[0];
    for (let j = jStart; j <= jEnd; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(
        prev[j]! + 1,
        curr[j - 1]! + 1,
        prev[j - 1]! + cost,
      );
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[n]!;
}

function matchTextWithSnap(rawText: string, rawQuote: string): string | null {
  const normT = normQuote(rawText);
  const normQ = normQuote(rawQuote);
  if (!normT || !normQ) return null;
  if (normT.includes(normQ)) {
    return rawQuote;
  }
  const lowerT = normT.toLowerCase();
  const lowerQ = normQ.toLowerCase();
  const ciIdx = lowerT.indexOf(lowerQ);
  if (ciIdx !== -1) {
    return normT.slice(ciIdx, ciIdx + normQ.length);
  }
  if (/(?:…|\.\.\.)/.test(normQ)) {
    const parts = lowerQ
      .split(/\s*(?:…|\.\.\.)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2 && parts.every((p) => p.length >= 6)) {
      let cursor = 0;
      let firstIdx = -1;
      let lastEndIdx = 0;
      let allMatched = true;
      for (const part of parts) {
        const idx = lowerT.indexOf(part, cursor);
        if (idx === -1) {
          allMatched = false;
          break;
        }
        if (firstIdx === -1) firstIdx = idx;
        cursor = idx + part.length;
        lastEndIdx = cursor;
      }
      if (allMatched && firstIdx >= 0) {
        return lastEndIdx - firstIdx <= 280
          ? normT.slice(firstIdx, lastEndIdx)
          : normT.slice(firstIdx, firstIdx + parts[0]!.length);
      }
    }
  }
  if (normQ.length >= 10 && normT.length <= Math.max(normQ.length + 12, 160)) {
    const dist = boundedLevenshtein(lowerT, lowerQ, 2);
    if (dist <= 2 && dist / Math.max(normT.length, normQ.length) <= 0.12) {
      return normT;
    }
  }
  return null;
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
  if (clean.length >= 20) {
    const cleanLower = clean.toLowerCase();
    const matches = helpItems.filter(
      (item) => boundedLevenshtein(item.id.toLowerCase(), cleanLower, 2) <= 2,
    );
    if (matches.length === 1) {
      return matches[0]!.id;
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
): { matched: boolean; canonicalId?: string; canonicalQuote?: string } {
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
    const snapped = matchTextWithSnap(helpHit.question, quote);
    if (snapped !== null) {
      return { matched: true, canonicalId: helpHit.id, canonicalQuote: snapped };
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
  if (learnerText !== undefined) {
    const snapped = matchTextWithSnap(learnerText, quote);
    if (snapped !== null) {
      return { matched: true, canonicalId, canonicalQuote: snapped };
    }
    return { matched: false };
  }

  // UUID-typo recovery for known learner IDs (min length 20 chars)
  if (cleanId.length >= 20) {
    const cleanLower = cleanId.toLowerCase();
    const idMatches = [...learnersMap.entries()].filter(
      ([id]) => boundedLevenshtein(id.toLowerCase(), cleanLower, 2) <= 2,
    );
    if (idMatches.length === 1) {
      const [matchedId, matchedText] = idMatches[0]!;
      const snapped = matchTextWithSnap(matchedText, quote);
      if (snapped !== null) {
        return { matched: true, canonicalId: matchedId, canonicalQuote: snapped };
      }
    }
  }

  // Unique exact/normalized quote fallback (strictly rejecting assistant/help-answer matches)
  if (cleanQuote.length >= 10) {
    const lowerCleanQuote = cleanQuote.toLowerCase();
    const matchesAssistantOrAnswer =
      messages.some(
        (m) =>
          m.role === "assistant" &&
          normQuote(m.text).toLowerCase().includes(lowerCleanQuote),
      ) ||
      helpItems.some((h) =>
        normQuote(h.answer ?? "").toLowerCase().includes(lowerCleanQuote),
      );
    if (!matchesAssistantOrAnswer) {
      const quoteMatches: Array<{ id: string; quote: string }> = [];
      for (const [id, text] of learnersMap.entries()) {
        const snapped = matchTextWithSnap(text, quote);
        if (snapped !== null) {
          quoteMatches.push({ id, quote: snapped });
        }
      }
      if (quoteMatches.length === 1) {
        return {
          matched: true,
          canonicalId: quoteMatches[0]!.id,
          canonicalQuote: quoteMatches[0]!.quote,
        };
      }
    }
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

  cloned.technicalClaims = cloned.technicalClaims.slice(0, 12).map((rawClaim: any) => {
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
    claim.sourceIds = [...new Set(resolvedIds)].slice(0, 8);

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
      claim.use = "explanation";
      notes.push("Demoted unverified/secondary assessment technicalClaim to explanation.");
    }
    return claim;
  });

  return { value: cloned, notes };
}

/**
 * Resolves case-insensitive / short prefix aliases (e.g. "q7" -> "q7-correctness-final")
 * in `coverage[].questionIds` when unique, and drops dangling nonexistent IDs.
 */
export function normalizeCoverageQuestionIds(
  coverage: unknown,
  knownIds: Set<string>,
): void {
  if (!Array.isArray(coverage)) return;
  const knownList = [...knownIds];
  const lowerToCanonical = new Map<string, string>();
  for (const id of knownList) {
    lowerToCanonical.set(id.toLowerCase(), id);
  }

  for (const entry of coverage) {
    if (!entry || typeof entry !== "object" || !Array.isArray((entry as any).questionIds)) {
      continue;
    }
    const rawIds = (entry as any).questionIds as unknown[];
    const normalized: string[] = [];
    const seen = new Set<string>();
    const push = (id: string) => {
      if (!seen.has(id)) {
        seen.add(id);
        normalized.push(id);
      }
    };

    for (const raw of rawIds) {
      const qid = String(raw ?? "").trim();
      if (!qid) continue;
      if (knownIds.has(qid)) {
        push(qid);
        continue;
      }
      const lower = qid.toLowerCase();
      const ciHit = lowerToCanonical.get(lower);
      if (ciHit) {
        push(ciHit);
        continue;
      }
      const prefixMatches = knownList.filter((id) => {
        const l = id.toLowerCase();
        return l.startsWith(`${lower}-`) || l.startsWith(`${lower}_`);
      });
      if (prefixMatches.length === 1) {
        push(prefixMatches[0]!);
      }
    }
    (entry as any).questionIds = normalized;
  }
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
    if (!res.matched) return c;
    return {
      ...c,
      ...(res.canonicalId ? { messageId: res.canonicalId } : {}),
      ...(res.canonicalQuote !== undefined ? { quote: res.canonicalQuote } : {}),
    };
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
 * Deterministically normalizes a Stage-2 QuestionAnswer item against state-machine invariants.
 */
export function normalizeAnswerInPlace(
  ans: Record<string, any>,
  qKind?: string,
): string[] {
  const notes: string[] = [];
  const label = String(ans.questionId ?? "answer");

  if (
    qKind === "intent" &&
    ans.classification === "observed" &&
    !(Array.isArray(ans.supporting?.learner) && ans.supporting.learner.length > 0)
  ) {
    ans.classification = "plausible";
    notes.push(
      `${label}: demoted observed intent answer without learner quote to plausible.`,
    );
  }

  const sup = ans.supporting;
  const supCount =
    (Array.isArray(sup?.sequences) ? sup.sequences.length : 0) +
    (Array.isArray(sup?.learner) ? sup.learner.length : 0) +
    (Array.isArray(sup?.assistanceIds) ? sup.assistanceIds.length : 0) +
    (Array.isArray(sup?.sourceUrls) ? sup.sourceUrls.length : 0);
  if (
    (ans.classification === "observed" ||
      ans.classification === "supported-inference") &&
    supCount === 0
  ) {
    const prose = `${String(ans.answer ?? "")} ${String(ans.justification ?? "")}`;
    const referencesFinalCode =
      qKind !== "intent" &&
      (/\bfinal\s+(?:source|code|solution)\b/i.test(prose) || /`[^`]{2,}`/.test(prose));
    if (referencesFinalCode && sup && Array.isArray(sup.sequences)) {
      sup.sequences.push(0);
      notes.push(`${label}: anchored final-source observation to seq 0.`);
    } else {
      ans.classification = "unresolved";
      notes.push(`${label}: downgraded empty-supporting observed/inferred answer to unresolved.`);
    }
  }

  if (
    (ans.classification === "plausible" || ans.classification === "unresolved") &&
    (!ans.uncertainty || !String(ans.uncertainty).trim())
  ) {
    ans.uncertainty =
      (Array.isArray(ans.alternatives) && ans.alternatives[0]) ||
      "Further evidence is needed to confirm this interpretation.";
    notes.push(`${label}: populated missing provisional uncertainty.`);
  }

  return notes;
}

/**
 * Deterministically repairs self-contradictory Stage-3 verdict state transitions
 * (`decision`, `missingEvidence`, `disposition`, `coachingRole`, and intent observation rules)
 * without fabricating evidence.
 */
export function normalizeJudgmentVerdictInPlace(
  v: Record<string, any>,
  qKind?: string,
): string[] {
  const notes = normalizeAnswerInPlace(v, qKind);
  const label = String(v.questionId ?? "verdict");

  const sup = v.supporting;
  const supCount =
    (Array.isArray(sup?.sequences) ? sup.sequences.length : 0) +
    (Array.isArray(sup?.learner) ? sup.learner.length : 0) +
    (Array.isArray(sup?.assistanceIds) ? sup.assistanceIds.length : 0) +
    (Array.isArray(sup?.sourceUrls) ? sup.sourceUrls.length : 0);
  if (
    v.classification === "unresolved" &&
    supCount === 0 &&
    v.decision === "accept"
  ) {
    v.decision = "needs-evidence";
    v.disposition = "deferred";
    v.coachingRole = "background";
    notes.push(`${label}: demoted unresolved empty-supporting accept verdict to needs-evidence.`);
  }

  if (qKind === "technical" && v.missingEvidence === "learner") {
    v.missingEvidence = v.decision === "needs-evidence" ? "technical" : "none";
    notes.push(`${label}: remapped technical missingEvidence=learner -> ${v.missingEvidence}.`);
  }

  if (v.decision === "accept" && v.missingEvidence !== "none") {
    if (
      v.disposition === "resolved-internally" &&
      v.missingEvidence === "learner" &&
      qKind !== "technical"
    ) {
      v.decision = "qualify";
      notes.push(`${label}: demoted accept with missingEvidence=learner to qualify.`);
    } else if (v.disposition === "resolved-internally") {
      v.missingEvidence = "none";
      notes.push(`${label}: cleared missingEvidence to none on accepted resolved-internally verdict.`);
    } else {
      v.decision = "qualify";
      notes.push(`${label}: demoted accept with missingEvidence=${v.missingEvidence} to qualify.`);
    }
  }

  if (v.decision === "needs-evidence" && v.missingEvidence === "none") {
    v.missingEvidence =
      v.disposition === "ask-user"
        ? "learner"
        : qKind === "technical"
          ? "technical"
          : "recording";
    notes.push(`${label}: populated missingEvidence=${v.missingEvidence} for needs-evidence verdict.`);
  }

  if (
    v.disposition === "ask-user" &&
    (qKind === "technical" ||
      v.missingEvidence === "recording" ||
      v.missingEvidence === "technical")
  ) {
    v.disposition = "deferred";
    v.coachingRole = "background";
    notes.push(`${label}: converted invalid ask-user disposition to deferred/background.`);
  }

  if (
    (v.decision === "reject" || v.decision === "needs-evidence") &&
    v.disposition === "resolved-internally"
  ) {
    v.disposition = "deferred";
    v.coachingRole = "background";
    notes.push(`${label}: converted ${v.decision} resolved-internally verdict to deferred/background.`);
  }

  if (v.disposition === "superseded") {
    if (v.coachingRole !== "superseded") {
      v.coachingRole = "superseded";
      notes.push(`${label}: aligned coachingRole=superseded with disposition.`);
    }
  } else {
    if (v.coachingRole === "superseded") {
      v.coachingRole = "background";
      notes.push(`${label}: cleared stale coachingRole=superseded.`);
    }
    if (v.disposition === "deferred") {
      if (v.coachingRole !== "background") {
        v.coachingRole = "background";
        notes.push(`${label}: aligned deferred coachingRole=background.`);
      }
    } else if (v.disposition === "resolved-internally") {
      if (
        v.coachingRole !== "worth-sharing" &&
        v.coachingRole !== "background"
      ) {
        v.coachingRole = "background";
        notes.push(`${label}: aligned resolved-internally coachingRole=background.`);
      }
      if (
        v.coachingRole === "worth-sharing" &&
        v.decision !== "accept" &&
        v.decision !== "qualify"
      ) {
        v.coachingRole = "background";
        notes.push(`${label}: downgraded unverified worth-sharing to background.`);
      }
    } else if (v.disposition === "ask-user") {
      if (
        v.coachingRole !== "blocking-question" &&
        v.coachingRole !== "context-question"
      ) {
        v.coachingRole = "context-question";
        notes.push(`${label}: aligned ask-user coachingRole=context-question.`);
      }
    }
  }

  return notes;
}

/**
 * Normalizes Stage-2 candidate answers against verified receipts and fills missing
 * provisional `uncertainty` instead of crashing after 120s of multi-stage work.
 */
export function sanitizeStageAnswers(
  attempt: Attempt,
  answers: QuestionAnswer[],
  verifiedUrls: Set<string>,
  questionKinds?: Map<string, string>,
): { answers: QuestionAnswer[]; notes: string[] } {
  const cloned = structuredClone(answers);
  const notes: string[] = [];

  for (const ans of cloned) {
    sanitizeRefsInPlace(attempt, ans.supporting, verifiedUrls, ans.questionId, notes);
    sanitizeRefsInPlace(attempt, ans.conflicting, verifiedUrls, ans.questionId, notes);
    notes.push(
      ...normalizeAnswerInPlace(ans as Record<string, any>, questionKinds?.get(ans.questionId)),
    );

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
  questionKinds?: Map<string, string>,
): { judgment: QuestionJudgmentOutput; notes: string[] } {
  const cloned = structuredClone(judgment);
  const notes: string[] = [];

  for (const v of cloned.verdicts) {
    sanitizeRefsInPlace(attempt, v.supporting, verifiedUrls, v.questionId, notes);
    sanitizeRefsInPlace(attempt, v.conflicting, verifiedUrls, v.questionId, notes);
    notes.push(
      ...normalizeJudgmentVerdictInPlace(v as Record<string, any>, questionKinds?.get(v.questionId)),
    );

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

  if (
    cloned.coverageComplete &&
    (cloned.missingQuestions.length > 0 || cloned.refreshIds.length > 0)
  ) {
    cloned.coverageComplete = false;
    notes.push("Aligned coverageComplete=false with pending missingQuestions/refreshIds.");
  }

  return { judgment: cloned, notes };
}
