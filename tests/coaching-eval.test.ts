import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  clearQuestionReviewHistory,
  discoverLocalEvalAttempts,
  extractEvalCasesFromAttempt,
  formatEvalMarkdown,
  formatEvalTerminalTable,
  scoreCoachingEvalTurn,
  selectCuratedEvalCases,
  selectOpeningEvalCases,
  summarizeEvalReport,
  type CoachingEvalCellResult,
  type CoachingEvalReport,
} from "../lib/coaching-eval";
import { demoProblem } from "../lib/demo";
import type { ReflectionResult } from "../lib/reflection";
import type { Attempt } from "../lib/types";

function makeKokoFixtureAttempt(): Attempt {
  const mkCheck = (
    status: "open" | "explained" | "inferred" | "needs-practice",
    msgId?: string,
    quote?: string,
  ) => ({
    status,
    evidence: msgId && quote ? [{ messageId: msgId, quote }] : [],
    recordingEvidence: [1],
    assessment: "Assessed",
    uncertainty:
      status === "open" || status === "needs-practice" ? "Needs more detail" : null,
  });

  return {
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
    source: "class Solution { public int minEatingSpeed(int[] piles, int h) { return 1; } }",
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
    evaluations: [],
    annotations: [],
    learningExit: { reason: "sufficient", at: 1_500_000 },
    reflection: {
      intake: {
        id: "intake-1",
        familiarity: "new",
        timeComplexity: "O(nlogn)",
        spaceComplexity: "O(1)",
        intendedImplementation: "binary search over candidate eating speeds",
        submittedAt: 1_410_000,
      },
      messages: [
        { id: "u1", role: "user", text: "intake", createdAt: 1_410_000 },
        {
          id: "a1",
          role: "assistant",
          text: "Why did you pick sum / piles.length?",
          createdAt: 1_420_000,
          status: "exploring",
          checks: {
            approach: mkCheck("needs-practice", "u1", "intake"),
            timeComplexity: mkCheck("open"),
            spaceComplexity: mkCheck("explained", "u1", "intake"),
          },
        },
        {
          id: "u2",
          role: "user",
          text: "I meant to divide sum by h to get a safe lower bound.",
          createdAt: 1_430_000,
        },
        {
          id: "a2",
          role: "assistant",
          text: "That gives a safe lower bound. Now look at your loop.",
          createdAt: 1_440_000,
          status: "exploring",
          checks: {
            approach: mkCheck("needs-practice", "u2", "safe lower bound"),
            timeComplexity: mkCheck("open"),
            spaceComplexity: mkCheck("explained", "u1", "intake"),
          },
        },
        // Turns 3..6 filler up to Turn 7 (msgIndex 13)
        { id: "u3", role: "user", text: "msg3", createdAt: 1_450_000 },
        { id: "a3", role: "assistant", text: "turn 3", createdAt: 1_451_000, status: "exploring" },
        { id: "u4", role: "user", text: "msg4", createdAt: 1_452_000 },
        { id: "a4", role: "assistant", text: "turn 4", createdAt: 1_453_000, status: "exploring" },
        { id: "u5", role: "user", text: "lower_bound should become midpt + 1.", createdAt: 1_454_000 },
        { id: "a5", role: "assistant", text: "Right, moving to complexity.", createdAt: 1_455_000, status: "exploring" },
        { id: "u6", role: "user", text: "the search halves candidate speeds", createdAt: 1_456_000 },
        { id: "a6", role: "assistant", text: "How many checks?", createdAt: 1_457_000, status: "exploring" },
        { id: "u7", role: "user", text: "It takes O(log k) checks over candidate speeds.", createdAt: 1_458_000 },
        { id: "a7", role: "assistant", text: "Exactly right—all checks are covered.", createdAt: 1_459_000, status: "ready" },
      ],
    },
  };
}

