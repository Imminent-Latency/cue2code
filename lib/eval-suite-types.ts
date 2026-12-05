import type { TraceDetail } from "./agent-trace-types";

export type EvalMode =
  | "opening"
  | "checkpoint"
  | "rollout"
  | "auditor"
  | "question-review"
  | "reference-help"
  | "debrief"
  | "rating"
  | "suite";
export type EvalHarness = "sdk" | "classic";

export type EvalQuestionReviewMetrics = {
  coldCompletionRate: number | null;
  lateReceiptCrashes: number;
  sanitizedRuns: number;
  totalSanitizationNotes: number;
  avgQuestions: number | null;
  topicCoverageRate: number | null;
  coverageCompleteRate: number | null;
  avgMilestoneRecall: number | null;
  avgWorthSharing: number | null;
  avgAskUser: number | null;
};

export type EvalAuditorMetrics = {
  blockingRecall: number | null;
  falsePositiveRate: number | null;
  movingGoalpostRate: number | null;
  avgCleanToolRounds: number | null;
  hydratorCatches: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  goalpostTotal: number;
  goalpostFailures: number;
};

export type EvalAuditorIssueView = {
  id?: string;
  severity?: string;
  kind: string;
  domain: string;
  fieldPath?: string;
  message: string;
  sequences: number[];
  repairHint?: string;
  source?: string;
};

export type EvalAuditorCellDetail = {
  bucket: string;
  mutationTag: string;
  expectedOk: boolean;
  predictedOk: boolean;
  correct: boolean;
  stageCaught: string;
  toolRounds: number;
  blockingCount: number;
  advisoryCount: number;
  goalpostDowngradedCount: number;
  blockingIssues: EvalAuditorIssueView[];
  advisoryIssues: EvalAuditorIssueView[];
};

export type EvalQuestionReviewCellDetail = {
  questionCount: number;
  topicCoverageCount: number;
  coverageComplete: boolean;
  worthSharingCount: number;
  askUserCount: number;
  resolvedInternallyCount: number;
  sourceCount: number;
  milestoneTotal: number;
  milestoneAnchored: number;
  milestoneRecall: number | null;
  sanitizedCount: number;
  lateReceiptCrash: boolean;
};

export type EvalReferenceHelpMetrics = {
  urlReceiptAccuracy: number | null;
  languageIsolationRate: number | null;
  spoilerRejectionRate: number | null;
  cleanAccuracy: number | null;
  auditCallCount: number;
  prefetchHitRate: number | null;
  regenerationCount: number;
  spoilerCases: number;
  cleanCases: number;
};

export type EvalReferenceHelpCellDetail = {
  language: string;
  category: string;
  expectedKind: string;
  actualKind: string;
  urlReceiptOk: boolean;
  languageIsolationOk: boolean;
  spoilerSafeOk: boolean;
  prefetchedCount: number;
  toolReadCount: number;
  spoilerBlocked: boolean;
  regenerated: boolean;
  auditCalls: number;
  sources: string[];
};

export type EvalDebriefMetrics = {
  groundingAccuracy: number | null;
  exerciseQualityRate: number | null;
  policyCleanRate: number | null;
  auditCallCount: number;
  avgStrengths: number | null;
  avgGaps: number | null;
  avgMoments: number | null;
};

export type EvalDebriefCellDetail = {
  language: string;
  scenarioKind: string;
  groundingOk: boolean;
  exerciseOk: boolean;
  policyCleanOk: boolean;
  auditCalls: number;
  strengthCount: number;
  gapCount: number;
  momentCount: number;
  exerciseSkill: string;
  exerciseTitle: string;
  summary: string;
};

export type EvalRatingMetrics = {
  rubricExactRate: number | null;
  clampedRubricRate: number | null;
  slugValidityRate: number | null;
  complexityAccuracy: number | null;
  auditCallCount: number;
  avgRowError: number | null;
};

export type EvalRatingCellDetail = {
  language: string;
  scenarioKind: string;
  expectedRows: number[];
  rawRubricRow: number | null;
  clampedRubricRow: number | null;
  rubricExactOk: boolean;
  clampedRubricOk: boolean;
  slugValidityOk: boolean;
  complexityOk: boolean;
  auditCalls: number;
  primaryDomain: string | null;
  statedTime: string;
  statedSpace: string;
  conceptsApplied: string[];
  conceptsMissed: string[];
};

