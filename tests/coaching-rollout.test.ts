import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { DiscoveredAttemptRecord } from "../lib/coaching-eval";
import {
  applyCoachTurnToAttempt,
  buildFallbackLearnerPersona,
  buildRolloutScenario,
  distillOrLoadLearnerPersona,
  formatRolloutMarkdown,
  formatRolloutTerminalTable,
  runCoachingRollout,
  selectRolloutScenarios,
  summarizeRolloutReport,
  type RolloutReport,
  type RolloutRunResult,
} from "../lib/coaching-rollout";
import { demoProblem } from "../lib/demo";
import { questionReviewVersion, type QuestionReview } from "../lib/question-review";
import type { ReflectionResult } from "../lib/reflection";
import type { Attempt } from "../lib/types";

function makeCheck(
  status: "open" | "explained" | "inferred" | "needs-practice",
  msgId?: string,
  quote?: string,
) {
  return {
    status,
    evidence: msgId && quote ? [{ messageId: msgId, quote }] : [],
    recordingEvidence: [1],
    assessment: "Assessed",
    uncertainty:
      status === "open" || status === "needs-practice" ? "Need detail" : null,
  };
}

function makeQuestionReview(): QuestionReview {
  const emptyRefs = {
    sequences: [1],
    learner: [],
    assistanceIds: [],
    sourceUrls: [],
  };
  return {
    version: questionReviewVersion,
    revision: 1,
    inputHash: "input-hash-1",
    recordingHash: "hash-koko-1",
    throughMessageIds: ["u1"],
    model: "gpt-6.2-astra",
    effort: "low",
    createdAt: 1_000_000,
    coverageComplete: true,
    coverage: [
      {
        topic: "correctness",
        questionIds: ["q1"],
        rationale: "Covers loop convergence",
      },
    ],
    limitations: [],
    sources: [],
    questions: [
      {
        question: {
          id: "q1",
          topic: "correctness",
          kind: "behavior",
          question: "Why does lower_bound stay stuck?",
          purpose: "Loop convergence",
          priority: "high",
          anchors: emptyRefs,
        },
        candidate: {
          questionId: "q1",
          classification: "observed",
          answer: "lower_bound stays at midpt",
          justification: "Observed in draft",
          supporting: emptyRefs,
          conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
          alternatives: [],
          uncertainty: null,
        },
        verdict: {
          questionId: "q1",
          classification: "observed",
          answer: "lower_bound stays at midpt",
          justification: "Valid focus",
          supporting: emptyRefs,
          conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
          alternatives: [],
          uncertainty: null,
          decision: "accept",
          disposition: "ask-user",
        },
        updatedRevision: 1,
        askedMessageIds: ["old-msg-id"],
        surfacedMessageIds: ["old-msg-id"],
      },
    ],
  };
}

function makeRecord(): DiscoveredAttemptRecord {
  const qr = makeQuestionReview();
  const attempt: Attempt = {
    id: "92b25fa4-5c4d-4d8c-a433-c4e91b495c1c",
    language: "java",
    problem: {
      ...demoProblem,
      title: "Koko Eating Bananas",
      titleSlug: "koko-eating-bananas",
      difficulty: "Medium",
    },
    createdAt: 1000,
    budgetMs: 1_500_000,
    deadline: 1_501_000,
    endedAt: 1_400_000,
    phase: "complete",
    sealed: true,
    initialSource: "class Solution {}",
    source:
      "class Solution { public int minEatingSpeed(int[] piles, int h) { return 1; } }",
    version: 1,
    lastSeq: 1,
    pauses: [],
    exposure: "new",
    events: [
      {
        seq: 1,
        at: 2000,
        type: "edit",
        edits: [{ offset: 0, length: 0, text: "// edit" }],
      },
    ],
    checkpoints: [{ seq: 1, source: "class Solution {}" }],
    jobs: [],
    evaluations: [
      {
        summary: "Old historical evaluation",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "x", title: "y", prompt: "p", rubric: "r" },
        questionReview: qr,
        version: "old",
        createdAt: 1_420_000,
        evidenceThrough: 1,
      },
    ],
    annotations: [],
    learningExit: { reason: "sufficient", at: 1_500_000 },
    reflection: {
      intake: {
        id: "u1",
        familiarity: "new",
        timeComplexity: "O(nlogn)",
        spaceComplexity: "O(1)",
        intendedImplementation: "binary search over eating speed",
        submittedAt: 1_410_000,
      },
      questionReview: qr,
      messages: [
        {
          id: "u1",
          role: "user",
          kind: "intake",
          text: "Intended: binary search",
          createdAt: 1_410_000,
        },
        {
          id: "a1",
          role: "assistant",
          text: "Walk through your draft.",
          createdAt: 1_420_000,
          status: "exploring",
          checks: {
            approach: makeCheck("open"),
            timeComplexity: makeCheck("open"),
            spaceComplexity: makeCheck("explained", "u1", "Intended"),
          },
        },
        {
          id: "u2",
          role: "user",
          text: "I meant sum / h.",
          createdAt: 1_430_000,
        },
      ],
    },
  };
  return {
    profileId: "p1",
    profileName: "test",
    attempt,
    traces: [],
  };
}