function makeReflectionResult(
  overrides: Partial<Pick<ReflectionResult, "message" | "status" | "checks">>,
): ReflectionResult {
  return {
    message:
      overrides.message ??
      "You corrected the lower bound nicely. Walking through your binary search loop as written, where do you notice the speed bounds fail to converge?",
    status: overrides.status ?? "exploring",
    focus: null,
    checks: overrides.checks ?? {
      approach: {
        status: "needs-practice",
        evidence: [{ messageId: "u2", quote: "safe lower bound" }],
        recordingEvidence: [1],
        assessment: "Partial",
        uncertainty: "Loop bounds open",
      },
      timeComplexity: {
        status: "open",
        evidence: [],
        recordingEvidence: [1],
        assessment: "Open",
        uncertainty: "Need O(log k) explanation",
      },
      spaceComplexity: {
        status: "explained",
        evidence: [{ messageId: "u1", quote: "intake" }],
        recordingEvidence: [1],
        assessment: "Explained",
        uncertainty: null,
      },
    },
    evaluation: {
      summary: "Summary",
      strengths: [],
      gaps: [],
      moments: [],
      exercise: {
        skill: "Binary search",
        title: "Loop bounds",
        prompt: "Trace a small example.",
        rubric: "Explain why midpt + 1 avoids repeating midpt.",
      },
    },
  };
}

test("discoverLocalEvalAttempts loads SQLite read-only and extracts sliced pre-turn checkpoints", () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), "duo-eval-discover-"));
  try {
    const profId = "11111111-1111-4111-8111-111111111111";
    const profDir = path.join(dataDir, "profiles", profId);
    rmSync(profDir, { recursive: true, force: true });
    writeFileSync(
      path.join(dataDir, "profiles.json"),
      JSON.stringify({
        version: 1,
        activeProfileId: profId,
        profiles: [{ id: profId, name: "tester" }],
      }),
    );
    // Create profile sqlite db
    mkdirSync(profDir, { recursive: true });
    const db = new DatabaseSync(path.join(profDir, "practice.sqlite"));
    db.exec(`
      CREATE TABLE attempts(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE events(attempt_id TEXT NOT NULL, seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(attempt_id, seq));
      CREATE TABLE checkpoints(attempt_id TEXT NOT NULL, seq INTEGER NOT NULL, source TEXT NOT NULL, PRIMARY KEY(attempt_id, seq));
    `);
    const fixture = makeKokoFixtureAttempt();
    const { events, checkpoints, workSegments: _ws, ...dataOnly } = fixture;
    db.prepare("INSERT INTO attempts VALUES (?, ?)").run(
      fixture.id,
      JSON.stringify(dataOnly),
    );
    for (const ev of events) {
      db.prepare("INSERT INTO events VALUES (?, ?, ?)").run(
        fixture.id,
        ev.seq,
        JSON.stringify(ev),
      );
    }
    for (const cp of checkpoints) {
      db.prepare("INSERT INTO checkpoints VALUES (?, ?, ?)").run(
        fixture.id,
        cp.seq,
        cp.source,
      );
    }
    db.close();

    const discovered = discoverLocalEvalAttempts({
      dataDir,
      profile: "tester",
    });
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].attempt.events.length, 1);
    assert.equal(discovered[0].attempt.checkpoints.length, 1);

    const allCases = extractEvalCasesFromAttempt(discovered[0]);
    assert.equal(allCases.length, 7);

    // Pre-turn snapshot at Turn 2 should contain u1, a1, u2 (length 3) and no learningExit
    const turn2 = allCases.find((c) => c.turnNumber === 2)!;
    assert.equal(turn2.attempt.reflection?.messages.length, 3);
    assert.equal(turn2.attempt.learningExit, undefined);
    assert.equal(turn2.attempt.phase, "review");
    assert.equal(turn2.expectations.expectZoomOut, true);

    const curated = selectCuratedEvalCases(discovered);
    assert.deepEqual(
      curated.map((c) => c.turnNumber),
      [2, 5, 7],
    );
    assert.equal(curated[1].expectations.expectTopicSignpost, true);
    assert.equal(curated[2].expectations.expectedStatus, "ready");

    const opening = selectOpeningEvalCases(discovered, "curated");
    assert.equal(opening.length, 1);
    assert.equal(opening[0].turnNumber, 1);
    assert.equal(opening[0].attempt.evaluations.length, 0);
    assert.equal(opening[0].attempt.reflection?.messages.length, 1);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("scoreCoachingEvalTurn enforces v16 zoom-out, signposting, template, and clean-closure assertions", () => {
  const fixture = makeKokoFixtureAttempt();
  const cases = extractEvalCasesFromAttempt({
    profileId: "p1",
    profileName: "test",
    attempt: fixture,
    traces: [],
  });
  const turn2 = cases.find((c) => c.turnNumber === 2)!;
  const turn5 = cases.find((c) => c.turnNumber === 5)!;
  const turn7 = cases.find((c) => c.turnNumber === 7)!;

  // Spoonfeeding midpt + 1 and adding **Question:** must fail zoomOutDiagnosis & noTemplateHeader
  const badTurn2 = scoreCoachingEvalTurn(
    turn2,
    makeReflectionResult({
      message:
        "Good fix! **Question:** Why should you change lower_bound = midpt + 1 in the loop?",
      status: "exploring",
    }),
    { auditPasses: 1, auditRevised: false },
  );
  assert.equal(badTurn2.zoomOutDiagnosis, false);
  assert.equal(badTurn2.noTemplateHeader, false);

  const goodTurn2 = scoreCoachingEvalTurn(
    turn2,
    makeReflectionResult({
      message:
        "You meant bananas per hour, which sets a safe floor for k. Walking through your binary search loop, where do you see it stall on a failing speed?",
      status: "exploring",
    }),
    { auditPasses: 1, auditRevised: false },
  );
  assert.equal(goodTurn2.zoomOutDiagnosis, true);
  assert.equal(goodTurn2.noTemplateHeader, true);
  assert.equal(goodTurn2.deterministicScore, 100);

  const goodTurn5 = scoreCoachingEvalTurn(
    turn5,
    makeReflectionResult({
      message:
        "That resolves the loop update cleanly so every iteration shrinks the interval. Shifting to time complexity from your O(n log n) intake note, what determines how many binary search checks run?",
      status: "exploring",
    }),
    { auditPasses: 1, auditRevised: false },
  );
  assert.equal(goodTurn5.topicSignpost, true);

  const okCheck = {
    status: "explained" as const,
    evidence: [{ messageId: "u7", quote: "O(log k)" }],
    recordingEvidence: [1],
    assessment: "Clear",
    uncertainty: null,
  };
  const goodTurn7 = scoreCoachingEvalTurn(
    turn7,
    makeReflectionResult({
      status: "ready",
      message:
        "Exactly—O(log k) checks over candidate speeds, each scanning the n piles once, matches your O(1) space choice. Everything looks solid here.",
      checks: {
        approach: okCheck,
        timeComplexity: okCheck,
        spaceComplexity: okCheck,
      },
    }),
    { auditPasses: 1, auditRevised: false },
  );
  assert.equal(goodTurn7.cleanClosure, true);
  assert.equal(goodTurn7.statusMatchesExpected, true);
  assert.equal(goodTurn7.deterministicScore, 100);
});

