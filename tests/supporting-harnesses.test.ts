import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import * as agentsFacade from "../lib/agents";
import { demoProblem } from "../lib/demo";
import { FIRST_RESPONSE, type CoachingResult } from "../lib/coaching";
import {
  buildFocusedCoachContext,
  FOCUSED_COACH_MAX_ROUNDS,
  runFocusedCoach,
} from "../lib/harnesses/focused-coach";
import {
  coachSteeringSchema,
  normalizePrescriptionSteererOutput,
  prescriptionSteererModelSchema,
  steerPrescription,
} from "../lib/harnesses/prescription-steerer";
import {
  CONCEPT_CATALOGUE_SLUGS,
  runRatingAttribution,
} from "../lib/harnesses/rating-attribution";
import {
  analyzeAttemptSolvingChunk,
  buildSolvingChunkContext,
  SOLVING_CHUNKS_MAX_ROUNDS,
} from "../lib/harnesses/solving-chunks";
import type { Attempt } from "../lib/types";
import type { PracticeLaunchRow } from "../lib/skill-ratings";
import { RATING_FIXTURES } from "../tools/evals/rating-eval";

function checkStrictOpenAiSchema(node: unknown, loc = "$") {
  if (!node || typeof node !== "object") return;
  const obj = node as Record<string, unknown>;
  if (obj.type === "object") {
    assert.equal(
      obj.additionalProperties,
      false,
      `${loc} must set additionalProperties: false`,
    );
    const props = Object.keys((obj.properties as Record<string, unknown>) ?? {});
    const required = new Set((obj.required as string[]) ?? []);
    for (const k of props) {
      assert.ok(
        required.has(k),
        `${loc}.${k} must be in required[] for OpenAI strict mode`,
      );
    }
  }
  for (const v of Object.values(obj)) checkStrictOpenAiSchema(v, loc);
}

function makeAttempt(): Attempt {
  const now = 1_736_000_000_000;
  return {
    id: "att-phase5-1",
    language: "java",
    problem: demoProblem,
    createdAt: now,
    budgetMs: 15 * 60_000,
    deadline: now + 15 * 60_000,
    phase: "learn",
    sealed: true,
    endedAt: now + 6 * 60_000,
    initialSource: "class Solution {}",
    source: "class Solution { public int[] twoSum(int[] nums, int target) { return new int[0]; } }",
    version: 2,
    lastSeq: 2,
    pauses: [],
    exposure: "new",
    exposureSource: "reported",
    checkpoints: [{ seq: 0, source: "class Solution {}" }],
    events: [
      { seq: 1, at: now + 60_000, type: "edit", version: 1 },
      { seq: 2, at: now + 300_000, type: "submit", jobId: "job-1" },
    ],
    jobs: [
      {
        id: "job-1",
        seq: 2,
        kind: "submit",
        state: "complete",
        createdAt: now + 300_000,
        source: "class Solution { public int[] twoSum(int[] nums, int target) { return new int[0]; } }",
        summary: { verdict: "Accepted" },
      },
    ],
    evaluations: [
      {
        summary: "Linear-time complement lookup using a HashMap.",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: {
          title: "Complement Invariant",
          skill: "Hashing",
          prompt: "Explain why lookup happens before insertion.",
          rubric: "Explain self-pairing prevention.",
        },
        version: "test",
        createdAt: now + 320_000,
        evidenceThrough: 2,
      },
    ],
    annotations: [],
    followup: {
      evaluationRevision: 0,
      answer: "Checking the map before inserting prevents using the same index twice.",
      answeredAt: now + 340_000,
      coachedCode: "// coached snippet saved separately",
      messages: [
        {
          id: "u-msg-1",
          role: "user",
          text: "If target is 6 and nums[0] is 3, looking up first avoids matching index 0 with itself.",
          createdAt: now + 360_000,
        },
      ],
    },
  } as Attempt;
}

