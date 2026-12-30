import assert from "node:assert/strict";
import test from "node:test";
import { CALIBRATION_OVERTIME_MS, timeLimitMs } from "../lib/assessment-time";
import {
  buildAttemptGradedPayload,
  buildAttributionPayload,
  clampRubricRow,
  computeVerifiedSubmissionFacts,
} from "../lib/harnesses/rating-attribution/facts";
import { attributionPolicy } from "../lib/harnesses/rating-attribution/policy";
import {
  RUBRIC_DEFINITIONS,
  type AttributionOutput,
} from "../lib/harnesses/rating-attribution/schema";
import {
  applyAttemptGraded,
  createInitialState,
  replayRatingLedger,
  type AttemptGradedPayload,
  type PracticeLaunchRow,
  type SkillRatingEventRow,
} from "../lib/skill-ratings";
import type { Attempt, JudgeJob } from "../lib/types";

const BASE_TIME = 1_700_000_000_000;
const BUDGET_MS = 15 * 60_000;

function makeAttempt(overrides: Partial<Attempt> = {}): Attempt {
  const createdAt = overrides.createdAt ?? BASE_TIME;
  const budgetMs = overrides.budgetMs ?? BUDGET_MS;
  const overtimeMs = overrides.overtimeMs;
  const deadline =
    overrides.deadline ?? createdAt + budgetMs + (overtimeMs ?? 0);
  return {
    id: "att-1",
    language: "java",
    problem: {
      questionId: "1",
      questionFrontendId: "1",
      title: "Two Sum",
      titleSlug: "two-sum",
      difficulty: "Easy",
      content: "<p>Find two numbers.</p>",
      javaStarter: "class Solution {}",
      exampleInputs: { raw: "[2,7,11,15]\n9" },
      topicTags: [{ name: "Hash Table", slug: "hash-table" }],
      acRate: 55,
    },
    createdAt,
    budgetMs,
    ...(overtimeMs !== undefined ? { overtimeMs } : {}),
    deadline,
    phase: "review",
    initialSource: "class Solution {}",
    source: "class Solution { /* work */ }",
    version: 1,
    lastSeq: 1,
    pauses: [],
    endedAt: deadline,
    sealed: true,
    exposure: "new",
    events: [],
    checkpoints: [],
    jobs: [],
    evaluations: [],
    annotations: [],
    reflection: {
      messages: [],
      intake: {
        id: "in-1",
        familiarity: "new",
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
        submittedAt: deadline + 10_000,
      },
    },
    ...overrides,
  };
}

function makeLaunch(
  overrides: Partial<PracticeLaunchRow> = {},
): PracticeLaunchRow {
  return {
    attemptId: "att-1",
    launchSeq: 1,
    day: 1,
    startedAt: BASE_TIME,
    prescribed: true,
    rated: true,
    provisionalDomain: "hashing-prefix",
    difficultyScore: 1000,
    standardMinutes: 15,
    prescribedMinutes: 15,
    intent: {
      slotIndex: 0,
      slotKind: "growth",
      targetDomain: "hashing-prefix",
      targetFacet: "implementation",
      targetDifficultyBand: [955, 1010],
    },
    ...overrides,
  };
}

function makeAttribution(
  overrides: Partial<AttributionOutput> = {},
): AttributionOutput {
  return {
    rubricRow: 2,
    accepted: true,
    primaryDomain: "hashing-prefix",
    secondaryDomain: null,
    usedOptimalAlternative: false,
    statedComplexity: { time: "accurate", space: "accurate" },
    conceptsApplied: ["hash-map-set"],
    conceptsMissed: [],
    ...overrides,
  };
}

function makeAcceptedSubmit(at: number, source: string): JudgeJob {
  return {
    id: "sub-ac",
    kind: "submit",
    state: "complete",
    source,
    seq: 1,
    createdAt: at,
    summary: { verdict: "Accepted" },
    sourceVerification: { matches: true, questionMatches: true },
  };
}