test("summarizeEvalReport, formatEvalTerminalTable, and formatEvalMarkdown handle mixed success and error results", () => {
  const fixture = makeKokoFixtureAttempt();
  const cases = extractEvalCasesFromAttempt({
    profileId: "p1",
    profileName: "test",
    attempt: fixture,
    traces: [],
  }).slice(0, 1);

  const goodRes = makeReflectionResult({});
  const goodChecks = scoreCoachingEvalTurn(cases[0], goodRes, {
    auditPasses: 1,
    auditRevised: false,
  });

  const results: CoachingEvalCellResult[] = [
    {
      caseId: cases[0].caseId,
      modelSpec: "ollama/qwen3-coder:480b",
      resolvedModel: "openai-compat/ollama-cloud/qwen3-coder:480b",
      effort: "low",
      ok: true,
      durationMs: 2400,
      result: goodRes,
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
      checks: goodChecks,
      judge: {
        pedagogicalAltitude: 5,
        conversationalNaturalness: 5,
        evidenceGrounding: 4,
        checkCalibration: 5,
        overallScore: 5,
        rationale: "Focused and clear.",
      },
    },
    {
      caseId: cases[0].caseId,
      modelSpec: "openrouter/bad-model",
      resolvedModel: "openai-compat/openrouter/bad-model",
      effort: "low",
      ok: false,
      error: "HTTP 404: model not found",
      durationMs: 300,
      traceMetrics: {
        totalTokens: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        toolCalls: 0,
        notebookCalls: 0,
        readEvidenceCalls: 0,
        auditPasses: 0,
        auditRevised: false,
      },
    },
  ];

  const summaries = summarizeEvalReport(cases, results);
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].modelSpec, "ollama/qwen3-coder:480b");
  assert.equal(summaries[0].avgJudgeScore, 5);
  assert.equal(summaries[1].failedCases, 1);

  const table = formatEvalTerminalTable(summaries);
  assert.match(table, /ollama\/qwen3-coder:480b/);

  const report: CoachingEvalReport = {
    meta: {
      generatedAt: "2026-11-30T23:45:00.000Z",
      policyVersion: "conversational-reflection-16",
      reviewMode: "reuse",
      notebookEnabled: true,
      auditor: "self",
      suite: "curated",
    },
    summaries,
    cases,
    results,
  };
  const md = formatEvalMarkdown(report);
  assert.match(md, /# Coaching Model Evaluation Report/);
  assert.match(md, /FAILED/);
  assert.match(md, /HTTP 404: model not found/);
});

