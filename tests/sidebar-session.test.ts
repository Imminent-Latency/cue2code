import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isOngoingAttempt,
  isOngoingAttemptSummary,
  resolveSidebarSession,
} from "../lib/sidebar-session";
import {
  deferReflection,
  saveReflectionIntake,
  skipReflectionCheckIn,
} from "../lib/reflection-service";
import { AttemptStore } from "../lib/store";
import type { Attempt, AttemptSummary, Problem } from "../lib/types";

const sampleProblem: Problem = {
  questionId: "112",
  questionFrontendId: "112",
  title: "Path Sum",
  titleSlug: "path-sum",
  difficulty: "Easy",
  content: "<p>Determine if tree has a root-to-leaf path sum.</p>",
  javaStarter: "class Solution { public boolean hasPathSum() { return false; } }",
  exampleInputs: { raw: "[5,4,8]" },
  topicTags: [{ name: "Tree", slug: "tree" }],
};

function makeSummary(overrides: Partial<AttemptSummary> = {}): AttemptSummary {
  return {
    id: "att-1",
    title: "Path Sum",
    slug: "path-sum",
    difficulty: "Easy",
    createdAt: 10_000,
    phase: "complete",
    exposure: "new",
    budgetMs: 25 * 60_000,
    endedAt: 20_000,
    verdict: "Accepted",
    events: 12,
    ...overrides,
  };
}

function makeAttempt(overrides: Partial<Attempt> = {}): Attempt {
  return {
    id: "att-1",
    createdAt: 10_000,
    phase: "complete",
    exposure: "new",
    problem: sampleProblem,
    language: "java",
    budgetMs: 25 * 60_000,
    deadline: 10_000 + 25 * 60_000,
    pauses: [],
    initialSource: sampleProblem.javaStarter,
    source: sampleProblem.javaStarter,
    version: 0,
    events: [],
    checkpoints: [],
    lastSeq: 0,
    jobs: [],
    sealed: true,
    evaluations: [],
    annotations: [],
    endedAt: 20_000,
    ...overrides,
  };
}

test("returns null when only completed attempts exist, even if a completed attempt is loaded", () => {
  const completedSummary = makeSummary({ id: "old-1", phase: "complete" });
  const loadedOld = makeAttempt({ id: "old-1", phase: "complete" });

  assert.equal(isOngoingAttemptSummary(completedSummary), false);
  assert.equal(isOngoingAttempt(loadedOld), false);
  assert.equal(
    resolveSidebarSession({
      attempts: [completedSummary],
      loadedAttempt: loadedOld,
    }),
    null,
  );
});

test("returns paused or active attempt from state.attempts when no attempt is loaded and computes live remainingMs", () => {
  const paused = makeSummary({
    id: "paused-1",
    title: "Path Sum",
    phase: "paused",
    endedAt: undefined,
    remainingMs: 120_000,
  });
  const active = makeSummary({
    id: "active-1",
    title: "Two Sum",
    phase: "active",
    endedAt: undefined,
    remainingMs: 150_000,
  });

  const resolvedPaused = resolveSidebarSession({
    attempts: [paused, makeSummary({ id: "old-1", phase: "complete" })],
    now: 50_000,
  });
  assert.deepEqual(resolvedPaused, {
    id: "paused-1",
    title: "Path Sum",
    phase: "paused",
    kind: "coding",
    statusLabel: "In progress",
  });

  const resolvedActive = resolveSidebarSession({
    attempts: [active],
    stateServerTime: 100_000,
    now: 170_000,
  });
  assert.deepEqual(resolvedActive, {
    id: "active-1",
    title: "Two Sum",
    phase: "active",
    kind: "coding",
    statusLabel: "In progress",
    remainingMs: 80_000,
  });
});