function gradedEvent(
  attemptId: string,
  launchSeq: number,
  day: number,
  payload: AttemptGradedPayload,
): SkillRatingEventRow {
  return {
    id: `ev-${attemptId}`,
    attemptId,
    launchSeq,
    kind: "attempt-graded",
    idempotencyKey: `graded:${attemptId}`,
    occurredDay: day,
    createdAt: BASE_TIME + launchSeq * 1000,
    payload,
  };
}

test("accepted 5 minutes into overtime scores like in-target with the same difficulty", () => {
  const launch = makeLaunch({ difficultyScore: 1020, standardMinutes: 20 });
  const attribution = makeAttribution({ rubricRow: 2, accepted: true });

  const inTargetAt = BASE_TIME + 10 * 60_000;
  const inTargetAttempt = makeAttempt({
    overtimeMs: CALIBRATION_OVERTIME_MS,
    endedAt: inTargetAt,
    jobs: [makeAcceptedSubmit(inTargetAt, "class Solution { /* work */ }")],
  });

  const overtimeAt = BASE_TIME + BUDGET_MS + 5 * 60_000;
  const overtimeAttempt = makeAttempt({
    overtimeMs: CALIBRATION_OVERTIME_MS,
    endedAt: overtimeAt,
    jobs: [makeAcceptedSubmit(overtimeAt, "class Solution { /* work */ }")],
  });

  const inTargetFacts = computeVerifiedSubmissionFacts(inTargetAttempt);
  const overtimeFacts = computeVerifiedSubmissionFacts(overtimeAttempt);
  assert.equal(inTargetFacts.acceptedInTimebox, true);
  assert.equal(inTargetFacts.acceptedInOvertime, false);
  assert.equal(overtimeFacts.acceptedInTimebox, true);
  assert.equal(overtimeFacts.acceptedInOvertime, true);
  assert.equal(overtimeFacts.noJudgeEvidence, false);

  const { payload: attrPayload } = buildAttributionPayload(
    overtimeAttempt,
    launch,
  );
  assert.equal(attrPayload.timing.budgetMs, BUDGET_MS);
  assert.equal(attrPayload.timing.budgetMinutes, 15);
  assert.equal(attrPayload.timing.limitMs, timeLimitMs(overtimeAttempt));
  assert.equal(attrPayload.timing.acceptedInTimebox, true);
  assert.equal(attrPayload.timing.acceptedInOvertime, true);
  assert.match(RUBRIC_DEFINITIONS["2"], /before the time limit/);
  assert.match(RUBRIC_DEFINITIONS["3"], /before the time limit/);
  assert.match(RUBRIC_DEFINITIONS["4"], /before the time limit/);
  assert.match(attributionPolicy, /solve in overtime/i);

  const inTargetGraded = buildAttemptGradedPayload({
    attempt: inTargetAttempt,
    launch,
    attribution,
    concepts: new Map(),
  });
  const overtimeGraded = buildAttemptGradedPayload({
    attempt: overtimeAttempt,
    launch,
    attribution,
    concepts: new Map(),
  });

  assert.deepEqual(overtimeGraded, inTargetGraded);
  assert.equal(overtimeGraded.updates[0].score, 1.0);
  assert.equal(overtimeGraded.nearMiss, undefined);
});

test("accepted after the overtime limit still clamps to row 5", () => {
  const launch = makeLaunch();
  const afterLimitAt = BASE_TIME + BUDGET_MS + CALIBRATION_OVERTIME_MS + 60_000;
  const attempt = makeAttempt({
    overtimeMs: CALIBRATION_OVERTIME_MS,
    endedAt: afterLimitAt,
    jobs: [makeAcceptedSubmit(afterLimitAt, "class Solution { /* work */ }")],
  });

  const facts = computeVerifiedSubmissionFacts(attempt);
  assert.equal(facts.accepted, true);
  assert.equal(facts.acceptedInTimebox, false);
  assert.equal(facts.acceptedInOvertime, false);
  assert.equal(clampRubricRow(2, facts), 5);

  const graded = buildAttemptGradedPayload({
    attempt,
    launch,
    attribution: makeAttribution({ rubricRow: 2, accepted: true }),
    concepts: new Map(),
  });
  assert.equal(graded.updates[0].score, 0.4);
  assert.deepEqual(graded.conceptOutcomes, []);
  assert.equal(graded.nearMiss, undefined);
});

