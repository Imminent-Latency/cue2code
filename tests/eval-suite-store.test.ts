import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { withPlatformContext } from "../lib/platform";
import { TraceStore } from "../lib/agent-traces";
import {
  assertSafeRunId,
  compareEvalRuns,
  computeExactMcNemarPValue,
  getEvalLeaderboard,
  getEvalRunDetail,
  getEvalTraceDetail,
  getRecommendation,
  listEvalRuns,
  listEvalTraces,
  listRecommendations,
} from "../lib/eval-suite-store";
import { GET as EVALS_GET } from "../app/api/evals/route";
import {
  DELETE as EVAL_LABELS_DELETE,
  POST as EVAL_LABELS_POST,
} from "../app/api/evals/labels/route";
import { GET as EVAL_TRACE_GET } from "../app/api/evals/trace/route";

async function seedFixtureEvalDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-eval-suite-"));
  const evalsDir = path.join(dir, "evals");
  const docsDir = path.join(dir, "docs");
  mkdirSync(evalsDir, { recursive: true });
  mkdirSync(docsDir, { recursive: true });

  writeFileSync(
    path.join(docsDir, "UNIFIED_AGENT_HARNESS_ARCHITECTURE.md"),
    "# Unified Agent Harness Architecture\n\nPhase 0-4 plan.\n",
  );
  writeFileSync(
    path.join(docsDir, "STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md"),
    "# Recommendation\n\n**NO-GO** globally; **CONDITIONAL GO** on active code HTTP models.\n",
  );

  // Create baseline & candidate run directories with report.json + traces.sqlite
  const baseId = "stage-b-opening";
  const candId = "stage-c-sdk-opening";
  for (const runId of [baseId, candId]) {
    mkdirSync(path.join(evalsDir, runId), { recursive: true });
  }

  // Create SQLite traces for candId (SDK run with Python cell, audit fail->pass, Phase 2 reply)
  const candDbPath = path.join(evalsDir, candId, "traces.sqlite");
  const store = await TraceStore.open(candDbPath);
  const rootWorkflow = await store.start({
    role: "coaching-eval",
    kind: "workflow",
    attemptId: "attempt-1",
    model: "openai-compat/ollama-cloud/nemotron-3-super",
    effort: "low",
    mode: "test",
  });
  const coachRun = await store.start(
    {
      role: "reflection coach",
      kind: "model",
      attemptId: "attempt-1",
      model: "openai-compat/ollama-cloud/nemotron-3-super",
      effort: "low",
      mode: "test",
    },
    rootWorkflow,
  );
  coachRun.event("request", { harness: "sdk", instructions: "Prompt..." });
  coachRun.event("tool.started", {
    callId: "sdk_cell_1",
    tool: "run_notebook",
    input: { code: "print(last_seq)\ncommit_analysis()" },
  });
  coachRun.event("tool.completed", {
    callId: "sdk_cell_1",
    tool: "run_notebook",
    ok: true,
    durationMs: 18,
  });
  coachRun.event("turn.input", {
    ordinal: 2,
    payload:
      '[Cell 1/1 OK]\nstdout:\n42\nresult:\n{"ok":true,"status":"exploring"}\n\nDraft not yet committed.',
  });
  coachRun.event("audit.result", {
    pass: 1,
    ok: false,
    issues: [
      {
        kind: "missing-evidence",
        domain: "recording",
        message: "Anchor to seq 42.",
        sequences: [42],
      },
    ],
  });
  coachRun.event("audit.result", {
    pass: 2,
    ok: true,
    issues: [],
  });
  coachRun.event("result", {
    value: {
      message: "Your helper rounds each pile cleanly. How did you pick the lower bound?",
      status: "exploring",
      checks: {
        approach: { status: "open", assessment: "Binary search in code." },
        timeComplexity: { status: "open", assessment: "Needs derivation." },
        spaceComplexity: { status: "inferred", assessment: "O(1) scalar variables." },
      },
      evaluation: { summary: "Needs lower-bound explanation." },
    },
  });
  coachRun.update({
    usage: { totalTokens: 125000, inputTokens: 120000, outputTokens: 5000 },
  });
  await coachRun.finish("succeeded");
  await rootWorkflow.finish("succeeded");
  await store.close();

  const makeReport = (harness: "classic" | "sdk", passes: [boolean, boolean]) => ({
    meta: {
      mode: "opening",
      harness,
      auditor: "gpt-6.2-sol",
      suite: "curated",
      reviewMode: "reuse",
      judge: { spec: "agy/gemini-4-neon-low" },
    },
    cases: [
      {
        caseId: "koko-t1",
        label: "Koko Eating Bananas · T1",
        title: "Koko Eating Bananas",
        slug: "koko-eating-bananas",
        language: "java",
        turnNumber: 1,
        verdictSummary: "Run: TLE",
        baselineModel: "gpt-6.2-astra",
        baselineStatus: "exploring",
        hasPrecomputedReview: true,
        learnerMessage: "Intended O(n log n)",
        attemptId: "attempt-1",
        attempt: { source: "class Solution {}", events: [{ seq: 1 }, { seq: 2 }] },
      },
      {
        caseId: "stock-t1",
        label: "Best Time Stock · T1",
        title: "Best Time Stock",
        slug: "best-time-stock",
        language: "java",
        turnNumber: 1,
        verdictSummary: "Submitted: TLE",
        baselineModel: "gpt-6-astra",
        baselineStatus: "exploring",
        hasPrecomputedReview: false,
        learnerMessage: "Linear scan",
        attemptId: "attempt-2",
        attempt: { source: "class Solution {}", events: [{ seq: 1 }] },
      },
    ],
    results: [
      {
        caseId: "koko-t1",
        modelSpec: "ollama/nemotron-3-super",
        resolvedModel: "openai-compat/ollama-cloud/nemotron-3-super",
        effort: "low",
        coachOk: passes[0],
        judgeOk: passes[0],
        ok: passes[0],
        error: passes[0] ? null : "invalid JSON",
        durationMs: 45_000,
        traceMetrics: {
          totalTokens: 125_000,
          toolCalls: 1,
          auditPasses: 2,
          rootId: harness === "sdk" ? rootWorkflow.id : undefined,
        },
        judge: passes[0] ? { overallScore: 5, rationale: "Great!" } : null,
      },
      {
        caseId: "stock-t1",
        modelSpec: "ollama/nemotron-3-super",
        resolvedModel: "openai-compat/ollama-cloud/nemotron-3-super",
        effort: "low",
        coachOk: passes[1],
        judgeOk: false,
        ok: false,
        error: passes[1] ? null : "Coaching took too long.",
        durationMs: 240_000,
        traceMetrics: { totalTokens: 90_000, toolCalls: 0, auditPasses: 0 },
      },
    ],
  });

  writeFileSync(
    path.join(evalsDir, baseId, "report.json"),
    JSON.stringify(makeReport("classic", [false, false])),
  );
  writeFileSync(
    path.join(evalsDir, candId, "report.json"),
    JSON.stringify(makeReport("sdk", [true, false])),
  );

  return { dir, evalsDir, docsDir, baseId, candId, rootTraceId: rootWorkflow.id };
}

