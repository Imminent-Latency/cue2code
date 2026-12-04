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

Structured severity & stateful Pass-2+ protocol:
- Set severity="blocking" ONLY for material factual contradictions in message, recording/judge errors, fabricated quotes/assistanceIds, premature status="ready" without learner reasoning, structural/factual errors in development (nonexistent seqs or ungrounded approaches), completely off-moment/out-of-bounds focus ranges, wrong API/complexity claims, or missing citations for non-trivial/versioned APIs.
- Set severity="advisory" (or omit as issue when trivial) for stylistic/length/pedagogical preferences, minor focus range width variations around the right moment, phrasing nuances in development/revisits or checks assessment prose, hidden unrendered evaluation metadata (moments/exercise.rubric), optional assistanceIds, and elementary stdlib/Big-O facts (Integer.min, Integer.MIN_VALUE, String.toCharArray, standard hash/array complexities).
- Set fieldPath to the primary target field ("message", "status", "focus", "checks.approach", "checks.timeComplexity", "checks.spaceComplexity", "evaluation.development", "evaluation.moments", "evaluation.exercise") and provide a crisp actionable repairHint.
- Tool usage budget (maxRounds=3): retrievedEvidence and pre-hydrated snapshots already supply cited sequences. Use 0 tool calls whenever the supplied evidence already verifies the draft. Call replay_seq / diff_seqs / read_jobs / verify_trace_math ONLY when verifying suspicious unhydrated claims or concrete arithmetic/index traces.
- Stateful Pass 2+ (when priorBlockingIssues is provided): return priorResolutions ("resolved" | "unresolved") for each prior blocking issue, and raise new blocking issues ONLY when a newly modified field in changedFields introduced a factual regression or premature-ready error.`;

const UNRENDERED_DEBRIEF_FIELDS = new Set([
  "evaluation.moments",
  "evaluation.exercise",
  "exercise.rubric",
  "evaluation.summary",
]);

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
      isElementaryTechnicalFact(issue.message)
    ) {
      issue = { ...issue, severity: "advisory" };
    }

    // 2. Unrendered debrief fields -> advisory unless claiming out-of-bounds sequence
    if (
      issue.severity === "blocking" &&
      UNRENDERED_DEBRIEF_FIELDS.has(issue.fieldPath) &&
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