test("row 5 timeout at learner level preserves rating while updating pacing state", () => {
  const launch = makeLaunch({
    difficultyScore: 1000,
    standardMinutes: 15,
    intent: {
      slotIndex: 0,
      slotKind: "growth",
      targetDomain: "hashing-prefix",
      targetFacet: "selection",
      targetConceptSlug: "hash-map-set",
      targetDifficultyBand: [955, 1010],
    },
  });
  const attempt = makeAttempt({
    endedAt: BASE_TIME + BUDGET_MS,
    jobs: [
      {
        id: "sub-wa",
        kind: "submit",
        state: "complete",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 12 * 60_000,
        summary: { verdict: "Wrong Answer" },
      },
    ],
  });

  const graded = buildAttemptGradedPayload({
    attempt,
    launch,
    attribution: makeAttribution({
      rubricRow: 5,
      accepted: false,
      conceptsApplied: [],
      conceptsMissed: [],
    }),
    concepts: new Map(),
  });

  assert.equal(graded.nearMiss, true);
  assert.equal(graded.updates[0].score, 0.4);

  const initial = createInitialState();
  const replayed = replayRatingLedger(
    [launch],
    [gradedEvent(launch.attemptId, launch.launchSeq, launch.day, graded)],
  );

  assert.equal(replayed.globalMu, initial.globalMu);
  assert.equal(replayed.globalSigma, initial.globalSigma);
  assert.equal(
    replayed.domains["hashing-prefix"].implOffset,
    initial.domains["hashing-prefix"].implOffset,
  );
  assert.equal(
    replayed.domains["hashing-prefix"].implSigma,
    initial.domains["hashing-prefix"].implSigma,
  );
  assert.equal(replayed.domains["hashing-prefix"].implAttempts, 1);
  assert.equal(replayed.domains["hashing-prefix"].lastDay, 1);
  assert.equal(replayed.globalLastDay, 1);
  // Selection update (0.75 > E = 0.5) still applies on a near miss.
  assert.ok(replayed.domains["hashing-prefix"].selOffset > 0);
  assert.equal(replayed.prescribedGradedCount, 1);
  assert.equal(replayed.lastPrescribedImplScore, 0.4);
  assert.equal(replayed.consecutiveMisses, 1);
  assert.equal(replayed.recentStruggles.length, 1);
  assert.equal(replayed.concepts.get("hash-map-set")?.state, "probed");
});