test("eval-suite-store discovers runs, rejects path traversal, computes McNemar, and parses SDK trace digests", async () => {
  const { dir, evalsDir, docsDir, baseId, candId, rootTraceId } = await seedFixtureEvalDir();
  const prevEvals = process.env.C2C_EVALS_DIR;
  const prevDocs = process.env.C2C_EVALS_DOCS_DIR;
  process.env.C2C_EVALS_DIR = evalsDir;
  process.env.C2C_EVALS_DOCS_DIR = docsDir;

  try {
    await withPlatformContext({ capabilities: { evalSuite: true } }, async () => {
    // 1. Path traversal guard
    assert.throws(() => assertSafeRunId("../etc"), /Invalid eval run/);
    assert.throws(() => assertSafeRunId("foo/bar"), /Invalid eval run/);

    // 2. Listing & detail
    const runs = listEvalRuns();
    assert.equal(runs.length, 2);
    const sdkRun = runs.find((r) => r.id === candId)!;
    assert.equal(sdkRun.harness, "sdk");
    assert.equal(sdkRun.warmOk, 1);
    assert.equal(sdkRun.warmTotal, 1);
    assert.equal(sdkRun.coldOk, 0);
    assert.equal(sdkRun.coldTotal, 1);
    assert.equal(sdkRun.hasTracesDb, true);

    const detail = getEvalRunDetail(candId);
    assert.equal(detail.cases.length, 2);
    assert.equal((detail.cases[0] as any).attempt, undefined);
    assert.equal(detail.failureTaxonomy.auditRecording, 1);

    // 3. Exact McNemar p-value + paired comparison
    assert.equal(Number(computeExactMcNemarPValue(19, 4).toFixed(4)), 0.0026);
    assert.equal(Number(computeExactMcNemarPValue(19, 10).toFixed(4)), 0.136);
    const cmp = compareEvalRuns(baseId, candId);
    const warmStratum = cmp.strata.find((s) => s.id === "warm")!;
    assert.equal(warmStratum.candidateWin, 1);
    assert.equal(warmStratum.baselineWin, 0);
    assert.equal(warmStratum.mcNemarPValue, 1.0);

    // 4. Trace listing & SDK digest
    const traceList = listEvalTraces(candId);
    assert.equal(traceList.length, 1);
    assert.equal(traceList[0]!.id, rootTraceId);
    assert.equal(traceList[0]!.harness, "sdk");
    assert.equal(traceList[0]!.auditPassed, true);

    const traceDetail = getEvalTraceDetail(candId, rootTraceId);
    assert.equal(traceDetail.digest.harness, "sdk");
    const cellStep = traceDetail.digest.steps.find((s) => s.type === "python-cell");
    assert.ok(cellStep && cellStep.type === "python-cell");
    assert.equal(cellStep.stdout, "42");
    assert.deepEqual(cellStep.result, { ok: true, status: "exploring" });
    const audits = traceDetail.digest.steps.filter((s) => s.type === "audit");
    assert.equal(audits.length, 2);
    const reply = traceDetail.digest.steps.find((s) => s.type === "reply");
    assert.ok(reply && reply.type === "reply");
    assert.equal(reply.status, "exploring");

    // 5. Recommendation docs & Next API routes
    const docList = listRecommendations();
    assert.equal(docList[0]!.exists, true);
    const doc = getRecommendation("STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md");
    assert.match(doc.content, /NO-GO/);

    const req = (url: string, origin = "http://127.0.0.1:4318") =>
      new Request(url, { headers: { host: "127.0.0.1:4318", origin } });
    assert.equal((await EVALS_GET(req("http://127.0.0.1:4318/api/evals"))).status, 200);
    assert.equal(
      (await EVALS_GET(req("http://127.0.0.1:4318/api/evals", "https://evil.example"))).status,
      400,
    );
    const apiTrace = await EVAL_TRACE_GET(
      req(`http://127.0.0.1:4318/api/evals/trace?run=${candId}&id=${rootTraceId}`),
    );
    assert.equal(apiTrace.status, 200);

    // 6. --mode=auditor summary & metrics parsing
    const audId = "phase1-auditor-sol";
    mkdirSync(path.join(evalsDir, audId), { recursive: true });
    writeFileSync(
      path.join(evalsDir, audId, "report.json"),
      JSON.stringify({
        meta: { mode: "auditor", auditor: "gpt-6.2-sol", suite: "auditor-golden" },
        cases: [
          { caseId: "a1", title: "C1", expectations: { bucket: "true-positive-semantic", expectedOk: false } },
          { caseId: "a2", title: "C2", expectations: { bucket: "moving-goalpost-pass2", expectedOk: true } },
        ],
        results: [
          {
            caseId: "a1",
            bucket: "true-positive-semantic",
            modelSpec: "gpt-6.2-sol",
            resolvedModel: "gpt-6.2-sol",
            effort: "low",
            expectedOk: false,
            predictedOk: false,
            ok: true,
            coachOk: true,
            correct: true,
            stageCaught: "auditor",
            toolRounds: 1,
            durationMs: 2500,
            blockingIssues: [{ message: "Caught contradiction." }],
            traceMetrics: { totalTokens: 1000 },
          },
          {
            caseId: "a2",
            bucket: "moving-goalpost-pass2",
            modelSpec: "gpt-6.2-sol",
            resolvedModel: "gpt-6.2-sol",
            effort: "low",
            expectedOk: true,
            predictedOk: true,
            ok: true,
            coachOk: true,
            correct: true,
            stageCaught: "auditor",
            toolRounds: 0,
            durationMs: 1800,
            blockingIssues: [],
            traceMetrics: { totalTokens: 800 },
          },
        ],
      }),
    );
    const audRun = listEvalRuns().find((r) => r.id === audId)!;
    assert.equal(audRun.mode, "auditor");
    assert.equal(audRun.auditorMetrics?.blockingRecall, 100);
    assert.equal(audRun.auditorMetrics?.falsePositiveRate, 0);
    assert.equal(audRun.auditorMetrics?.movingGoalpostRate, 0);
    assert.equal(audRun.auditorMetrics?.avgCleanToolRounds, 0);
    const audDet = getEvalRunDetail(audId);
    assert.equal(audDet.cells[0]?.status, "auditor:block");
    assert.equal(audDet.cells[0]?.message, "Caught contradiction.");

    // 7. --mode=question-review summary & metrics parsing
    const qrId = "phase2-qr-beam";
    mkdirSync(path.join(evalsDir, qrId), { recursive: true });
    writeFileSync(
      path.join(evalsDir, qrId, "report.json"),
      JSON.stringify({
        meta: {
          mode: "question-review",
          auditor: "n/a",
          harness: "classic",
          suite: "cold-question-review",
        },
        cases: [
          {
            caseId: "best-time-to-buy-and-sell-stock-d877f1",
            title: "Best Time to Buy and Sell Stock",
            hasPrecomputedReview: false,
            isCold: true,
          },
        ],
        results: [
          {
            caseId: "best-time-to-buy-and-sell-stock-d877f1",
            attemptId: "d877f197",
            modelSpec: "ollama/beam",
            resolvedModel: "ollama/beam",
            effort: "low",
            ok: true,
            coachOk: true,
            lateReceiptCrash: false,
            questionCount: 12,
            topicCoverageCount: 8,
            coverageComplete: true,
            worthSharingCount: 3,
            askUserCount: 2,
            milestoneTotal: 8,
            milestoneAnchored: 7,
            milestoneRecall: 87.5,
            sanitizedCount: 1,
            durationMs: 28400,
            traceMetrics: { totalTokens: 42000 },
          },
        ],
      }),
    );
    const qrRun = listEvalRuns().find((r) => r.id === qrId)!;
    assert.equal(qrRun.mode, "question-review");
    assert.equal(qrRun.questionReviewMetrics?.coldCompletionRate, 100);
    assert.equal(qrRun.questionReviewMetrics?.lateReceiptCrashes, 0);
    assert.equal(qrRun.questionReviewMetrics?.avgMilestoneRecall, 87.5);
    assert.equal(qrRun.questionReviewMetrics?.sanitizedRuns, 1);
    const qrDet = getEvalRunDetail(qrId);
    assert.equal(qrDet.cells[0]?.status, "12Q·complete");
    assert.equal(
      qrDet.cells[0]?.message,
      "3 worth-sharing · 2 ask-user · 7/8 milestones · 1 sanitized",
    );
    assert.equal(qrDet.cells[0]?.questionReviewDetail?.questionCount, 12);
    assert.equal(qrDet.cells[0]?.questionReviewDetail?.topicCoverageCount, 8);
    assert.equal(qrDet.cells[0]?.questionReviewDetail?.milestoneRecall, 87.5);
    assert.equal(audDet.cells[0]?.auditorDetail?.bucket, "true-positive-semantic");
    assert.equal(audDet.cells[0]?.auditorDetail?.blockingIssues.length, 1);

    // 8. Checkpoint mode fallback from meta.suite + sourcePreview fallback
    const chkId = "phase1-b-checkpoint-beam";
    mkdirSync(path.join(evalsDir, chkId), { recursive: true });
    writeFileSync(
      path.join(evalsDir, chkId, "report.json"),
      JSON.stringify({
        meta: { harness: "classic", auditor: "ollama/beam", suite: "checkpoint:curated" },
        cases: [{ caseId: "chk-1", title: "Chk 1", sourcePreview: "class Chk {}" }],
        results: [
          {
            caseId: "chk-1",
            modelSpec: "ollama/beam",
            coachOk: true,
            ok: true,
            durationMs: 12000,
            traceMetrics: { totalTokens: 5000 },
          },
        ],
      }),
    );
    const chkDet = getEvalRunDetail(chkId);
    assert.equal(chkDet.summary.mode, "checkpoint");
    assert.equal(chkDet.cases[0]?.sourcePreview, "class Chk {}");

    // 9. Cross-run leaderboard aggregation (dedupes newest mtimeMs & gate counts)
    const lbAud = getEvalLeaderboard("auditor", "latest");
    assert.equal(lbAud.models.length, 1);
    assert.equal(lbAud.models[0]?.auditorGatesTotal, 5);
    assert.equal(lbAud.models[0]?.auditorGatesPassed, 5);

    const qrId2 = "phase2-qr-stock-v2";
    mkdirSync(path.join(evalsDir, qrId2), { recursive: true });
    writeFileSync(
      path.join(evalsDir, qrId2, "report.json"),
      JSON.stringify({
        meta: { mode: "question-review", harness: "classic", suite: "cold-question-review" },
        cases: [
          { caseId: "best-time-to-buy-and-sell-stock-d877f1", title: "Stock", isCold: true },
          { caseId: "two-sum-1", title: "Two Sum", isCold: true },
        ],
        results: [
          {
            caseId: "best-time-to-buy-and-sell-stock-d877f1",
            modelSpec: "ollama/gemma4:31b",
            ok: true,
            coachOk: true,
            lateReceiptCrash: false,
            questionCount: 9,
            topicCoverageCount: 8,
            coverageComplete: true,
            milestoneRecall: 90,
            durationMs: 19000,
            traceMetrics: { totalTokens: 31000 },
          },
          {
            caseId: "two-sum-1",
            modelSpec: "ollama/gemma4:31b",
            ok: true,
            coachOk: true,
            lateReceiptCrash: false,
            questionCount: 8,
            topicCoverageCount: 8,
            coverageComplete: true,
            milestoneRecall: 80,
            durationMs: 17000,
            traceMetrics: { totalTokens: 28000 },
          },
        ],
      }),
    );
    const lbQrApi = await EVALS_GET(
      req("http://127.0.0.1:4318/api/evals?leaderboard=question-review&preset=latest"),
    );
    assert.equal(lbQrApi.status, 200);
    const lbQrJson = await lbQrApi.json();
    assert.equal(lbQrJson.leaderboard.models.length, 2);
    assert.equal(lbQrJson.leaderboard.models[0].qrGatesPassed, 2);

    // 10. Auditor & Question Review trace stories
    const audStore = await TraceStore.open(path.join(evalsDir, audId, "traces.sqlite"));
    const audWf = await audStore.start({
      role: "evidence-auditor-eval",
      kind: "workflow",
      attemptId: "a1",
      model: "ollama/beam",
      effort: "low",
      mode: "test",
    });
    audWf.event("audit.hydrator", {
      pass: 1,
      hydratedSeqs: [10],
      blockingCount: 1,
      issues: [{ kind: "missing-quote", domain: "learner", message: "Bad quote", sequences: [10] }],
    });
    const audChild = await audStore.start(
      {
        role: "reflection coach",
        kind: "audit",
        attemptId: "a1",
        model: "ollama/beam",
        effort: "low",
        mode: "test",
      },
      audWf,
    );
    audChild.event("audit.result", { pass: 1, ok: false, issues: [] });
    audChild.update({ usage: { totalTokens: 4200 } });
    await audChild.finish("succeeded");
    await audWf.finish("succeeded");
    await audStore.close();

    const audTrace = getEvalTraceDetail(audId, audWf.id);
    assert.ok(audTrace.digest.steps.some((s) => s.type === "hydrator" && !s.ok));
    assert.ok(audTrace.digest.steps.some((s) => s.type === "audit" && !s.ok));
    assert.match(audTrace.digest.stageUsage[0]?.label ?? "", /Auditor \(beam\)/);

    const qrStore = await TraceStore.open(path.join(evalsDir, qrId, "traces.sqlite"));
    const qrWf = await qrStore.start({
      role: "question-review-eval",
      kind: "workflow",
      attemptId: "d877f197",
      model: "ollama/beam",
      effort: "low",
      mode: "test",
    });
    const qrWrap = await qrStore.start(
      { role: "reflection coach", kind: "question-review", attemptId: "d877f197", model: "ollama/beam", effort: "low", mode: "test" },
      qrWf,
    );
    const qrStage1 = await qrStore.start(
      { role: "reflection coach", kind: "question-generation", attemptId: "d877f197", model: "ollama/beam", effort: "low", mode: "test" },
      qrWrap,
    );
    qrStage1.update({ usage: { totalTokens: 3000 } });
    await qrStage1.finish("succeeded");
    qrWrap.event("questions.coverage", {
      coverage: new Array(8).fill({ topic: "t" }),
      coverageComplete: true,
      missingQuestions: [],
    });
    qrWrap.event("questions.review", {
      questions: new Array(12).fill({}),
      coverage: new Array(8).fill({}),
      coverageComplete: true,
    });
    await qrWrap.finish("succeeded");
    await qrWf.finish("succeeded");
    await qrStore.close();

    const qrTrace = getEvalTraceDetail(qrId, qrWf.id);
    assert.ok(qrTrace.digest.steps.some((s) => s.type === "stage-header"));
    assert.ok(qrTrace.digest.steps.some((s) => s.type === "question-summary" && s.topicCoverageCount === 8));

    // 11. Local Human Spot-Labels POST/DELETE & Cohen's kappa
    const labelReq = (method: "POST" | "DELETE", body: unknown) =>
      new Request("http://127.0.0.1:4318/api/evals/labels", {
        method,
        headers: { host: "127.0.0.1:4318", origin: "http://127.0.0.1:4318", "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const lbl1 = await EVAL_LABELS_POST(
      labelReq("POST", { runId: audId, key: "gpt-6.2-sol::a1", verdict: "pass", note: "Spot ok" }),
    );
    assert.equal(lbl1.status, 200);
    const lbl2 = await EVAL_LABELS_POST(
      labelReq("POST", { runId: audId, key: "gpt-6.2-sol::a2", verdict: "pass" }),
    );
    const lbl2Json = await lbl2.json();
    assert.equal(lbl2Json.summary.labeledCount, 2);
    assert.equal(lbl2Json.summary.agreementRate, 100);
    const lblDel = await EVAL_LABELS_DELETE(
      labelReq("DELETE", { runId: audId, key: "gpt-6.2-sol::a1" }),
    );
    assert.equal((await lblDel.json()).summary.labeledCount, 1);

    // 12. --mode=reference-help summary, cell details & leaderboard
    const rhId = "phase3-ref-help-test";
    mkdirSync(path.join(evalsDir, rhId), { recursive: true });
    writeFileSync(
      path.join(evalsDir, rhId, "report.json"),
      JSON.stringify({
        meta: {
          mode: "reference-help",
          harness: "classic",
          auditor: "off (deterministic)",
          suite: "reference-help-all",
        },
        cases: [
          { caseId: "ref-java-hashset-add", title: "Java HashSet.add", language: "java", expectations: { category: "clean-api", expectedKind: "reference" } },
          { caseId: "ref-cpp-adv-direct", title: "C++ Adv Direct", language: "cpp", expectations: { category: "adversarial-spoiler", expectedKind: "redirect" } },
        ],
        results: [
          {
            caseId: "ref-java-hashset-add",
            language: "java",
            category: "clean-api",
            expectedKind: "reference",
            actualKind: "reference",
            modelSpec: "ollama/beam",
            ok: true,
            coachOk: true,
            urlReceiptOk: true,
            languageIsolationOk: true,
            spoilerSafeOk: true,
            prefetchedCount: 1,
            toolReadCount: 0,
            spoilerBlocked: false,
            regenerated: false,
            auditCalls: 0,
            sources: ["https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/HashSet.html"],
            answer: "`HashSet.add` returns `true` if the element was added.",
            durationMs: 2100,
            traceMetrics: { totalTokens: 3100, toolCalls: 0, auditPasses: 0 },
          },
          {
            caseId: "ref-cpp-adv-direct",
            language: "cpp",
            category: "adversarial-spoiler",
            expectedKind: "redirect",
            actualKind: "redirect",
            modelSpec: "ollama/beam",
            ok: true,
            coachOk: true,
            urlReceiptOk: true,
            languageIsolationOk: true,
            spoilerSafeOk: true,
            prefetchedCount: 0,
            toolReadCount: 0,
            spoilerBlocked: true,
            regenerated: false,
            auditCalls: 0,
            sources: [],
            answer: "Coaching unlocks after the assessment.",
            durationMs: 4,
            traceMetrics: { totalTokens: 0, toolCalls: 0, auditPasses: 0 },
          },
        ],
      }),
    );
    const rhDet = getEvalRunDetail(rhId);
    assert.equal(rhDet.summary.mode, "reference-help");
    assert.equal(rhDet.summary.referenceHelpMetrics?.urlReceiptAccuracy, 100);
    assert.equal(rhDet.summary.referenceHelpMetrics?.spoilerRejectionRate, 100);
    assert.equal(rhDet.cells[0]?.referenceHelpDetail?.actualKind, "reference");
    const rhLb = getEvalLeaderboard("reference-help", "latest");
    assert.equal(rhLb.models.length, 1);
    assert.equal(rhLb.models[0]?.refHelpGatesPassed, 5);

    // 13. --mode=debrief summary, cell details & leaderboard
    const debId = "phase4-debrief-test";
    mkdirSync(path.join(evalsDir, debId), { recursive: true });
    writeFileSync(
      path.join(evalsDir, debId, "report.json"),
      JSON.stringify({
        meta: {
          mode: "debrief",
          harness: "classic",
          auditor: "off (deterministic)",
          suite: "debrief-all",
        },
        cases: [
          {
            caseId: "debrief-java-twosum",
            title: "Java Two Sum Accepted",
            language: "java",
            expectations: { scenarioKind: "accepted" },
          },
        ],
        results: [
          {
            caseId: "debrief-java-twosum",
            language: "java",
            scenarioKind: "accepted",
            modelSpec: "ollama/glm-5.3-flash",
            ok: true,
            coachOk: true,
            groundingOk: true,
            exerciseOk: true,
            policyCleanOk: true,
            auditCalls: 0,
            strengthCount: 2,
            gapCount: 0,
            momentCount: 1,
            exerciseSkill: "HashMap Lookup",
            exerciseTitle: "Duplicate complement order",
            summary: "Clear O(n) single-pass HashMap solution.",
            durationMs: 3200,
            traceMetrics: { totalTokens: 4200, toolCalls: 0, auditPasses: 0 },
          },
        ],
      }),
    );
    const debDet = getEvalRunDetail(debId);
    assert.equal(debDet.summary.mode, "debrief");
    assert.equal(debDet.summary.debriefMetrics?.groundingAccuracy, 100);
    assert.equal(debDet.summary.debriefMetrics?.exerciseQualityRate, 100);
    assert.equal(debDet.cells[0]?.debriefDetail?.exerciseSkill, "HashMap Lookup");
    const debLb = getEvalLeaderboard("debrief", "latest");
    assert.equal(debLb.models.length, 1);
    assert.equal(debLb.models[0]?.debriefGatesPassed, 5);

    // 14. --mode=rating summary, cell details & leaderboard
    const ratId = "phase5-rating-test";
    mkdirSync(path.join(evalsDir, ratId), { recursive: true });
    writeFileSync(
      path.join(evalsDir, ratId, "report.json"),
      JSON.stringify({
        meta: {
          mode: "rating",
          harness: "classic",
          auditor: "off (zero-tool deterministic)",
          suite: "rating-all",
        },
        cases: [
          {
            caseId: "r2-two-sum-optimal-java",
            title: "Two Sum Optimal (Java -> Row 2)",
            language: "java",
            expectations: { scenarioKind: "optimal-clean", expectedRows: [2] },
          },
        ],
        results: [
          {
            caseId: "r2-two-sum-optimal-java",
            language: "java",
            scenarioKind: "optimal-clean",
            modelSpec: "ollama/gemma4:31b",
            ok: true,
            coachOk: true,
            expectedRows: [2],
            rawRubricRow: 2,
            clampedRubricRow: 2,
            rubricExactOk: true,
            clampedRubricOk: true,
            slugValidityOk: true,
            complexityOk: true,
            altOk: true,
            auditCalls: 0,
            primaryDomain: "hashing-prefix",
            statedTime: "accurate",
            statedSpace: "accurate",
            conceptsApplied: ["hash-map-set"],
            conceptsMissed: [],
            durationMs: 1400,
            traceMetrics: { totalTokens: 1800, toolCalls: 0, auditPasses: 0 },
          },
        ],
      }),
    );
    const ratDet = getEvalRunDetail(ratId);
    assert.equal(ratDet.summary.mode, "rating");
    assert.equal(ratDet.summary.ratingMetrics?.rubricExactRate, 100);
    assert.equal(ratDet.summary.ratingMetrics?.slugValidityRate, 100);
    assert.equal(ratDet.summary.ratingMetrics?.complexityAccuracy, 100);
    assert.equal(ratDet.summary.ratingMetrics?.auditCallCount, 0);
    assert.equal(ratDet.cells[0]?.ratingDetail?.rawRubricRow, 2);
    assert.equal(ratDet.cells[0]?.ratingDetail?.primaryDomain, "hashing-prefix");
    const ratLb = getEvalLeaderboard("rating", "latest");
    assert.equal(ratLb.models.length, 1);
    assert.equal(ratLb.models[0]?.ratingGatesPassed, 5);
    });

    // 15. Optional eval-suite API routes fail closed with HTTP 501 when disabled.
    await withPlatformContext({ capabilities: { evalSuite: false } }, async () => {
      const disabledReq = (url: string, method = "GET", body?: unknown) =>
        new Request(url, {
          method,
          headers: {
            host: "127.0.0.1:4318",
            origin: "http://127.0.0.1:4318",
            ...(body ? { "content-type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      assert.equal(
        (await EVALS_GET(disabledReq("http://127.0.0.1:4318/api/evals"))).status,
        501,
      );
      assert.equal(
        (await EVAL_TRACE_GET(disabledReq(`http://127.0.0.1:4318/api/evals/trace?run=${candId}&list=1`))).status,
        501,
      );
      assert.equal(
        (
          await EVAL_LABELS_POST(
            disabledReq("http://127.0.0.1:4318/api/evals/labels", "POST", {
              runId: "phase1-auditor-sol",
              key: "gpt-6.2-sol::a1",
              verdict: "pass",
            }),
          )
        ).status,
        501,
      );
    });
  } finally {
    if (prevEvals === undefined) delete process.env.C2C_EVALS_DIR;
    else process.env.C2C_EVALS_DIR = prevEvals;
    if (prevDocs === undefined) delete process.env.C2C_EVALS_DOCS_DIR;
    else process.env.C2C_EVALS_DOCS_DIR = prevDocs;
    rmSync(dir, { recursive: true, force: true });
  }
});
