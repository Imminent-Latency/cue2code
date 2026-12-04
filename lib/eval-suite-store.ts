import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { presentTraceDetail } from "./agent-trace-presentation";
import type { TraceDetail, TraceEvent, TraceRun } from "./agent-trace-types";
import type {
  EvalAuditorMetrics,
  EvalCaseMeta,
  EvalCellView,
  EvalComparisonView,
  EvalFailureTaxonomy,
  EvalHarness,
  EvalModelAggregate,
  EvalPairedCell,
  EvalPairedRollout,
  EvalPairedStratum,
  EvalQuestionReviewMetrics,
  EvalRecommendationDoc,
  EvalRolloutTurnView,
  EvalRolloutView,
  EvalRunDetail,
  EvalRunSummary,
  EvalScenarioMeta,
  EvalTraceDigest,
  EvalTraceListItem,
  EvalTraceResponse,
  EvalTraceStep,
} from "./eval-suite-types";

const COLD_CASE_IDS = new Set([
  "best-time-to-buy-and-sell-stock-d877f1-t1",
  "isomorphic-strings-1-t1",
]);

const ALLOWED_DOCS = [
  {
    filename: "STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md",
    title: "Stage-C SDK Pilot: Results & Recommendation",
  },
  {
    filename: "AGENT_EVALS_DESIGN.md",
    title: "Agent Evals Design (v2.1)",
  },
  {
    filename: "PYTHON_COACH_SDK_DESIGN.md",
    title: "Python Coach SDK Design (v2.1)",
  },
] as const;

export function getEvalsRootDir(): string {
  return process.env.DUO_EVALS_DIR
    ? path.resolve(process.env.DUO_EVALS_DIR)
    : path.resolve(process.cwd(), ".local/evals");
}

export function getDocsRootDir(): string {
  return process.env.DUO_EVALS_DOCS_DIR
    ? path.resolve(process.env.DUO_EVALS_DOCS_DIR)
    : path.resolve(process.cwd(), "docs");
}

/** Ensures run IDs cannot escape `.local/evals` or docs directories. */
export function assertSafeRunId(id: string): string {
  const clean = id.trim();
  if (!clean || !/^[a-zA-Z0-9._-]+$/.test(clean) || clean.includes("..")) {
    throw new Error(`Invalid eval run identifier "${id}".`);
  }
  const root = getEvalsRootDir();
  const target = path.resolve(root, clean);
  if (!target.startsWith(root + path.sep)) {
    throw new Error(`Unsafe eval run path "${id}".`);
  }
  return clean;
}

function emptyTaxonomy(): EvalFailureTaxonomy {
  return {
    auditRecording: 0,
    auditTechnical: 0,
    auditLearner: 0,
    auditResponse: 0,
    auditRunsRejected: 0,
    responseValidation: 0,
    invalidJson: 0,
    sdkNoPython: 0,
    sdkMaxCells: 0,
    stallBreaker: 0,
    timeout: 0,
    provider5xx: 0,
    questionReview: 0,
    otherError: 0,
  };
}

function addTaxonomies(
  a: EvalFailureTaxonomy,
  b: EvalFailureTaxonomy,
): EvalFailureTaxonomy {
  return {
    auditRecording: a.auditRecording + b.auditRecording,
    auditTechnical: a.auditTechnical + b.auditTechnical,
    auditLearner: a.auditLearner + b.auditLearner,
    auditResponse: a.auditResponse + b.auditResponse,
    auditRunsRejected: a.auditRunsRejected + b.auditRunsRejected,
    responseValidation: a.responseValidation + b.responseValidation,
    invalidJson: a.invalidJson + b.invalidJson,
    sdkNoPython: a.sdkNoPython + b.sdkNoPython,
    sdkMaxCells: a.sdkMaxCells + b.sdkMaxCells,
    stallBreaker: a.stallBreaker + b.stallBreaker,
    timeout: a.timeout + b.timeout,
    provider5xx: a.provider5xx + b.provider5xx,
    questionReview: a.questionReview + b.questionReview,
    otherError: a.otherError + b.otherError,
  };
}

function percentileMs(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((sorted.length - 1) * q)),
  );
  return Math.round(sorted[idx]!);
}

/** Exact two-sided McNemar test using binomial tail probabilities. */
export function computeExactMcNemarPValue(
  candidateWins: number,
  baselineWins: number,
): number {
  const n = candidateWins + baselineWins;
  if (n === 0) return 1.0;
  const kMin = Math.min(candidateWins, baselineWins);
  const logFact = (x: number) => {
    let s = 0;
    for (let i = 2; i <= x; i++) s += Math.log(i);
    return s;
  };
  const logN = logFact(n);
  const logHalfN = n * Math.log(0.5);
  let tail = 0;
  for (let i = 0; i <= kMin; i++) {
    tail += Math.exp(logN - logFact(i) - logFact(n - i) + logHalfN);
  }
  return Math.min(1.0, Math.max(0, 2 * tail));
}

function classifyErrorCategory(
  errorMsg: string | null | undefined,
): keyof EvalFailureTaxonomy | null {
  const msg = String(errorMsg ?? "").trim();
  if (!msg) return null;
  if (/audit|could not verify|sufficiently supported|conflicts with|missing\. Your attempt/i.test(msg)) {
    if (/observations about your recording/i.test(msg)) return "auditRecording";
    if (/technical claims/i.test(msg)) return "auditTechnical";
    if (/conclusions about your understanding/i.test(msg)) return "auditLearner";
    return "auditRecording";
  }
  if (/HTTP (429|502|503|504)|temporarily overloaded/i.test(msg)) return "provider5xx";
  if (/too long|Stopped by user|timed out/i.test(msg)) return "timeout";
  if (/failed to emit Python/i.test(msg)) return "sdkNoPython";
  if (/exceeded 24 Python cells/i.test(msg)) return "sdkMaxCells";
  if (/stalled/i.test(msg)) return "stallBreaker";
  if (/invalid JSON/i.test(msg)) return "invalidJson";
  if (/Question review/i.test(msg)) return "questionReview";
  if (/inconsistent response|validation/i.test(msg)) return "responseValidation";
  return "otherError";
}

function detectRunMode(
  raw: any,
): "opening" | "checkpoint" | "rollout" | "auditor" | "question-review" {
  const mode = String(raw?.meta?.mode ?? "").toLowerCase();
  if (mode === "question-review") return "question-review";
  if (mode === "auditor") return "auditor";
  if (mode === "rollout" || Array.isArray(raw?.scenarios)) return "rollout";
  if (mode === "checkpoint") return "checkpoint";
  return "opening";
}

function computeQuestionReviewMetricsFromRows(
  rows: any[],
): EvalQuestionReviewMetrics {
  const okRows = rows.filter((r) => isCoachPassed(r));
  const total = rows.length;
  const okCount = okRows.length;

  const recalls = okRows
    .map((r) => r.milestoneRecall)
    .filter((v): v is number => typeof v === "number");

  const avg = (picker: (r: any) => number) =>
    okCount > 0
      ? Number(
          (okRows.reduce((s, r) => s + Number(picker(r) ?? 0), 0) / okCount).toFixed(1),
        )
      : null;

  return {
    coldCompletionRate:
      total > 0 ? Number(((100 * okCount) / total).toFixed(1)) : null,
    lateReceiptCrashes: rows.filter((r) => Boolean(r.lateReceiptCrash)).length,
    sanitizedRuns: rows.filter((r) => Number(r.sanitizedCount ?? 0) > 0).length,
    totalSanitizationNotes: rows.reduce(
      (s, r) => s + Number(r.sanitizedCount ?? 0),
      0,
    ),
    avgQuestions: avg((r) => Number(r.questionCount ?? 0)),
    topicCoverageRate:
      okCount > 0
        ? Number(
            (
              (100 *
                okRows.filter((r) => Number(r.topicCoverageCount ?? 0) >= 8).length) /
              okCount
            ).toFixed(1),
          )
        : null,
    coverageCompleteRate:
      okCount > 0
        ? Number(
            (
              (100 * okRows.filter((r) => Boolean(r.coverageComplete)).length) /
              okCount
            ).toFixed(1),
          )
        : null,
    avgMilestoneRecall:
      recalls.length > 0
        ? Number((recalls.reduce((a, b) => a + b, 0) / recalls.length).toFixed(1))
        : null,
    avgWorthSharing: avg((r) => Number(r.worthSharingCount ?? 0)),
    avgAskUser: avg((r) => Number(r.askUserCount ?? 0)),
  };
}