test("row 5 ended early, row 5 with overtimeMs, and row 6 timeout all lower the rating", () => {
  const launch = makeLaunch({ difficultyScore: 1000, standardMinutes: 15 });
  const wrongSubmit: JudgeJob = {
    id: "sub-wa",
    kind: "submit",
    state: "complete",
    source: "class Solution {}",
    seq: 1,
    createdAt: BASE_TIME + 8 * 60_000,
    summary: { verdict: "Wrong Answer" },
  };
  const row5Attribution = makeAttribution({
    rubricRow: 5,
    accepted: false,
    conceptsApplied: [],
  });
  const row6Attribution = makeAttribution({
    rubricRow: 6,
    accepted: false,
    conceptsApplied: [],
  });

  const endedEarlyAttempt = makeAttempt({
    endedAt: BASE_TIME + 10 * 60_000,
    jobs: [wrongSubmit],
  });
  const endedEarlyGraded = buildAttemptGradedPayload({
    attempt: endedEarlyAttempt,
    launch,
    attribution: row5Attribution,
    concepts: new Map(),
  });
  assert.equal(endedEarlyGraded.nearMiss, undefined);
  const earlyState = replayRatingLedger(
    [launch],
    [gradedEvent(launch.attemptId, 1, 1, endedEarlyGraded)],
  );
  assert.ok(earlyState.globalMu < 1000);
  assert.ok(earlyState.domains["hashing-prefix"].implOffset < 0);

  const overtimeTimeoutAttempt = makeAttempt({
    overtimeMs: CALIBRATION_OVERTIME_MS,
    endedAt: BASE_TIME + BUDGET_MS + CALIBRATION_OVERTIME_MS,
    jobs: [wrongSubmit],
  });
  const overtimeTimeoutGraded = buildAttemptGradedPayload({
    attempt: overtimeTimeoutAttempt,
    launch,
    attribution: row5Attribution,
    concepts: new Map(),
  });
  assert.equal(overtimeTimeoutGraded.nearMiss, undefined);
  const overtimeState = replayRatingLedger(
    [launch],
    [gradedEvent(launch.attemptId, 1, 1, overtimeTimeoutGraded)],
  );
  assert.ok(overtimeState.globalMu < 1000);
  assert.ok(overtimeState.domains["hashing-prefix"].implOffset < 0);

  const row6TimeoutAttempt = makeAttempt({
    endedAt: BASE_TIME + BUDGET_MS,
    jobs: [wrongSubmit],
  });
  const row6Graded = buildAttemptGradedPayload({
    attempt: row6TimeoutAttempt,
    launch,
    attribution: row6Attribution,
    concepts: new Map(),
  });
  assert.equal(row6Graded.nearMiss, undefined);
  const row6State = replayRatingLedger(
    [launch],
    [gradedEvent(launch.attemptId, 1, 1, row6Graded)],
  );
  assert.ok(row6State.globalMu < 1000);
  assert.ok(row6State.domains["hashing-prefix"].implOffset < 0);
});

test("a near miss on a much harder problem still raises the rating", () => {
  const launch = makeLaunch({
    difficultyScore: 1350,
    standardMinutes: 15,
    prescribedMinutes: 15,
  });
  const attempt = makeAttempt({
    endedAt: BASE_TIME + BUDGET_MS,
    jobs: [
      {
        id: "sub-wa",
        kind: "submit",
        state: "complete",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 14 * 60_000,
        summary: { verdict: "Wrong Answer" },
      },
    ],
  });
  const graded = buildAttemptGradedPayload({
    attempt,
    launch,
    attribution: makeAttribution({
      rubricRow: 5,
      accepted: false,
      conceptsApplied: [],
    }),
    concepts: new Map(),
  });

  assert.equal(graded.nearMiss, true);

  const withNearMiss = replayRatingLedger(
    [launch],
    [gradedEvent(launch.attemptId, 1, 1, graded)],
  );
  const withoutNearMiss = createInitialState();
  applyAttemptGraded(withoutNearMiss, 1, graded.updates, {
    familiarity: graded.familiarity,
    prescribed: true,
    primaryDomain: graded.primaryDomain,
    nearMiss: false,
  });

  assert.ok(withNearMiss.globalMu > 1000);
  assert.ok(withNearMiss.domains["hashing-prefix"].implOffset > 0);
  assert.equal(withNearMiss.globalMu, withoutNearMiss.globalMu);
  assert.equal(withNearMiss.globalSigma, withoutNearMiss.globalSigma);
  assert.equal(
    withNearMiss.domains["hashing-prefix"].implOffset,
    withoutNearMiss.domains["hashing-prefix"].implOffset,
  );
});