export type EvalLeaderboardMode =
  | "auditor"
  | "question-review"
  | "reference-help"
  | "debrief"
  | "rating"
  | "opening"
  | "checkpoint"
  | "rollout";

export type EvalLeaderboardModelRow = EvalModelAggregate & {
  harness: EvalHarness;
  sourceRunIds: string[];
  latestRunId: string;
  latestMtimeMs: number;
  auditorGatesPassed?: number;
  auditorGatesTotal?: number;
  qrGatesPassed?: number;
  qrGatesTotal?: number;
  refHelpGatesPassed?: number;
  refHelpGatesTotal?: number;
  debriefGatesPassed?: number;
  debriefGatesTotal?: number;
  ratingGatesPassed?: number;
  ratingGatesTotal?: number;
};

export type EvalLeaderboardView = {
  mode: EvalLeaderboardMode;
  preset: string;
  title: string;
  description: string;
  includedRunIds: string[];
  totalCases: number;
  models: EvalLeaderboardModelRow[];
};

export type EvalHumanLabel = {
  key: string;
  verdict: "pass" | "fail";
  note?: string;
  updatedAt: string;
};

export type EvalHumanLabelSummary = {
  labeledCount: number;
  passCount: number;
  failCount: number;
  agreementRate: number | null;
  cohensKappa: number | null;
};

export type EvalFailureTaxonomy = {
  auditRecording: number;
  auditTechnical: number;
  auditLearner: number;
  auditResponse: number;
  auditRunsRejected: number;
  responseValidation: number;
  invalidJson: number;
  sdkNoPython: number;
  sdkMaxCells: number;
  stallBreaker: number;
  timeout: number;
  provider5xx: number;
  questionReview: number;
  otherError: number;
};

export type EvalModelAggregate = {
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  totalCases: number;
  coachOkCount: number;
  warmTotal: number;
  warmOk: number;
  coldTotal: number;
  coldOk: number;
  auditPass1Count: number;
  auditPass1Rate: number | null;
  avgDeterministicScore: number | null;
  avgJudgeScore: number | null;
  judgeScoredCount: number;
  medianDurationMs: number;
  p95DurationMs: number;
  totalObservedTokens: number;
  tokensPerApproved: number | null;
  timeouts: number;
  provider5xx: number;
  // Rollout specific
  justifiedReadyCount: number;
  prematureReadyCount: number;
  learnerExitCount: number;
  deliveryErrorCount: number;
  deliveredTurns: number;
  attemptedTurns: number;
  auditorMetrics?: EvalAuditorMetrics;
  questionReviewMetrics?: EvalQuestionReviewMetrics;
  referenceHelpMetrics?: EvalReferenceHelpMetrics;
  debriefMetrics?: EvalDebriefMetrics;
  ratingMetrics?: EvalRatingMetrics;
};

export type EvalRunSummary = {
  id: string;
  label: string;
  mode: "opening" | "checkpoint" | "rollout" | "auditor" | "question-review" | "reference-help" | "debrief" | "rating";
  harness: EvalHarness;
  auditor: string;
  suite: string;
  reviewMode: string;
  judgeSpec: string;
  createdAt: string | null;
  mtimeMs: number;
  hasTracesDb: boolean;
  totalItems: number;
  coachOkCount: number;
  warmTotal: number;
  warmOk: number;
  coldTotal: number;
  coldOk: number;
  justifiedReadyCount: number;
  prematureReadyCount: number;
  deliveredTurns: number;
  attemptedTurns: number;
  medianDurationMs: number;
  p95DurationMs: number;
  totalObservedTokens: number;
  tokensPerApproved: number | null;
  avgJudgeScore: number | null;
  judgeScoredCount: number;
  models: string[];
  modelCount: number;
  auditorMetrics?: EvalAuditorMetrics;
  questionReviewMetrics?: EvalQuestionReviewMetrics;
  referenceHelpMetrics?: EvalReferenceHelpMetrics;
  debriefMetrics?: EvalDebriefMetrics;
  ratingMetrics?: EvalRatingMetrics;
};

export type EvalCaseMeta = {
  caseId: string;
  label: string;
  title: string;
  slug: string;
  language: string;
  turnNumber: number;
  verdictSummary: string;
  baselineModel: string;
  baselineStatus: string;
  hasPrecomputedReview: boolean;
  isCold: boolean;
  learnerMessage: string;
  sourcePreview: string;
  attemptId: string;
  expectations: Record<string, unknown>;
};

