import { evidenceAuditPolicy } from "../../agent-evidence";
import type { Attempt } from "../../types";
import { isElementaryTechnicalFact } from "./hydrator";
import {
  issueFingerprint,
  normalizeAuditResultV2,
  type AuditIssueV2,
  type AuditResultV2,
  type PriorAuditContext,
} from "./types";

export const evidenceAuditPolicyV2 = `${evidenceAuditPolicy}

Structured severity, ground-truth alignments & stateful Pass-2+ protocol:
- Set severity="blocking" ONLY for material factual contradictions in message, recording/judge errors (including claiming a specific run output or verdict that contradicts context.jobs, e.g., claiming "returned 6" when all runs were Time Limit Exceeded), fabricated quotes/assistanceIds, premature status="ready", structural/factual errors in development (nonexistent seqs or ungrounded approaches), completely off-moment/out-of-bounds focus ranges, wrong API/complexity claims, or missing citations for non-trivial/versioned APIs.
- Premature status="ready" rule: set severity="blocking" on status when any check remains open or needs-practice, OR when a check is falsely marked explained without genuine learner reasoning (bare agreement like "oh right" or coach-spoonfed explanations never count as explained), OR on an unsolved attempt (Wrong Answer / Time Limit Exceeded / unfinished with no Accepted submit) when checks.approach is inferred from broken code or the learner has not yet diagnosed the core bug(s) and fix in their own words. Note: on Accepted attempts, status="ready" IS valid when all three checks (approach, timeComplexity, spaceComplexity) are explained or properly grounded inferred with no contradiction.
- Sequence 0 validity rule: sequence 0 in checks.*.recordingEvidence, evaluation.strengths/gaps.evidence, or focus is explicitly valid as the final/initial source snapshot — NEVER reject seq 0 in those fields. For recorded development approaches, full-session ranges like [0, N] (N > 0) are valid; ONLY a zero-width [0, 0] range (startSeq === 0 and endSeq === 0) on a recorded approach is invalid.
- Set severity="advisory" (or omit as issue when trivial) for stylistic/length/pedagogical preferences, minor focus range width variations around the right moment, phrasing nuances in development/revisits or checks assessment prose, hidden unrendered evaluation metadata (moments/exercise.rubric), optional assistanceIds, and elementary stdlib/Big-O facts (Integer.min, Integer.MIN_VALUE, String.toCharArray, standard hash/array complexities).
- Set fieldPath to the primary target field ("message", "status", "focus", "checks.approach", "checks.timeComplexity", "checks.spaceComplexity", "evaluation.development", "evaluation.moments", "evaluation.exercise") and provide a crisp actionable repairHint.
- Tool usage budget (maxRounds=3): retrievedEvidence and pre-hydrated snapshots already supply cited sequences. Use 0 tool calls whenever the supplied evidence already verifies the draft. Call replay_seq / diff_seqs / read_jobs / verify_trace_math ONLY when verifying suspicious unhydrated claims or concrete arithmetic/index traces.
- Stateful Pass 2+ (when priorBlockingIssues is provided): return priorResolutions ("resolved" | "unresolved") for each prior blocking issue, and raise new blocking issues ONLY when a newly modified field in changedFields introduced a factual regression or premature-ready error.`;

export const COMPACT_CANDIDATE_ENUMS = {
  reflectionCheckStatus: ["open", "explained", "inferred", "needs-practice"],
  reflectionStatus: ["exploring", "ready"],
  focusedUnderstanding: ["sufficient", "needs-evidence"],
  focusedCriterion: ["demonstrated", "open"],
} as const;

const CONTEXT_HIGH_SIGNAL_KEYS = [
  "stage",
  "conversation",
  "initialReflection",
  "intake",
  "firstResponse",
  "earlierFeedback",
  "coachedWorkspace",
  "priorFamiliarity",
  "attemptCompletion",
  "jobs",
  "previousDevelopment",
  "conversationGuide",
  "reflection",
  "assessmentContext",
  "demonstration",
  "assistanceIndex",
  "lastSeq",
  "recordingSummary",
  "implementationEvidence",
  "annotations",
  "candidates",
] as const;

/**
 * Shrinks Stage-B audit input (~70% reduction on reflection turns) by replacing 20KB raw JSON schemas
 * with compact enum rules, keeping full doc excerpts only for cited technicalClaims, and stripping
 * duplicated source/events/questionReview bulk from context (the Auditor has replay_seq/diff_seqs/read_jobs).
 */