test("preserves ongoing attempt in sidebar even while inspecting a past completed attempt", () => {
  const ongoing = makeSummary({
    id: "paused-1",
    title: "Path Sum",
    phase: "paused",
    endedAt: undefined,
    remainingMs: 900_000,
  });
  const past = makeSummary({
    id: "past-1",
    title: "Arithmetic Subarrays",
    phase: "complete",
  });
  const loadedPast = makeAttempt({
    id: "past-1",
    phase: "complete",
    problem: { ...sampleProblem, title: "Arithmetic Subarrays", titleSlug: "arithmetic-subarrays" },
  });

  const resolved = resolveSidebarSession({
    attempts: [ongoing, past],
    loadedAttempt: loadedPast,
  });
  assert.equal(resolved?.id, "paused-1");
  assert.equal(resolved?.title, "Path Sum");
  assert.equal(resolved?.phase, "paused");
  assert.equal(resolved?.statusLabel, "In progress");
});

test("immediately hides sidebar card when loadedAttempt transitions to complete or coachingDeferred before reload", () => {
  const staleReview = makeSummary({
    id: "rev-1",
    phase: "review",
    checkInSettled: true,
    coachingDeferred: false,
  });

  const nowCompleted = makeAttempt({
    id: "rev-1",
    phase: "complete",
    reflection: {
      messages: [{ id: "m1", role: "user", kind: "intake", text: "ok", createdAt: 1 }],
    },
  });
  assert.equal(
    resolveSidebarSession({
      attempts: [staleReview],
      loadedAttempt: nowCompleted,
    }),
    null,
  );

  const nowDeferred = makeAttempt({
    id: "rev-1",
    phase: "review",
    reflection: {
      checkInSkippedAt: 15_000,
      coachingDeferred: true,
      messages: [],
    },
  });
  assert.equal(
    resolveSidebarSession({
      attempts: [staleReview],
      loadedAttempt: nowDeferred,
    }),
    null,
  );
});

test("excludes deferred reflections from summaries", () => {
  const deferredReview = makeSummary({
    id: "def-1",
    phase: "review",
    checkInSettled: true,
    coachingDeferred: true,
  });
  const deferredLearn = makeSummary({
    id: "def-2",
    phase: "learn",
    checkInSettled: true,
    coachingDeferred: true,
  });

  assert.equal(isOngoingAttemptSummary(deferredReview), false);
  assert.equal(isOngoingAttemptSummary(deferredLearn), false);
  assert.equal(
    resolveSidebarSession({ attempts: [deferredReview, deferredLearn] }),
    null,
  );
});

test("distinguishes check-in, review, and focused learning states", () => {
  const checkin = makeSummary({
    id: "chk-1",
    phase: "review",
    checkInSettled: false,
  });
  assert.deepEqual(resolveSidebarSession({ attempts: [checkin] }), {
    id: "chk-1",
    title: "Path Sum",
    phase: "review",
    kind: "checkin",
    statusLabel: "Check-in in progress",
  });

  const review = makeSummary({
    id: "rev-1",
    phase: "review",
    checkInSettled: true,
  });
  assert.deepEqual(resolveSidebarSession({ attempts: [review] }), {
    id: "rev-1",
    title: "Path Sum",
    phase: "review",
    kind: "review",
    statusLabel: "Review in progress",
  });

  const learn = makeSummary({
    id: "lrn-1",
    phase: "learn",
    checkInSettled: true,
  });
  assert.deepEqual(resolveSidebarSession({ attempts: [learn] }), {
    id: "lrn-1",
    title: "Path Sum",
    phase: "learn",
    kind: "learn",
    statusLabel: "Coaching in progress",
  });
});