export type EvalScenarioMeta = {
  scenarioId: string;
  title: string;
  slug: string;
  language: string;
  verdictSummary: string;
  attemptId: string;
  maxTurns: number;
  blindSpots: string[];
  sourcePreview: string;
};

export type EvalCellView = {
  id: string;
  caseId: string;
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  coachOk: boolean;
  judgeOk: boolean;
  ok: boolean;
  error: string | null;
  errorCategory: keyof EvalFailureTaxonomy | null;
  durationMs: number;
  totalTokens: number;
  toolCalls: number;
  notebookCalls: number;
  auditPasses: number;
  auditRevised: boolean;
  rootTraceId: string | null;
  status: string | null;
  message: string | null;
  summary: string | null;
  checks: Record<string, any> | null;
  deterministicScore: number | null;
  auditPass1: boolean | null;
  deterministicFlags: {
    wordCount?: number;
    sentenceCount?: number;
    conciseLength?: boolean;
    noTemplateHeader?: boolean;
    statusMatchesExpected?: boolean;
    checksAgreementRate?: number;
    cleanClosure?: boolean | null;
  };
  judge: Record<string, any> | null;
  auditorDetail?: EvalAuditorCellDetail;
  questionReviewDetail?: EvalQuestionReviewCellDetail;
  referenceHelpDetail?: EvalReferenceHelpCellDetail;
  debriefDetail?: EvalDebriefCellDetail;
  ratingDetail?: EvalRatingCellDetail;
};

export type EvalRolloutTurnView = {
  turn: number;
  coachMessage: string;
  status: string;
  checks: Record<string, any> | null;
  evaluationSummary: string | null;
  durationMs: number;
  totalTokens: number;
  auditPasses: number;
  auditRevised: boolean;
  rootTraceId: string | null;
  checksPassed: number | null;
  learnerReply: string | null;
  learnerAction: string | null;
  learnerNewlyUnderstood: string[];
  simulatorDurationMs: number | null;
};

export type EvalRolloutView = {
  id: string;
  scenarioId: string;
  title: string;
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  ok: boolean;
  outcome: string;
  deliveredTurns: number;
  attemptedTurns: number;
  error: string | null;
  errorCategory: keyof EvalFailureTaxonomy | null;
  stopReason: string;
  totalDurationMs: number;
  totalTokens: number;
  auditPass1Turns: number;
  auditRevisedTurns: number;
  failedTurnRootId: string | null;
  judge: Record<string, any> | null;
  turns: EvalRolloutTurnView[];
};

export type EvalRunDetail = {
  summary: EvalRunSummary;
  modelSummaries: EvalModelAggregate[];
  failureTaxonomy: EvalFailureTaxonomy;
  cases: EvalCaseMeta[];
  scenarios: EvalScenarioMeta[];
  cells: EvalCellView[];
  rollouts: EvalRolloutView[];
  humanLabels?: Record<string, EvalHumanLabel>;
  humanLabelSummary?: EvalHumanLabelSummary;
};

export type EvalPairedCell = {
  key: string;
  suiteMode: "opening" | "checkpoint";
  caseId: string;
  caseLabel: string;
  modelSpec: string;
  isCold: boolean;
  baseline: EvalCellView;
  candidate: EvalCellView;
  verdict: "both-pass" | "candidate-win" | "baseline-win" | "both-fail";
};

export type EvalPairedRollout = {
  key: string;
  scenarioId: string;
  title: string;
  modelSpec: string;
  baseline: EvalRolloutView;
  candidate: EvalRolloutView;
  verdict: "both-pass" | "candidate-win" | "baseline-win" | "both-fail";
};

export type EvalPairedStratum = {
  id: string;
  label: string;
  total: number;
  baselinePass: number;
  candidatePass: number;
  bothPass: number;
  candidateWin: number;
  baselineWin: number;
  bothFail: number;
  mcNemarPValue: number;
};

