import type { AgentEvidence } from "../../agent-evidence";
import { referenceEvidence } from "../../java-help";
import {
  buildAttemptLearnerAliases,
  buildAttemptLearnersMap,
} from "../../reflection";
import type { Attempt } from "../../types";
import { issueFingerprint, type AuditIssueV2 } from "./types";

export type HydrationReport = {
  hydratedSeqs: number[];
  unavailableSeqs: Array<{ seq: number; reason: string }>;
  blockingIssues: AuditIssueV2[];
  advisoryIssues: AuditIssueV2[];
  durationMs: number;
};

const ELEMENTARY_STDLIB_PATTERNS = [
  /\binteger\.(min|max|min_value|max_value|parseint|compare|valueof|tostring)\b/i,
  /\bmath\.(min|max|abs|ceildiv|floordiv|sqrt|pow)\b/i,
  /\bstring\.(tochararray|length|charat|substring|equals|valueof|isempty)\b/i,
  /\barrays\.(sort|fill|copyof|aslist)\b/i,
  /\bcollections\.(sort|reverse|max|min)\b/i,
  /\b(hashmap|hashset|arraylist|linkedlist|priorityqueue|arraydeque|treemap|treeset|stringbuilder)\b/i,
  /\bstd::(vector|unordered_map|unordered_set|map|set|sort|min|max|deque|priority_queue|string)\b/i,
  /\bo\((1|n|log n|n log n)\)\b/i,
];

const NON_TRIVIAL_VERSIONED_PATTERNS = [
  /\bjava\s*(21|22|23|24|25)\b/i,
  /\bc\+\+\s*(20|23|26)\b/i,
  /\bsequenced(collection|map|set)\b/i,
  /\bstd::views\b|\bstd::ranges::to\b|\bstd::expected\b|\bstd::mdspan\b/i,
  /\boverload\b|\bsignature\b|\bthrows?\s+\w+exception\b/i,
];

const DOC_TITLE_VERSION_NOISE =
  /\b(?:supplied\s+)?(?:java|jdk)\s*2\d\s+(?:[\w.$]+\s+)?doc(?:umentation|s)?\b/gi;

export function isNonTrivialVersionedApi(text: string): boolean {
  if (!text.trim()) return false;
  const stripped = text.replace(DOC_TITLE_VERSION_NOISE, "");
  return NON_TRIVIAL_VERSIONED_PATTERNS.some((p) => p.test(stripped));
}

/**
 * Returns true if the message describes an elementary stdlib API or standard Big-O fact
 * that should NOT trigger a missing-evidence citation block unless factually wrong.
 */
export function isElementaryTechnicalFact(text: string): boolean {
  if (!text.trim()) return false;
  if (isNonTrivialVersionedApi(text)) {
    return false;
  }
  return ELEMENTARY_STDLIB_PATTERNS.some((p) => p.test(text));
}

function pushPositiveSeq(set: Set<number>, val: unknown) {
  if (typeof val === "number" && Number.isInteger(val) && val > 0) {
    set.add(val);
  }
}

