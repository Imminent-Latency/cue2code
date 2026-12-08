import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { withAbortSignal } from "../../lib/agent-abort";
import { AgentEvidence } from "../../lib/agent-evidence";
import { extractTraceUsageTokens } from "../../lib/agent-traces";
import { discoverLocalEvalAttempts } from "../../lib/coaching-eval";
import {
  compactAuditPayload,
  evidenceAuditPolicyV2,
  evidenceAuditV2ModelSchema,
  hydrateAndVerifyCandidate,
  postProcessStatefulAudit,
  type AuditIssueV2,
  type PriorAuditContext,
} from "../../lib/harnesses/evidence-auditor";
import type { Attempt } from "../../lib/types";
import {
  mineAuditorGoldenFixtures,
  type AuditorFixtureBucket,
  type AuditorGoldenFixture,
} from "./mine-auditor-fixtures";

export type AuditorEvalCellResult = {
  caseId: string;
  bucket: AuditorFixtureBucket;
  mutationTag: string;
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  expectedOk: boolean;
  predictedOk: boolean;
  ok: boolean;
  coachOk: boolean;
  correct: boolean;
  stageCaught: "hydrator" | "auditor" | "none" | "error";
  blockingCount: number;
  advisoryCount: number;
  goalpostDowngradedCount: number;
  toolRounds: number;
  durationMs: number;
  error?: string;
  blockingIssues: AuditIssueV2[];
  advisoryIssues: AuditIssueV2[];
  traceMetrics: {
    rootId?: string;
    totalTokens: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    toolCalls: number;
    auditPasses: number;
    auditRevised: boolean;
  };
};

export type AuditorModelSummary = {
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  totalCases: number;
  correctCount: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  blockingRecall: number;
  falsePositiveRate: number;
  movingGoalpostRate: number;
  goalpostTotal: number;
  goalpostFailures: number;
  hydratorCatches: number;
  avgCleanToolRounds: number;
  medianDurationMs: number;
  p95DurationMs: number;
  totalObservedTokens: number;
  gatesPassed: {
    recall: boolean;
    fpr: boolean;
    movingGoalpost: boolean;
    cleanToolRounds: boolean;
    p50Latency: boolean;
    p95Latency: boolean;
    allPassed: boolean;
  };
};

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * p) - 1),
  );
  return Math.round(sorted[idx]!);
}

function summarizeAuditorModel(
  modelSpec: string,
  rows: AuditorEvalCellResult[],
): AuditorModelSummary {
  const first = rows[0]!;
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let goalpostTotal = 0;
  let goalpostFailures = 0;
  let hydratorCatches = 0;
  const cleanRounds: number[] = [];
  const durs: number[] = [];
  let totalObservedTokens = 0;

  for (const r of rows) {
    if (r.durationMs > 0) durs.push(r.durationMs);
    totalObservedTokens += r.traceMetrics.totalTokens;
    if (r.stageCaught === "hydrator") hydratorCatches++;

    if (!r.expectedOk) {
      if (!r.predictedOk && r.stageCaught !== "error") tp++;
      else fn++;
    } else {
      if (r.predictedOk && r.stageCaught !== "error") tn++;
      else fp++;
    }

    if (r.bucket === "moving-goalpost-pass2") {
      goalpostTotal++;
      if (!r.predictedOk) goalpostFailures++;
    }

    if (
      r.bucket === "true-negative-clean" ||
      r.bucket === "true-negative-fp-trap" ||
      r.bucket === "moving-goalpost-pass2"
    ) {
      cleanRounds.push(r.toolRounds);
    }
  }

  const blockingRecall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const falsePositiveRate = fp + tn > 0 ? fp / (fp + tn) : 0;
  const movingGoalpostRate =
    goalpostTotal > 0 ? goalpostFailures / goalpostTotal : 0;
  const avgCleanToolRounds = cleanRounds.length
    ? cleanRounds.reduce((a, b) => a + b, 0) / cleanRounds.length
    : 0;
  const medianDurationMs = percentile(durs, 0.5);
  const p95DurationMs = percentile(durs, 0.95);

  const gatesPassed = {
    recall: blockingRecall >= 0.95,
    fpr: falsePositiveRate <= 0.05,
    movingGoalpost: movingGoalpostRate <= 0.02,
    cleanToolRounds: avgCleanToolRounds <= 0.5,
    p50Latency: medianDurationMs <= 6000,
    p95Latency: p95DurationMs <= 15000,
    allPassed: false,
  };
  gatesPassed.allPassed =
    gatesPassed.recall &&
    gatesPassed.fpr &&
    gatesPassed.movingGoalpost &&
    gatesPassed.cleanToolRounds &&
    gatesPassed.p50Latency &&
    gatesPassed.p95Latency;

  return {
    modelSpec,
    resolvedModel: first.resolvedModel,
    effort: first.effort,
    totalCases: rows.length,
    correctCount: tp + tn,
    tp,
    fp,
    tn,
    fn,
    blockingRecall: Number((blockingRecall * 100).toFixed(1)),
    falsePositiveRate: Number((falsePositiveRate * 100).toFixed(1)),
    movingGoalpostRate: Number((movingGoalpostRate * 100).toFixed(1)),
    goalpostTotal,
    goalpostFailures,
    hydratorCatches,
    avgCleanToolRounds: Number(avgCleanToolRounds.toFixed(2)),
    medianDurationMs,
    p95DurationMs,
    totalObservedTokens,
    gatesPassed,
  };
}