test("respects gate priority and sandbox/demo isolation", () => {
  const review = makeSummary({
    id: "rev-1",
    title: "Review Problem",
    phase: "review",
    checkInSettled: true,
  });
  const unsettled = makeSummary({
    id: "chk-1",
    title: "Unsettled Problem",
    phase: "review",
    checkInSettled: false,
  });
  const paused = makeSummary({
    id: "pau-1",
    title: "Paused Problem",
    phase: "paused",
  });

  assert.equal(
    resolveSidebarSession({ attempts: [review, unsettled, paused] })?.id,
    "pau-1",
  );
  assert.equal(
    resolveSidebarSession({ attempts: [review, unsettled] })?.id,
    "chk-1",
  );

  // Abandoned demo review/learn sessions stay hidden outside sandboxMode.
  const demoReview = makeSummary({
    id: "demo-rev",
    title: "Demo Review",
    phase: "review",
    demonstration: true,
    checkInSettled: false,
  });
  assert.equal(
    resolveSidebarSession({ attempts: [demoReview], sandboxMode: false }),
    null,
  );
  assert.equal(
    resolveSidebarSession({ attempts: [demoReview], sandboxMode: true })?.id,
    "demo-rev",
  );

  // Active/paused demo attempt still surfaces in practice mode as fallback (matches POST /api/state).
  const demoActive = makeSummary({
    id: "demo-act",
    title: "Demo Active",
    phase: "active",
    demonstration: true,
    endedAt: undefined,
    remainingMs: 40_000,
  });
  assert.equal(
    resolveSidebarSession({
      attempts: [demoReview, demoActive],
      sandboxMode: false,
      now: 10_000,
    })?.id,
    "demo-act",
  );
});

test("AttemptStore.list() populates ongoing metadata across active, paused, check-in, deferred, and complete lifecycle", async () => {
  const store = await AttemptStore.open(":memory:");
  try {
    const startAt = Date.now();
    const created = await store.create(
      sampleProblem,
      25 * 60_000,
      false,
      startAt,
      "java",
    );

    // 1. Active coding session
    let summaries = await store.list();
    assert.equal(summaries[0].phase, "active");
    assert.equal("deadline" in summaries[0], false);
    assert.ok(
      typeof summaries[0].remainingMs === "number" &&
        summaries[0].remainingMs > 24 * 60_000 &&
        summaries[0].remainingMs <= 25 * 60_000,
    );
    const activeRemaining = summaries[0].remainingMs!;
    assert.deepEqual(
      resolveSidebarSession({
        attempts: summaries,
        stateServerTime: startAt,
        now: startAt + 5 * 60_000,
      }),
      {
        id: created.id,
        title: "Path Sum",
        phase: "active",
        kind: "coding",
        statusLabel: "In progress",
        remainingMs: Math.max(0, activeRemaining - 5 * 60_000),
      },
    );

    // 2. Paused session
    await store.transition(created.id, "pause", startAt + 60_000);
    summaries = await store.list();
    assert.equal(summaries[0].phase, "paused");
    assert.equal("deadline" in summaries[0], false);
    assert.equal(typeof summaries[0].remainingMs, "number");
    assert.deepEqual(
      resolveSidebarSession({ attempts: summaries, now: startAt + 90_000 }),
      {
        id: created.id,
        title: "Path Sum",
        phase: "paused",
        kind: "coding",
        statusLabel: "In progress",
      },
    );

    // 3. Finished & sealed with unsettled check-in
    await store.transition(created.id, "finish", startAt + 120_000);
    await store.transition(created.id, "seal", startAt + 120_000);
    summaries = await store.list();
    assert.equal(summaries[0].phase, "review");
    assert.equal(summaries[0].checkInSettled, false);
    assert.equal(summaries[0].coachingDeferred, undefined);
    assert.deepEqual(resolveSidebarSession({ attempts: summaries }), {
      id: created.id,
      title: "Path Sum",
      phase: "review",
      kind: "checkin",
      statusLabel: "Check-in in progress",
    });

    // 4. Intake answered without deferring -> review in progress
    await saveReflectionIntake(
      store,
      created.id,
      {
        id: "00000000-0000-4000-8000-000000000001",
        familiarity: "new",
        intendedImplementation: "DFS down tree accumulating remaining target",
        timeComplexity: "O(n)",
        spaceComplexity: "O(h)",
      },
      startAt + 130_000,
      "continue",
    );
    summaries = await store.list();
    assert.equal(summaries[0].phase, "review");
    assert.equal(summaries[0].checkInSettled, true);
    assert.equal(summaries[0].coachingDeferred, undefined);
    assert.deepEqual(resolveSidebarSession({ attempts: summaries }), {
      id: created.id,
      title: "Path Sum",
      phase: "review",
      kind: "review",
      statusLabel: "Review in progress",
    });

    // 5. Deferred ("Come back later") -> gone from sidebar
    await deferReflection(store, created.id);
    summaries = await store.list();
    assert.equal(summaries[0].phase, "review");
    assert.equal(summaries[0].coachingDeferred, true);
    assert.equal(resolveSidebarSession({ attempts: summaries }), null);

    // 6. Skipped check-in -> complete and gone from sidebar
    const att2 = await store.create(
      { ...sampleProblem, questionId: "113", title: "Path Sum II", titleSlug: "path-sum-ii" },
      25 * 60_000,
      false,
      startAt + 200_000,
      "java",
    );
    await store.transition(att2.id, "finish", startAt + 210_000);
    await store.transition(att2.id, "seal", startAt + 210_000);
    await skipReflectionCheckIn(store, att2.id, "new", startAt + 220_000);
    summaries = await store.list();
    const skippedSummary = summaries.find((s) => s.id === att2.id)!;
    assert.equal(skippedSummary.phase, "complete");
    assert.equal(isOngoingAttemptSummary(skippedSummary), false);
    assert.equal(resolveSidebarSession({ attempts: summaries }), null);
  } finally {
    await store.close();
  }
});