test("compensating-recompute replacing updates uses the replacement payload nearMiss", () => {
  const launch = makeLaunch({ difficultyScore: 1000, standardMinutes: 15 });
  const basePayload: AttemptGradedPayload = {
    updates: [
      {
        domain: "hashing-prefix",
        facet: "implementation",
        weight: 1,
        difficulty: 1000,
        score: 0.4,
      },
    ],
    familiarity: "new",
    primaryDomain: "hashing-prefix",
    nearMiss: true,
  };

  // Replacement without nearMiss clears the near-miss guard.
  const cleared = replayRatingLedger(
    [launch],
    [
      gradedEvent(launch.attemptId, 1, 1, basePayload),
      {
        id: "comp-1",
        attemptId: launch.attemptId,
        launchSeq: 1,
        kind: "compensating-recompute",
        idempotencyKey: "comp:att-1:1",
        occurredDay: 1,
        createdAt: BASE_TIME + 5000,
        payload: {
          updates: basePayload.updates,
        },
      },
    ],
  );
  assert.ok(cleared.globalMu < 1000);

  // Replacement with nearMiss: true enables the guard on an originally penalized attempt.
  const { nearMiss: _drop, ...penalizedPayload } = basePayload;
  const protectedState = replayRatingLedger(
    [launch],
    [
      gradedEvent(launch.attemptId, 1, 1, penalizedPayload),
      {
        id: "comp-2",
        attemptId: launch.attemptId,
        launchSeq: 1,
        kind: "compensating-recompute",
        idempotencyKey: "comp:att-1:2",
        occurredDay: 1,
        createdAt: BASE_TIME + 6000,
        payload: {
          updates: basePayload.updates,
          nearMiss: true,
        },
      },
    ],
  );
  assert.equal(protectedState.globalMu, 1000);
});

test("failed judge run gives no updates and does not advance prescribedGradedCount or lastPrescribedDifficulty", () => {
  const firstLaunch = makeLaunch({
    attemptId: "att-1",
    launchSeq: 1,
    day: 1,
    difficultyScore: 920,
    standardMinutes: 15,
  });
  const firstAttempt = makeAttempt({
    id: "att-1",
    endedAt: BASE_TIME + 10 * 60_000,
    jobs: [makeAcceptedSubmit(BASE_TIME + 10 * 60_000, "class Solution {}")],
  });
  const firstGraded = buildAttemptGradedPayload({
    attempt: firstAttempt,
    launch: firstLaunch,
    attribution: makeAttribution({ rubricRow: 2, accepted: true }),
    concepts: new Map(),
  });

  const failedLaunch = makeLaunch({
    attemptId: "att-2",
    launchSeq: 2,
    day: 2,
    provisionalDomain: "two-pointers-window",
    difficultyScore: 1180,
    standardMinutes: 25,
    prescribedMinutes: 25,
  });
  const failedAttempt = makeAttempt({
    id: "att-2",
    endedAt: BASE_TIME + BUDGET_MS,
    jobs: [
      {
        id: "run-err",
        kind: "run",
        state: "failed",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 5 * 60_000,
        error: "Judge connection timed out",
      },
    ],
  });

  const failedFacts = computeVerifiedSubmissionFacts(failedAttempt);
  assert.equal(failedFacts.noJudgeEvidence, true);

  const failedGraded = buildAttemptGradedPayload({
    attempt: failedAttempt,
    launch: failedLaunch,
    attribution: makeAttribution({
      rubricRow: 6,
      accepted: false,
      primaryDomain: "two-pointers-window",
      conceptsApplied: [],
    }),
    concepts: new Map(),
  });
  assert.deepEqual(failedGraded.updates, []);
  assert.deepEqual(failedGraded.conceptOutcomes, []);

  const afterFirst = replayRatingLedger(
    [firstLaunch],
    [gradedEvent("att-1", 1, 1, firstGraded)],
  );
  const afterSecond = replayRatingLedger(
    [firstLaunch, failedLaunch],
    [
      gradedEvent("att-1", 1, 1, firstGraded),
      gradedEvent("att-2", 2, 2, failedGraded),
    ],
  );

  assert.equal(afterFirst.prescribedGradedCount, 1);
  assert.equal(afterSecond.prescribedGradedCount, 1);
  assert.equal(
    afterSecond.lastPrescribedDifficulty,
    afterFirst.lastPrescribedDifficulty,
  );
  assert.equal(afterSecond.globalMu, afterFirst.globalMu);
  assert.equal(afterSecond.globalSigma, afterFirst.globalSigma);

  // An ungraded problem is not a rated step, so the trajectory skips it.
  const steps: string[] = [];
  replayRatingLedger(
    [firstLaunch, failedLaunch],
    [
      gradedEvent("att-1", 1, 1, firstGraded),
      gradedEvent("att-2", 2, 2, failedGraded),
    ],
    (step) => steps.push(step.attemptId),
  );
  assert.deepEqual(steps, ["att-1"]);

  // The bridge saves a broken judge as a completed job whose verdict is LeetCode's message.
  const bridgeFailure = makeAttempt({
    jobs: [
      {
        id: "sub-failure",
        kind: "submit",
        state: "complete",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 5 * 60_000,
        summary: { verdict: "Internal Error" },
        result: { state: "FAILURE", status_msg: "Internal Error" },
      },
    ],
  });
  const bridgeFacts = computeVerifiedSubmissionFacts(bridgeFailure);
  assert.equal(bridgeFacts.noJudgeEvidence, true);
  assert.equal(bridgeFacts.wrongSubmits, 0);

  // A failed submission cannot erase an earlier judged one.
  const failedAfterWrong = makeAttempt({
    jobs: [
      {
        id: "sub-wa",
        kind: "submit",
        state: "complete",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 5 * 60_000,
        summary: { verdict: "Wrong Answer" },
      },
      {
        id: "sub-lost",
        kind: "submit",
        state: "unknown",
        source: "class Solution {}",
        seq: 2,
        createdAt: BASE_TIME + 6 * 60_000,
        error: "Invalid source",
      },
    ],
  });
  assert.equal(
    computeVerifiedSubmissionFacts(failedAfterWrong).noJudgeEvidence,
    false,
  );

  // The only submit failed. Sample runs alone do not show whether the solution was right.
  const latestSubmitFailed = makeAttempt({
    id: "att-3",
    endedAt: BASE_TIME + BUDGET_MS,
    jobs: [
      {
        id: "run-ok",
        kind: "run",
        state: "complete",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 4 * 60_000,
        summary: { verdict: "Accepted" },
      },
      {
        id: "sub-unk",
        kind: "submit",
        state: "unknown",
        source: "class Solution {}",
        seq: 2,
        createdAt: BASE_TIME + 14 * 60_000,
      },
    ],
  });
  assert.equal(
    computeVerifiedSubmissionFacts(latestSubmitFailed).noJudgeEvidence,
    true,
  );

  // A job still sending or judging alone does not trigger noJudgeEvidence.
  const stillRunning = makeAttempt({
    id: "att-4",
    endedAt: BASE_TIME + BUDGET_MS,
    jobs: [
      {
        id: "run-pending",
        kind: "run",
        state: "judging",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 14 * 60_000,
      },
    ],
  });
  assert.equal(
    computeVerifiedSubmissionFacts(stillRunning).noJudgeEvidence,
    false,
  );
});