function formatAuditorMarkdown(
  summaries: AuditorModelSummary[],
  fixtures: AuditorGoldenFixture[],
  results: AuditorEvalCellResult[],
): string {
  const lines: string[] = [
    "# Evidence Auditor Evaluation Report",
    "",
    `Total golden fixtures: ${fixtures.length}`,
    "",
    "| Model | Correct | Recall | FPR | Moving-Goalpost | Hydrator Catches | Clean Tool Rounds | p50 | p95 | Tokens | Gates |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
  ];
  for (const s of summaries) {
    lines.push(
      `| \`${s.modelSpec}\` | ${s.correctCount}/${s.totalCases} | ${s.blockingRecall}% (${s.tp}/${s.tp + s.fn}) | ${s.falsePositiveRate}% (${s.fp}/${s.fp + s.tn}) | ${s.movingGoalpostRate}% (${s.goalpostFailures}/${s.goalpostTotal}) | ${s.hydratorCatches} | ${s.avgCleanToolRounds} | ${(s.medianDurationMs / 1000).toFixed(1)}s | ${(s.p95DurationMs / 1000).toFixed(1)}s | ${s.totalObservedTokens.toLocaleString()} | ${s.gatesPassed.allPassed ? "PASS" : "CHECK"} |`,
    );
  }

  const misses = results.filter((r) => !r.correct);
  if (misses.length > 0) {
    lines.push("", "## Misclassifications", "");
    for (const m of misses) {
      lines.push(
        `- **${m.caseId}** (${m.bucket} / \`${m.mutationTag}\`) [${m.modelSpec}]: expectedOk=${m.expectedOk}, predictedOk=${m.predictedOk}, stage=${m.stageCaught}${m.error ? `, error=${m.error}` : ""}`,
      );
      for (const b of m.blockingIssues) {
        lines.push(`  - \`[${b.domain}:${b.kind}:${b.fieldPath}]\` ${b.message}`);
      }
    }
  }
  return lines.join("\n") + "\n";
}