export function compactAuditPayload(params: {
  candidate: Record<string, unknown>;
  candidateSchema?: unknown;
  evidence?: unknown;
  source?: string;
  context?: unknown;
  retrievedEvidence: unknown;
  priorBlockingIssues?: unknown;
  changedFields?: string[];
}): Record<string, unknown> {
  const usedSourceIds = new Set<string>();
  const rawClaims = (params.candidate as Record<string, any>)?.technicalClaims;
  if (Array.isArray(rawClaims)) {
    for (const c of rawClaims) {
      if (Array.isArray(c?.sourceIds)) {
        for (const id of c.sourceIds) {
          if (typeof id === "string") usedSourceIds.add(id);
        }
      }
    }
  }

  let compactEvidence = params.evidence;
  if (params.evidence && typeof params.evidence === "object" && !Array.isArray(params.evidence)) {
    const evObj = params.evidence as Record<string, any>;
    if (Array.isArray(evObj.sources)) {
      compactEvidence = {
        ...evObj,
        sources: evObj.sources.map((s: any) =>
          s && typeof s === "object" && !usedSourceIds.has(String(s.id ?? ""))
            ? { id: s.id, title: s.title, url: s.url, kind: s.kind }
            : s,
        ),
      };
    }
  }

  let compactContext = params.context;
  if (params.context && typeof params.context === "object" && !Array.isArray(params.context)) {
    const ctx = params.context as Record<string, any>;
    const outCtx: Record<string, unknown> = {};
    for (const k of CONTEXT_HIGH_SIGNAL_KEYS) {
      if (ctx[k] !== undefined) outCtx[k] = ctx[k];
    }
    if (ctx.problem && typeof ctx.problem === "object") {
      const p = ctx.problem as Record<string, any>;
      outCtx.problem = {
        ...(p.title ? { title: p.title } : {}),
        ...(p.titleSlug ? { titleSlug: p.titleSlug } : {}),
        ...(p.difficulty ? { difficulty: p.difficulty } : {}),
        problemContextPresent: Boolean(
          typeof p.content === "string" && p.content.length > 0,
        ),
      };
    }
    if (Array.isArray(ctx.javaAssistance)) {
      outCtx.javaAssistance = ctx.javaAssistance.map((h: any) =>
        h && typeof h === "object"
          ? (({ research: _ignored, ...rest }) => rest)(h)
          : h,
      );
    }
    if (
      ctx.questionReview &&
      typeof ctx.questionReview === "object" &&
      !Array.isArray(ctx.questionReview)
    ) {
      const qr = ctx.questionReview as Record<string, any>;
      const projectedQr: Record<string, unknown> = {
        ...(qr.overallStatus !== undefined ? { overallStatus: qr.overallStatus } : {}),
        ...(qr.summary !== undefined ? { summary: qr.summary } : {}),
      };
      if (Array.isArray(qr.questions)) {
        projectedQr.questions = qr.questions.map((q: any) =>
          q && typeof q === "object"
            ? {
                ...(q.id !== undefined ? { id: q.id } : {}),
                ...(q.topic !== undefined ? { topic: q.topic } : {}),
                ...(q.status !== undefined ? { status: q.status } : {}),
                ...(q.coachingRole !== undefined ? { coachingRole: q.coachingRole } : {}),
                ...(typeof q.answer === "string" ? { answer: q.answer.slice(0, 350) } : {}),
                ...(q.evidence !== undefined ? { evidence: q.evidence } : {}),
                ...(q.recordingEvidence !== undefined
                  ? { recordingEvidence: q.recordingEvidence }
                  : {}),
                ...(q.sourceIds !== undefined ? { sourceIds: q.sourceIds } : {}),
              }
            : q,
        );
      }
      if (Object.keys(projectedQr).length > 0) {
        outCtx.questionReview = projectedQr;
      }
    }
    compactContext = Object.keys(outCtx).length > 0 ? outCtx : params.context;
  }

  let compactCandidateSchema: unknown = {
    type: "object",
    properties: {},
  };
  if (
    params.candidateSchema &&
    typeof params.candidateSchema === "object" &&
    !Array.isArray(params.candidateSchema)
  ) {
    const rawProps = (params.candidateSchema as Record<string, any>).properties;
    const slimProps =
      rawProps && typeof rawProps === "object" && !Array.isArray(rawProps)
        ? Object.fromEntries(Object.keys(rawProps).map((k) => [k, {}]))
        : {};
    compactCandidateSchema = {
      type: "object",
      properties: slimProps,
    };
  }

  return {
    candidate: params.candidate,
    candidateSchema: compactCandidateSchema,
    candidateEnums: COMPACT_CANDIDATE_ENUMS,
    evidence: compactEvidence,
    source: params.source,
    context: compactContext,
    retrievedEvidence: params.retrievedEvidence,
    ...(params.priorBlockingIssues !== undefined
      ? {
          priorBlockingIssues: params.priorBlockingIssues,
          changedFields: params.changedFields ?? [],
        }
      : {}),
  };
}

const UNRENDERED_DEBRIEF_PREFIXES = [
  "evaluation.moments",
  "evaluation.exercise",
  "exercise",
  "evaluation.summary",
] as const;

function matchesFieldPrefix(fieldPath: string, prefix: string): boolean {
  return (
    fieldPath === prefix ||
    fieldPath.startsWith(`${prefix}.`) ||
    fieldPath.startsWith(`${prefix}[`)
  );
}