test("Phase 5 monolith retirement: lib/agents.ts < 400 lines and preserves all legacy exports", () => {
  const agentsPath = path.resolve(process.cwd(), "lib/agents.ts");
  const lines = readFileSync(agentsPath, "utf8").split("\n").length;
  assert.ok(
    lines < 400,
    `Expected lib/agents.ts to be < 400 lines after monolith retirement, got ${lines}`,
  );
  const expectedExports = [
    "agent",
    "AgentRuntime",
    "stripInternalAuditFields",
    "codexModelProvider",
    "codexAppServerArgs",
    "evaluate",
    "reflect",
    "coach",
    "answerJavaReference",
    "makeReviewStageRunner",
    "prepareQuestionReview",
    "analyzeAttemptSolvingChunk",
    "runBackgroundSolvingCheck",
    "scheduleBackgroundSolvingCheck",
    "buildReflectionConversationGuide",
    "isMetaReflectionMessage",
    "canReuseFollowUpQuestionReview",
    "sanitizeQuestionTrackingIds",
  ] as const;
  for (const name of expectedExports) {
    assert.equal(
      typeof (agentsFacade as Record<string, unknown>)[name],
      "function",
      `Missing legacy export ${name} on lib/agents.ts facade`,
    );
  }
});

test("prescription-steerer enforces OpenAI strict schema, normalizes nulls, sets flags, and rewrites selection spoilers", async () => {
  checkStrictOpenAiSchema(z.toJSONSchema(prescriptionSteererModelSchema));

  const cleaned = normalizePrescriptionSteererOutput({
    reply: "Here is a fresh problem pool focused on speed.",
    override: {
      domainOverride: null,
      domainPoolOverride: null,
      slotOverride: "stretch",
      maxMinutes: 20,
      excludeSlug: null,
    },
    proposedPreference: {
      focusDomains: null,
      mutedDomains: null,
      maxMinutes: null,
      freeTextPreference: null,
    },
  });
  assert.deepEqual(cleaned, {
    reply: "Here is a fresh problem pool focused on speed.",
    override: { slotOverride: "stretch", maxMinutes: 20 },
  });
  assert.ok(coachSteeringSchema.parse(cleaned));

  const calls: Array<{ role: string; policy: string; opts: any }> = [];
  const runtime = {
    run: async (
      role: string,
      policy: string,
      _input: unknown,
      _schema: unknown,
      _a: unknown,
      _choice: unknown,
      opts: any,
    ) => {
      calls.push({ role, policy, opts });
      if (calls.length === 1) {
        const val = {
          reply: "Let's practice dynamic programming memoization tonight.",
          override: {
            domainOverride: null,
            domainPoolOverride: null,
            slotOverride: "growth",
            maxMinutes: null,
            excludeSlug: null,
          },
          proposedPreference: null,
        };
        opts.validateOutput?.(val);
        return { value: val, threadId: "mock-t1", model: "mock", effort: "low", sources: [] };
      }
      const fixed = {
        reply: "Switched to a growth challenge within your current timebox.",
        override: {
          domainOverride: null,
          domainPoolOverride: null,
          slotOverride: "growth",
          maxMinutes: null,
          excludeSlug: null,
        },
        proposedPreference: null,
      };
      opts.validateOutput?.(fixed);
      return { value: fixed, threadId: "mock-t2", model: "mock", effort: "low", sources: [] };
    },
  };

  const res = await steerPrescription(
    {
      message: "Give me a harder problem tonight.",
      currentIntent: {
        slotIndex: 0,
        slotKind: "growth",
        targetDomain: "dynamic-programming",
        targetFacet: "selection",
        targetDifficultyBand: [950, 1150],
      },
      currentPreferences: {
        focusDomains: [],
        mutedDomains: [],
        maxMinutes: 25,
      },
      currentProblemSlug: "coin-change",
      language: "java",
      choice: { model: "mock", effort: "low" },
    },
    { runtime },
  );

  assert.equal(calls.length, 2, "Expected 1 rewrite pass after selection spoiler leak");
  for (const c of calls) {
    assert.equal(c.role, "planner");
    assert.equal(c.opts.disableResearch, true);
    assert.equal(c.opts.skipEvidenceAudit, true);
    assert.equal(c.opts.maxToolRounds, 0);
  }
  assert.equal(res.rewritten, true);
  assert.equal(res.spoilerLeaked, false);
  assert.equal(res.override?.excludeSlug, "coin-change");
  assert.equal(res.override?.slotOverride, "growth");
});