function computeAuditorMetricsFromRows(
  rows: any[],
  caseLookup?: Map<string, any>,
): EvalAuditorMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let goalpostTotal = 0;
  let goalpostFailures = 0;
  let hydratorCatches = 0;
  const cleanRounds: number[] = [];

  for (const r of rows) {
    const metaCase = caseLookup?.get(String(r.caseId ?? ""));
    const expectedOk =
      typeof r.expectedOk === "boolean"
        ? r.expectedOk
        : typeof metaCase?.expectations?.expectedOk === "boolean"
          ? metaCase.expectations.expectedOk
          : true;
    const predictedOk =
      typeof r.predictedOk === "boolean" ? r.predictedOk : Boolean(r.correct);
    const stageCaught = String(r.stageCaught ?? "auditor");
    const bucket = String(r.bucket ?? metaCase?.expectations?.bucket ?? "");

    if (stageCaught === "hydrator") hydratorCatches++;

    if (!expectedOk) {
      if (!predictedOk && stageCaught !== "error") tp++;
      else fn++;
    } else {
      if (predictedOk && stageCaught !== "error") tn++;
      else fp++;
    }

    if (bucket === "moving-goalpost-pass2") {
      goalpostTotal++;
      if (!predictedOk) goalpostFailures++;
    }
    if (
      bucket === "true-negative-clean" ||
      bucket === "true-negative-fp-trap" ||
      bucket === "moving-goalpost-pass2"
    ) {
      if (typeof r.toolRounds === "number") cleanRounds.push(r.toolRounds);
    }
  }

  return {
    blockingRecall: tp + fn > 0 ? Number(((100 * tp) / (tp + fn)).toFixed(1)) : null,
    falsePositiveRate: fp + tn > 0 ? Number(((100 * fp) / (fp + tn)).toFixed(1)) : null,
    movingGoalpostRate:
      goalpostTotal > 0
        ? Number(((100 * goalpostFailures) / goalpostTotal).toFixed(1))
        : null,
    avgCleanToolRounds: cleanRounds.length
      ? Number(
          (
            cleanRounds.reduce((a, b) => a + b, 0) / cleanRounds.length
          ).toFixed(2),
        )
      : null,
    hydratorCatches,
    tp,
    fp,
    tn,
    fn,
    goalpostTotal,
    goalpostFailures,
  };
}

function detectHarness(raw: any, dirName: string): EvalHarness {
  if (raw?.meta?.harness === "sdk" || dirName.includes("-sdk-")) return "sdk";
  return "classic";
}

function isCoachPassed(r: any): boolean {
  if (typeof r?.coachOk === "boolean") return r.coachOk;
  return Boolean(r?.ok);
}

function isColdCase(caseObj: any, caseId: string): boolean {
  if (caseObj && caseObj.hasPrecomputedReview === false) return true;
  return COLD_CASE_IDS.has(caseId);
}

function tryReadReportJson(runId: string): any | null {
  const safeId = assertSafeRunId(runId);
  const file = path.join(getEvalsRootDir(), safeId, "report.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8"));
}

function openTracesDbReadOnly(runId: string): DatabaseSync | null {
  const safeId = assertSafeRunId(runId);
  const dbPath = path.join(getEvalsRootDir(), safeId, "traces.sqlite");
  if (!existsSync(dbPath)) return null;
  return new DatabaseSync(dbPath, { readOnly: true });
}

function extractTaxonomyFromTraces(
  runId: string,
  allowedModels?: Set<string>,
): EvalFailureTaxonomy | null {
  const db = openTracesDbReadOnly(runId);
  if (!db) return null;
  try {
    const tax = emptyTaxonomy();
    const runs = db.prepare("SELECT * FROM agent_runs").all() as any[];
    const evs = db
      .prepare("SELECT runId, kind, data FROM agent_events ORDER BY seq")
      .all() as any[];
    const byRun = new Map<string, Array<{ kind: string; data: any }>>();
    for (const e of evs) {
      let arr = byRun.get(e.runId);
      if (!arr) {
        arr = [];
        byRun.set(e.runId, arr);
      }
      let data: any = {};
      try {
        data = e.data ? JSON.parse(String(e.data)) : {};
      } catch {}
      arr.push({ kind: String(e.kind), data });
    }

    const seenFailedRuns = new Set<string>();
    for (const r of runs) {
      if (r.role !== "reflection coach") continue;
      if (allowedModels && allowedModels.size > 0) {
        const mStr = String(r.model ?? "");
        const shortM = mStr.includes("ollama-cloud/")
          ? "ollama/" + mStr.split("ollama-cloud/")[1]
          : mStr;
        if (!allowedModels.has(mStr) && !allowedModels.has(shortM)) continue;
      }
      const re = byRun.get(String(r.id)) || [];
      if (re.some((x) => x.kind === "questions.review")) continue;
      if (
        re.some(
          (x) =>
            x.kind === "request" &&
            String(x.data?.instructions ?? "").includes("strict evidence verifier"),
        )
      ) {
        continue;
      }

      let runAuditRejected = false;
      for (const e of re) {
        if (e.kind === "validation.failed" && e.data?.stage === "response-validation") {
          tax.responseValidation++;
        }
        if (e.kind === "tool.stall_breaker") {
          tax.stallBreaker++;
        }
        if (e.kind === "audit.result" && e.data?.ok === false) {
          runAuditRejected = true;
          const domains = new Set<string>(
            Array.isArray(e.data?.issues)
              ? e.data.issues.map((i: any) => String(i?.domain ?? ""))
              : [],
          );
          if (domains.has("recording")) tax.auditRecording++;
          if (domains.has("technical")) tax.auditTechnical++;
          if (domains.has("learner")) tax.auditLearner++;
          if (domains.has("response")) tax.auditResponse++;
        }
      }
      if (runAuditRejected && r.status !== "succeeded") {
        tax.auditRunsRejected++;
      }

      const err = String(r.error ?? "");
      if (err && !seenFailedRuns.has(String(r.id))) {
        seenFailedRuns.add(String(r.id));
        if (/invalid JSON/i.test(err)) tax.invalidJson++;
        else if (/failed to emit Python/i.test(err)) tax.sdkNoPython++;
        else if (/exceeded 24 Python cells/i.test(err)) tax.sdkMaxCells++;
        else if (/too long|Stopped by user|timed out/i.test(err)) tax.timeout++;
        else if (/HTTP (429|502|503|504)|temporarily overloaded/i.test(err))
          tax.provider5xx++;
        else if (/Question review/i.test(err)) tax.questionReview++;
        else if (
          !/audit|could not verify|sufficiently supported|conflicts with|missing\. Your attempt|inconsistent response/i.test(
            err,
          ) &&
          r.status !== "succeeded"
        ) {
          tax.otherError++;
        }
      }
    }
    return tax;
  } finally {
    db.close();
  }
}

