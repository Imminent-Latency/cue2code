import { throwIfAborted } from "../../agent-abort";
import {
  evidenceAuditError,
  type AgentEvidence,
  type AuditIssue,
} from "../../agent-evidence";
import type { HarnessTraceSink } from "../../harness/types";
import type { ResearchBundle, ResearchSource } from "../../research-types";
import type { Attempt } from "../../types";
import { postProcessStatefulAudit } from "./auditor";
import { hydrateAndVerifyCandidate } from "./hydrator";
import {
  diffCandidateFields,
  issueFingerprint,
  toLegacyAuditIssue,
  type AuditIssueV2,
  type PriorAuditContext,
} from "./types";

export type RepairInvocationParams = {
  draft: unknown;
  issues: AuditIssue[];
  blockingIssues: AuditIssueV2[];
  retrievedEvidence: ReturnType<AgentEvidence["bundle"]>;
  unavailableEvidence: unknown[];
  stage: "response-validation" | "evidence-hydrator" | "evidence-audit";
};

export type AuditInvocationParams = {
  candidate: Record<string, unknown>;
  candidateSchema: unknown;
  evidence: ResearchBundle | undefined;
  source: string | undefined;
  context: unknown;
  retrievedEvidence: ReturnType<AgentEvidence["bundle"]>;
  priorContext?: PriorAuditContext;
  timeoutMs: number;
};

export type EvidenceAuditRepairLoopParams = {
  initialDraft: unknown;
  resumeFrom?: {
    draft: unknown;
    issues: AuditIssue[];
    retrievedEvidence?: unknown;
  };
  attempt?: Attempt;
  retrievedEvidence: AgentEvidence;
  context: unknown;
  skipEvidenceAudit?: boolean;
  hasResearch: boolean;
  deadline: number;
  totalTimeoutMs: number;
  finalAuditAllowanceMs: number;
  signal?: AbortSignal;
  trace?: HarnessTraceSink;
  modelName: string;
  effort: string;
  maxLocalValidationRepairs?: number;
  maxDeterministicRepairs?: number;
  maxAuditRepairs?: number;
  exportVerifiedSources: () => ResearchSource[];
  grantRecoveryAllowance: (extra?: number) => void;
  normalizeOutput?: (
    value: unknown,
    verifiedSources?: ResearchSource[],
  ) => unknown;
  validateOutput?: (value: unknown) => void;
  finishResearch: (value: unknown) => ResearchBundle | undefined;
  stripForAudit: (value: unknown) => {
    candidate: unknown;
    candidateSchema: unknown;
  };
  invokeAuditor: (
    params: AuditInvocationParams,
  ) => Promise<{ value: unknown; traceId?: string; toolRounds?: number }>;
  invokeRepair: (params: RepairInvocationParams) => Promise<unknown>;
  onAuditFailed?: (checkpoint: {
    draft: any;
    issues: AuditIssue[];
    retrievedEvidence: ReturnType<AgentEvidence["bundle"]>;
    sources: ResearchSource[];
    model: string;
    effort: string;
  }) => void;
};

function makeAuditIssueV2FromLocal(issue: AuditIssue): AuditIssueV2 {
  return {
    id: issueFingerprint(issue),
    severity: "blocking",
    kind: issue.kind,
    domain: issue.domain,
    fieldPath: issue.domain === "response" ? "root" : "technicalClaims",
    message: issue.message,
    sequences: [...issue.sequences],
    repairHint: issue.message,
    source: "hydrator",
  };
}

function sameFingerprintSet(a: AuditIssueV2[], b: AuditIssueV2[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a.map((i) => issueFingerprint(i)));
  if (setA.size !== b.length && b.every((i) => setA.has(issueFingerprint(i)))) {
    // Compare multisets cleanly via sorted array
  }
  const listA = a.map((i) => issueFingerprint(i)).sort();
  const listB = b.map((i) => issueFingerprint(i)).sort();
  return listA.every((val, idx) => val === listB[idx]);
}

/**
 * Shared Stage-A (EvidenceHydrator fast short-circuit) + Stage-B (stateful bounded-tool Auditor)
 * + progress-gated Coach repair coordinator used across Codex, ACP/OpenAI-Compat, and SDK REPL.
 */