export type EvalComparisonView = {
  title: string;
  baselineLabel: string;
  candidateLabel: string;
  excludedModels: string[];
  availableModels: string[];
  mode: EvalMode;
  baselineRunId?: string;
  candidateRunId?: string;
  strata: EvalPairedStratum[];
  perModel: Array<{
    modelSpec: string;
    baselineModels: EvalModelAggregate;
    candidateModels: EvalModelAggregate;
    candidateWins: number;
    baselineWins: number;
  }>;
  pairedCells: EvalPairedCell[];
  pairedRollouts: EvalPairedRollout[];
  baselineTaxonomy: EvalFailureTaxonomy;
  candidateTaxonomy: EvalFailureTaxonomy;
  baselineLatency: {
    p50Ms: number;
    p95Ms: number;
    tokensPerApproved: number | null;
    totalTokens: number;
    timeouts: number;
  };
  candidateLatency: {
    p50Ms: number;
    p95Ms: number;
    tokensPerApproved: number | null;
    totalTokens: number;
    timeouts: number;
  };
  rolloutAggregate?: {
    total: number;
    baselineOk: number;
    candidateOk: number;
    baselineJustifiedReady: number;
    candidateJustifiedReady: number;
    baselinePrematureReady: number;
    candidatePrematureReady: number;
    baselineDeliveredTurns: number;
    candidateDeliveredTurns: number;
    baselineAttemptedTurns: number;
    candidateAttemptedTurns: number;
    baselineTokens: number;
    candidateTokens: number;
    baselineJudgeMean: number | null;
    candidateJudgeMean: number | null;
    baselineJudgeCount: number;
    candidateJudgeCount: number;
  };
};

export type EvalTraceListItem = {
  id: string;
  role: string;
  kind: string;
  model: string;
  status: string;
  startedAt: number;
  endedAt: number | null;
  durationMs: number;
  attemptId: string | null;
  caseId: string | null;
  caseLabel: string | null;
  harness: EvalHarness;
  error: string | null;
  childCount: number;
  totalTokens: number;
  auditPassed: boolean | null;
  auditPasses: number;
};

export type EvalTraceStep =
  | {
      type: "python-cell";
      index: number;
      seqLabel: string;
      code: string;
      ok: boolean;
      durationMs: number;
      stdout?: string;
      result?: unknown;
      traceback?: string;
    }
  | {
      type: "tool-call";
      index: number;
      seqLabel: string;
      tool: string;
      arguments: unknown;
      output?: unknown;
      error?: string;
      ok: boolean;
      durationMs: number;
    }
  | {
      type: "audit";
      pass: number;
      ok: boolean;
      traceId?: string;
      seq: number;
      issues: Array<{
        kind: string;
        domain: string;
        fieldPath?: string;
        message: string;
        sequences: number[];
        repairHint?: string;
      }>;
    }
  | {
      type: "validation-error";
      stage: string;
      seq: number;
      issues: unknown[];
    }
  | {
      type: "stall";
      reason: string;
      round?: number;
      seq: number;
    }
  | {
      type: "reply";
      phase: "phase2" | "final";
      message: string;
      status?: string;
      summary?: string;
      checks?: Record<string, any> | null;
      structuredResult?: unknown;
    }
  | {
      type: "error";
      message: string;
    }
  | {
      type: "stage-header";
      stage: string;
      kind: string;
      model: string;
      status: string;
      durationMs: number;
      totalTokens: number;
    }
  | {
      type: "hydrator";
      seq: number;
      ok: boolean;
      issueCount: number;
      receiptCount?: number;
      issues: Array<{
        kind: string;
        domain: string;
        fieldPath?: string;
        message: string;
        sequences: number[];
        repairHint?: string;
      }>;
    }
  | {
      type: "question-summary";
      seq: number;
      kind: "coverage" | "review";
      questionCount?: number;
      topicCoverageCount?: number;
      coverageComplete?: boolean;
      missingTopics?: string[];
      summary?: string;
    };

export type EvalTraceDigest = {
  harness: EvalHarness;
  coachRunId: string | null;
  auditRunIds: string[];
  questionReviewRunIds: string[];
  stageUsage: Array<{
    key: string;
    label: string;
    calls: number;
    durationMs: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    totalTokens: number;
  }>;
  steps: EvalTraceStep[];
};

export type EvalTraceResponse = {
  runId: string;
  detail: TraceDetail;
  digest: EvalTraceDigest;
};

export type EvalRecommendationDoc = {
  filename: string;
  title: string;
  content: string;
  updatedAt: string;
};