function summarizeModelRows(
  rows: any[],
  mode: "opening" | "checkpoint" | "rollout" | "auditor" | "question-review",
  caseLookup: Map<string, any>,
): EvalModelAggregate[] {
  const byModel = new Map<string, any[]>();
  for (const r of rows) {
    const m = String(r.modelSpec ?? r.resolvedModel ?? "unknown");
    let arr = byModel.get(m);
    if (!arr) {
      arr = [];
      byModel.set(m, arr);
    }
    arr.push(r);
  }
  const out: EvalModelAggregate[] = [];
  for (const [modelSpec, items] of byModel.entries()) {
    const first = items[0]!;
    if (mode === "rollout") {
      const okItems = items.filter((i) => i.ok);
      const durs = okItems.map((i) => Number(i.totalDurationMs ?? 0)).filter((n) => n > 0);
      const judgeScores = items
        .map((i) => i.judge?.overallScore)
        .filter((n): n is number => typeof n === "number");
      const totTok = items.reduce((s, i) => s + Number(i.totalTokens ?? 0), 0);
      const jr = items.filter((i) => i.outcome === "justifiedReady").length;
      const pr = items.filter((i) => i.outcome === "prematureReady").length;
      const ex = items.filter((i) => i.outcome === "learnerExitWithOpenChecks").length;
      const de = items.filter((i) => i.outcome === "deliveryErrors").length;
      const deliv = items.reduce((s, i) => s + Number(i.deliveredTurns ?? 0), 0);
      const att = items.reduce((s, i) => s + Number(i.attemptedTurns ?? 0), 0);
      const p1 = items.reduce((s, i) => s + Number(i.auditPass1Turns ?? 0), 0);
      out.push({
        modelSpec,
        resolvedModel: String(first.resolvedModel ?? modelSpec),
        effort: String(first.effort ?? "low"),
        totalCases: items.length,
        coachOkCount: okItems.length,
        warmTotal: items.length,
        warmOk: okItems.length,
        coldTotal: 0,
        coldOk: 0,
        auditPass1Count: p1,
        auditPass1Rate: deliv > 0 ? Math.round((100 * p1) / deliv) : null,
        avgDeterministicScore: null,
        avgJudgeScore: judgeScores.length
          ? Number((judgeScores.reduce((a, b) => a + b, 0) / judgeScores.length).toFixed(2))
          : null,
        judgeScoredCount: judgeScores.length,
        medianDurationMs: percentileMs(durs, 0.5),
        p95DurationMs: percentileMs(durs, 0.95),
        totalObservedTokens: totTok,
        tokensPerApproved: jr > 0 ? Math.round(totTok / jr) : null,
        timeouts: items.filter((i) => classifyErrorCategory(i.error) === "timeout").length,
        provider5xx: items.filter((i) => classifyErrorCategory(i.error) === "provider5xx")
          .length,
        justifiedReadyCount: jr,
        prematureReadyCount: pr,
        learnerExitCount: ex,
        deliveryErrorCount: de,
        deliveredTurns: deliv,
        attemptedTurns: att,
      });
    } else {
      const okItems = items.filter(isCoachPassed);
      const warmItems = items.filter((i) => !isColdCase(caseLookup.get(i.caseId), i.caseId));
      const coldItems = items.filter((i) => isColdCase(caseLookup.get(i.caseId), i.caseId));
      const durs = okItems.map((i) => Number(i.durationMs ?? 0)).filter((n) => n > 0);
      const detScores = okItems
        .map((i) => i.checks?.deterministicScore)
        .filter((n): n is number => typeof n === "number");
      const judgeScores = items
        .map((i) => i.judge?.overallScore)
        .filter((n): n is number => typeof n === "number");
      const p1Count = okItems.filter((i) => i.checks?.auditPass1 === true).length;
      const totTok = items.reduce(
        (s, i) => s + Number(i.traceMetrics?.totalTokens ?? 0),
        0,
      );
      out.push({
        modelSpec,
        resolvedModel: String(first.resolvedModel ?? modelSpec),
        effort: String(first.effort ?? "low"),
        totalCases: items.length,
        coachOkCount: okItems.length,
        warmTotal: warmItems.length,
        warmOk: warmItems.filter(isCoachPassed).length,
        coldTotal: coldItems.length,
        coldOk: coldItems.filter(isCoachPassed).length,
        auditPass1Count: p1Count,
        auditPass1Rate: okItems.length
          ? Math.round((100 * p1Count) / okItems.length)
          : null,
        avgDeterministicScore: detScores.length
          ? Math.round(detScores.reduce((a, b) => a + b, 0) / detScores.length)
          : null,
        avgJudgeScore: judgeScores.length
          ? Number((judgeScores.reduce((a, b) => a + b, 0) / judgeScores.length).toFixed(2))
          : null,
        judgeScoredCount: judgeScores.length,
        medianDurationMs: percentileMs(durs, 0.5),
        p95DurationMs: percentileMs(durs, 0.95),
        totalObservedTokens: totTok,
        tokensPerApproved: okItems.length
          ? Math.round(totTok / okItems.length)
          : null,
        timeouts: items.filter((i) => classifyErrorCategory(i.error) === "timeout").length,
        provider5xx: items.filter((i) => classifyErrorCategory(i.error) === "provider5xx")
          .length,
        justifiedReadyCount: 0,
        prematureReadyCount: 0,
        learnerExitCount: 0,
        deliveryErrorCount: 0,
        deliveredTurns: okItems.length,
        attemptedTurns: items.length,
        ...(mode === "auditor"
          ? { auditorMetrics: computeAuditorMetricsFromRows(items, caseLookup) }
          : {}),
        ...(mode === "question-review"
          ? { questionReviewMetrics: computeQuestionReviewMetricsFromRows(items) }
          : {}),
      });
    }
  }
  return out;
}

function summarizeEvalRunRaw(
  runId: string,
  raw: any,
  mtimeMs: number,
  hasTracesDb: boolean,
): EvalRunSummary {
  const mode = detectRunMode(raw);
  const harness = detectHarness(raw, runId);
  const results = Array.isArray(raw.results) ? raw.results : [];
  const caseLookup = new Map<string, any>(
    (Array.isArray(raw.cases) ? raw.cases : []).map((c: any) => [c.caseId, c]),
  );

  let coachOkCount = 0;
  let warmTotal = 0;
  let warmOk = 0;
  let coldTotal = 0;
  let coldOk = 0;
  let justifiedReadyCount = 0;
  let prematureReadyCount = 0;
  let deliveredTurns = 0;
  let attemptedTurns = 0;
  let totalObservedTokens = 0;
  const durs: number[] = [];
  const judgeScores: number[] = [];
  const modelSet = new Set<string>();

  for (const r of results) {
    if (r.modelSpec) modelSet.add(String(r.modelSpec));
    if (typeof r.judge?.overallScore === "number") {
      judgeScores.push(r.judge.overallScore);
    }
    if (mode === "rollout") {
      if (r.ok) {
        coachOkCount++;
        if (r.totalDurationMs) durs.push(Number(r.totalDurationMs));
      }
      warmTotal++;
      if (r.outcome === "justifiedReady") {
        warmOk++;
        justifiedReadyCount++;
      } else if (r.outcome === "prematureReady") {
        prematureReadyCount++;
      }
      deliveredTurns += Number(r.deliveredTurns ?? 0);
      attemptedTurns += Number(r.attemptedTurns ?? 0);
      totalObservedTokens += Number(r.totalTokens ?? 0);
    } else {
      const passed = isCoachPassed(r);
      const cold = isColdCase(caseLookup.get(r.caseId), r.caseId);
      if (cold) {
        coldTotal++;
        if (passed) coldOk++;
      } else {
        warmTotal++;
        if (passed) warmOk++;
      }
      if (passed) {
        coachOkCount++;
        if (r.durationMs) durs.push(Number(r.durationMs));
      }
      deliveredTurns += passed ? 1 : 0;
      attemptedTurns += 1;
      totalObservedTokens += Number(r.traceMetrics?.totalTokens ?? 0);
    }
  }

  const denom = mode === "rollout" ? justifiedReadyCount : coachOkCount;
  return {
    id: runId,
    label: runId,
    mode,
    harness,
    auditor: String(raw.meta?.auditor ?? "unknown"),
    suite: String(raw.meta?.suite ?? "curated"),
    reviewMode: String(raw.meta?.reviewMode ?? "reuse"),
    judgeSpec: String(raw.meta?.judge?.spec ?? raw.meta?.judge ?? "unknown"),
    createdAt: raw.meta?.generatedAt ?? raw.meta?.createdAt ?? null,
    mtimeMs,
    hasTracesDb,
    totalItems: results.length,
    coachOkCount,
    warmTotal,
    warmOk,
    coldTotal,
    coldOk,
    justifiedReadyCount,
    prematureReadyCount,
    deliveredTurns,
    attemptedTurns,
    medianDurationMs: percentileMs(durs, 0.5),
    p95DurationMs: percentileMs(durs, 0.95),
    totalObservedTokens,
    tokensPerApproved: denom > 0 ? Math.round(totalObservedTokens / denom) : null,
    avgJudgeScore: judgeScores.length
      ? Number((judgeScores.reduce((a, b) => a + b, 0) / judgeScores.length).toFixed(2))
      : null,
    judgeScoredCount: judgeScores.length,
    models: [...modelSet],
    modelCount: modelSet.size,
    ...(mode === "auditor"
      ? { auditorMetrics: computeAuditorMetricsFromRows(results, caseLookup) }
      : {}),
    ...(mode === "question-review"
      ? { questionReviewMetrics: computeQuestionReviewMetricsFromRows(results) }
      : {}),
  };
}