test("clearQuestionReviewHistory prunes future learner citations when allowedMessageIds is supplied", () => {
  const review: any = {
    version: "question-evidence-1",
    revision: 2,
    inputHash: "h1",
    recordingHash: "r1",
    throughMessageIds: ["u1", "u2-future"],
    createdAt: 1000,
    model: "gpt-6.2-astra",
    effort: "low",
    coverageComplete: true,
    coverage: [],
    limitations: [],
    sources: [],
    turnAskedIds: ["q1"],
    turnSurfacedIds: ["q1"],
    questions: [
      {
        question: {
          id: "q1",
          topic: "correctness",
          kind: "behavior",
          question: "Why?",
          purpose: "Check bounds",
          priority: "high",
          anchors: {
            sequences: [1],
            learner: [
              { messageId: "u1", quote: "intake quote" },
              { messageId: "u2-future", quote: "future turn quote" },
            ],
            assistanceIds: [],
            sourceUrls: [],
          },
        },
        candidate: {
          questionId: "q1",
          classification: "observed",
          answer: "Because...",
          justification: "Observed",
          supporting: {
            sequences: [1],
            learner: [
              { messageId: "u1", quote: "intake quote" },
              { messageId: "u2-future", quote: "future turn quote" },
            ],
            assistanceIds: [],
            sourceUrls: [],
          },
          conflicting: {
            sequences: [],
            learner: [{ messageId: "u2-future", quote: "future conflict" }],
            assistanceIds: [],
            sourceUrls: [],
          },
          alternatives: [],
          uncertainty: null,
        },
        verdict: {
          questionId: "q1",
          classification: "observed",
          answer: "Because...",
          justification: "Valid",
          supporting: {
            sequences: [1],
            learner: [
              { messageId: "u1", quote: "intake quote" },
              { messageId: "u2-future", quote: "future turn quote" },
            ],
            assistanceIds: [],
            sourceUrls: [],
          },
          conflicting: {
            sequences: [],
            learner: [{ messageId: "u2-future", quote: "future conflict" }],
            assistanceIds: [],
            sourceUrls: [],
          },
          alternatives: [],
          uncertainty: null,
          decision: "accept",
          disposition: "ask-user",
        },
        updatedRevision: 2,
        askedMessageIds: ["a1"],
        surfacedMessageIds: ["a1"],
      },
    ],
  };

  const cleaned = clearQuestionReviewHistory(review, ["u1"])!;
  assert.deepEqual(cleaned.throughMessageIds, ["u1"]);
  assert.deepEqual(cleaned.turnAskedIds, []);
  assert.deepEqual(cleaned.questions[0].askedMessageIds, []);
  assert.deepEqual(cleaned.questions[0].question.anchors.learner, [
    { messageId: "u1", quote: "intake quote" },
  ]);
  assert.deepEqual(cleaned.questions[0].candidate.supporting.learner, [
    { messageId: "u1", quote: "intake quote" },
  ]);
  assert.deepEqual(cleaned.questions[0].candidate.conflicting.learner, []);
  assert.deepEqual(cleaned.questions[0].verdict.supporting.learner, [
    { messageId: "u1", quote: "intake quote" },
  ]);
  assert.deepEqual(cleaned.questions[0].verdict.conflicting.learner, []);
});