function isUnrenderedDebriefIssue(issue: AuditIssueV2): boolean {
  const fp = issue.fieldPath.trim();
  if (!fp) return false;
  if (UNRENDERED_DEBRIEF_PREFIXES.some((prefix) => matchesFieldPrefix(fp, prefix))) {
    return true;
  }
  if (
    issue.kind === "missing-evidence" &&
    (matchesFieldPrefix(fp, "evaluation.strengths") ||
      matchesFieldPrefix(fp, "evaluation.gaps"))
  ) {
    return true;
  }
  return false;
}

function hasOutOfBoundsSequence(seqs: number[], attempt?: Attempt): boolean {
  if (!attempt || seqs.length === 0) return false;
  const valid = new Set(attempt.events.map((e) => e.seq));
  return seqs.some((s) => s > attempt.lastSeq || !valid.has(s));
}

function normalizeFieldFamily(fieldPath: string): string {
  const clean = fieldPath.trim();
  if (!clean) return "";
  if (clean.startsWith("evaluation.development")) return "evaluation.development";
  if (clean.startsWith("development")) return "development";
  return clean;
}

function isFieldChanged(fieldPath: string, changedFields: string[]): boolean {
  if (!fieldPath || fieldPath === "root") return true;
  if (changedFields.length === 0) return true;
  const target = normalizeFieldFamily(fieldPath);
  for (const ch of changedFields) {
    const chNorm = normalizeFieldFamily(ch);
    if (
      target === chNorm ||
      target.startsWith(`${chNorm}.`) ||
      chNorm.startsWith(`${target}.`) ||
      (target === "evaluation.development" && chNorm === "development") ||
      (target === "development" && chNorm === "evaluation.development")
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes model auditor output into two-tier `AuditResultV2` and enforces deterministic
 * safeguards against elementary-stdlib citation traps, unrendered debrief nitpicks, and
 * Pass-2+ moving goalposts on untouched fields.
 */
export function postProcessStatefulAudit(
  raw: unknown,
  params: {
    priorContext?: PriorAuditContext;
    attempt?: Attempt;
    toolRounds?: number;
  } = {},
): AuditResultV2 {
  const { issues, priorResolutions } = normalizeAuditResultV2(raw);
  const { priorContext, attempt, toolRounds } = params;

  const prevIds = new Set(
    (priorContext?.previousBlockingIssues ?? []).map((i) => issueFingerprint(i)),
  );
  const prevDomainKindField = new Set(
    (priorContext?.previousBlockingIssues ?? []).map(
      (i) => `${i.domain}:${i.kind}:${normalizeFieldFamily(i.fieldPath)}`,
    ),
  );

  const blockingIssues: AuditIssueV2[] = [];
  const advisoryIssues: AuditIssueV2[] = [];
  let goalpostDowngradedCount = 0;

  for (const rawIssue of issues) {
    let issue: AuditIssueV2 = { ...rawIssue };

    // 1. Elementary stdlib/Big-O missing-citation tax -> advisory
    if (
      issue.severity === "blocking" &&
      issue.kind === "missing-evidence" &&
      issue.domain === "technical" &&
      isElementaryTechnicalFact(`${issue.message} ${issue.repairHint}`)
    ) {
      issue = { ...issue, severity: "advisory" };
    }

    // 2. Unrendered debrief fields -> advisory unless claiming out-of-bounds sequence
    if (
      issue.severity === "blocking" &&
      isUnrenderedDebriefIssue(issue) &&
      !hasOutOfBoundsSequence(issue.sequences, attempt)
    ) {
      issue = { ...issue, severity: "advisory" };
    }

    // 3. Anti-moving-goalpost filter on Pass 2+:
    // Do not allow brand-new blocking issues on fields the Coach did not modify since prior pass.
    if (
      issue.severity === "blocking" &&
      priorContext &&
      priorContext.pass >= 2 &&
      issue.fieldPath &&
      issue.fieldPath !== "root"
    ) {
      const fp = issueFingerprint(issue);
      const dkf = `${issue.domain}:${issue.kind}:${normalizeFieldFamily(issue.fieldPath)}`;
      const wasPrior = prevIds.has(fp) || prevDomainKindField.has(dkf);
      const touched = isFieldChanged(issue.fieldPath, priorContext.changedFields);
      if (!wasPrior && !touched) {
        issue = {
          ...issue,
          severity: "advisory",
          goalpostDowngraded: true,
        };
        goalpostDowngradedCount++;
      }
    }

    if (issue.severity === "blocking") {
      blockingIssues.push(issue);
    } else {
      advisoryIssues.push(issue);
    }
  }

  return {
    ok: blockingIssues.length === 0,
    blockingIssues,
    advisoryIssues,
    ...(priorResolutions ? { priorResolutions } : {}),
    goalpostDowngradedCount,
    ...(toolRounds !== undefined ? { toolRounds } : {}),
  };
}