/** Collects all positive recording sequence numbers referenced in structured fields and prose. */
export function extractReferencedSequences(candidate: unknown): number[] {
  const seqs = new Set<number>();
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return [];
  }
  const c = candidate as Record<string, any>;

  if (c.focus && typeof c.focus === "object") {
    pushPositiveSeq(seqs, c.focus.startSeq);
    pushPositiveSeq(seqs, c.focus.endSeq);
    pushPositiveSeq(seqs, c.focus.pauseSeq);
  }

  if (c.checks && typeof c.checks === "object") {
    for (const k of ["approach", "timeComplexity", "spaceComplexity"]) {
      const rec = c.checks[k]?.recordingEvidence;
      if (Array.isArray(rec)) {
        for (const s of rec) pushPositiveSeq(seqs, s);
      }
    }
  }

  const dev = c.development ?? c.evaluation?.development;
  if (dev && typeof dev === "object") {
    if (Array.isArray(dev.approaches)) {
      for (const app of dev.approaches) {
        if (!app || typeof app !== "object") continue;
        pushPositiveSeq(seqs, app.startSeq);
        pushPositiveSeq(seqs, app.endSeq);
        if (app.focus && typeof app.focus === "object") {
          pushPositiveSeq(seqs, app.focus.startSeq);
          pushPositiveSeq(seqs, app.focus.endSeq);
        }
      }
    }
    if (Array.isArray(dev.revisits)) {
      for (const rev of dev.revisits) {
        if (!rev || typeof rev !== "object") continue;
        pushPositiveSeq(seqs, rev.seq);
        pushPositiveSeq(seqs, rev.startSeq);
        pushPositiveSeq(seqs, rev.endSeq);
      }
    }
  }

  if (Array.isArray(c.evaluation?.moments)) {
    for (const m of c.evaluation.moments) {
      if (!m || typeof m !== "object") continue;
      pushPositiveSeq(seqs, m.seq);
      pushPositiveSeq(seqs, m.endSeq);
    }
  }

  for (const list of [c.evaluation?.strengths, c.evaluation?.gaps]) {
    if (Array.isArray(list)) {
      for (const f of list) {
        if (Array.isArray(f?.evidence)) {
          for (const s of f.evidence) pushPositiveSeq(seqs, s);
        }
      }
    }
  }

  if (typeof c.message === "string") {
    for (const match of c.message.matchAll(/\bseq(?:uence)?\s*#?\s*(\d+)\b/gi)) {
      const n = Number(match[1]);
      pushPositiveSeq(seqs, n);
    }
  }

  return [...seqs];
}

function collectRawSeqMentions(candidate: unknown): Array<{ seq: number; fieldPath: string }> {
  const out: Array<{ seq: number; fieldPath: string }> = [];
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return out;
  }
  const c = candidate as Record<string, any>;
  if (c.focus && typeof c.focus === "object") {
    for (const key of ["startSeq", "endSeq", "pauseSeq"]) {
      if (typeof c.focus[key] === "number" && Number.isInteger(c.focus[key])) {
        out.push({ seq: c.focus[key], fieldPath: "focus" });
      }
    }
  }
  if (c.checks && typeof c.checks === "object") {
    for (const k of ["approach", "timeComplexity", "spaceComplexity"]) {
      const rec = c.checks[k]?.recordingEvidence;
      if (Array.isArray(rec)) {
        for (const s of rec) {
          if (typeof s === "number" && Number.isInteger(s)) {
            out.push({ seq: s, fieldPath: `checks.${k}` });
          }
        }
      }
    }
  }
  const dev = c.development ?? c.evaluation?.development;
  if (dev && typeof dev === "object" && Array.isArray(dev.approaches)) {
    for (const app of dev.approaches) {
      if (!app || typeof app !== "object") continue;
      if (typeof app.startSeq === "number") {
        out.push({ seq: app.startSeq, fieldPath: "evaluation.development" });
      }
      if (typeof app.endSeq === "number") {
        out.push({ seq: app.endSeq, fieldPath: "evaluation.development" });
      }
    }
  }
  return out;
}

export function hasAcceptedSubmission(attempt: Attempt): boolean {
  return (attempt.jobs ?? []).some((job) => {
    if (job.kind !== "submit") return false;
    const verdict = String(
      job.summary?.verdict ??
        (job.result as Record<string, unknown> | undefined)?.status_msg ??
        "",
    )
      .trim()
      .toLowerCase();
    return verdict === "accepted";
  });
}