export async function runEvidenceAuditRepairLoop(
  params: EvidenceAuditRepairLoopParams,
): Promise<{
  value: unknown;
  bundle: ResearchBundle | undefined;
  revised: boolean;
  auditPasses: number;
  advisoryIssues: AuditIssueV2[];
}> {
  const {
    attempt,
    retrievedEvidence,
    context,
    skipEvidenceAudit,
    hasResearch,
    deadline,
    totalTimeoutMs,
    finalAuditAllowanceMs,
    signal,
    trace,
    modelName,
    effort,
    maxLocalValidationRepairs = 1,
    maxDeterministicRepairs = 2,
    maxAuditRepairs = 4,
  } = params;

  let value = params.initialDraft;
  let bundle: ResearchBundle | undefined;
  let revised = Boolean(params.resumeFrom);
  let localValidationRepairs = 0;
  let deterministicRepairs = 0;
  let auditRepairs = 0;
  let missingSupplies = 0;
  let auditPassesCompleted = 0;
  let nonDecreasingStalls = 0;
  let priorContext: PriorAuditContext | undefined;
  let lastFailedBlockingIssues: AuditIssueV2[] | undefined;
  const collectedAdvisory: AuditIssueV2[] = [];

  while (true) {
    throwIfAborted(signal);
    let localIssues: AuditIssue[] = [];
    let blockingIssuesV2: AuditIssueV2[] = [];
    let validationStage:
      | "response-validation"
      | "evidence-hydrator"
      | "evidence-audit" = "evidence-audit";
    let auditRan = false;

    if (params.normalizeOutput) {
      value = params.normalizeOutput(value, params.exportVerifiedSources());
    }
    try {
      params.validateOutput?.(value);
    } catch (error) {
      validationStage = "response-validation";
      localIssues.push({
        kind: "invalid-response",
        domain: "response",
        sequences: [],
        message: error instanceof Error ? error.message : String(error),
      });
    }
    try {
      bundle = params.finishResearch(value);
    } catch (error) {
      localIssues.push({
        kind: "invalid-evidence",
        domain: "technical",
        sequences: [],
        message: error instanceof Error ? error.message : String(error),
      });
    }

    const canRunEvidenceAudit =
      hasResearch &&
      !skipEvidenceAudit &&
      localIssues.length === 0 &&
      Boolean(
        value &&
          typeof value === "object" &&
          Object.keys(value as Record<string, unknown>).some(
            (key) => key !== "technicalClaims",
          ),
      );

    if (canRunEvidenceAudit) {
      throwIfAborted(signal);
      const rawStripped = params.stripForAudit(value);
      const candidateRecord =
        rawStripped.candidate &&
        typeof rawStripped.candidate === "object" &&
        !Array.isArray(rawStripped.candidate)
          ? (rawStripped.candidate as Record<string, unknown>)
          : {};
      const stripped = {
        candidate: candidateRecord,
        candidateSchema: rawStripped.candidateSchema,
      };

      // Stage A: Deterministic EvidenceHydrator (<5ms, zero LLM cost)
      const hydration = hydrateAndVerifyCandidate({
        candidate: stripped.candidate,
        attempt,
        evidence: retrievedEvidence,
        context,
      });
      trace?.event("audit.hydrator", {
        pass: auditPassesCompleted + deterministicRepairs + 1,
        hydratedSeqs: hydration.hydratedSeqs,
        unavailableSeqs: hydration.unavailableSeqs,
        blockingCount: hydration.blockingIssues.length,
        advisoryCount: hydration.advisoryIssues.length,
        durationMs: hydration.durationMs,
      });
      if (hydration.advisoryIssues.length > 0) {
        collectedAdvisory.push(...hydration.advisoryIssues);
      }

      if (hydration.blockingIssues.length > 0) {
        // R4 Fast Short-Circuit: bypass Stage B LLM Auditor on deterministic blocking bugs
        validationStage = "evidence-hydrator";
        blockingIssuesV2 = hydration.blockingIssues;
      } else {
        // Stage B: Bounded-Tool Stateful LLM Auditor
        const auditRemaining = deadline - Date.now();
        const canUseFinalAuditAllowance =
          finalAuditAllowanceMs > 0 && totalTimeoutMs >= 30_000;
        if (auditRemaining <= 0 && !canUseFinalAuditAllowance) {
          throw new Error(
            "Coaching took too long. Your attempt is saved; you can retry.",
          );
        }
        const auditTimeoutMs = canUseFinalAuditAllowance
          ? Math.max(auditRemaining, finalAuditAllowanceMs)
          : Math.max(250, auditRemaining);

        const nextPass = auditPassesCompleted + 1;
        const activePriorContext = priorContext
          ? {
              ...priorContext,
              pass: nextPass,
              changedFields: diffCandidateFields(
                priorContext.previousDraft,
                stripped.candidate,
              ),
            }
          : undefined;

        const auditOut = await params.invokeAuditor({
          candidate: stripped.candidate,
          candidateSchema: stripped.candidateSchema,
          evidence: bundle,
          source: attempt?.source,
          context,
          retrievedEvidence: retrievedEvidence.bundle(),
          ...(activePriorContext ? { priorContext: activePriorContext } : {}),
          timeoutMs: auditTimeoutMs,
        });

        const processed = postProcessStatefulAudit(auditOut.value, {
          priorContext: activePriorContext,
          attempt,
          toolRounds: auditOut.toolRounds,
        });
        auditRan = true;
        auditPassesCompleted++;
        if (processed.advisoryIssues.length > 0) {
          collectedAdvisory.push(...processed.advisoryIssues);
        }

        const legacyBlocking = processed.blockingIssues.map(toLegacyAuditIssue);
        trace?.event("audit.result", {
          pass: auditPassesCompleted,
          traceId: auditOut.traceId,
          ok: processed.ok,
          issues: legacyBlocking,
          blockingCount: processed.blockingIssues.length,
          advisoryCount: processed.advisoryIssues.length,
          advisoryIssues: processed.advisoryIssues,
          goalpostDowngradedCount: processed.goalpostDowngradedCount,
          ...(processed.toolRounds !== undefined
            ? { toolRounds: processed.toolRounds }
            : {}),
        });

        blockingIssuesV2 = processed.blockingIssues;
        priorContext = {
          pass: auditPassesCompleted,
          previousDraft: stripped.candidate,
          previousBlockingIssues: processed.blockingIssues,
          changedFields: activePriorContext?.changedFields ?? [],
        };
      }
    } else if (localIssues.length > 0) {
      blockingIssuesV2 = localIssues.map(makeAuditIssueV2FromLocal);
    }

    if (blockingIssuesV2.length === 0) {
      if (bundle) {
        bundle.audit = {
          passes:
            (params.resumeFrom ? 1 : 0) +
            localValidationRepairs +
            deterministicRepairs +
            auditPassesCompleted,
          revised,
        };
      }
      return {
        value,
        bundle,
        revised,
        auditPasses: auditPassesCompleted,
        advisoryIssues: collectedAdvisory,
      };
    }

    const legacyIssues = blockingIssuesV2.map(toLegacyAuditIssue);
    const attemptPass =
      validationStage === "response-validation"
        ? localValidationRepairs + 1
        : validationStage === "evidence-hydrator"
          ? deterministicRepairs + 1
          : auditPassesCompleted || auditRepairs + 1;

    trace?.event("validation.failed", {
      stage: validationStage,
      pass: attemptPass,
      issues: legacyIssues,
    });

    let unavailableEvidence: unknown[] = [];
    if (validationStage === "response-validation") {
      if (localValidationRepairs >= maxLocalValidationRepairs) {
        throw evidenceAuditError(legacyIssues);
      }
      localValidationRepairs++;
    } else if (validationStage === "evidence-hydrator") {
      if (deterministicRepairs >= maxDeterministicRepairs) {
        params.onAuditFailed?.({
          draft: value,
          issues: legacyIssues,
          retrievedEvidence: retrievedEvidence.bundle(),
          sources: params.exportVerifiedSources(),
          model: modelName,
          effort,
        });
        throw evidenceAuditError(legacyIssues);
      }
      deterministicRepairs++;
    } else {
      const supplied = retrievedEvidence.supplyMissing(legacyIssues);
      trace?.event("audit.evidence-supplied", supplied);
      unavailableEvidence = supplied.unavailable;

      if (
        missingSupplies < 2 &&
        supplied.supplied.length > 0 &&
        !supplied.unavailable.length &&
        legacyIssues.every(
          (i) =>
            i.kind === "missing-evidence" &&
            i.domain === "recording" &&
            i.sequences.length > 0,
        )
      ) {
        missingSupplies++;
        continue;
      }

      // Q4 Progress Gate: fail closed if repair did not shrink or shift the blocking issues
      if (auditRepairs >= 1 && lastFailedBlockingIssues) {
        const sameSet = sameFingerprintSet(
          lastFailedBlockingIssues,
          blockingIssuesV2,
        );
        const countShrank =
          blockingIssuesV2.length < lastFailedBlockingIssues.length;
        if (sameSet) {
          throw evidenceAuditError(legacyIssues);
        }
        if (!countShrank) {
          nonDecreasingStalls++;
          if (nonDecreasingStalls >= 2) {
            throw evidenceAuditError(legacyIssues);
          }
        } else {
          nonDecreasingStalls = 0;
        }
      }

      if (auditRepairs >= maxAuditRepairs) {
        throw evidenceAuditError(legacyIssues);
      }
      lastFailedBlockingIssues = blockingIssuesV2;
      auditRepairs++;
    }

    throwIfAborted(signal);
    params.onAuditFailed?.({
      draft: value,
      issues: legacyIssues,
      retrievedEvidence: retrievedEvidence.bundle(),
      sources: params.exportVerifiedSources(),
      model: modelName,
      effort,
    });

    if (Date.now() >= deadline) {
      throw new Error(
        "Coaching took too long. Your attempt is saved; you can retry.",
      );
    }

    revised = true;
    params.grantRecoveryAllowance(4);
    throwIfAborted(signal);
    value = await params.invokeRepair({
      draft: value,
      issues: legacyIssues,
      blockingIssues: blockingIssuesV2,
      retrievedEvidence: retrievedEvidence.bundle(),
      unavailableEvidence,
      stage: validationStage,
    });
  }
}