test("prefix-invariance: mutating later messages, evaluations, exits, and post-response bank fields keeps Turn 1 byte-identical", () => {
  const makeMultiTurnFixture = (mutated: boolean) => {
    const base = makeKokoFixtureAttempt();
    const u0Id = base.reflection!.messages[0].id;
    const a1Id = base.reflection!.messages[1].id;
    const u2Id = base.reflection!.messages[2].id;

    const e0Bank = {
      version: "question-evidence-1" as const,
      revision: 2,
      inputHash: "h1",
      recordingHash: "r1",
      throughMessageIds: [u0Id],
      createdAt: 1_000_000,
      model: "gpt-6.2-sol",
      effort: "low",
      coachNote: mutated ? "MUTATED NOTE FROM T1" : "Original coach note",
      turnAskedIds: mutated ? ["q9"] : ["q1"],
      turnSurfacedIds: mutated ? ["q9"] : ["q1"],
      coverageComplete: true,
      coverage: [],
      limitations: [],
      questions: [
        {
          question: {
            id: "q1",
            topic: "correctness" as const,
            kind: "behavior" as const,
            question: "What does midpt test?",
            purpose: "Check binary search",
            priority: "high" as const,
            anchors: {
              sequences: [1],
              learner: [{ messageId: u0Id, quote: "binary search" }],
              assistanceIds: [],
              sourceUrls: [],
            },
          },
          candidate: {
            questionId: "q1",
            classification: "observed" as const,
            answer: "Candidate answer at T0",
            justification: "Candidate just at T0",
            supporting: {
              sequences: [1],
              learner: [{ messageId: u0Id, quote: "binary search" }],
              assistanceIds: [],
              sourceUrls: [],
            },
            conflicting: {
              sequences: [],
              learner: [],
              assistanceIds: [],
              sourceUrls: [],
            },
            alternatives: [],
            uncertainty: null,
          },
          verdict: {
            questionId: "q1",
            classification: "observed" as const,
            answer: "Verdict answer at T0",
            justification: "Verdict just at T0",
            supporting: {
              sequences: [1],
              learner: [{ messageId: u0Id, quote: "binary search" }],
              assistanceIds: [],
              sourceUrls: [],
            },
            conflicting: {
              sequences: [],
              learner: [],
              assistanceIds: [],
              sourceUrls: [],
            },
            alternatives: [],
            uncertainty: null,
            decision: "accept" as const,
            disposition: "ask-user" as const,
          },
          updatedRevision: 2,
          askedMessageIds: mutated ? ["later-reply-uuid"] : [a1Id],
          surfacedMessageIds: mutated ? ["later-reply-uuid"] : [a1Id],
        },
      ],
    };

    const endOfSessionBank = structuredClone(e0Bank);
    endOfSessionBank.throughMessageIds = [u0Id, a1Id, u2Id];
    endOfSessionBank.questions[0].verdict.answer = mutated
      ? "FUTURE LEAKED ANSWER O(n + m)"
      : "End of session answer";

    base.evaluations = [
      {
        summary: "T0 evaluation",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "s", title: "t", prompt: "p", rubric: "r" },
        questionReview: e0Bank,
        version: "v",
        createdAt: 100,
        evidenceThrough: 1,
      },
      {
        summary: mutated ? "MUTATED LATER EVALUATION" : "T1 evaluation",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "s", title: "t", prompt: "p", rubric: "r" },
        version: "v",
        createdAt: 200,
        evidenceThrough: 1,
      },
    ];
    base.reflection!.questionReview = endOfSessionBank;

    if (mutated) {
      base.learningExit = { reason: "user-skipped", at: 9_999_999 } as any;
      base.reflection!.messages[2].text = "COMPLETELY MUTATED FOLLOWUP MESSAGE";
      base.reflection!.messages[1].text = "MUTATED ASSISTANT MESSAGE 1";
    }
    return base;
  };

  const t1Clean = selectOpeningEvalCases(
    [{ profileId: "p1", profileName: "test", attempt: makeMultiTurnFixture(false), traces: [] }],
    "all",
  )[0];
  const t1Mutated = selectOpeningEvalCases(
    [{ profileId: "p1", profileName: "test", attempt: makeMultiTurnFixture(true), traces: [] }],
    "all",
  )[0];

  assert.equal(t1Clean.questionReviewSource, "prefix-clean");
  assert.equal(JSON.stringify(t1Clean.attempt), JSON.stringify(t1Mutated.attempt));
  assert.equal(
    JSON.stringify(t1Clean.precomputedQuestionReview),
    JSON.stringify(t1Mutated.precomputedQuestionReview),
  );
  assert.equal(t1Clean.precomputedQuestionReview?.coachNote, undefined);
  assert.deepEqual(t1Clean.precomputedQuestionReview?.turnAskedIds, []);
  assert.deepEqual(
    t1Clean.precomputedQuestionReview?.questions[0].askedMessageIds,
    [],
  );
});