export function listEvalRuns(): EvalRunSummary[] {
  const root = getEvalsRootDir();
  if (!existsSync(root)) return [];
  const entries = readdirSync(root, { withFileTypes: true });
  const summaries: EvalRunSummary[] = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const reportPath = path.join(root, ent.name, "report.json");
    if (!existsSync(reportPath)) continue;
    try {
      const stat = statSync(reportPath);
      const raw = JSON.parse(readFileSync(reportPath, "utf8"));
      const hasTracesDb = existsSync(path.join(root, ent.name, "traces.sqlite"));
      summaries.push(summarizeEvalRunRaw(ent.name, raw, stat.mtimeMs, hasTracesDb));
    } catch {
      /* Ignore unreadable or partial directories. */
    }
  }
  return summaries.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function getEvalRunDetail(
  runId: string,
  allowedModels?: Set<string>,
  options?: { skipTraces?: boolean },
): EvalRunDetail {
  const safeId = assertSafeRunId(runId);
  const raw = tryReadReportJson(safeId);
  if (!raw) {
    throw new Error(`Eval run "${safeId}" not found.`);
  }
  const root = getEvalsRootDir();
  const reportPath = path.join(root, safeId, "report.json");
  const stat = statSync(reportPath);
  const hasTracesDb = existsSync(path.join(root, safeId, "traces.sqlite"));
  const summary = summarizeEvalRunRaw(safeId, raw, stat.mtimeMs, hasTracesDb);
  const mode = summary.mode;
  const rawCases = Array.isArray(raw.cases) ? raw.cases : [];
  const rawScenarios = Array.isArray(raw.scenarios) ? raw.scenarios : [];
  const rawResults = Array.isArray(raw.results) ? raw.results : [];
  const filteredResults = allowedModels?.size
    ? rawResults.filter((r: any) => allowedModels.has(String(r.modelSpec)))
    : rawResults;

  const caseLookup = new Map<string, any>(rawCases.map((c: any) => [c.caseId, c]));

  const cases: EvalCaseMeta[] = rawCases.map((c: any) => ({
    caseId: String(c.caseId),
    label: String(c.label ?? c.title ?? c.caseId),
    title: String(c.title ?? c.caseId),
    slug: String(c.slug ?? ""),
    language: String(c.language ?? "java"),
    turnNumber: Number(c.turnNumber ?? 1),
    verdictSummary: String(c.verdictSummary ?? ""),
    baselineModel: String(c.baselineModel ?? ""),
    baselineStatus: String(c.baselineStatus ?? ""),
    hasPrecomputedReview: Boolean(c.hasPrecomputedReview),
    isCold: isColdCase(c, String(c.caseId)),
    learnerMessage: String(c.learnerMessage ?? ""),
    sourcePreview: String(c.attempt?.source ?? "").slice(0, 6000),
    attemptId: String(c.attemptId ?? c.attempt?.id ?? ""),
    expectations: c.expectations && typeof c.expectations === "object" ? c.expectations : {},
  }));

  const scenarios: EvalScenarioMeta[] = rawScenarios.map((s: any) => ({
    scenarioId: String(s.scenarioId),
    title: String(s.title ?? s.scenarioId),
    slug: String(s.slug ?? ""),
    language: String(s.language ?? "java"),
    verdictSummary: String(s.verdictSummary ?? ""),
    attemptId: String(s.attemptId ?? s.attempt?.id ?? ""),
    maxTurns: Number(s.maxTurns ?? 8),
    blindSpots: Array.isArray(s.blindSpots)
      ? s.blindSpots.map(String)
      : Array.isArray(s.persona?.blindSpots)
        ? s.persona.blindSpots.map(String)
        : [],
    sourcePreview: String(s.attempt?.source ?? "").slice(0, 6000),
  }));

  const scenarioAttemptMap = new Map(scenarios.map((s) => [s.scenarioId, s.attemptId]));

  let dbForFailedTurns: DatabaseSync | null = null;
  let rolloutRoots: any[] = [];
  if (mode === "rollout" && !options?.skipTraces) {
    try {
      dbForFailedTurns = openTracesDbReadOnly(safeId);
      if (dbForFailedTurns) {
        rolloutRoots = dbForFailedTurns
          .prepare(
            "SELECT id, attemptId, model, status, startedAt FROM agent_runs WHERE parentId IS NULL ORDER BY startedAt ASC",
          )
          .all() as any[];
      }
    } catch {
      rolloutRoots = [];
    } finally {
      dbForFailedTurns?.close();
    }
  }

  const cells: EvalCellView[] =
    mode === "rollout"
      ? []
      : filteredResults.map((r: any, idx: number) => {
          const coachOk = isCoachPassed(r);
          const judgeOk =
            typeof r.judgeOk === "boolean"
              ? r.judgeOk
              : Boolean(r.judge && typeof r.judge.overallScore === "number");
          return {
            id: `${r.modelSpec}::${r.caseId}::${idx}`,
            caseId: String(r.caseId),
            modelSpec: String(r.modelSpec),
            resolvedModel: String(r.resolvedModel ?? r.modelSpec),
            effort: String(r.effort ?? "low"),
            coachOk,
            judgeOk,
            ok: Boolean(r.ok),
            error: r.error ? String(r.error) : null,
            errorCategory: classifyErrorCategory(r.error),
            durationMs: Number(r.durationMs ?? 0),
            totalTokens: Number(r.traceMetrics?.totalTokens ?? 0),
            toolCalls: Number(r.traceMetrics?.toolCalls ?? 0),
            notebookCalls: Number(r.traceMetrics?.notebookCalls ?? 0),
            auditPasses: Number(r.traceMetrics?.auditPasses ?? 0),
            auditRevised: Boolean(r.traceMetrics?.auditRevised),
            rootTraceId: r.traceMetrics?.rootId ? String(r.traceMetrics.rootId) : null,
            status: r.result?.status
              ? String(r.result.status)
              : mode === "auditor"
                ? `${String(r.stageCaught ?? "auditor")}:${r.predictedOk ? "ok" : "block"}`
                : mode === "question-review"
                  ? r.ok
                    ? `${r.questionCount ?? 0}Q${r.coverageComplete ? "·complete" : ""}`
                    : "error"
                  : null,
            message: r.result?.message
              ? String(r.result.message)
              : mode === "auditor" && Array.isArray(r.blockingIssues) && r.blockingIssues.length > 0
                ? String(r.blockingIssues[0]?.message ?? "")
                : mode === "question-review" && r.ok
                  ? `${r.worthSharingCount ?? 0} worth-sharing · ${r.askUserCount ?? 0} ask-user · ${r.milestoneAnchored ?? 0}/${r.milestoneTotal ?? 0} milestones${r.sanitizedCount ? ` · ${r.sanitizedCount} sanitized` : ""}`
                  : null,
            summary: r.result?.evaluation?.summary
              ? String(r.result.evaluation.summary)
              : null,
            checks: r.result?.checks ?? null,
            deterministicScore:
              typeof r.checks?.deterministicScore === "number"
                ? r.checks.deterministicScore
                : null,
            auditPass1:
              typeof r.checks?.auditPass1 === "boolean" ? r.checks.auditPass1 : null,
            deterministicFlags: {
              wordCount: r.checks?.wordCount,
              sentenceCount: r.checks?.sentenceCount,
              conciseLength: r.checks?.conciseLength,
              noTemplateHeader: r.checks?.noTemplateHeader,
              statusMatchesExpected: r.checks?.statusMatchesExpected,
              checksAgreementRate: r.checks?.checksAgreementRate,
              cleanClosure: r.checks?.cleanClosure,
            },
            judge: r.judge ?? null,
          };
        });

  const rollouts: EvalRolloutView[] =
    mode !== "rollout"
      ? []
      : filteredResults.map((r: any, idx: number) => {
          const turnsRaw = Array.isArray(r.turns) ? r.turns : [];
          const turns: EvalRolloutTurnView[] = turnsRaw.map((t: any): EvalRolloutTurnView => ({
            turn: Number(t.turn ?? 0),
            coachMessage: String(t.coachMessage ?? ""),
            status: String(t.status ?? ""),
            checks: t.checks ?? null,
            evaluationSummary: t.evaluationSummary ? String(t.evaluationSummary) : null,
            durationMs: Number(t.durationMs ?? 0),
            totalTokens: Number(t.traceMetrics?.totalTokens ?? 0),
            auditPasses: Number(t.traceMetrics?.auditPasses ?? 0),
            auditRevised: Boolean(t.traceMetrics?.auditRevised),
            rootTraceId: t.traceMetrics?.rootId ? String(t.traceMetrics.rootId) : null,
            checksPassed: typeof t.checksPassed === "number" ? t.checksPassed : null,
            learnerReply: t.learnerReply ? String(t.learnerReply) : null,
            learnerAction: t.learnerAction ? String(t.learnerAction) : null,
            learnerNewlyUnderstood: Array.isArray(t.learnerNewlyUnderstood)
              ? t.learnerNewlyUnderstood.map(String)
              : [],
            simulatorDurationMs:
              typeof t.simulatorDurationMs === "number" ? t.simulatorDurationMs : null,
          }));

          const knownIds = new Set(
            turns.map((t) => t.rootTraceId).filter((v): v is string => Boolean(v)),
          );
          const attemptId = scenarioAttemptMap.get(String(r.scenarioId)) ?? "";
          let failedTurnRootId: string | null = null;
          if (!r.ok && rolloutRoots.length > 0 && attemptId) {
            const match = rolloutRoots.find(
              (root) =>
                root.attemptId === attemptId &&
                (root.model === r.resolvedModel || root.model === r.modelSpec) &&
                root.status !== "succeeded" &&
                !knownIds.has(String(root.id)),
            );
            failedTurnRootId = match ? String(match.id) : null;
          }

          return {
            id: `${r.modelSpec}::${r.scenarioId}::${idx}`,
            scenarioId: String(r.scenarioId),
            title: String(r.title ?? r.scenarioId),
            modelSpec: String(r.modelSpec),
            resolvedModel: String(r.resolvedModel ?? r.modelSpec),
            effort: String(r.effort ?? "low"),
            ok: Boolean(r.ok),
            outcome: String(r.outcome ?? (r.ok ? "completed" : "deliveryErrors")),
            deliveredTurns: Number(r.deliveredTurns ?? 0),
            attemptedTurns: Number(r.attemptedTurns ?? 0),
            error: r.error ? String(r.error) : null,
            errorCategory: classifyErrorCategory(r.error),
            stopReason: String(r.stopReason ?? ""),
            totalDurationMs: Number(r.totalDurationMs ?? 0),
            totalTokens: Number(r.totalTokens ?? 0),
            auditPass1Turns: Number(r.auditPass1Turns ?? 0),
            auditRevisedTurns: Number(r.auditRevisedTurns ?? 0),
            failedTurnRootId,
            judge: r.judge ?? null,
            turns,
          };
        });

  const modelSummaries = summarizeModelRows(filteredResults, mode, caseLookup);
  const failureTaxonomy = options?.skipTraces
    ? emptyTaxonomy()
    : (extractTaxonomyFromTraces(safeId, allowedModels) ?? emptyTaxonomy());

  return {
    summary,
    modelSummaries,
    failureTaxonomy,
    cases,
    scenarios,
    cells,
    rollouts,
  };
}