function makeCoachResult(
  status: "exploring" | "ready",
  message: string,
  qr?: QuestionReview,
): ReflectionResult {
  return {
    askedQuestionIds: ["q1"],
    surfacedQuestionIds: ["q1"],
    coachingSelectionNote: "Selected q1",
    message,
    status,
    focus: null,
    checks:
      status === "ready"
        ? {
            approach: makeCheck("explained", "u1", "Intended"),
            timeComplexity: makeCheck("explained", "u1", "Intended"),
            spaceComplexity: makeCheck("explained", "u1", "Intended"),
          }
        : {
            approach: makeCheck("open"),
            timeComplexity: makeCheck("open"),
            spaceComplexity: makeCheck("explained", "u1", "Intended"),
          },
    evaluation: {
      ...(qr ? { questionReview: qr } : {}),
      summary: "Summary",
      strengths: [],
      gaps: [],
      moments: [],
      exercise: {
        skill: "Binary search",
        title: "Loop bounds",
        prompt: "Trace a small input.",
        rubric: "Explain convergence.",
      },
    },
  };
}

test("buildRolloutScenario and selectRolloutScenarios build clean Turn-0 snapshots without future asked IDs", () => {
  const rec = makeRecord();
  const scenarios = selectRolloutScenarios([rec], "curated");
  assert.equal(scenarios.length, 1);
  const s = scenarios[0];
  assert.equal(s.initialAttempt.phase, "review");
  assert.equal(s.initialAttempt.sealed, true);
  assert.equal(s.initialAttempt.learningExit, undefined);
  assert.equal(s.initialAttempt.evaluations.length, 0);
  assert.equal(s.initialAttempt.reflection?.messages.length, 1);
  assert.equal(s.initialAttempt.reflection?.messages[0].id, "u1");
  assert.deepEqual(s.precomputedQuestionReview?.questions[0].askedMessageIds, []);
  assert.deepEqual(s.rawUserMessages, ["I meant sum / h."]);
});

test("applyCoachTurnToAttempt appends evaluation, sets evaluationRevision, and tracks askedQuestionIds", () => {
  const scenario = buildRolloutScenario(makeRecord())!;
  const snap = structuredClone(scenario.initialAttempt);
  const res = makeCoachResult(
    "exploring",
    "Where does your binary search break?",
    scenario.precomputedQuestionReview,
  );
  const { responseId, updatedQuestionReview } = applyCoachTurnToAttempt(snap, {
    result: res,
    model: "openai-compat/ollama-cloud/qwen3-coder:480b",
    effort: "low",
  });
  assert.equal(snap.evaluations.length, 1);
  assert.equal(snap.reflection?.messages.length, 2);
  const assistantMsg = snap.reflection?.messages[1]!;
  assert.equal(assistantMsg.id, responseId);
  assert.equal(assistantMsg.evaluationRevision, 0);
  assert.deepEqual(updatedQuestionReview?.questions[0].askedMessageIds, [
    responseId,
  ]);
});