test("summarizeEvalReport tracks warm/cold splits, decoupled coachOk vs judgeOk, and observed failed-turn tokens", () => {
  const fixture = makeKokoFixtureAttempt();
  const cases = extractEvalCasesFromAttempt({
    profileId: "p1",
    profileName: "test",
    attempt: fixture,
    traces: [],
  }).slice(0, 2);
  cases[0].precomputedQuestionReview = {
    version: "question-evidence-1",
    revision: 1,
    inputHash: "h",
    recordingHash: "r",
    throughMessageIds: ["u1"],
    createdAt: 1,
    model: "m",
    effort: "low",
    coverageComplete: true,
    coverage: [],
    limitations: [],
    questions: [],
  };
  delete cases[1].precomputedQuestionReview;

  const goodRes = makeReflectionResult({});
  const c0 = scoreCoachingEvalTurn(cases[0], goodRes, {
    auditPasses: 1,
    auditRevised: false,
  });
  const results: CoachingEvalCellResult[] = [
    {
      caseId: cases[0].caseId,
      modelSpec: "m1",
      resolvedModel: "m1",
      effort: "low",
      ok: true,
      coachOk: true,
      judgeOk: false,
      judgeError: "Judge timed out",
      durationMs: 1000,
      result: goodRes,
      checks: c0,
      traceMetrics: {
        totalTokens: 200,
        inputTokens: 150,
        cachedInputTokens: 0,
        outputTokens: 50,
        reasoningTokens: 0,
        toolCalls: 1,
        notebookCalls: 0,
        readEvidenceCalls: 0,
        auditPasses: 1,
        auditRevised: false,
      },
    },
    {
      caseId: cases[1].caseId,
      modelSpec: "m1",
      resolvedModel: "m1",
      effort: "low",
      ok: false,
      coachOk: false,
      judgeOk: false,
      error: "Provider 500",
      durationMs: 5000,
      traceMetrics: {
        totalTokens: 800,
        inputTokens: 700,
        cachedInputTokens: 0,
        outputTokens: 100,
        reasoningTokens: 0,
        toolCalls: 2,
        notebookCalls: 0,
        readEvidenceCalls: 0,
        auditPasses: 0,
        auditRevised: false,
      },
    },
  ];
  const [sum] = summarizeEvalReport(cases, results);
  assert.equal(sum.completedCases, 1);
  assert.equal(sum.warmCases, 1);
  assert.equal(sum.warmCompleted, 1);
  assert.equal(sum.coldCases, 1);
  assert.equal(sum.coldCompleted, 0);
  assert.equal(sum.judgeScoredCount, 0);
  assert.equal(sum.judgeTotalCount, 2);
  assert.equal(sum.avgObservedTotalTokens, 500);
});