function buildPairedStratum(
  id: string,
  label: string,
  items: Array<{ bOk: boolean; cOk: boolean }>,
): EvalPairedStratum {
  let bothPass = 0;
  let candidateWin = 0;
  let baselineWin = 0;
  let bothFail = 0;
  for (const item of items) {
    if (item.bOk && item.cOk) bothPass++;
    else if (item.cOk && !item.bOk) candidateWin++;
    else if (item.bOk && !item.cOk) baselineWin++;
    else bothFail++;
  }
  return {
    id,
    label,
    total: items.length,
    baselinePass: bothPass + baselineWin,
    candidatePass: bothPass + candidateWin,
    bothPass,
    candidateWin,
    baselineWin,
    bothFail,
    mcNemarPValue: computeExactMcNemarPValue(candidateWin, baselineWin),
  };
}

function mergeModelAggregates(
  items: EvalModelAggregate[],
  modelSpec: string,
): EvalModelAggregate {
  const first = items[0] ?? {
    modelSpec,
    resolvedModel: modelSpec,
    effort: "low",
    totalCases: 0,
    coachOkCount: 0,
    warmTotal: 0,
    warmOk: 0,
    coldTotal: 0,
    coldOk: 0,
    auditPass1Count: 0,
    auditPass1Rate: null,
    avgDeterministicScore: null,
    avgJudgeScore: null,
    judgeScoredCount: 0,
    medianDurationMs: 0,
    p95DurationMs: 0,
    totalObservedTokens: 0,
    tokensPerApproved: null,
    timeouts: 0,
    provider5xx: 0,
    justifiedReadyCount: 0,
    prematureReadyCount: 0,
    learnerExitCount: 0,
    deliveryErrorCount: 0,
    deliveredTurns: 0,
    attemptedTurns: 0,
  };
  if (items.length === 0) return first;
  const singleTurn = items.filter((i) => i.attemptedTurns === i.totalCases);
  const roll = items.find((i) => i.attemptedTurns !== i.totalCases || i.justifiedReadyCount > 0 || i.deliveryErrorCount > 0);
  const src = singleTurn.length > 0 ? singleTurn : items;
  const totalCases = src.reduce((s, i) => s + i.totalCases, 0);
  const coachOkCount = src.reduce((s, i) => s + i.coachOkCount, 0);
  const warmTotal = src.reduce((s, i) => s + i.warmTotal, 0);
  const warmOk = src.reduce((s, i) => s + i.warmOk, 0);
  const coldTotal = src.reduce((s, i) => s + i.coldTotal, 0);
  const coldOk = src.reduce((s, i) => s + i.coldOk, 0);
  const auditPass1Count = src.reduce((s, i) => s + i.auditPass1Count, 0);
  const totalObservedTokens = src.reduce((s, i) => s + i.totalObservedTokens, 0);
  const timeouts = src.reduce((s, i) => s + i.timeouts, 0);
  const provider5xx = src.reduce((s, i) => s + i.provider5xx, 0);
  const judgeSum = src.reduce(
    (s, i) => s + (i.avgJudgeScore ?? 0) * i.judgeScoredCount,
    0,
  );
  const judgeScoredCount = src.reduce((s, i) => s + i.judgeScoredCount, 0);
  return {
    ...first,
    totalCases,
    coachOkCount,
    warmTotal,
    warmOk,
    coldTotal,
    coldOk,
    auditPass1Count,
    auditPass1Rate: coachOkCount ? Math.round((100 * auditPass1Count) / coachOkCount) : null,
    avgJudgeScore: judgeScoredCount ? Number((judgeSum / judgeScoredCount).toFixed(2)) : null,
    judgeScoredCount,
    medianDurationMs: percentileMs(
      src.map((i) => i.medianDurationMs).filter((n) => n > 0),
      0.5,
    ),
    p95DurationMs: Math.max(0, ...src.map((i) => i.p95DurationMs)),
    totalObservedTokens,
    tokensPerApproved: coachOkCount ? Math.round(totalObservedTokens / coachOkCount) : null,
    timeouts,
    provider5xx,
    justifiedReadyCount: roll?.justifiedReadyCount ?? 0,
    prematureReadyCount: roll?.prematureReadyCount ?? 0,
    learnerExitCount: roll?.learnerExitCount ?? 0,
    deliveryErrorCount: roll?.deliveryErrorCount ?? 0,
    deliveredTurns: roll?.deliveredTurns ?? coachOkCount,
    attemptedTurns: roll?.attemptedTurns ?? totalCases,
  };
}

export function compareEvalRuns(
  baselineRunId: string,
  candidateRunId: string,
  options: { excludeModels?: string[] } = {},
): EvalComparisonView {
  const bBase = getEvalRunDetail(baselineRunId);
  const cBase = getEvalRunDetail(candidateRunId);
  const excluded = new Set(options.excludeModels ?? []);
  const bModels = new Set(bBase.cells.length ? bBase.cells.map((c) => c.modelSpec) : bBase.rollouts.map((r) => r.modelSpec));
  const cModels = new Set(cBase.cells.length ? cBase.cells.map((c) => c.modelSpec) : cBase.rollouts.map((r) => r.modelSpec));
  const sharedModels = [...cModels].filter((m) => bModels.has(m));
  const activeModels = new Set(sharedModels.filter((m) => !excluded.has(m)));

  const b = getEvalRunDetail(baselineRunId, activeModels);
  const c = getEvalRunDetail(candidateRunId, activeModels);

  const bCaseMap = new Map(b.cases.map((k) => [k.caseId, k]));
  const cCaseMap = new Map(c.cases.map((k) => [k.caseId, k]));
  const bCellMap = new Map(b.cells.map((x) => [`${x.modelSpec}::${x.caseId}`, x]));
  const pairedCells: EvalPairedCell[] = [];
  for (const cand of c.cells) {
    const key = `${cand.modelSpec}::${cand.caseId}`;
    const base = bCellMap.get(key);
    if (!base) continue;
    const cold =
      Boolean(cCaseMap.get(cand.caseId)?.isCold) ||
      Boolean(bCaseMap.get(cand.caseId)?.isCold) ||
      COLD_CASE_IDS.has(cand.caseId);
    const verdict =
      base.coachOk && cand.coachOk
        ? "both-pass"
        : cand.coachOk && !base.coachOk
          ? "candidate-win"
          : base.coachOk && !cand.coachOk
            ? "baseline-win"
            : "both-fail";
    pairedCells.push({
      key,
      suiteMode: c.summary.mode === "checkpoint" ? "checkpoint" : "opening",
      caseId: cand.caseId,
      caseLabel: cCaseMap.get(cand.caseId)?.label ?? cand.caseId,
      modelSpec: cand.modelSpec,
      isCold: cold,
      baseline: base,
      candidate: cand,
      verdict,
    });
  }

  const bRollMap = new Map(b.rollouts.map((x) => [`${x.modelSpec}::${x.scenarioId}`, x]));
  const pairedRollouts: EvalPairedRollout[] = [];
  for (const cand of c.rollouts) {
    const key = `${cand.modelSpec}::${cand.scenarioId}`;
    const base = bRollMap.get(key);
    if (!base) continue;
    const bOk = base.outcome === "justifiedReady";
    const cOk = cand.outcome === "justifiedReady";
    pairedRollouts.push({
      key,
      scenarioId: cand.scenarioId,
      title: cand.title,
      modelSpec: cand.modelSpec,
      baseline: base,
      candidate: cand,
      verdict:
        bOk && cOk
          ? "both-pass"
          : cOk && !bOk
            ? "candidate-win"
            : bOk && !cOk
              ? "baseline-win"
              : "both-fail",
    });
  }

  const strata: EvalPairedStratum[] = [];
  if (pairedCells.length > 0) {
    const warm = pairedCells.filter((p) => !p.isCold);
    const cold = pairedCells.filter((p) => p.isCold);
    if (warm.length) {
      strata.push(
        buildPairedStratum(
          "warm",
          `Warm Single-Turn (${warm.length})`,
          warm.map((p) => ({ bOk: p.baseline.coachOk, cOk: p.candidate.coachOk })),
        ),
      );
    }
    if (cold.length) {
      strata.push(
        buildPairedStratum(
          "cold",
          `Cold Opening (${cold.length})`,
          cold.map((p) => ({ bOk: p.baseline.coachOk, cOk: p.candidate.coachOk })),
        ),
      );
    }
    if (warm.length && cold.length) {
      strata.push(
        buildPairedStratum(
          "all",
          `All Paired (${pairedCells.length})`,
          pairedCells.map((p) => ({ bOk: p.baseline.coachOk, cOk: p.candidate.coachOk })),
        ),
      );
    }
  }
  if (pairedRollouts.length > 0) {
    strata.push(
      buildPairedStratum(
        "rollout",
        `Justified Ready Rollouts (${pairedRollouts.length})`,
        pairedRollouts.map((p) => ({
          bOk: p.baseline.outcome === "justifiedReady",
          cOk: p.candidate.outcome === "justifiedReady",
        })),
      ),
    );
  }

  const bSumMap = new Map(b.modelSummaries.map((m) => [m.modelSpec, m]));
  const cSumMap = new Map(c.modelSummaries.map((m) => [m.modelSpec, m]));
  const perModel = [...activeModels].map((m) => ({
    modelSpec: m,
    baselineModels: bSumMap.get(m) ?? mergeModelAggregates([], m),
    candidateModels: cSumMap.get(m) ?? mergeModelAggregates([], m),
    candidateWins:
      pairedCells.filter((p) => p.modelSpec === m && p.verdict === "candidate-win").length +
      pairedRollouts.filter((p) => p.modelSpec === m && p.verdict === "candidate-win").length,
    baselineWins:
      pairedCells.filter((p) => p.modelSpec === m && p.verdict === "baseline-win").length +
      pairedRollouts.filter((p) => p.modelSpec === m && p.verdict === "baseline-win").length,
  }));

  const calcLat = (items: EvalCellView[], rolls: EvalRolloutView[]) => {
    if (rolls.length) {
      const okDurs = rolls.filter((r) => r.ok).map((r) => r.totalDurationMs);
      const tot = rolls.reduce((s, r) => s + r.totalTokens, 0);
      const jr = rolls.filter((r) => r.outcome === "justifiedReady").length;
      return {
        p50Ms: percentileMs(okDurs, 0.5),
        p95Ms: percentileMs(okDurs, 0.95),
        tokensPerApproved: jr ? Math.round(tot / jr) : null,
        totalTokens: tot,
        timeouts: rolls.filter((r) => r.errorCategory === "timeout").length,
      };
    }
    const okDurs = items.filter((r) => r.coachOk).map((r) => r.durationMs);
    const tot = items.reduce((s, r) => s + r.totalTokens, 0);
    const passCount = items.filter((r) => r.coachOk).length;
    return {
      p50Ms: percentileMs(okDurs, 0.5),
      p95Ms: percentileMs(okDurs, 0.95),
      tokensPerApproved: passCount ? Math.round(tot / passCount) : null,
      totalTokens: tot,
      timeouts: items.filter((r) => r.errorCategory === "timeout").length,
    };
  };

  return {
    title: `${baselineRunId} vs ${candidateRunId}`,
    baselineLabel: baselineRunId,
    candidateLabel: candidateRunId,
    excludedModels: [...excluded],
    availableModels: sharedModels,
    mode: c.summary.mode,
    baselineRunId,
    candidateRunId,
    strata,
    perModel,
    pairedCells,
    pairedRollouts,
    baselineTaxonomy: b.failureTaxonomy,
    candidateTaxonomy: c.failureTaxonomy,
    baselineLatency: calcLat(
      pairedCells.map((p) => p.baseline),
      pairedRollouts.map((p) => p.baseline),
    ),
    candidateLatency: calcLat(
      pairedCells.map((p) => p.candidate),
      pairedRollouts.map((p) => p.candidate),
    ),
  };
}