test("a failed run followed by a run with a verdict is graded normally", () => {
  const launch = makeLaunch({ difficultyScore: 1000, standardMinutes: 15 });
  const attempt = makeAttempt({
    endedAt: BASE_TIME + BUDGET_MS,
    jobs: [
      {
        id: "run-err",
        kind: "run",
        state: "failed",
        source: "class Solution {}",
        seq: 1,
        createdAt: BASE_TIME + 3 * 60_000,
        error: "Temporary judge error",
      },
      {
        id: "run-wa",
        kind: "run",
        state: "complete",
        source: "class Solution {}",
        seq: 2,
        createdAt: BASE_TIME + 8 * 60_000,
        summary: { verdict: "Wrong Answer" },
      },
    ],
  });

  const facts = computeVerifiedSubmissionFacts(attempt);
  assert.equal(facts.noJudgeEvidence, false);

  const graded = buildAttemptGradedPayload({
    attempt,
    launch,
    attribution: makeAttribution({
      rubricRow: 6,
      accepted: false,
      conceptsApplied: [],
    }),
    concepts: new Map(),
  });
  assert.equal(graded.updates.length, 1);
  assert.equal(graded.updates[0].score, 0.15);

  const state = replayRatingLedger(
    [launch],
    [gradedEvent(launch.attemptId, 1, 1, graded)],
  );
  assert.equal(state.prescribedGradedCount, 1);
  assert.ok(state.globalMu < 1000);
});