function normText(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

function buildLearnerMessageIndex(attempt: Attempt, context?: unknown): {
  learnerById: Map<string, string>;
  assistantIds: Set<string>;
} {
  const learnerById = new Map<string, string>(buildAttemptLearnersMap(attempt));
  for (const [alias, targetId] of buildAttemptLearnerAliases(attempt).entries()) {
    const resolved = learnerById.get(targetId);
    if (resolved !== undefined) learnerById.set(alias, resolved);
  }
  const assistantIds = new Set<string>();

  const messages = attempt.reflection?.messages ?? [];
  let aIdx = 0;
  for (const m of messages) {
    if (m.role === "assistant") {
      aIdx++;
      assistantIds.add(m.id);
      assistantIds.add(`A${aIdx}`);
    }
  }

  // Include intake reflections if present (`attempt.reflection.intake` and flat fields)
  const refObj = attempt.reflection as Record<string, any> | undefined;
  const intakeObj = (attempt.reflection?.intake ?? refObj) as Record<string, any> | undefined;
  if (intakeObj) {
    const intakeParts = [
      intakeObj.intendedImplementation,
      intakeObj.approach,
      intakeObj.timeComplexity,
      intakeObj.spaceComplexity,
      intakeObj.understanding,
      intakeObj.notes,
      intakeObj.answer,
      intakeObj.familiarity,
    ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);
    if (intakeParts.length > 0) {
      const combined = intakeParts.join("\n");
      learnerById.set("intake", combined);
      learnerById.set("first-response", combined);
      if (typeof intakeObj.id === "string") {
        learnerById.set(intakeObj.id, combined);
      }
    }
  }
  if (attempt.followup?.answer?.trim()) {
    learnerById.set("first-response", attempt.followup.answer);
  }

  // Include aliased conversation / context fields if provided
  if (context && typeof context === "object") {
    const ctx = context as Record<string, any>;
    if (Array.isArray(ctx.conversation)) {
      for (const msg of ctx.conversation) {
        if (!msg || typeof msg !== "object") continue;
        if (msg.role === "user" && typeof msg.text === "string") {
          if (typeof msg.id === "string") learnerById.set(msg.id, msg.text);
          if (typeof msg.alias === "string") learnerById.set(msg.alias, msg.text);
        } else if (msg.role === "assistant") {
          if (typeof msg.id === "string") assistantIds.add(msg.id);
          if (typeof msg.alias === "string") assistantIds.add(msg.alias);
        }
      }
    }
    if (ctx.firstResponse && typeof ctx.firstResponse === "object") {
      const fr = ctx.firstResponse;
      if (typeof fr.id === "string" && typeof fr.text === "string") {
        learnerById.set(fr.id, fr.text);
      }
    }
  }

  return { learnerById, assistantIds };
}

function makeIssue(
  partial: Omit<AuditIssueV2, "id" | "source">,
): AuditIssueV2 {
  return {
    ...partial,
    id: issueFingerprint(partial),
    source: "hydrator",
  };
}

/**
 * Stage A deterministic pre-verifier (<5ms, zero LLM cost):
 * 1) Auto-hydrates in-bounds referenced sequences into `AgentEvidence` so Stage B never
 *    fails over omitted `read_evidence` calls.
 * 2) Runs hard deterministic checks (bounds, ranges, `[0,0]` recorded approach trap,
 *    literal learner quotes vs. assistant IDs, check status invariants, assistance IDs).
 */
export function hydrateAndVerifyCandidate(params: {
  candidate: unknown;
  attempt?: Attempt;
  evidence: AgentEvidence;
  context?: unknown;
}): HydrationReport {
  const startedAt = Date.now();
  const { candidate, attempt, evidence, context } = params;
  const blockingIssues: AuditIssueV2[] = [];
  const advisoryIssues: AuditIssueV2[] = [];

  if (!attempt || !candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return {
      hydratedSeqs: [],
      unavailableSeqs: [],
      blockingIssues,
      advisoryIssues,
      durationMs: Date.now() - startedAt,
    };
  }

  const c = candidate as Record<string, any>;
  const validEventSeqs = new Set(attempt.events.map((e) => e.seq));

  // 1. Hydrate strictly referenced positive in-bounds sequences (never unreferenced events)
  const referenced = extractReferencedSequences(candidate);
  const inBoundsSeqs = referenced.filter((seq) => validEventSeqs.has(seq));
  const { hydrated, unavailable } = evidence.hydrateSequences(inBoundsSeqs);

  // 2. Bounds & invalid sequence checks
  const rawMentions = collectRawSeqMentions(candidate);
  for (const mention of rawMentions) {
    if (mention.seq === 0) continue; // 0 is allowed on checks (initial snapshot) except recorded approach startSeq (checked below)
    if (mention.seq < 0 || mention.seq > attempt.lastSeq || !validEventSeqs.has(mention.seq)) {
      blockingIssues.push(
        makeIssue({
          severity: "blocking",
          kind: "invalid-evidence",
          domain: "recording",
          fieldPath: mention.fieldPath,
          sequences: mention.seq > 0 ? [mention.seq] : [],
          message: `Referenced recording sequence #${mention.seq} in ${mention.fieldPath} does not exist (valid range: 0..${attempt.lastSeq}).`,
          repairHint: `Replace sequence #${mention.seq} in ${mention.fieldPath} with a valid recorded sequence <= ${attempt.lastSeq}.`,
        }),
      );
    }
  }

  // 3. Focus range ordering check
  if (
    c.focus &&
    typeof c.focus === "object" &&
    typeof c.focus.startSeq === "number" &&
    typeof c.focus.endSeq === "number" &&
    c.focus.startSeq > c.focus.endSeq
  ) {
    blockingIssues.push(
      makeIssue({
        severity: "blocking",
        kind: "invalid-response",
        domain: "recording",
        fieldPath: "focus",
        sequences: [c.focus.startSeq, c.focus.endSeq].filter((n) => n > 0),
        message: `focus.startSeq (${c.focus.startSeq}) cannot exceed focus.endSeq (${c.focus.endSeq}).`,
        repairHint: "Set focus.startSeq <= focus.endSeq.",
      }),
    );
  }

  // 4. Recorded approach `[0, 0]` trap check
  const dev = c.development ?? c.evaluation?.development;
  if (dev && typeof dev === "object" && Array.isArray(dev.approaches)) {
    for (const app of dev.approaches) {
      if (!app || typeof app !== "object") continue;
      const isRecorded = app.origin === "recorded" || app.source === "recorded";
      const isZeroWidthApproach =
        app.startSeq === 0 &&
        (app.endSeq === 0 || app.endSeq === undefined || app.endSeq === null);
      const isZeroWidthFocus =
        app.focus &&
        typeof app.focus === "object" &&
        app.focus.startSeq === 0 &&
        (app.focus.endSeq === 0 ||
          app.focus.endSeq === undefined ||
          app.focus.endSeq === null);
      if (isRecorded && (isZeroWidthApproach || isZeroWidthFocus) && attempt.lastSeq > 0) {
        blockingIssues.push(
          makeIssue({
            severity: "blocking",
            kind: "invalid-evidence",
            domain: "recording",
            fieldPath: "evaluation.development",
            sequences: [],
            message: `Recorded approach "${app.label ?? app.id ?? "unnamed"}" cites [0, 0] instead of actual recorded edit sequences.`,
            repairHint: `Set non-zero recorded sequences matching edits for "${app.label ?? "approach"}".`,
          }),
        );
      }
    }
  }

  // 5. Literal learner quote & check-status invariant checks (only when learner messages are indexed)
  const { learnerById, assistantIds } = buildLearnerMessageIndex(attempt, context);
  if (c.checks && typeof c.checks === "object" && learnerById.size > 0) {
    for (const topic of ["approach", "timeComplexity", "spaceComplexity"] as const) {
      const ch = c.checks[topic];
      if (!ch || typeof ch !== "object") continue;

      const citations = Array.isArray(ch.evidence) ? ch.evidence : [];
      let validQuoteCount = 0;

      for (const cit of citations) {
        if (!cit || typeof cit !== "object") continue;
        const msgId = String(cit.messageId ?? "").trim();
        const quote = String(cit.quote ?? "").trim();
        if (!msgId || !quote) continue;

        if (assistantIds.has(msgId)) {
          blockingIssues.push(
            makeIssue({
              severity: "blocking",
              kind: "fabricated-citation",
              domain: "learner",
              fieldPath: `checks.${topic}`,
              sequences: [],
              message: `checks.${topic} cites assistant message "${msgId}" as learner evidence.`,
              repairHint: `Remove assistant quote "${msgId}" from checks.${topic}.evidence; cite only learner messages.`,
            }),
          );
          continue;
        }

        const learnerText = learnerById.get(msgId);
        if (learnerText === undefined) {
          blockingIssues.push(
            makeIssue({
              severity: "blocking",
              kind: "fabricated-citation",
              domain: "learner",
              fieldPath: `checks.${topic}`,
              sequences: [],
              message: `checks.${topic} cites nonexistent learner messageId "${msgId}".`,
              repairHint: `Cite a valid learner messageId in checks.${topic}.evidence.`,
            }),
          );
          continue;
        }
        if (normText(learnerText).includes(normText(quote))) {
          validQuoteCount++;
        } else {
          blockingIssues.push(
            makeIssue({
              severity: "blocking",
              kind: "fabricated-citation",
              domain: "learner",
              fieldPath: `checks.${topic}`,
              sequences: [],
              message: `checks.${topic} quote "${quote.slice(0, 80)}" does not appear verbatim in learner message "${msgId}".`,
              repairHint: `Quote exact learner words from "${msgId}" in checks.${topic}.evidence.`,
            }),
          );
        }
      }

      if (ch.status === "explained" && validQuoteCount === 0 && citations.length === 0) {
        blockingIssues.push(
          makeIssue({
            severity: "blocking",
            kind: "unsupported-interpretation",
            domain: "learner",
            fieldPath: `checks.${topic}`,
            sequences: [],
            message: `checks.${topic} is marked "explained" with no learner citation.`,
            repairHint: `Cite a verbatim learner quote or mark checks.${topic} as "inferred" / "open".`,
          }),
        );
      }

      if (
        ch.status === "inferred" &&
        (!Array.isArray(ch.recordingEvidence) || ch.recordingEvidence.length === 0)
      ) {
        blockingIssues.push(
          makeIssue({
            severity: "blocking",
            kind: "missing-evidence",
            domain: "recording",
            fieldPath: `checks.${topic}`,
            sequences: [],
            message: `checks.${topic} is marked "inferred" without recordingEvidence sequences.`,
            repairHint: `Add supporting recordingEvidence sequence numbers to checks.${topic}.`,
          }),
        );
      }
    }
  }

  // 5b. Do not allow status="ready" with approach="inferred" on an unsolved attempt (no Accepted submit)
  if (
    c.status === "ready" &&
    c.checks &&
    typeof c.checks === "object" &&
    c.checks.approach?.status === "inferred" &&
    !hasAcceptedSubmission(attempt)
  ) {
    blockingIssues.push(
      makeIssue({
        severity: "blocking",
        kind: "unsupported-interpretation",
        domain: "learner",
        fieldPath: "checks.approach",
        sequences: [],
        message:
          'Cannot set status="ready" with checks.approach="inferred" on an unsolved attempt (no Accepted submission). Failing or incomplete code does not demonstrate approach mastery; the learner must diagnose the bug or explain the corrected approach in their own words.',
        repairHint:
          'Keep status="exploring" and checks.approach.status="open" (or "needs-practice") until the learner explains the bug/fix, or cite verbatim learner diagnosis quotes for "explained".',
      }),
    );
  }

  // 6. Verify any referenced assistanceIds exist in this attempt
  if (Array.isArray(c.assistanceIds) && c.assistanceIds.length > 0) {
    const validIds = new Set(referenceEvidence(attempt).map((h) => h.id));
    for (const id of c.assistanceIds) {
      if (typeof id === "string" && !validIds.has(id)) {
        blockingIssues.push(
          makeIssue({
            severity: "blocking",
            kind: "fabricated-citation",
            domain: "recording",
            fieldPath: "assistanceIds",
            sequences: [],
            message: `Referenced assistanceId "${id}" does not exist on this attempt.`,
            repairHint: "Remove invalid assistanceId entries.",
          }),
        );
      }
    }
  }

  return {
    hydratedSeqs: hydrated,
    unavailableSeqs: unavailable,
    blockingIssues,
    advisoryIssues,
    durationMs: Date.now() - startedAt,
  };
}