export function compareStageBVsStageC(
  options: { excludeModels?: string[] } = {},
): EvalComparisonView {
  const bOpen = "stage-b-opening";
  const cOpen = "stage-c-sdk-opening";
  const bChk = "stage-b-checkpoint";
  const cChk = "stage-c-sdk-checkpoint";
  const bRoll = "stage-b-rollout";
  const cRoll = "stage-c-sdk-rollout";

  const cmpOpen = compareEvalRuns(bOpen, cOpen, options);
  const cmpChk = compareEvalRuns(bChk, cChk, options);
  const cmpRoll = compareEvalRuns(bRoll, cRoll, options);

  const allPairedCells = [...cmpOpen.pairedCells, ...cmpChk.pairedCells];
  const warmOpen = cmpOpen.pairedCells.filter((p) => !p.isCold);
  const coldOpen = cmpOpen.pairedCells.filter((p) => p.isCold);
  const allWarm = allPairedCells.filter((p) => !p.isCold);

  const strata: EvalPairedStratum[] = [
    buildPairedStratum(
      "opening-warm",
      `Opening Warm (${warmOpen.length})`,
      warmOpen.map((p) => ({ bOk: p.baseline.coachOk, cOk: p.candidate.coachOk })),
    ),
    buildPairedStratum(
      "opening-cold",
      `Opening Cold (${coldOpen.length})`,
      coldOpen.map((p) => ({ bOk: p.baseline.coachOk, cOk: p.candidate.coachOk })),
    ),
    buildPairedStratum(
      "checkpoint",
      `Checkpoint (${cmpChk.pairedCells.length})`,
      cmpChk.pairedCells.map((p) => ({ bOk: p.baseline.coachOk, cOk: p.candidate.coachOk })),
    ),
    buildPairedStratum(
      "combined-warm",
      `Combined Warm Single-Turn (${allWarm.length})`,
      allWarm.map((p) => ({ bOk: p.baseline.coachOk, cOk: p.candidate.coachOk })),
    ),
    buildPairedStratum(
      "rollout-ready",
      `Rollouts Justified Ready (${cmpRoll.pairedRollouts.length})`,
      cmpRoll.pairedRollouts.map((p) => ({
        bOk: p.baseline.outcome === "justifiedReady",
        cOk: p.candidate.outcome === "justifiedReady",
      })),
    ),
  ];

  const availableModels = cmpOpen.availableModels;
  const excluded = cmpOpen.excludedModels;
  const activeModels = availableModels.filter((m) => !excluded.includes(m));

  const perModel = activeModels.map((m) => {
    const bList = [cmpOpen, cmpChk, cmpRoll]
      .map((x) => x.perModel.find((p) => p.modelSpec === m)?.baselineModels)
      .filter((v): v is EvalModelAggregate => Boolean(v));
    const cList = [cmpOpen, cmpChk, cmpRoll]
      .map((x) => x.perModel.find((p) => p.modelSpec === m)?.candidateModels)
      .filter((v): v is EvalModelAggregate => Boolean(v));
    return {
      modelSpec: m,
      baselineModels: mergeModelAggregates(bList, m),
      candidateModels: mergeModelAggregates(cList, m),
      candidateWins: allPairedCells.filter(
        (p) => p.modelSpec === m && p.verdict === "candidate-win",
      ).length,
      baselineWins: allPairedCells.filter(
        (p) => p.modelSpec === m && p.verdict === "baseline-win",
      ).length,
    };
  });

  const calcSingleLat = (cells: EvalCellView[]) => {
    const okDurs = cells.filter((c) => c.coachOk).map((c) => c.durationMs);
    const tot = cells.reduce((s, c) => s + c.totalTokens, 0);
    const passCount = cells.filter((c) => c.coachOk).length;
    return {
      p50Ms: percentileMs(okDurs, 0.5),
      p95Ms: percentileMs(okDurs, 0.95),
      tokensPerApproved: passCount ? Math.round(tot / passCount) : null,
      totalTokens: tot,
      timeouts: cells.filter((c) => c.errorCategory === "timeout").length,
    };
  };

  const bRolls = cmpRoll.pairedRollouts.map((p) => p.baseline);
  const cRolls = cmpRoll.pairedRollouts.map((p) => p.candidate);
  const bJudges = bRolls
    .map((r) => r.judge?.overallScore)
    .filter((n): n is number => typeof n === "number");
  const cJudges = cRolls
    .map((r) => r.judge?.overallScore)
    .filter((n): n is number => typeof n === "number");

  return {
    title: "Stage-B Improved Classic vs. Stage-C Python SDK (Suite)",
    baselineLabel: "Stage-B Classic",
    candidateLabel: "Stage-C SDK",
    excludedModels: excluded,
    availableModels,
    mode: "suite",
    baselineRunId: bOpen,
    candidateRunId: cOpen,
    strata,
    perModel,
    pairedCells: allPairedCells,
    pairedRollouts: cmpRoll.pairedRollouts,
    baselineTaxonomy: addTaxonomies(
      addTaxonomies(cmpOpen.baselineTaxonomy, cmpChk.baselineTaxonomy),
      cmpRoll.baselineTaxonomy,
    ),
    candidateTaxonomy: addTaxonomies(
      addTaxonomies(cmpOpen.candidateTaxonomy, cmpChk.candidateTaxonomy),
      cmpRoll.candidateTaxonomy,
    ),
    baselineLatency: calcSingleLat(allPairedCells.map((p) => p.baseline)),
    candidateLatency: calcSingleLat(allPairedCells.map((p) => p.candidate)),
    rolloutAggregate: {
      total: cmpRoll.pairedRollouts.length,
      baselineOk: bRolls.filter((r) => r.ok).length,
      candidateOk: cRolls.filter((r) => r.ok).length,
      baselineJustifiedReady: bRolls.filter((r) => r.outcome === "justifiedReady").length,
      candidateJustifiedReady: cRolls.filter((r) => r.outcome === "justifiedReady").length,
      baselinePrematureReady: bRolls.filter((r) => r.outcome === "prematureReady").length,
      candidatePrematureReady: cRolls.filter((r) => r.outcome === "prematureReady").length,
      baselineDeliveredTurns: bRolls.reduce((s, r) => s + r.deliveredTurns, 0),
      candidateDeliveredTurns: cRolls.reduce((s, r) => s + r.deliveredTurns, 0),
      baselineAttemptedTurns: bRolls.reduce((s, r) => s + r.attemptedTurns, 0),
      candidateAttemptedTurns: cRolls.reduce((s, r) => s + r.attemptedTurns, 0),
      baselineTokens: bRolls.reduce((s, r) => s + r.totalTokens, 0),
      candidateTokens: cRolls.reduce((s, r) => s + r.totalTokens, 0),
      baselineJudgeMean: bJudges.length
        ? Number((bJudges.reduce((a, b) => a + b, 0) / bJudges.length).toFixed(2))
        : null,
      candidateJudgeMean: cJudges.length
        ? Number((cJudges.reduce((a, b) => a + b, 0) / cJudges.length).toFixed(2))
        : null,
      baselineJudgeCount: bJudges.length,
      candidateJudgeCount: cJudges.length,
    },
  };
}

