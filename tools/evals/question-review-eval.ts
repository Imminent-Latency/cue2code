import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { withAbortSignal } from "../../lib/agent-abort";
import { extractTraceUsageTokens } from "../../lib/agent-traces";
import {
  attemptVerdictSummary,
  discoverLocalEvalAttempts,
} from "../../lib/coaching-eval";
import { buildRecordingIndex } from "../../lib/harnesses/question-review";
import { reviewTopics, type QuestionReview } from "../../lib/question-review";
import type { Attempt } from "../../lib/types";

export type QuestionReviewEvalCellResult = {
  caseId: string;
  attemptId: string;
  title: string;
  slug: string;
  language: string;
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  ok: boolean;
  coachOk: boolean;
  lateReceiptCrash: boolean;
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
  durationMs: number;
  error?: string;
  traceMetrics: {
    rootId?: string;
    totalTokens: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    toolCalls: number;
    notebookCalls: number;
    auditPasses: number;
    auditRevised: boolean;
  };
};

export type QuestionReviewModelSummary = {
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  totalCases: number;
  okCount: number;
  coldCompletionRate: number;
  lateReceiptCrashes: number;
  sanitizedRuns: number;
  totalSanitizationNotes: number;
  avgQuestions: number;
  topicCoverageRate: number;
  coverageCompleteRate: number;
  avgMilestoneRecall: number | null;
  avgWorthSharing: number;
  avgAskUser: number;
  medianDurationMs: number;
  p95DurationMs: number;
  totalObservedTokens: number;
  gatesPassed: {
    completion: boolean;
    zeroReceiptCrashes: boolean;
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

/**
 * Produces a true cold-start snapshot of an attempt by clearing any saved
 * questionReview banks and trimming reflection messages back to at most the
 * opening user prompt(s) prior to the first assistant reply.
 */
export function stripAttemptForColdQuestionReview(attempt: Attempt): Attempt {
  const snap = structuredClone(attempt);
  if (Array.isArray(snap.evaluations)) {
    for (const ev of snap.evaluations) {
      if (ev && typeof ev === "object" && "questionReview" in ev) {
        delete ev.questionReview;
      }
    }
  }
  if (snap.reflection) {
    delete snap.reflection.questionReview;
    if (snap.reflection.analysis && "questionReview" in snap.reflection.analysis) {
      delete snap.reflection.analysis.questionReview;
    }
    const msgs = snap.reflection.messages ?? [];
    const firstAsst = msgs.findIndex((m) => m.role === "assistant");
    const prefix = firstAsst === -1 ? msgs : msgs.slice(0, firstAsst);
    snap.reflection.messages = prefix.filter((m) => m.role === "user");
  }
  return snap;
}

/**
 * Computes how many RecordingIndex milestones (jobs, non-final structural edits/detours,
 * and delivered assistance requests) are anchored by generated questions or verdicts.
 */
export function computeMilestoneRecall(
  attempt: Attempt,
  review: QuestionReview,
): {
  milestoneTotal: number;
  milestoneAnchored: number;
  milestoneRecall: number | null;
} {
  const index = buildRecordingIndex(attempt);
  const referencedSeqs = new Set<number>();
  const referencedHelpIds = new Set<string>();
  const referencedLearnerIds = new Set<string>();

  for (const entry of review.questions) {
    for (const seq of entry.question.anchors.sequences) referencedSeqs.add(seq);
    for (const id of entry.question.anchors.assistanceIds) referencedHelpIds.add(id);
    for (const l of entry.question.anchors.learner) referencedLearnerIds.add(l.messageId);
    for (const seq of entry.verdict.supporting.sequences) referencedSeqs.add(seq);
    for (const seq of entry.verdict.conflicting.sequences) referencedSeqs.add(seq);
    for (const id of entry.verdict.supporting.assistanceIds) referencedHelpIds.add(id);
    for (const id of entry.verdict.conflicting.assistanceIds) referencedHelpIds.add(id);
    for (const l of entry.verdict.supporting.learner) referencedLearnerIds.add(l.messageId);
    for (const l of entry.verdict.conflicting.learner) referencedLearnerIds.add(l.messageId);
  }

  const seqArray = [...referencedSeqs];
  let milestoneTotal = 0;
  let milestoneAnchored = 0;

  for (const job of index.jobMilestones) {
    milestoneTotal++;
    if (seqArray.some((s) => Math.abs(s - job.seq) <= 30)) {
      milestoneAnchored++;
    }
  }

  for (const st of index.structuralMilestones) {
    if (st.kind === "final") continue;
    milestoneTotal++;
    const hi = st.endSeq ?? st.seq;
    if (seqArray.some((s) => s >= st.seq - 30 && s <= hi + 30)) {
      milestoneAnchored++;
    }
  }

  for (const help of index.assistanceMilestones) {
    if (!help.delivered) continue;
    milestoneTotal++;
    if (
      referencedHelpIds.has(help.id) ||
      referencedLearnerIds.has(help.id) ||
      seqArray.some((s) => Math.abs(s - help.requestSeq) <= 30)
    ) {
      milestoneAnchored++;
    }
  }

  const milestoneRecall =
    milestoneTotal > 0
      ? Math.round((1000 * milestoneAnchored) / milestoneTotal) / 10
      : null;

  return { milestoneTotal, milestoneAnchored, milestoneRecall };
}

function summarizeQuestionReviewModel(
  modelSpec: string,
  rows: QuestionReviewEvalCellResult[],
): QuestionReviewModelSummary {
  const first = rows[0]!;
  const okRows = rows.filter((r) => r.ok);
  const okCount = okRows.length;
  const totalCases = rows.length;
  const coldCompletionRate =
    totalCases > 0 ? Number(((100 * okCount) / totalCases).toFixed(1)) : 0;
  const lateReceiptCrashes = rows.filter((r) => r.lateReceiptCrash).length;
  const sanitizedRuns = rows.filter((r) => r.sanitizedCount > 0).length;
  const totalSanitizationNotes = rows.reduce((s, r) => s + r.sanitizedCount, 0);

  const avgQuestions = okCount
    ? Number(
        (
          okRows.reduce((s, r) => s + r.questionCount, 0) / okCount
        ).toFixed(1),
      )
    : 0;
  const topicCoverageRate = okCount
    ? Number(
        (
          (100 *
            okRows.filter((r) => r.topicCoverageCount >= reviewTopics.length)
              .length) /
          okCount
        ).toFixed(1),
      )
    : 0;
  const coverageCompleteRate = okCount
    ? Number(
        (
          (100 * okRows.filter((r) => r.coverageComplete).length) /
          okCount
        ).toFixed(1),
      )
    : 0;

  const recalls = okRows
    .map((r) => r.milestoneRecall)
    .filter((v): v is number => v !== null);
  const avgMilestoneRecall = recalls.length
    ? Number(
        (recalls.reduce((a, b) => a + b, 0) / recalls.length).toFixed(1),
      )
    : null;
  const avgWorthSharing = okCount
    ? Number(
        (
          okRows.reduce((s, r) => s + r.worthSharingCount, 0) / okCount
        ).toFixed(1),
      )
    : 0;
  const avgAskUser = okCount
    ? Number(
        (okRows.reduce((s, r) => s + r.askUserCount, 0) / okCount).toFixed(1),
      )
    : 0;

  const durs = (okRows.length > 0 ? okRows : rows)
    .map((r) => r.durationMs)
    .filter((d) => d > 0);
  const medianDurationMs = percentile(durs, 0.5);
  const p95DurationMs = percentile(durs, 0.95);
  const totalObservedTokens = rows.reduce(
    (s, r) => s + r.traceMetrics.totalTokens,
    0,
  );

  const gatesPassed = {
    completion: coldCompletionRate >= 95,
    zeroReceiptCrashes: lateReceiptCrashes === 0,
    allPassed: coldCompletionRate >= 95 && lateReceiptCrashes === 0,
  };

  return {
    modelSpec,
    resolvedModel: first.resolvedModel,
    effort: first.effort,
    totalCases,
    okCount,
    coldCompletionRate,
    lateReceiptCrashes,
    sanitizedRuns,
    totalSanitizationNotes,
    avgQuestions,
    topicCoverageRate,
    coverageCompleteRate,
    avgMilestoneRecall,
    avgWorthSharing,
    avgAskUser,
    medianDurationMs,
    p95DurationMs,
    totalObservedTokens,
    gatesPassed,
  };
}

function formatQuestionReviewMarkdown(
  summaries: QuestionReviewModelSummary[],
  results: QuestionReviewEvalCellResult[],
  notebook: boolean,
): string {
  const lines: string[] = [
    "# Cold-Start Question Review Evaluation Report",
    "",
    `Mode: \`${notebook ? "notebook" : "parallel-tools"}\``,
    "",
    "| Model | Completed | Receipt Crashes | Sanitized Runs | Avg Questions | 8/8 Topics | Milestone Recall | Avg Worth-Sharing | p50 | p95 | Tokens | Gates |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
  ];
  for (const s of summaries) {
    lines.push(
      `| \`${s.modelSpec}\` | ${s.okCount}/${s.totalCases} (${s.coldCompletionRate}%) | ${s.lateReceiptCrashes} | ${s.sanitizedRuns} (${s.totalSanitizationNotes} notes) | ${s.avgQuestions} | ${s.topicCoverageRate}% | ${s.avgMilestoneRecall !== null ? `${s.avgMilestoneRecall}%` : "—"} | ${s.avgWorthSharing} | ${(s.medianDurationMs / 1000).toFixed(1)}s | ${(s.p95DurationMs / 1000).toFixed(1)}s | ${s.totalObservedTokens.toLocaleString()} | ${s.gatesPassed.allPassed ? "PASS" : "CHECK"} |`,
    );
  }

  lines.push("", "## Per-Case Breakdown", "");
  for (const r of results) {
    const status = r.ok ? "PASS" : r.lateReceiptCrash ? "RECEIPT_CRASH" : "FAIL";
    lines.push(
      `- **${r.caseId}** [\`${r.modelSpec}\`] ${status}: ${r.questionCount}Q, topics=${r.topicCoverageCount}/${reviewTopics.length}, milestones=${r.milestoneAnchored}/${r.milestoneTotal}${r.milestoneRecall !== null ? ` (${r.milestoneRecall}%)` : ""}, worthSharing=${r.worthSharingCount}, askUser=${r.askUserCount}, sanitized=${r.sanitizedCount}, tools=${r.traceMetrics.toolCalls}, tokens=${r.traceMetrics.totalTokens}, dur=${(r.durationMs / 1000).toFixed(1)}s${r.error ? ` | error: ${r.error}` : ""}`,
    );
  }

  return lines.join("\n") + "\n";
}

export async function runQuestionReviewEval(params: {
  modelSpecs: Array<{ rawSpec: string; model: string; effort: string }>;
  attemptFilter?: string;
  profileFilter?: string;
  maxCases?: number;
  notebook: boolean;
  concurrency: number;
  timeoutMs: number;
  runDir: string;
  gitMeta: Record<string, unknown>;
}) {
  let records = discoverLocalEvalAttempts({ profile: params.profileFilter });
  if (params.attemptFilter) {
    const q = params.attemptFilter.toLowerCase();
    records = records.filter(
      (r) =>
        r.attempt.problem.titleSlug.toLowerCase().includes(q) ||
        r.attempt.id.toLowerCase().startsWith(q) ||
        r.attempt.problem.title.toLowerCase().includes(q),
    );
  }
  if (params.maxCases) {
    records = records.slice(0, params.maxCases);
  }
  if (!records.length) {
    throw new Error(
      "No matching local attempts found for --mode=question-review. Check --profile / --attempt.",
    );
  }

  // Import after DUO_DATABASE / DUO_TRACE_DATABASE env vars are set
  const [{ prepareQuestionReview }, { traces, traced }] = await Promise.all([
    import("../../lib/agents"),
    import("../../lib/agent-traces"),
  ]);

  const casesMeta = records.map((r) => ({
    caseId: `${r.attempt.problem.titleSlug}-${r.attempt.id.slice(0, 6)}`,
    label: `${r.attempt.problem.title} (Cold)`,
    title: r.attempt.problem.title,
    slug: r.attempt.problem.titleSlug,
    language: r.attempt.language ?? "java",
    turnNumber: 1,
    verdictSummary: attemptVerdictSummary(r.attempt),
    baselineModel: "cold-start",
    baselineStatus: "cold",
    hasPrecomputedReview: false,
    isCold: true,
    learnerMessage: r.attempt.reflection?.messages?.[0]?.text ?? "",
    sourcePreview: r.attempt.source.slice(0, 6000),
    attemptId: r.attempt.id,
    expectations: {
      eventsCount: r.attempt.events.length,
      jobsCount: r.attempt.jobs.length,
      javaHelpCount: r.attempt.javaHelp?.length ?? 0,
    },
  }));

  const totalRuns = records.length * params.modelSpecs.length;
  const results: QuestionReviewEvalCellResult[] = new Array(totalRuns);

  console.log(
    `\nRunning ${records.length} cold-start Question Review attempt(s) × ${params.modelSpecs.length} model(s) = ${totalRuns} run(s) (notebook=${params.notebook ? "on" : "off"}, concurrency=${params.concurrency}, output -> ${params.runDir})\n`,
  );

  let nextJobIdx = 0;
  let completed = 0;

  const worker = async () => {
    while (true) {
      const idx = nextJobIdx++;
      if (idx >= totalRuns) return;
      const mIdx = Math.floor(idx / records.length);
      const aIdx = idx % records.length;
      const spec = params.modelSpecs[mIdx]!;
      const rec = records[aIdx]!;
      const metaCase = casesMeta[aIdx]!;
      const snap = stripAttemptForColdQuestionReview(rec.attempt);

      const startedAt = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), params.timeoutMs);
      timer.unref?.();

      let rootTraceId: string | undefined;
      try {
        const res = await withAbortSignal(controller.signal, () =>
          traced(
            {
              role: "question-review-eval",
              kind: "workflow",
              attemptId: snap.id,
              mode: "test",
              model: spec.model,
              effort: spec.effort,
            },
            async (trace) => {
              rootTraceId = trace.id;
              return prepareQuestionReview(
                snap,
                { model: spec.model, effort: spec.effort },
                undefined,
                { enabled: params.notebook, useCache: false },
              );
            },
          ),
        );

        let totalTokens = 0;
        let inputTokens = 0;
        let cachedInputTokens = 0;
        let outputTokens = 0;
        let reasoningTokens = 0;
        let toolCalls = 0;
        let notebookCalls = 0;
        let sanitizedCount = 0;

        if (rootTraceId) {
          try {
            const traceDb = await traces();
            const fam = (await traceDb.detail(rootTraceId)).family;
            for (const r of fam) {
              if (!["workflow", "question-review"].includes(r.kind) && r.usage) {
                const parsed = extractTraceUsageTokens(r.usage as any);
                inputTokens += parsed.inputTokens;
                cachedInputTokens += parsed.cachedInputTokens;
                outputTokens += parsed.outputTokens;
                reasoningTokens += parsed.reasoningTokens;
                totalTokens += parsed.totalTokens;
              }
              const evs = (await traceDb.detail(r.id)).events;
              for (const e of evs) {
                const d: any =
                  typeof e.data === "string"
                    ? (() => {
                        try {
                          return JSON.parse(e.data);
                        } catch {
                          return {};
                        }
                      })()
                    : e.data && typeof e.data === "object"
                      ? e.data
                      : {};
                if (e.kind === "tool.completed") {
                  toolCalls++;
                  if (d.tool === "run_notebook") notebookCalls++;
                } else if (e.kind === "question-review.sanitized") {
                  if (Array.isArray(d.notes)) sanitizedCount += d.notes.length;
                  else sanitizedCount++;
                }
              }
            }
          } catch {}
        }

        const review = res.review;
        const durationMs = Date.now() - startedAt;
        const topicSet = new Set(
          review.coverage
            .map((c) => c.topic)
            .filter((t) => reviewTopics.includes(t)),
        );
        const worthSharingCount = review.questions.filter(
          (e) => e.verdict.coachingRole === "worth-sharing",
        ).length;
        const askUserCount = review.questions.filter(
          (e) => e.verdict.disposition === "ask-user",
        ).length;
        const resolvedInternallyCount = review.questions.filter(
          (e) => e.verdict.disposition === "resolved-internally",
        ).length;
        const milestoneStats = computeMilestoneRecall(snap, review);

        results[idx] = {
          caseId: metaCase.caseId,
          attemptId: snap.id,
          title: metaCase.title,
          slug: metaCase.slug,
          language: metaCase.language,
          modelSpec: spec.rawSpec,
          resolvedModel: res.model ?? spec.model,
          effort: res.effort ?? spec.effort,
          ok: true,
          coachOk: true,
          lateReceiptCrash: false,
          questionCount: review.questions.length,
          topicCoverageCount: topicSet.size,
          coverageComplete: Boolean(review.coverageComplete),
          worthSharingCount,
          askUserCount,
          resolvedInternallyCount,
          sourceCount: review.sources?.length ?? 0,
          milestoneTotal: milestoneStats.milestoneTotal,
          milestoneAnchored: milestoneStats.milestoneAnchored,
          milestoneRecall: milestoneStats.milestoneRecall,
          sanitizedCount,
          durationMs,
          traceMetrics: {
            rootId: rootTraceId,
            totalTokens,
            inputTokens,
            cachedInputTokens,
            outputTokens,
            reasoningTokens,
            toolCalls,
            notebookCalls,
            auditPasses: 0,
            auditRevised: false,
          },
        };

        const done = ++completed;
        console.log(
          `[${done}/${totalRuns}] PASS ${metaCase.caseId} [${spec.rawSpec}] | ${review.questions.length}Q · topics=${topicSet.size}/${reviewTopics.length} · milestones=${milestoneStats.milestoneAnchored}/${milestoneStats.milestoneTotal} (${milestoneStats.milestoneRecall ?? "—"}%) · worthSharing=${worthSharingCount} · sanitized=${sanitizedCount} · tools=${toolCalls} · ${totalTokens.toLocaleString()} tok · ${(durationMs / 1000).toFixed(1)}s`,
        );
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const errMsg = err instanceof Error ? err.message : String(err);
        const lateReceiptCrash =
          /cited a source without a retrieval receipt|cited a source it did not retrieve|technicalClaims|unknown.*sourceId/i.test(
            errMsg,
          );

        let totalTokens = 0;
        let inputTokens = 0;
        let cachedInputTokens = 0;
        let outputTokens = 0;
        let reasoningTokens = 0;
        let toolCalls = 0;
        let notebookCalls = 0;
        let sanitizedCount = 0;
        if (rootTraceId) {
          try {
            const traceDb = await traces();
            const fam = (await traceDb.detail(rootTraceId)).family;
            for (const r of fam) {
              if (!["workflow", "question-review"].includes(r.kind) && r.usage) {
                const parsed = extractTraceUsageTokens(r.usage as any);
                inputTokens += parsed.inputTokens;
                cachedInputTokens += parsed.cachedInputTokens;
                outputTokens += parsed.outputTokens;
                reasoningTokens += parsed.reasoningTokens;
                totalTokens += parsed.totalTokens;
              }
              const evs = (await traceDb.detail(r.id)).events;
              for (const e of evs) {
                const d: any =
                  typeof e.data === "string"
                    ? (() => {
                        try {
                          return JSON.parse(e.data);
                        } catch {
                          return {};
                        }
                      })()
                    : e.data && typeof e.data === "object"
                      ? e.data
                      : {};
                if (e.kind === "tool.completed") {
                  toolCalls++;
                  if (d.tool === "run_notebook") notebookCalls++;
                } else if (e.kind === "question-review.sanitized") {
                  if (Array.isArray(d.notes)) sanitizedCount += d.notes.length;
                  else sanitizedCount++;
                }
              }
            }
          } catch {}
        }

        results[idx] = {
          caseId: metaCase.caseId,
          attemptId: snap.id,
          title: metaCase.title,
          slug: metaCase.slug,
          language: metaCase.language,
          modelSpec: spec.rawSpec,
          resolvedModel: spec.model,
          effort: spec.effort,
          ok: false,
          coachOk: false,
          lateReceiptCrash,
          questionCount: 0,
          topicCoverageCount: 0,
          coverageComplete: false,
          worthSharingCount: 0,
          askUserCount: 0,
          resolvedInternallyCount: 0,
          sourceCount: 0,
          milestoneTotal: 0,
          milestoneAnchored: 0,
          milestoneRecall: null,
          sanitizedCount,
          durationMs,
          error: errMsg,
          traceMetrics: {
            rootId: rootTraceId,
            totalTokens,
            inputTokens,
            cachedInputTokens,
            outputTokens,
            reasoningTokens,
            toolCalls,
            notebookCalls,
            auditPasses: 0,
            auditRevised: false,
          },
        };
        const done = ++completed;
        console.log(
          `[${done}/${totalRuns}] ${lateReceiptCrash ? "RECEIPT_CRASH" : "FAIL"} ${metaCase.caseId} [${spec.rawSpec}] (${(durationMs / 1000).toFixed(1)}s): ${errMsg.slice(0, 140)}`,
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
    summarizeQuestionReviewModel(
      spec.rawSpec,
      results.filter((r) => r.modelSpec === spec.rawSpec),
    ),
  );

  mkdirSync(params.runDir, { recursive: true });
  const report = {
    meta: {
      mode: "question-review",
      generatedAt: new Date().toISOString(),
      suite: "cold-question-review",
      auditor: "n/a",
      harness: params.notebook ? "sdk" : "classic",
      reviewMode: "full",
      notebook: params.notebook,
      attemptCount: records.length,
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
  const md = formatQuestionReviewMarkdown(
    modelSummaries,
    results,
    params.notebook,
  );
  writeFileSync(path.join(params.runDir, "report.md"), md);
  writeFileSync(path.join(params.runDir, "summary.md"), md);

  console.log("\n=== Cold-Start Question Review Benchmark Scorecard ===");
  for (const s of modelSummaries) {
    console.log(
      `${s.modelSpec}: Completed=${s.okCount}/${s.totalCases} (${s.coldCompletionRate}%) | ReceiptCrashes=${s.lateReceiptCrashes} | Sanitized=${s.sanitizedRuns} (${s.totalSanitizationNotes}) | AvgQ=${s.avgQuestions} | Topics8/8=${s.topicCoverageRate}% | MilestoneRecall=${s.avgMilestoneRecall !== null ? `${s.avgMilestoneRecall}%` : "—"} | p50=${(s.medianDurationMs / 1000).toFixed(1)}s p95=${(s.p95DurationMs / 1000).toFixed(1)}s | Gates=${JSON.stringify(s.gatesPassed)}`,
    );
  }
  console.log(`Saved report: ${path.join(params.runDir, "report.json")}`);
}