test("distillOrLoadLearnerPersona caches at mode 0600, reuses cache, and refreshes when requested", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-persona-cache-"));
  try {
    const scenario = buildRolloutScenario(makeRecord())!;
    let calls = 0;
    const runStructured = async () => {
      calls++;
      return buildFallbackLearnerPersona(scenario);
    };

    const first = await distillOrLoadLearnerPersona(scenario, {
      cacheDir: dir,
      runStructured,
    });
    assert.equal(first.cached, false);
    assert.equal(calls, 1);
    assert.equal(
      statSync(path.join(dir, `${scenario.attemptId}.json`)).mode & 0o777,
      0o600,
    );

    const second = await distillOrLoadLearnerPersona(scenario, {
      cacheDir: dir,
      runStructured,
    });
    assert.equal(second.cached, true);
    assert.equal(calls, 1);

    const third = await distillOrLoadLearnerPersona(scenario, {
      cacheDir: dir,
      refresh: true,
      runStructured,
    });
    assert.equal(third.cached, false);
    assert.equal(calls, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runCoachingRollout handles clean multi-turn convergence, early wrap-up, max-turns cap, and errors", async () => {
  const scenario = buildRolloutScenario(makeRecord())!;
  const persona = buildFallbackLearnerPersona(scenario);

  // 1. Clean 3-turn convergence
  let seenMessagesOnTurn2 = 0;
  let seenQuestionReviewAskedOnTurn2: string[] = [];
  const convergeRun = await runCoachingRollout({
    scenario,
    persona,
    modelSpec: "ollama/qwen3-coder:480b",
    resolvedModel: "openai-compat/ollama-cloud/qwen3-coder:480b",
    effort: "low",
    maxTurns: 6,
    runCoachTurn: async (snap, ctx) => {
      if (ctx.turn === 2) {
        seenMessagesOnTurn2 = snap.reflection?.messages.length ?? 0;
        seenQuestionReviewAskedOnTurn2 =
          ctx.activeQuestionReview?.questions[0]?.askedMessageIds ?? [];
      }
      return {
        result: makeCoachResult(
          ctx.turn === 3 ? "ready" : "exploring",
          ctx.turn === 3
            ? "Nice work explaining O(log k) over candidate speeds. You are all set here."
            : `Turn ${ctx.turn}: walk through how lower_bound moves when midpt misses.`,
          ctx.activeQuestionReview ?? scenario.precomputedQuestionReview,
        ),
        model: "openai-compat/ollama-cloud/qwen3-coder:480b",
        effort: "low",
        durationMs: 1200,
        traceMetrics: {
          totalTokens: 500,
          inputTokens: 400,
          cachedInputTokens: 0,
          outputTokens: 100,
          reasoningTokens: 0,
          toolCalls: 1,
          notebookCalls: 1,
          readEvidenceCalls: 0,
          auditPasses: 1,
          auditRevised: false,
        },
      };
    },
    runSimulator: async ({ turn }) => ({
      output: {
        reply: `Simulated learner reply after turn ${turn}.`,
        action: "continue",
        newlyUnderstood: [`concept-${turn}`],
        internalNote: `Progressed on turn ${turn}.`,
      },
      durationMs: 400,
    }),
    runSessionJudge: async () => ({
      pedagogicalAltitude: 5,
      conversationalFlow: 5,
      evidenceGrounding: 5,
      checkCalibration: 5,
      resolutionQuality: 5,
      overallScore: 5,
      keyStrength: "Natural zooming & smooth wrap-up.",
      keyFailure: "None observed",
      rationale: "Converged cleanly in 3 turns.",
    }),
  });

  assert.equal(convergeRun.ok, true);
  assert.equal(convergeRun.stopReason, "ready");
  assert.equal(convergeRun.turnsCompleted, 3);
  assert.equal(convergeRun.totalTokens, 1500);
  // Turn 2 saw intake (1) + coach turn 1 (1) + simulated learner reply 1 (1) = 3
  assert.equal(seenMessagesOnTurn2, 3);
  assert.equal(seenQuestionReviewAskedOnTurn2.length, 1);

  // 2. Early learner wrap-up
  const wrapUpRun = await runCoachingRollout({
    scenario,
    persona,
    modelSpec: "ollama/gemma4:31b",
    resolvedModel: "openai-compat/ollama-cloud/gemma4:31b",
    effort: "low",
    maxTurns: 5,
    runCoachTurn: async () => ({
      result: makeCoachResult("exploring", "You can finish now if you'd like."),
      model: "openai-compat/ollama-cloud/gemma4:31b",
      durationMs: 900,
      traceMetrics: {
        totalTokens: 300,
        inputTokens: 250,
        cachedInputTokens: 0,
        outputTokens: 50,
        reasoningTokens: 0,
        toolCalls: 0,
        notebookCalls: 0,
        readEvidenceCalls: 0,
        auditPasses: 1,
        auditRevised: false,
      },
    }),
    runSimulator: async () => ({
      output: {
        reply: "Thanks, I'll wrap up here.",
        action: "wrap-up",
        newlyUnderstood: [],
        internalNote: "Coach gave permission to finish.",
      },
      durationMs: 300,
    }),
  });
  assert.equal(wrapUpRun.ok, true);
  assert.equal(wrapUpRun.stopReason, "learner-wrap-up");
  assert.equal(wrapUpRun.outcome, "learnerExitWithOpenChecks");
  assert.equal(wrapUpRun.turnsCompleted, 2);
  assert.equal(wrapUpRun.deliveredTurns, 2);

  // 3. Max turns cap
  const maxTurnRun = await runCoachingRollout({
    scenario,
    persona,
    modelSpec: "ollama/stall-model",
    resolvedModel: "openai-compat/ollama-cloud/stall-model",
    effort: "low",
    maxTurns: 2,
    runCoachTurn: async () => ({
      result: makeCoachResult("exploring", "Tell me more about line 10?"),
      model: "openai-compat/ollama-cloud/stall-model",
      durationMs: 500,
      traceMetrics: {
        totalTokens: 200,
        inputTokens: 150,
        cachedInputTokens: 0,
        outputTokens: 50,
        reasoningTokens: 0,
        toolCalls: 0,
        notebookCalls: 0,
        readEvidenceCalls: 0,
        auditPasses: 1,
        auditRevised: false,
      },
    }),
    runSimulator: async () => ({
      output: {
        reply: "Not sure.",
        action: "continue",
        newlyUnderstood: [],
        internalNote: "Stuck.",
      },
      durationMs: 200,
    }),
  });
  assert.equal(maxTurnRun.ok, true);
  assert.equal(maxTurnRun.stopReason, "max-turns");
  assert.equal(maxTurnRun.turnsCompleted, 2);

  // 4. Error handling + report formatting
  const errRun: RolloutRunResult = await runCoachingRollout({
    scenario,
    persona,
    modelSpec: "ollama/broken-model",
    resolvedModel: "openai-compat/ollama-cloud/broken-model",
    effort: "low",
    maxTurns: 3,
    runCoachTurn: async () => {
      throw new Error("HTTP 500 provider crash");
    },
    runSimulator: async () => {
      throw new Error("Should not run");
    },
  });
  assert.equal(errRun.ok, false);
  assert.equal(errRun.stopReason, "error");
  assert.match(errRun.error ?? "", /HTTP 500/);

  const summaries = summarizeRolloutReport(
    [scenario],
    [convergeRun, errRun],
  );
  assert.equal(summaries[0].modelSpec, "ollama/qwen3-coder:480b");
  assert.equal(summaries[0].resolvedReady, 1);
  assert.equal(summaries[0].avgJudgeScore, 5);
  assert.equal(summaries[1].failedSessions, 1);

  const table = formatRolloutTerminalTable(summaries);
  assert.match(table, /ollama\/qwen3-coder:480b/);

  const report: RolloutReport = {
    meta: {
      generatedAt: "2026-12-01T00:15:00.000Z",
      mode: "rollout",
      policyVersion: "conversational-reflection-16",
      reviewMode: "reuse",
      notebookEnabled: true,
      auditor: "self",
      simulator: "agy/gemini-3.8-flash-low",
      judge: "agy/gemini-4-neon-low",
      maxTurns: 6,
      suite: "curated",
    },
    summaries,
    scenarios: [scenario],
    personas: { [scenario.attemptId]: persona },
    results: [convergeRun, errRun],
  };
  const md = formatRolloutMarkdown(report);
  assert.match(md, /# Multi-Turn Coaching Rollout Evaluation Report/);
  assert.match(md, /Simulated learner reply after turn 1/);
  assert.match(md, /HTTP 500 provider crash/);
});

test("runCoachingRollout preserves failed-turn spend/latency and distinguishes justifiedReady vs prematureReady", async () => {
  const rec = makeRecord();
  // End-of-session reflection.questionReview covering u2 must be rejected when e0 is removed
  rec.attempt.evaluations = [];
  rec.attempt.reflection!.questionReview!.throughMessageIds = ["u1", "u2"];
  const leakedRejected = buildRolloutScenario(rec)!;
  assert.equal(leakedRejected.questionReviewSource, "none");
  assert.equal(leakedRejected.precomputedQuestionReview, undefined);

  const scenario = buildRolloutScenario(makeRecord())!;
  const persona = buildFallbackLearnerPersona(scenario);

  // Premature ready caught by judge checkCalibration < 4
  const premature = await runCoachingRollout({
    scenario,
    persona,
    modelSpec: "ollama/rushed",
    resolvedModel: "openai-compat/ollama-cloud/rushed",
    effort: "low",
    maxTurns: 3,
    runCoachTurn: async () => ({
      result: makeCoachResult("ready", "You are all set to move on."),
      model: "openai-compat/ollama-cloud/rushed",
      durationMs: 800,
      traceMetrics: {
        totalTokens: 100,
        inputTokens: 80,
        cachedInputTokens: 0,
        outputTokens: 20,
        reasoningTokens: 0,
        toolCalls: 0,
        notebookCalls: 0,
        readEvidenceCalls: 0,
        auditPasses: 1,
        auditRevised: false,
      },
    }),
    runSimulator: async () => {
      throw new Error("Should not simulate after ready");
    },
    runSessionJudge: async () => ({
      pedagogicalAltitude: 2,
      conversationalFlow: 4,
      evidenceGrounding: 3,
      checkCalibration: 2,
      resolutionQuality: 1,
      overallScore: 2,
      keyStrength: "Short reply",
      keyFailure: "Prematurely ready",
      rationale: "Learner never explained time complexity.",
    }),
  });
  assert.equal(premature.outcome, "prematureReady");

  // Failed turn preserves attached durationMs & tokens
  const failedWithSpend = await runCoachingRollout({
    scenario,
    persona,
    modelSpec: "ollama/timeout-turn2",
    resolvedModel: "openai-compat/ollama-cloud/timeout-turn2",
    effort: "low",
    maxTurns: 3,
    runCoachTurn: async (_snap, ctx) => {
      if (ctx.turn === 1) {
        return {
          result: makeCoachResult("exploring", "What does your loop do?"),
          model: "openai-compat/ollama-cloud/timeout-turn2",
          durationMs: 1000,
          traceMetrics: {
            totalTokens: 400,
            inputTokens: 300,
            cachedInputTokens: 0,
            outputTokens: 100,
            reasoningTokens: 0,
            toolCalls: 1,
            notebookCalls: 1,
            readEvidenceCalls: 0,
            auditPasses: 1,
            auditRevised: false,
          },
        };
      }
      throw Object.assign(new Error("Turn 2 timed out"), {
        durationMs: 12_000,
        traceMetrics: {
          totalTokens: 5000,
          inputTokens: 4500,
          cachedInputTokens: 0,
          outputTokens: 500,
          reasoningTokens: 0,
          toolCalls: 4,
          notebookCalls: 4,
          readEvidenceCalls: 0,
          auditPasses: 0,
          auditRevised: false,
        },
      });
    },
    runSimulator: async () => ({
      output: {
        reply: "Checks speed.",
        action: "continue",
        newlyUnderstood: [],
        internalNote: "Concise",
      },
      durationMs: 200,
    }),
  });
  assert.equal(failedWithSpend.outcome, "deliveryErrors");
  assert.equal(failedWithSpend.deliveredTurns, 1);
  assert.equal(failedWithSpend.attemptedTurns, 2);
  assert.equal(failedWithSpend.totalTokens, 5400);
  assert.equal(failedWithSpend.totalDurationMs, 13_000);
});