test("rating-attribution runs zero-tool structured turn, clamps rubric rows deterministically, and RATING_FIXTURES cover 1..7", async () => {
  assert.ok(RATING_FIXTURES.length >= 12);
  const coveredRows = new Set(RATING_FIXTURES.flatMap((f) => f.expectedRows));
  for (const r of [1, 2, 3, 4, 5, 6, 7] as const) {
    assert.ok(coveredRows.has(r), `Missing fixture for rubric row ${r}`);
  }
  assert.ok(RATING_FIXTURES.some((f) => f.language === "java"));
  assert.ok(RATING_FIXTURES.some((f) => f.language === "cpp"));

  const now = 1_736_000_000_000;
  const attempt = makeAttempt();
  attempt.events.push({ seq: 3, at: now + 120_000, type: "assistance" } as any);
  const launch: PracticeLaunchRow = {
    attemptId: attempt.id,
    launchSeq: 1,
    day: Math.floor(now / 86_400_000),
    prescribed: true,
    rated: true,
    language: "java",
    provisionalDomain: "hashing-prefix",
  };

  let capturedOpts: any;
  const runtime = {
    run: async (
      _role: string,
      _policy: string,
      _payload: unknown,
      _schema: unknown,
      _a: unknown,
      _choice: unknown,
      opts: any,
    ) => {
      capturedOpts = opts;
      const val = {
        rubricRow: 2, // Optimistic guess that clampRubricRow must clamp to 1 because manualOutsideHelp === true
        accepted: true,
        primaryDomain: "hashing-prefix",
        secondaryDomain: null,
        usedOptimalAlternative: false,
        statedComplexity: { time: "accurate", space: "accurate" },
        conceptsApplied: [CONCEPT_CATALOGUE_SLUGS[1]],
        conceptsMissed: [],
      };
      opts.validateOutput?.(val);
      return { value: val, threadId: "mock-rate-1", model: "mock", effort: "low", sources: [] };
    },
  };

  const out = await runRatingAttribution({
    attempt,
    launch,
    runtime,
    choice: { model: "mock", effort: "low" },
  });
  assert.equal(capturedOpts.traceKind, "rating-attribution");
  assert.equal(capturedOpts.disableResearch, true);
  assert.equal(capturedOpts.skipEvidenceAudit, true);
  assert.equal(capturedOpts.maxToolRounds, 0);
  assert.equal(out.facts.manualOutsideHelp, true);
  assert.equal(out.clampedRubricRow, 1);
  assert.equal(out.gradedPayload.updates[0]?.score, 0.35);
});