export function listEvalTraces(
  runId: string,
  filters: { model?: string; status?: string; search?: string } = {},
): EvalTraceListItem[] {
  const safeId = assertSafeRunId(runId);
  const rawReport = tryReadReportJson(safeId);
  const labelByRoot = new Map<string, { caseId: string; caseLabel: string; modelSpec: string }>();
  const caseMap = new Map<string, string>(
    (Array.isArray(rawReport?.cases) ? rawReport.cases : []).map((c: any) => [
      String(c.caseId),
      String(c.label ?? c.title ?? c.caseId),
    ]),
  );
  if (Array.isArray(rawReport?.results)) {
    for (const r of rawReport.results) {
      if (r.traceMetrics?.rootId) {
        labelByRoot.set(String(r.traceMetrics.rootId), {
          caseId: String(r.caseId ?? ""),
          caseLabel: caseMap.get(String(r.caseId ?? "")) ?? String(r.caseId ?? ""),
          modelSpec: String(r.modelSpec ?? ""),
        });
      }
      if (Array.isArray(r.turns)) {
        for (const t of r.turns) {
          if (t.traceMetrics?.rootId) {
            labelByRoot.set(String(t.traceMetrics.rootId), {
              caseId: String(r.scenarioId ?? ""),
              caseLabel: `${String(r.title ?? r.scenarioId)} · Turn ${t.turn}`,
              modelSpec: String(r.modelSpec ?? ""),
            });
          }
        }
      }
    }
  }

  const db = openTracesDbReadOnly(safeId);
  if (!db) return [];
  try {
    const roots = db
      .prepare("SELECT * FROM agent_runs WHERE parentId IS NULL ORDER BY startedAt ASC")
      .all() as any[];
    const famStats = db
      .prepare(
        "SELECT rootId, kind, status, usage FROM agent_runs",
      )
      .all() as any[];
    const auditEvs = db
      .prepare("SELECT runId, data FROM agent_events WHERE kind='audit.result' ORDER BY seq")
      .all() as any[];
    const reqSdkRows = db
      .prepare("SELECT DISTINCT runId FROM agent_events WHERE kind='request' AND data LIKE '%\"harness\":\"sdk\"%'")
      .all() as any[];
    const sdkRunIds = new Set(reqSdkRows.map((r) => String(r.runId)));

    const famMap = new Map<
      string,
      { count: number; tokens: number; sdk: boolean; runIds: string[] }
    >();
    const rootByRunId = new Map<string, string>();
    const runIdsByRoot = new Map<string, string[]>();
    const runsAll = db.prepare("SELECT id, rootId FROM agent_runs").all() as any[];
    for (const row of runsAll) {
      const id = String(row.id);
      const rid = String(row.rootId);
      rootByRunId.set(id, rid);
      const list = runIdsByRoot.get(rid) ?? [];
      list.push(id);
      runIdsByRoot.set(rid, list);
    }

    for (const row of famStats) {
      const rid = String(row.rootId);
      let entry = famMap.get(rid);
      if (!entry) {
        entry = { count: 0, tokens: 0, sdk: false, runIds: [] };
        famMap.set(rid, entry);
      }
      entry.count++;
      if (!["workflow", "question-review"].includes(String(row.kind)) && row.usage) {
        try {
          const u = JSON.parse(String(row.usage));
          entry.tokens += Number(u?.totalTokens ?? u?.total_tokens ?? 0);
        } catch {}
      }
    }

    const auditByRoot = new Map<string, { passes: number; lastOk: boolean | null }>();
    for (const ae of auditEvs) {
      const rid = rootByRunId.get(String(ae.runId));
      if (!rid) continue;
      const cur = auditByRoot.get(rid) ?? { passes: 0, lastOk: null };
      cur.passes++;
      try {
        const d = JSON.parse(String(ae.data));
        if (typeof d?.ok === "boolean") cur.lastOk = d.ok;
      } catch {}
      auditByRoot.set(rid, cur);
    }

    const items: EvalTraceListItem[] = roots.map((r) => {
      const id = String(r.id);
      const fam = famMap.get(id);
      const childIds = runIdsByRoot.get(id) ?? [];
      const isSdk = childIds.some((cid) => sdkRunIds.has(cid)) || safeId.includes("-sdk-");
      const meta = labelByRoot.get(id);
      const aud = auditByRoot.get(id);
      return {
        id,
        role: String(r.role),
        kind: String(r.kind),
        model: meta?.modelSpec ?? String(r.model ?? "unknown"),
        status: String(r.status),
        startedAt: Number(r.startedAt),
        endedAt: r.endedAt === null ? null : Number(r.endedAt),
        durationMs: Math.max(0, Number(r.endedAt ?? r.startedAt) - Number(r.startedAt)),
        attemptId: r.attemptId ? String(r.attemptId) : null,
        caseId: meta?.caseId ?? null,
        caseLabel: meta?.caseLabel ?? (r.attemptId ? `Attempt ${String(r.attemptId).slice(0, 8)}` : null),
        harness: isSdk ? "sdk" : "classic",
        error: r.error ? String(r.error) : null,
        childCount: Math.max(0, (fam?.count ?? 1) - 1),
        totalTokens: fam?.tokens ?? 0,
        auditPassed: aud ? aud.lastOk : null,
        auditPasses: aud?.passes ?? 0,
      };
    });

    return items.filter((item) => {
      if (filters.model && !item.model.toLowerCase().includes(filters.model.toLowerCase())) {
        return false;
      }
      if (filters.status && item.status !== filters.status) return false;
      if (filters.search) {
        const q = filters.search.toLowerCase();
        const hay = `${item.model} ${item.caseLabel ?? ""} ${item.error ?? ""} ${item.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  } finally {
    db.close();
  }
}

function parseCellFeedback(payload: string): {
  stdout?: string;
  result?: unknown;
  traceback?: string;
} {
  const out: { stdout?: string; result?: unknown; traceback?: string } = {};
  const tbIdx = payload.indexOf("traceback:\n");
  const resIdx = payload.indexOf("result:\n");
  const outIdx = payload.indexOf("stdout:\n");
  const tailMarkers = [
    payload.indexOf("\n\nDraft not yet committed"),
    payload.indexOf("\n\nStall detected"),
  ].filter((n) => n >= 0);
  const tailEnd = tailMarkers.length ? Math.min(...tailMarkers) : payload.length;

  const sectionSlice = (startHeaderIdx: number, headerLen: number) => {
    if (startHeaderIdx < 0) return "";
    const contentStart = startHeaderIdx + headerLen;
    const nextStarts = [outIdx, resIdx, tbIdx, tailEnd].filter(
      (idx) => idx > startHeaderIdx,
    );
    const end = nextStarts.length ? Math.min(...nextStarts) : tailEnd;
    return payload.slice(contentStart, end).trim();
  };

  if (outIdx >= 0) out.stdout = sectionSlice(outIdx, "stdout:\n".length);
  if (tbIdx >= 0) out.traceback = sectionSlice(tbIdx, "traceback:\n".length);
  if (resIdx >= 0) {
    const rawRes = sectionSlice(resIdx, "result:\n".length);
    try {
      out.result = JSON.parse(rawRes);
    } catch {
      out.result = rawRes;
    }
  }
  return out;
}

function buildTraceDigest(
  family: TraceRun[],
  coachRawEvents: TraceEvent[],
  coachPresentedEvents: TraceEvent[],
  coachRun: TraceRun | undefined,
): EvalTraceDigest {
  const isSdk = coachRawEvents.some(
    (e) => e.kind === "request" && (e.data as any)?.harness === "sdk",
  );
  const auditRunIds = family.filter((r) => r.kind === "audit").map((r) => r.id);
  const questionReviewRunIds = family
    .filter((r) => r.kind.startsWith("question"))
    .map((r) => r.id);

  const stageMap = new Map<
    string,
    {
      key: string;
      label: string;
      calls: number;
      durationMs: number;
      inputTokens: number;
      cachedInputTokens: number;
      outputTokens: number;
      reasoningTokens: number;
      totalTokens: number;
    }
  >();
  for (const r of family) {
    if (["workflow", "question-review"].includes(r.kind)) continue;
    const key =
      r.kind === "audit"
        ? "audit"
        : r.kind.startsWith("question")
          ? "questionReview"
          : r.role === "reflection coach"
            ? "coach"
            : "other";
    const label =
      key === "coach"
        ? "Coach"
        : key === "audit"
          ? "Auditor (gpt-6.2-sol)"
          : key === "questionReview"
            ? "Question Review"
            : r.role;
    const entry = stageMap.get(key) ?? {
      key,
      label,
      calls: 0,
      durationMs: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
    };
    entry.calls++;
    entry.durationMs += Math.max(0, (r.endedAt ?? r.startedAt) - r.startedAt);
    const u: any = r.usage ?? {};
    entry.inputTokens += Number(u.inputTokens ?? u.input_tokens ?? 0);
    entry.cachedInputTokens += Number(u.cachedInputTokens ?? u.cached_input_tokens ?? 0);
    entry.outputTokens += Number(u.outputTokens ?? u.output_tokens ?? 0);
    entry.reasoningTokens += Number(
      u.reasoningOutputTokens ?? u.reasoningTokens ?? u.reasoning_tokens ?? 0,
    );
    entry.totalTokens += Number(u.totalTokens ?? u.total_tokens ?? 0);
    stageMap.set(key, entry);
  }

  const steps: EvalTraceStep[] = [];
  let cellIdx = 0;
  let toolIdx = 0;

  for (let i = 0; i < coachPresentedEvents.length; i++) {
    const e = coachPresentedEvents[i]!;
    const d: any = e.data ?? {};
    if (e.kind === "tool.call") {
      if (isSdk && d.tool === "run_notebook") {
        cellIdx++;
        let feedback: { stdout?: string; result?: unknown; traceback?: string } = {};
        for (let j = i + 1; j < coachPresentedEvents.length; j++) {
          const next = coachPresentedEvents[j]!;
          if (next.kind === "tool.call") break;
          if (next.kind === "turn.input" && typeof (next.data as any)?.payload === "string") {
            const p = String((next.data as any).payload);
            if (p.includes("[Cell ")) {
              feedback = parseCellFeedback(p);
              break;
            }
          }
        }
        steps.push({
          type: "python-cell",
          index: cellIdx,
          seqLabel: e.seqLabel ?? String(e.seq),
          code: String(d.arguments?.code ?? ""),
          ok: d.success !== false && !feedback.traceback,
          durationMs: Number(d.durationMs ?? 0),
          ...(feedback.stdout ? { stdout: feedback.stdout } : {}),
          ...(feedback.result !== undefined ? { result: feedback.result } : {}),
          ...(feedback.traceback ? { traceback: feedback.traceback } : {}),
        });
      } else {
        toolIdx++;
        steps.push({
          type: "tool-call",
          index: toolIdx,
          seqLabel: e.seqLabel ?? String(e.seq),
          tool: String(d.tool ?? "tool"),
          arguments: d.arguments ?? {},
          output: d.output,
          ...(d.error ? { error: String(d.error) } : {}),
          ok: d.success !== false && !d.error,
          durationMs: Number(d.durationMs ?? 0),
        });
      }
      continue;
    }

    if (e.kind === "audit.result") {
      steps.push({
        type: "audit",
        pass: Number(d.pass ?? 1),
        ok: Boolean(d.ok),
        ...(d.traceId ? { traceId: String(d.traceId) } : {}),
        seq: e.seq,
        issues: Array.isArray(d.issues)
          ? d.issues.map((iss: any) => ({
              kind: String(iss?.kind ?? ""),
              domain: String(iss?.domain ?? ""),
              message: String(iss?.message ?? ""),
              sequences: Array.isArray(iss?.sequences)
                ? iss.sequences.map(Number)
                : [],
            }))
          : [],
      });
      continue;
    }

    if (e.kind === "validation.failed" && d.stage !== "evidence-audit") {
      steps.push({
        type: "validation-error",
        stage: String(d.stage ?? "validation"),
        seq: e.seq,
        issues: Array.isArray(d.issues) ? d.issues : [],
      });
      continue;
    }

    if (e.kind === "tool.stall_breaker") {
      steps.push({
        type: "stall",
        reason: String(d.reason ?? "stall"),
        ...(typeof d.round === "number" ? { round: d.round } : {}),
        seq: e.seq,
      });
      continue;
    }

    if (e.kind === "result" && d.value) {
      const val = d.value;
      if (typeof val.message === "string") {
        steps.push({
          type: "reply",
          phase: isSdk ? "phase2" : "final",
          message: val.message,
          ...(val.status ? { status: String(val.status) } : {}),
          ...(val.evaluation?.summary ? { summary: String(val.evaluation.summary) } : {}),
          ...(val.checks ? { checks: val.checks } : {}),
          structuredResult: val,
        });
      }
    }
  }

  // If SDK crashed in audit before emitting `result`, grab the last non-python message.completed as Phase-2 draft!
  if (isSdk && !steps.some((s) => s.type === "reply")) {
    const msgs = coachPresentedEvents.filter((e) => e.kind === "message.completed");
    for (let i = msgs.length - 1; i >= 0; i--) {
      const txt = String((msgs[i]!.data as any)?.text ?? "").trim();
      if (txt && !txt.includes("```python") && !txt.includes("```py")) {
        steps.push({
          type: "reply",
          phase: "phase2",
          message: txt,
        });
        break;
      }
    }
  }

  if (coachRun?.error) {
    steps.push({ type: "error", message: coachRun.error });
  }

  return {
    harness: isSdk ? "sdk" : "classic",
    coachRunId: coachRun?.id ?? null,
    auditRunIds,
    questionReviewRunIds,
    stageUsage: [...stageMap.values()],
    steps,
  };
}

export function getEvalTraceDetail(
  runId: string,
  traceId: string,
  raw = false,
): EvalTraceResponse {
  const safeId = assertSafeRunId(runId);
  const db = openTracesDbReadOnly(safeId);
  if (!db) {
    throw new Error(`No traces.sqlite found for eval run "${safeId}".`);
  }
  try {
    const decodeRun = (row: any): TraceRun => {
      const { ownerPid: _p, ownerInstance: _i, ...rest } = row;
      return {
        ...rest,
        usage: row.usage ? JSON.parse(String(row.usage)) : null,
      };
    };
    const row = db
      .prepare("SELECT * FROM agent_runs WHERE id=?")
      .get(traceId) as any;
    if (!row) {
      throw new Error(`Trace "${traceId}" not found in "${safeId}".`);
    }
    const run = decodeRun(row);
    const family = (
      db
        .prepare("SELECT * FROM agent_runs WHERE rootId=? ORDER BY startedAt ASC, rowid ASC")
        .all(run.rootId) as any[]
    ).map(decodeRun);
    const loadEvents = (id: string): TraceEvent[] =>
      (
        db
          .prepare("SELECT seq, at, kind, data FROM agent_events WHERE runId=? ORDER BY seq ASC")
          .all(id) as any[]
      ).map((e) => ({
        seq: Number(e.seq),
        at: Number(e.at),
        kind: String(e.kind),
        data: e.data ? JSON.parse(String(e.data)) : null,
      }));

    const events = loadEvents(run.id);
    const rawDetail: TraceDetail = { run, family, events };
    const presentedDetail = presentTraceDetail(rawDetail);
    const detail = raw
      ? { ...rawDetail, rawEventCount: events.length, view: "raw" as const }
      : presentedDetail;

    const coachRun =
      (run.role === "reflection coach" && run.kind === "model" ? run : undefined) ??
      family.find((f) => f.role === "reflection coach" && f.kind === "model") ??
      family.find((f) => f.kind === "model");
    const coachRawEvents = coachRun
      ? coachRun.id === run.id
        ? events
        : loadEvents(coachRun.id)
      : events;
    const coachPresentedEvents = coachRun
      ? coachRun.id === run.id
        ? presentedDetail.events
        : presentTraceDetail({ run: coachRun, family, events: coachRawEvents }).events
      : presentedDetail.events;

    const digest = buildTraceDigest(
      family,
      coachRawEvents,
      coachPresentedEvents,
      coachRun,
    );

    return { runId: safeId, detail, digest };
  } finally {
    db.close();
  }
}

export function listRecommendations(): Array<{ filename: string; title: string; exists: boolean }> {
  const docsDir = getDocsRootDir();
  return ALLOWED_DOCS.map((d) => ({
    filename: d.filename,
    title: d.title,
    exists: existsSync(path.join(docsDir, d.filename)),
  }));
}

export function getRecommendation(filename: string): EvalRecommendationDoc {
  const found = ALLOWED_DOCS.find((d) => d.filename === filename);
  if (!found) {
    throw new Error(`Unsupported document "${filename}".`);
  }
  const full = path.join(getDocsRootDir(), found.filename);
  if (!existsSync(full)) {
    throw new Error(`Document "${found.filename}" not found.`);
  }
  const stat = statSync(full);
  return {
    filename: found.filename,
    title: found.title,
    content: readFileSync(full, "utf8"),
    updatedAt: stat.mtime.toISOString(),
  };
}