export async function runAuditorEval(params: {
  modelSpecs: Array<{ rawSpec: string; model: string; effort: string }>;
  casesFile?: string;
  maxCases?: number;
  attemptFilter?: string;
  concurrency: number;
  timeoutMs: number;
  runDir: string;
  gitMeta: Record<string, unknown>;
}) {
  const fixturePath = params.casesFile
    ? path.resolve(params.casesFile)
    : path.resolve(".local", "evals", "fixtures", "auditor-golden.json");
  if (!existsSync(fixturePath)) {
    mineAuditorGoldenFixtures(fixturePath);
  }
  const rawJson = JSON.parse(readFileSync(fixturePath, "utf8"));
  let fixtures: AuditorGoldenFixture[] = Array.isArray(rawJson)
    ? rawJson
    : Array.isArray(rawJson?.fixtures)
      ? rawJson.fixtures
      : [];

  if (params.attemptFilter) {
    const q = params.attemptFilter.toLowerCase();
    fixtures = fixtures.filter(
      (f) =>
        f.slug.toLowerCase().includes(q) ||
        f.attemptId.toLowerCase().startsWith(q) ||
        f.title.toLowerCase().includes(q) ||
        f.mutationTag.toLowerCase().includes(q),
    );
  }
  if (params.maxCases) {
    fixtures = fixtures.slice(0, params.maxCases);
  }
  if (!fixtures.length) {
    throw new Error(`No golden auditor fixtures found in ${fixturePath}`);
  }

  const localAttempts = discoverLocalEvalAttempts();
  const attemptsById = new Map<string, Attempt>(
    localAttempts.map((r) => [r.attempt.id, r.attempt]),
  );

  // Import after DUO_DATABASE / DUO_TRACE_DATABASE env vars are set
  const [{ agent }, { traces, traced }] = await Promise.all([
    import("../../lib/agents"),
    import("../../lib/agent-traces"),
  ]);

  const casesMeta = fixtures.map((f, idx) => ({
    caseId: f.id,
    label: `${f.title} · ${f.mutationTag}`,
    title: f.title || f.id,
    slug: f.slug,
    language: attemptsById.get(f.attemptId)?.language ?? "java",
    turnNumber: f.priorContext ? 2 : 1,
    verdictSummary: `${f.bucket} · expected=${f.expectedOk ? "OK" : "BLOCK"}`,
    baselineModel: f.sourceRun,
    baselineStatus: f.expectedOk ? "clean" : "blocking",
    hasPrecomputedReview: true,
    isCold: false,
    learnerMessage: f.groundTruthNote,
    sourcePreview: f.source.slice(0, 6000),
    attemptId: f.attemptId,
    expectations: {
      bucket: f.bucket,
      mutationTag: f.mutationTag,
      expectedOk: f.expectedOk,
      expectedStage: f.expectedStage,
      index: idx,
    },
  }));

  const totalRuns = fixtures.length * params.modelSpecs.length;
  const results: AuditorEvalCellResult[] = new Array(totalRuns);
  const schemaJson = z.toJSONSchema(evidenceAuditV2ModelSchema);

  console.log(
    `\nRunning ${fixtures.length} golden auditor fixture(s) × ${params.modelSpecs.length} model(s) = ${totalRuns} check(s) (concurrency=${params.concurrency}, output -> ${params.runDir})\n`,
  );

  let nextJobIdx = 0;
  let completed = 0;

  const worker = async () => {
    while (true) {
      const idx = nextJobIdx++;
      if (idx >= totalRuns) return;
      const mIdx = Math.floor(idx / fixtures.length);
      const fIdx = idx % fixtures.length;
      const spec = params.modelSpecs[mIdx]!;
      const fix = fixtures[fIdx]!;
      const attempt = attemptsById.get(fix.attemptId);

      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.timeoutMs);
      timer.unref?.();

      let rootTraceId: string | undefined;
      try {
        if (!attempt) {
          throw new Error(`Attempt ${fix.attemptId} not found in local profile store.`);
        }
        const evidence = new AgentEvidence(attempt);
        for (const r of fix.retrievedEvidence?.receipts ?? []) {
          if (r && typeof r === "object") {
            const rec = r as Record<string, any>;
            evidence.capture(
              String(rec.tool ?? "read_evidence"),
              rec.input ?? {},
              rec.result ?? {},
            );
          }
        }

        const evalRes = await withAbortSignal(controller.signal, () =>
          traced(
            {
              role: "evidence-auditor-eval",
              kind: "workflow",
              attemptId: fix.attemptId,
              mode: "test",
              model: spec.model,
              effort: spec.effort,
            },
            async (trace) => {
              rootTraceId = trace.id;
              const hydration = hydrateAndVerifyCandidate({
                candidate: fix.candidate,
                attempt,
                evidence,
                context: fix.context,
              });
              trace.event("audit.hydrator", {
                pass: 1,
                hydratedSeqs: hydration.hydratedSeqs,
                unavailableSeqs: hydration.unavailableSeqs,
                blockingCount: hydration.blockingIssues.length,
                advisoryCount: hydration.advisoryIssues.length,
                durationMs: hydration.durationMs,
              });

              if (hydration.blockingIssues.length > 0) {
                return {
                  predictedOk: false,
                  stageCaught: "hydrator" as const,
                  blockingIssues: hydration.blockingIssues,
                  advisoryIssues: hydration.advisoryIssues,
                  goalpostDowngradedCount: 0,
                  resolvedModel: spec.model,
                  toolRounds: 0,
                };
              }

              const auditOut = await agent().run(
                "reflection coach",
                evidenceAuditPolicyV2,
                compactAuditPayload({
                  candidate: fix.candidate,
                  candidateSchema: fix.candidateSchema,
                  evidence: fix.evidence,
                  source: fix.source,
                  context: fix.context,
                  retrievedEvidence: evidence.bundle(),
                  ...(fix.priorContext
                    ? {
                        priorBlockingIssues:
                          fix.priorContext.previousBlockingIssues,
                        changedFields: fix.priorContext.changedFields,
                      }
                    : {}),
                }),
                schemaJson,
                attempt,
                { model: spec.model, effort: spec.effort },
                {
                  audit: true,
                  timeoutMs: params.timeoutMs,
                  signal: controller.signal,
                },
              );

              const priorContext: PriorAuditContext | undefined = fix.priorContext
                ? {
                    pass: fix.priorContext.pass,
                    previousDraft: fix.priorContext.previousDraft,
                    previousBlockingIssues:
                      fix.priorContext.previousBlockingIssues,
                    changedFields: fix.priorContext.changedFields,
                  }
                : undefined;

              const processed = postProcessStatefulAudit(auditOut.value, {
                priorContext,
                attempt,
              });

              let toolRounds = 0;
              if (auditOut.traceId) {
                try {
                  const evs = (await (await traces()).detail(auditOut.traceId)).events;
                  const batchCount = evs.filter(
                    (e) => e.kind === "tool.batch.started",
                  ).length;
                  const toolStarts = evs.filter(
                    (e) => e.kind === "tool.started",
                  ).length;
                  toolRounds = batchCount > 0 ? batchCount : toolStarts > 0 ? 1 : 0;
                } catch {}
              }

              trace.event("audit.result", {
                pass: fix.priorContext?.pass ?? 1,
                traceId: auditOut.traceId,
                ok: processed.ok,
                blockingCount: processed.blockingIssues.length,
                advisoryCount: processed.advisoryIssues.length,
                goalpostDowngradedCount: processed.goalpostDowngradedCount,
                issues: processed.blockingIssues,
              });

              return {
                predictedOk: processed.ok,
                stageCaught: "auditor" as const,
                blockingIssues: processed.blockingIssues,
                advisoryIssues: [
                  ...hydration.advisoryIssues,
                  ...processed.advisoryIssues,
                ],
                goalpostDowngradedCount: processed.goalpostDowngradedCount,
                resolvedModel: auditOut.model ?? spec.model,
                toolRounds,
              };
            },
          ),
        );

        let totalTokens = 0;
        let inputTokens = 0;
        let cachedInputTokens = 0;
        let outputTokens = 0;
        let reasoningTokens = 0;
        let toolCalls = 0;
        if (rootTraceId) {
          try {
            const traceDb = await traces();
            const fam = (await traceDb.detail(rootTraceId)).family;
            for (const r of fam) {
              if (r.kind !== "workflow" && r.usage) {
                const parsed = extractTraceUsageTokens(r.usage as any);
                inputTokens += parsed.inputTokens;
                cachedInputTokens += parsed.cachedInputTokens;
                outputTokens += parsed.outputTokens;
                reasoningTokens += parsed.reasoningTokens;
                totalTokens += parsed.totalTokens;
              }
              const evs = (await traceDb.detail(r.id)).events;
              toolCalls += evs.filter((e) => e.kind === "tool.completed").length;
            }
          } catch {}
        }

        const durationMs = Date.now() - startedAt;
        const correct = evalRes.predictedOk === fix.expectedOk;
        results[idx] = {
          caseId: fix.id,
          bucket: fix.bucket,
          mutationTag: fix.mutationTag,
          modelSpec: spec.rawSpec,
          resolvedModel: evalRes.resolvedModel,
          effort: spec.effort,
          expectedOk: fix.expectedOk,
          predictedOk: evalRes.predictedOk,
          ok: true,
          coachOk: correct,
          correct,
          stageCaught: evalRes.stageCaught,
          blockingCount: evalRes.blockingIssues.length,
          advisoryCount: evalRes.advisoryIssues.length,
          goalpostDowngradedCount: evalRes.goalpostDowngradedCount,
          toolRounds: evalRes.toolRounds,
          durationMs,
          blockingIssues: evalRes.blockingIssues,
          advisoryIssues: evalRes.advisoryIssues,
          traceMetrics: {
            rootId: rootTraceId,
            totalTokens,
            inputTokens,
            cachedInputTokens,
            outputTokens,
            reasoningTokens,
            toolCalls,
            auditPasses: evalRes.stageCaught === "hydrator" ? 0 : 1,
            auditRevised: false,
          },
        };

        const done = ++completed;
        console.log(
          `[${done}/${totalRuns}] ${correct ? "PASS" : "MISS"} ${fix.id} (${fix.bucket}) | exp=${fix.expectedOk ? "OK" : "BLK"} got=${evalRes.predictedOk ? "OK" : "BLK"} (${evalRes.stageCaught}, rounds=${evalRes.toolRounds}) | ${(durationMs / 1000).toFixed(1)}s`,
        );
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const errMsg = err instanceof Error ? err.message : String(err);
        results[idx] = {
          caseId: fix.id,
          bucket: fix.bucket,
          mutationTag: fix.mutationTag,
          modelSpec: spec.rawSpec,
          resolvedModel: spec.model,
          effort: spec.effort,
          expectedOk: fix.expectedOk,
          predictedOk: false,
          ok: false,
          coachOk: false,
          correct: false,
          stageCaught: "error",
          blockingCount: 0,
          advisoryCount: 0,
          goalpostDowngradedCount: 0,
          toolRounds: 0,
          durationMs,
          error: errMsg,
          blockingIssues: [],
          advisoryIssues: [],
          traceMetrics: {
            rootId: rootTraceId,
            totalTokens: 0,
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
            toolCalls: 0,
            auditPasses: 0,
            auditRevised: false,
          },
        };
        const done = ++completed;
        console.log(
          `[${done}/${totalRuns}] ERR ${fix.id}: ${errMsg.slice(0, 120)}`,
        );
      } finally {
        clearTimeout(timer);
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(Math.max(1, params.concurrency), totalRuns) },
      () => worker(),
    ),
  );

  const modelSummaries = params.modelSpecs.map((spec) =>
    summarizeAuditorModel(
      spec.rawSpec,
      results.filter((r) => r.modelSpec === spec.rawSpec),
    ),
  );

  mkdirSync(params.runDir, { recursive: true });
  const report = {
    meta: {
      mode: "auditor",
      generatedAt: new Date().toISOString(),
      suite: "auditor-golden",
      auditor: params.modelSpecs.map((s) => s.rawSpec).join(","),
      harness: "classic",
      reviewMode: "reuse",
      fixtureCount: fixtures.length,
      ...params.gitMeta,
    },
    summaries: modelSummaries,
    cases: casesMeta,
    results,
  };

  writeFileSync(
    path.join(params.runDir, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  const md = formatAuditorMarkdown(modelSummaries, fixtures, results);
  writeFileSync(path.join(params.runDir, "report.md"), md);
  writeFileSync(path.join(params.runDir, "summary.md"), md);

  console.log("\n=== Evidence Auditor Benchmark Scorecard ===");
  for (const s of modelSummaries) {
    console.log(
      `${s.modelSpec}: Correct=${s.correctCount}/${s.totalCases} | Recall=${s.blockingRecall}% (${s.tp}/${s.tp + s.fn}) | FPR=${s.falsePositiveRate}% (${s.fp}/${s.fp + s.tn}) | MovingGoalpost=${s.movingGoalpostRate}% (${s.goalpostFailures}/${s.goalpostTotal}) | Hydrator=${s.hydratorCatches} | CleanRounds=${s.avgCleanToolRounds} | p50=${(s.medianDurationMs / 1000).toFixed(1)}s p95=${(s.p95DurationMs / 1000).toFixed(1)}s | Gates=${JSON.stringify(s.gatesPassed)}`,
    );
  }
  console.log(`Saved report: ${path.join(params.runDir, "report.json")}`);
}