test("solving-chunks bounds history to milestone.endSeq and configures solving-analysis turn cleanly", async () => {
  const attempt = makeAttempt();
  attempt.events.push({ seq: 5, at: attempt.createdAt + 400_000, type: "pause" } as any);
  attempt.javaHelp = [
    {
      id: "h1",
      question: "Map getOrDefault?",
      answer: "Use getOrDefault",
      requestSeq: 2,
      deliveredAt: attempt.createdAt + 100_000,
    },
    {
      id: "h2",
      question: "Future help after milestone",
      answer: "Should be excluded",
      requestSeq: 6,
      deliveredAt: attempt.createdAt + 450_000,
    },
  ] as any;
  const milestone = {
    signal: "judge-submit" as const,
    startSeq: 0,
    endSeq: 2,
    anchorSeq: 2,
    elapsedMs: 300_000,
    captureContext: "First submit",
  };

  const { bounded, context } = buildSolvingChunkContext(attempt, milestone);
  assert.equal(bounded.lastSeq, 2);
  assert.ok(bounded.events.every((e) => e.seq <= 2));
  assert.equal(context.javaAssistance.length, 1);

  let capturedOpts: any;
  const runtime = {
    run: async (
      _role: string,
      _policy: string,
      _payload: unknown,
      _schema: unknown,
      _a: unknown,
      _choice: unknown,
      opts: any,
    ) => {
      capturedOpts = opts;
      return {
        value: {
          summary: "Implemented and submitted initial HashMap approach.",
          observations: [
            {
              kind: "execution-outcome",
              statement: "Compiled and submitted Two Sum cleanly at seq 2.",
              sequences: [2],
              sourceUrls: [],
            },
          ],
          candidateQuestions: [],
        },
        model: "mock",
        threadId: "mock-chunk-1",
        effort: "low",
        traceId: "tr-chunk-1",
        sources: [],
      };
    },
  };

  const note = await analyzeAttemptSolvingChunk(
    attempt,
    milestone,
    { model: "mock", effort: "low" },
    runtime,
  );
  assert.equal(capturedOpts.traceKind, "solving-analysis");
  assert.equal(capturedOpts.skipEvidenceAudit, true);
  assert.equal(capturedOpts.disableBrowserSymbols, true);
  assert.equal(capturedOpts.maxToolRounds, SOLVING_CHUNKS_MAX_ROUNDS);
  assert.equal(note.summary, "Implemented and submitted initial HashMap approach.");
});

test("focused-coach disables research/audit, includes coerced/coachedWorkspace disclaimer, and validates learner quotes", async () => {
  const attempt = makeAttempt();
  const ctx = buildFocusedCoachContext(attempt);
  assert.equal(ctx.firstResponse.id, FIRST_RESPONSE);
  assert.ok(ctx.coachedWorkspace?.meaning.includes("never replaces the independent source"));

  let capturedOpts: any;
  const validResponse: CoachingResult = {
    feedback: "Nice catch avoiding self-pairing when target is 6.",
    outcome: "independent",
    understanding: {
      status: "sufficient",
      summary: "Understands check-before-insert invariant.",
      criteria: [
        {
          concept: "Self-pairing guard",
          status: "demonstrated",
          evidence: [
            {
              messageId: FIRST_RESPONSE,
              quote: "Checking the map before inserting",
            },
          ],
        },
      ],
    },
  };

  const validRuntime = {
    run: async (
      _role: string,
      _policy: string,
      _payload: unknown,
      _schema: unknown,
      _a: unknown,
      _choice: unknown,
      opts: any,
    ) => {
      capturedOpts = opts;
      opts.validateOutput?.(validResponse);
      return { value: validResponse, threadId: "mock-coach-1", model: "mock", effort: "low", sources: [] };
    },
  };

  const res = await runFocusedCoach(attempt, undefined, { model: "mock" }, validRuntime);
  assert.equal(capturedOpts.disableResearch, true);
  assert.equal(capturedOpts.skipEvidenceAudit, true);
  assert.equal(capturedOpts.maxToolRounds, FOCUSED_COACH_MAX_ROUNDS);
  assert.equal(res.outcome, "independent");

  // Fabricated quote must fail validateUnderstanding inside validateOutput
  const badResponse: CoachingResult = {
    ...validResponse,
    understanding: {
      ...validResponse.understanding,
      criteria: [
        {
          concept: "Self-pairing guard",
          status: "demonstrated",
          evidence: [
            {
              messageId: FIRST_RESPONSE,
              quote: "this quote does not exist anywhere in learner text",
            },
          ],
        },
      ],
    },
  };
  await assert.rejects(
    runFocusedCoach(attempt, undefined, { model: "mock" }, {
      run: async (_r, _p, _pl, _s, _a, _c, opts: any) => {
        opts.validateOutput?.(badResponse);
        return { value: badResponse, threadId: "mock-coach-2", model: "mock", effort: "low", sources: [] };
      },
    }),
    /missing learner evidence/i,
  );
});