test("hides overtime before the target and switches to overtime after it passes", async () => {
  const targetMs = 15 * 60_000;
  const overtimeMs = 20 * 60_000;

  // Summary counting down past its target while idle switches to overtime on its own.
  const summary = makeSummary({
    id: "cal-summary",
    title: "Path Sum",
    phase: "active",
    endedAt: undefined,
    budgetMs: targetMs,
    overtimeMs,
    remainingMs: 5 * 60_000 + overtimeMs,
  });
  const beforeTarget = resolveSidebarSession({
    attempts: [summary],
    stateServerTime: 100_000,
    now: 100_000 + 2 * 60_000,
  });
  assert.deepEqual(beforeTarget, {
    id: "cal-summary",
    title: "Path Sum",
    phase: "active",
    kind: "coding",
    statusLabel: "In progress",
    remainingMs: 3 * 60_000,
  });
  assert.equal(beforeTarget?.inOvertime, undefined);

  const inOvertime = resolveSidebarSession({
    attempts: [summary],
    stateServerTime: 100_000,
    now: 100_000 + 6 * 60_000,
  });
  assert.deepEqual(inOvertime, {
    id: "cal-summary",
    title: "Path Sum",
    phase: "active",
    kind: "coding",
    statusLabel: "In progress",
    remainingMs: 19 * 60_000,
    inOvertime: true,
  });

  // Loaded attempt hides overtime before the target and reveals it after.
  const live = makeAttempt({
    id: "cal-live",
    phase: "active",
    endedAt: undefined,
    createdAt: 100_000,
    budgetMs: targetMs,
    overtimeMs,
    deadline: 100_000 + targetMs + overtimeMs,
  });
  const liveBefore = resolveSidebarSession({
    loadedAttempt: live,
    now: 100_000 + 10 * 60_000,
  });
  assert.equal(liveBefore?.remainingMs, 5 * 60_000);
  assert.equal(liveBefore?.inOvertime, undefined);

  const liveAfter = resolveSidebarSession({
    loadedAttempt: live,
    now: 100_000 + 16 * 60_000,
  });
  assert.equal(liveAfter?.remainingMs, 19 * 60_000);
  assert.equal(liveAfter?.inOvertime, true);
});
