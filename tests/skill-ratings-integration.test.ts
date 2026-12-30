import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { tmpdir } from "node:os";
import { SUBMIT_VERDICT_WAIT_MS } from "../lib/assessment-completion";
import { CALIBRATION_OVERTIME_MS } from "../lib/assessment-time";
import type { AttributionOutput } from "../lib/harnesses/rating-attribution";
import type { AttemptGradedPayload } from "../lib/skill-ratings";
import { withPlatformContext, type JobDispatcher } from "../lib/platform";
import { database, store } from "../lib/store";
import { demoProblem } from "../lib/demo";
import { GET as getState, POST as createAttempt } from "../app/api/state/route";
import { POST as mutateAttempt } from "../app/api/attempts/[id]/route";
import { GET as getRatings, POST as postRatings } from "../app/api/ratings/route";
import { GET as getSync, POST as postSync } from "../app/api/catalog-sync/route";
import {
  answerCatalogRequest,
  listSavedPrescriptionsById,
  prescriptionContextKeyForIntent,
  prescriptionStatus,
  startPrescription,
} from "../lib/prescription";
import { z } from "zod";
import {
  attributionOutputSchema,
  buildAttemptGradedPayload,
  drainPendingRatingJobs,
  scheduleRatingDrain,
  type RatingGrader,
  gradeAttemptWithAgent,
} from "../lib/rating-worker";
import { AgentRuntime } from "../lib/agents";
import { lowSettings, resolveAgentChoice } from "../lib/agent-settings";
import { baselineAgentModel, readAgentSettings } from "../lib/agent-settings-store";
import {
  captureSnapshot,
  parseSnapshot,
  projectOperation,
  replaceLibrary,
} from "../lib/snapshots";
import { selectEverything } from "../lib/snapshot-types";

process.env.C2C_DATABASE = ":memory:";

const makeRequest = (urlPath: string, body?: unknown) =>
  new Request(`http://127.0.0.1:4318${urlPath}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "127.0.0.1:4318",
      origin: "http://127.0.0.1:4318",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

const twoSum = {
  ...demoProblem,
  questionId: "1",
  questionFrontendId: "1",
  title: "Two Sum",
  titleSlug: "two-sum",
  difficulty: "Easy",
  acRate: 55,
  topicTags: [{ name: "Hash Table", slug: "hash-table" }],
  locked: false,
};

const containsDuplicate = {
  ...demoProblem,
  questionId: "217",
  questionFrontendId: "217",
  title: "Contains Duplicate",
  titleSlug: "contains-duplicate",
  difficulty: "Easy",
  acRate: 63,
  topicTags: [{ name: "Hash Table", slug: "hash-table" }],
  locked: false,
};

test("integration: SQLite schema v4, fail-closed rated flag, Check-In gate actions, and single-flight atomic drain", async () => {
  const db = await database();
  // Clean in-memory practice DB before test
  await db.db.exec(
    "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts; DELETE FROM skill_rating_events; DELETE FROM rating_jobs; DELETE FROM practice_launches; DELETE FROM catalog_problems; DELETE FROM library_meta WHERE key IN ('director_preferences', 'onboarding_state', 'catalog_sync_state');",
  );

  // Welcome picker defaults to foundations & ignores bundled historySeed (F3, F2)
  const initState = await (await getState(makeRequest("/api/state"))).json();
  assert.equal(initState.ratings.onboarding.startingTier, "foundations");
  assert.equal(initState.ratings.onboarding.showWelcomePicker, true);

  // Self-picked catalog launch (no prescriptionId) persists rated = false (F17)
  const selfRes = await createAttempt(
    makeRequest("/api/state", {
      problem: twoSum,
      budgetMs: 20 * 60_000,
      language: "java",
    }),
  );
  assert.equal(selfRes.status, 200);
  const selfAttempt = (await selfRes.json()).attempt;
  const selfLaunch = await db.ratings.getLaunch(selfAttempt.id);
  assert.equal(selfLaunch?.prescribed, false);
  assert.equal(selfLaunch?.rated, false);

  // Finish session -> sealed review without check-in blocks NEXT problem AND rejects raw 'complete' (F2)
  await mutateAttempt(makeRequest(`/api/attempts/${selfAttempt.id}`, { action: "finish" }), {
    params: Promise.resolve({ id: selfAttempt.id }),
  });
  const blockedNext = await createAttempt(
    makeRequest("/api/state", { problem: containsDuplicate, budgetMs: 15 * 60_000 }),
  );
  assert.equal(blockedNext.status, 400);
  const blockedComplete = await mutateAttempt(
    makeRequest(`/api/attempts/${selfAttempt.id}`, { action: "complete" }),
    { params: Promise.resolve({ id: selfAttempt.id }) },
  );
  assert.equal(blockedComplete.status, 400);

  // 1-tap Skip Check-In requires familiarity and unlocks next problem while queuing rating_job (F4)
  const badSkip = await mutateAttempt(
    makeRequest(`/api/attempts/${selfAttempt.id}`, { action: "skip-checkin" }),
    { params: Promise.resolve({ id: selfAttempt.id }) },
  );
  assert.equal(badSkip.status, 400);

  const okSkip = await mutateAttempt(
    makeRequest(`/api/attempts/${selfAttempt.id}`, {
      action: "skip-checkin",
      familiarity: "new",
    }),
    { params: Promise.resolve({ id: selfAttempt.id }) },
  );
  assert.equal(okSkip.status, 200);
  const skippedAttempt = (await okSkip.json()).attempt;
  assert.equal(skippedAttempt.phase, "complete");
  assert.ok(skippedAttempt.reflection.checkInSkippedAt);

  // Concurrent single-flight drain grades once (even with 2 concurrent drain calls) & self-pick gives 0 rating/concept change!
  let gradeCalls = 0;
  const [d1, d2] = await Promise.all([
    drainPendingRatingJobs(db, {
      gradeFn: async () => {
        gradeCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return {
          updates: [{ domain: "hashing-prefix", facet: "implementation", weight: 1, difficulty: 920, score: 1 }],
          familiarity: "new",
          primaryDomain: "hashing-prefix",
          statedComplexity: { time: "unsure", space: "unsure" },
          conceptOutcomes: [{ slug: "hash-map-set", domain: "hashing-prefix", outcome: "applied" }],
        };
      },
    }),
    drainPendingRatingJobs(db, {
      gradeFn: async () => {
        gradeCalls += 1;
        return {
          updates: [],
          familiarity: "new",
          primaryDomain: "hashing-prefix",
        };
      },
    }),
  ]);
  assert.equal(gradeCalls, 1);
  assert.deepEqual(d1, d2);
  const afterSelf = await db.ratings.replayState();
  assert.equal(afterSelf.globalMu, 1000); // Self-pick NEVER alters ratings!
  assert.equal(afterSelf.concepts.size, 0); // Self-pick NEVER inflates concepts!
  assert.equal(afterSelf.lastPracticedDomain, "hashing-prefix"); // Light prevDomain cooldown preserved!
  assert.equal(afterSelf.complexityCalibration.time.unsure, 1);
});

test("integration: prescribed launch manual timebox cap (±5m), stale conflict (409), check-in defer, and catalog sync", async () => {
  const db = await database();
  await db.db.exec(
    "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts; DELETE FROM skill_rating_events; DELETE FROM rating_jobs; DELETE FROM practice_launches; DELETE FROM catalog_problems; DELETE FROM memory_uses; DELETE FROM library_meta WHERE key IN ('director_preferences', 'onboarding_state', 'catalog_sync_state');",
  );

  // Catalog sync ingest + error backoff + signatureForced tagging (F13, F18)
  const sync1 = await (
    await postSync(
      makeRequest("/api/catalog-sync", {
        action: "ingest-page",
        skip: 0,
        totalNum: 3,
        questions: [
          {
            questionFrontendId: "217",
            title: "Contains Duplicate",
            titleSlug: "contains-duplicate",
            difficulty: "Easy",
            acRate: 63,
            isPaidOnly: false,
            topicTags: [{ name: "Hash Table", slug: "hash-table" }],
          },
          {
            questionFrontendId: "104",
            title: "Maximum Depth of Binary Tree",
            titleSlug: "maximum-depth-of-binary-tree",
            difficulty: "Easy",
            acRate: 77,
            isPaidOnly: false,
            topicTags: [{ name: "Binary Tree", slug: "binary-tree" }],
          },
        ],
      }),
    )
  ).json();
  assert.equal(sync1.nextSkip, 2);
  assert.equal(sync1.catalogCount, 2);
  const treeRow = (await db.ratings.getCatalogProblems()).find((p) => p.slug === "maximum-depth-of-binary-tree");
  assert.equal(treeRow?.signatureForced, true);

  const errSync = await (
    await postSync(makeRequest("/api/catalog-sync", { action: "record-error", error: "429" }))
  ).json();
  assert.equal(errSync.nextSkip, 2);
  assert.equal(errSync.backoffMs, 1000);
  const checkSync = await (await getSync(makeRequest("/api/catalog-sync"))).json();
  assert.equal(checkSync.nextSkip, 2);

  // Generate a prescribed pick in cpp
  const choice = { model: "fixture", effort: "low" };
  await startPrescription(
    db,
    false,
    {
      choice,
      skipDrain: true,
      run: async (input: any, tools) => {
        const pick = input.shortlist[0];
        await tools.handle("inspect_problem", { slug: pick.slug });
        return {
          value: {
            slug: pick.slug,
            reason: "Calibrate hashing implementation under a clean timed constraint.",
            minutes: 15,
            difficultyModifier: 0,
            kind: "new-challenge",
            evidenceIds: [],
            disguiseVerified: true,
          },
          ...choice,
        };
      },
    },
    "cpp",
  );
  for (let i = 0; i < 50; i++) {
    const st = await prescriptionStatus(db, choice, "cpp");
    if (st.job?.state !== "running") break;
    for (const r of st.job.requests) {
      await answerCatalogRequest(db, st.job.id, r.id, containsDuplicate);
    }
    await new Promise((r) => setImmediate(r));
  }
  const rx = (await prescriptionStatus(db, choice, "cpp")).prescription!;
  assert.equal(rx.slug, "contains-duplicate");

  // Mismatched language or unknown prescriptionId -> 409 Conflict (F15)
  const wrongLang = await createAttempt(
    makeRequest("/api/state", {
      problem: containsDuplicate,
      budgetMs: 15 * 60_000,
      language: "java",
      prescriptionId: rx.id,
    }),
  );
  assert.equal(wrongLang.status, 409);

  // Stale preferences (changed after prescription) within 48h STILL honor saved intent as rated!
  await postRatings(
    makeRequest("/api/ratings", {
      action: "set-preferences",
      preferences: { focusDomains: ["graphs-search"], mutedDomains: [] },
    }),
  );

  // Launch within ±5m (e.g. 20m vs 15m) stays rated; > ±5m (e.g. 30m) would mark rated=false
  const okLaunch = await createAttempt(
    makeRequest("/api/state", {
      problem: containsDuplicate,
      budgetMs: 20 * 60_000,
      language: "cpp",
      prescriptionId: rx.id,
    }),
  );
  assert.equal(okLaunch.status, 200);
  const a1 = (await okLaunch.json()).attempt;
  assert.equal(a1.prescription.rated, true);
  assert.equal((await db.ratings.getLaunch(a1.id))?.language, "cpp");
  assert.equal((await db.ratings.getLaunch(a1.id))?.rated, true);

  // Defer coaching ("Come back later") settles check-in and unblocks next start + lists deferredReflections!
  await mutateAttempt(makeRequest(`/api/attempts/${a1.id}`, { action: "finish" }), {
    params: Promise.resolve({ id: a1.id }),
  });
  await mutateAttempt(
    makeRequest(`/api/attempts/${a1.id}`, {
      action: "reflection-intake",
      mode: "defer",
      answers: {
        id: crypto.randomUUID(),
        familiarity: "new",
        intendedImplementation: "Track seen values in a HashSet while scanning once.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
      },
    }),
    { params: Promise.resolve({ id: a1.id }) },
  );
  const profile = await (await getRatings(makeRequest("/api/ratings"))).json();
  assert.equal(profile.gate.allowed, true);
  assert.equal(profile.deferredReflections.length, 1);

  // Snapshot round-trip preserves launches, jobs, events, preferences & onboarding
  const sandbox = await database("sandbox");
  const snap = parseSnapshot(
    await captureSnapshot(db, sandbox, { settings: null, browser: {}, pagesPreview: null }, "Integration"),
  );
  assert.equal(snap.practice.ratings?.launches.length, 1);
  const projected = projectOperation(snap, snap, {
    action: "restore",
    attemptMode: "whole",
    conflicts: "replace",
    selection: {
      ...selectEverything(snap),
    },
  });
  const restored = await store(a1.id);
  await replaceLibrary(restored, projected.projected.practice);
  assert.equal((await restored.ratings.listLaunches()).length, 1);
  assert.deepEqual((await restored.ratings.getPreferences()).focusDomains, ["graphs-search"]);
});

test("integration: POST /api/state assigns calibration overtime only for eligible rated prescribed launches", async () => {
  const db = await database();
  await db.db.exec(
    "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts; DELETE FROM skill_rating_events; DELETE FROM rating_jobs; DELETE FROM practice_launches; DELETE FROM catalog_problems; DELETE FROM memory_uses; DELETE FROM library_meta WHERE key IN ('director_preferences', 'onboarding_state', 'catalog_sync_state');",
  );

  await postSync(
    makeRequest("/api/catalog-sync", {
      action: "ingest-page",
      skip: 0,
      totalNum: 1,
      questions: [
        {
          questionFrontendId: "217",
          title: "Contains Duplicate",
          titleSlug: "contains-duplicate",
          difficulty: "Easy",
          acRate: 63,
          isPaidOnly: false,
          topicTags: [{ name: "Hash Table", slug: "hash-table" }],
        },
      ],
    }),
  );

  const choice = { model: "fixture", effort: "low" };
  await startPrescription(
    db,
    false,
    {
      choice,
      skipDrain: true,
      run: async (input: any, tools) => {
        const pick = input.shortlist[0];
        await tools.handle("inspect_problem", { slug: pick.slug });
        return {
          value: {
            slug: pick.slug,
            reason: "Calibrate hashing implementation under a clean timed constraint.",
            minutes: 15,
            difficultyModifier: 0,
            kind: "new-challenge",
            evidenceIds: [],
            disguiseVerified: true,
          },
          ...choice,
        };
      },
    },
    "cpp",
  );
  for (let i = 0; i < 50; i++) {
    const st = await prescriptionStatus(db, choice, "cpp");
    if (st.job?.state !== "running") break;
    for (const r of st.job.requests) {
      await answerCatalogRequest(db, st.job.id, r.id, containsDuplicate);
    }
    await new Promise((r) => setImmediate(r));
  }
  const rx = (await prescriptionStatus(db, choice, "cpp")).prescription!;

  const finishAndSkip = async (id: string) => {
    await mutateAttempt(makeRequest(`/api/attempts/${id}`, { action: "finish" }), {
      params: Promise.resolve({ id }),
    });
    await mutateAttempt(
      makeRequest(`/api/attempts/${id}`, { action: "skip-checkin", familiarity: "new" }),
      { params: Promise.resolve({ id }) },
    );
  };

  // A start dialog that promised something else is refused before anything is created.
  const staleRes = await createAttempt(
    makeRequest("/api/state", {
      problem: containsDuplicate,
      budgetMs: 15 * 60_000,
      language: "cpp",
      prescriptionId: rx.id,
      overtimeShown: false,
    }),
  );
  assert.equal(staleRes.status, 409);
  assert.equal((await db.list()).length, 0);

  // First rated prescribed launch gets calibration overtime.
  const firstRes = await createAttempt(
    makeRequest("/api/state", {
      problem: containsDuplicate,
      budgetMs: 15 * 60_000,
      language: "cpp",
      prescriptionId: rx.id,
    }),
  );
  assert.equal(firstRes.status, 200);
  const first = (await firstRes.json()).attempt;
  assert.equal(first.overtimeMs, CALIBRATION_OVERTIME_MS);
  assert.equal(first.deadline, first.createdAt + 15 * 60_000 + CALIBRATION_OVERTIME_MS);
  await finishAndSkip(first.id);

  // Self-picked problem gets no overtime even if client passes overtimeMs.
  const selfRes = await createAttempt(
    makeRequest("/api/state", {
      problem: twoSum,
      budgetMs: 15 * 60_000,
      language: "java",
      overtimeMs: CALIBRATION_OVERTIME_MS,
    }),
  );
  assert.equal(selfRes.status, 200);
  const selfPick = (await selfRes.json()).attempt;
  assert.equal(selfPick.overtimeMs, undefined);
  assert.equal(selfPick.deadline, selfPick.createdAt + 15 * 60_000);
  await finishAndSkip(selfPick.id);

  // Timebox edited by more than 5 minutes becomes unrated and gets no overtime.
  const editedRes = await createAttempt(
    makeRequest("/api/state", {
      problem: containsDuplicate,
      budgetMs: 25 * 60_000,
      language: "cpp",
      prescriptionId: rx.id,
    }),
  );
  assert.equal(editedRes.status, 200);
  const edited = (await editedRes.json()).attempt;
  assert.equal(edited.prescription.rated, false);
  assert.equal(edited.overtimeMs, undefined);
  assert.equal(edited.deadline, edited.createdAt + 25 * 60_000);
  await finishAndSkip(edited.id);

  // Saved maxMinutes equal to the target leaves no room for overtime.
  await postRatings(
    makeRequest("/api/ratings", {
      action: "set-preferences",
      preferences: { focusDomains: [], mutedDomains: [], maxMinutes: 15 },
    }),
  );
  const cappedRes = await createAttempt(
    makeRequest("/api/state", {
      problem: containsDuplicate,
      budgetMs: 15 * 60_000,
      language: "cpp",
      prescriptionId: rx.id,
    }),
  );
  assert.equal(cappedRes.status, 200);
  const capped = (await cappedRes.json()).attempt;
  assert.equal(capped.prescription.rated, true);
  assert.equal(capped.overtimeMs, undefined);
  assert.equal(capped.deadline, capped.createdAt + 15 * 60_000);
  await finishAndSkip(capped.id);
});

test("grading waits for a submission still being judged at check-in, then grades its verdict", async (t) => {
  const db = await database();
  const minute = 60_000;
  const attribution = {
    rubricRow: 2,
    accepted: true,
    primaryDomain: "hashing-prefix",
    secondaryDomain: null,
    usedOptimalAlternative: false,
    statedComplexity: { time: "unsure", space: "unsure" },
    conceptsApplied: [],
    conceptsMissed: [],
  } satisfies AttributionOutput;
  const drain = (now: number) =>
    drainPendingRatingJobs(db, {
      bypassSingleFlight: true,
      now,
      gradeFn: async (_db, attempt, launch) =>
        buildAttemptGradedPayload({
          attempt,
          launch,
          attribution,
          concepts: new Map(),
        }),
    });
  const act = async (id: string, body: unknown) => {
    const res = await mutateAttempt(makeRequest(`/api/attempts/${id}`, body), {
      params: Promise.resolve({ id }),
    });
    assert.equal(res.status, 200, await res.clone().text());
  };
  // Submits one minute into overtime, runs out of time and checks in before the verdict.
  const submitAndCheckIn = async (keepOthers = false) => {
    if (!keepOthers)
      await db.db.exec(
        "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts; DELETE FROM skill_rating_events; DELETE FROM rating_jobs; DELETE FROM practice_launches;",
      );
    const start = Date.now() - 16 * minute;
    const attempt = await db.create(
      containsDuplicate,
      15 * minute,
      false,
      start,
      "java",
      {
        prescriptionId: crypto.randomUUID(),
        intent: {
          slotIndex: 0,
          slotKind: "onboarding",
          targetDomain: "hashing-prefix",
          targetFacet: "implementation",
          targetDifficultyBand: [800, 900],
        },
        prescribedMinutes: 15,
        rated: true,
        overtimeMs: CALIBRATION_OVERTIME_MS,
      },
    );
    const at = Date.now();
    const jobId = crypto.randomUUID();
    await db.append(attempt.id, [{ seq: 1, at, type: "submit", jobId }]);
    const job = {
      id: jobId,
      kind: "submit",
      state: "judging",
      source: attempt.source,
      seq: 1,
      createdAt: at,
    };
    await act(attempt.id, { action: "job", job });
    await act(attempt.id, { action: "finish" });
    await act(attempt.id, { action: "skip-checkin", familiarity: "new" });
    return { id: attempt.id, job };
  };

  const judged = await submitAndCheckIn();
  // Deferring the job asks the host for a second look when the wait ends.
  const delays: Array<number | undefined> = [];
  const jobDispatcher: JobDispatcher = {
    async dispatch(_kind, _payload, _fallback, options) {
      delays.push(options?.delayMs);
      return { dispatched: true };
    },
  };
  await withPlatformContext({ jobDispatcher }, async () => {
    assert.deepEqual((await drain(Date.now())).completedJobIds, []);
  });
  assert.equal(delays.length, 1);
  assert.ok(delays[0]! > 0 && delays[0]! <= SUBMIT_VERDICT_WAIT_MS);
  // If the host cannot queue it, the pass must not look finished.
  const publishing = Promise.withResolvers<void>();
  const published = Promise.withResolvers<{ dispatched: boolean }>();
  const failingDispatcher: JobDispatcher = {
    dispatch: () => {
      publishing.resolve();
      return published.promise;
    },
  };
  await withPlatformContext({ jobDispatcher: failingDispatcher }, async () => {
    let settled = false;
    const pass = drain(Date.now()).finally(() => {
      settled = true;
    });
    await publishing.promise;
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    published.reject(new Error("queue unavailable"));
    assert.equal((await pass).incomplete, true);
  });
  const [waiting] = await db.ratings.listJobs();
  assert.equal(waiting.status, "pending");
  assert.equal(waiting.attempts, 0);
  await act(judged.id, {
    action: "job",
    job: {
      ...judged.job,
      state: "complete",
      summary: { verdict: "Accepted" },
    },
  });
  assert.deepEqual((await drain(Date.now())).completedJobIds, [judged.id]);
  const [graded] = await db.ratings.listEvents();
  assert.equal((graded.payload as AttemptGradedPayload).updates[0].score, 1);

  // With no verdict inside the wait, the attempt is left ungraded instead of counted as a miss.
  const lost = await submitAndCheckIn();
  const expired = Date.now() + SUBMIT_VERDICT_WAIT_MS + 1;
  await withPlatformContext({ jobDispatcher }, async () => {
    assert.deepEqual((await drain(expired)).completedJobIds, [lost.id]);
  });
  assert.equal(delays.length, 1);
  const [ungraded] = await db.ratings.listEvents();
  assert.deepEqual((ungraded.payload as AttemptGradedPayload).updates, []);
  assert.equal((await db.ratings.replayState()).prescribedGradedCount, 0);

  // A pass that cannot get the lock says so, instead of looking finished.
  await withPlatformContext(
    {
      runCoordinator: {
        acquireLock: async () => null,
        registerAbort: () => ({
          signal: new AbortController().signal,
          release: async () => {},
        }),
        requestAbort: async () => true,
        isAbortRequested: async () => false,
      },
    },
    async () => {
      assert.deepEqual(await drain(Date.now()), {
        completedJobIds: [],
        failedJobIds: [],
        incomplete: true,
      });
    },
  );

  // A verdict that arrives while a drain is busy with another attempt still gets graded.
  const accept = (sent: { id: string; job: object }) =>
    act(sent.id, {
      action: "job",
      job: { ...sent.job, state: "complete", summary: { verdict: "Accepted" } },
    });
  const skipped = await submitAndCheckIn();
  const busy = await submitAndCheckIn(true);
  await accept(busy);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const gradeFn: RatingGrader = async (_db, attempt, launch) => {
    if (attempt.id === busy.id) {
      started.resolve();
      await release.promise;
    }
    return buildAttemptGradedPayload({
      attempt,
      launch,
      attribution,
      concepts: new Map(),
    });
  };
  const current = drainPendingRatingJobs(db, { gradeFn });
  await started.promise;
  await accept(skipped);
  const next = drainPendingRatingJobs(db, { gradeFn, afterCurrent: true });
  release.resolve();
  assert.deepEqual((await current).completedJobIds, [busy.id]);
  assert.deepEqual((await next).completedJobIds, [skipped.id]);

  // Time spent grading another attempt counts toward the wait.
  for (const gradingMs of [30_000, SUBMIT_VERDICT_WAIT_MS + 1]) {
    await submitAndCheckIn();
    const slow = await submitAndCheckIn(true);
    await accept(slow);
    delays.length = 0;
    const realNow = Date.now;
    let elapsed = 0;
    const clock = t.mock.method(Date, "now", () => realNow() + elapsed);
    const pass = await withPlatformContext({ jobDispatcher }, () =>
      drainPendingRatingJobs(db, {
        bypassSingleFlight: true,
        gradeFn: async (_db, attempt, launch) => {
          elapsed = gradingMs;
          return buildAttemptGradedPayload({
            attempt,
            launch,
            attribution,
            concepts: new Map(),
          });
        },
      }),
    );
    clock.mock.restore();
    assert.deepEqual(pass.completedJobIds, [slow.id]);
    assert.equal(delays.length, 1);
    if (gradingMs < SUBMIT_VERDICT_WAIT_MS)
      assert.ok(
        delays[0]! > 0 && delays[0]! <= SUBMIT_VERDICT_WAIT_MS - gradingMs,
      );
    // The wait ended during the pass, so the next one starts right away.
    else assert.equal(delays[0], undefined);
  }

  // A host may run the second look inline, so the pass must be over and its lock free.
  await submitAndCheckIn();
  const list = t.mock.method(db.ratings, "listCandidateRatingJobs");
  let locked = false;
  const inline = await withPlatformContext(
    {
      jobDispatcher: {
        async dispatch(_kind, _payload, fallback) {
          list.mock.mockImplementation(async () => []);
          await fallback();
          return { dispatched: false };
        },
      },
      runCoordinator: {
        acquireLock: async () => {
          if (locked) return null;
          locked = true;
          return {
            release: async () => {
              locked = false;
            },
          };
        },
        registerAbort: () => ({
          signal: new AbortController().signal,
          release: async () => {},
        }),
        requestAbort: async () => true,
        isAbortRequested: async () => false,
      },
    },
    () => drainPendingRatingJobs(db),
  );
  assert.deepEqual(inline, { completedJobIds: [], failedJobIds: [] });
  assert.equal(list.mock.callCount(), 2);
});

test("without a job host, one local timer takes the second look at waiting grades", async (t) => {
  const db = await database();
  let passes = 0;
  t.mock.method(db.ratings, "listCandidateRatingJobs", async () => {
    passes += 1;
    return [];
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Background work is off under the test runner, so lift that only while scheduling.
  const testContext = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    void scheduleRatingDrain(db, SUBMIT_VERDICT_WAIT_MS);
    void scheduleRatingDrain(db, SUBMIT_VERDICT_WAIT_MS);
  } finally {
    process.env.NODE_TEST_CONTEXT = testContext;
  }
  t.mock.timers.tick(SUBMIT_VERDICT_WAIT_MS - 1);
  assert.equal(passes, 0);
  t.mock.timers.tick(1);
  for (let i = 0; i < 50 && passes === 0; i++)
    await new Promise((resolve) => setImmediate(resolve));
  assert.equal(passes, 1);
});

test("attributionOutputSchema produces strict OpenAI JSON Schema and accepts null domains", () => {
  const jsonSchema = z.toJSONSchema(attributionOutputSchema);
  const checkStrict = (node: any, loc = "$") => {
    if (!node || typeof node !== "object") return;
    if (node.type === "object") {
      assert.equal(
        node.additionalProperties,
        false,
        `${loc} must set additionalProperties: false`,
      );
      const propKeys = Object.keys(node.properties ?? {});
      const required = new Set(node.required ?? []);
      for (const k of propKeys) {
        assert.ok(
          required.has(k),
          `${loc}.${k} must be in required[] for OpenAI strict mode`,
        );
      }
    }
    for (const v of Object.values(node)) checkStrict(v, loc);
  };
  checkStrict(jsonSchema);

  const parsed = attributionOutputSchema.parse({
    rubricRow: 2,
    accepted: true,
    primaryDomain: null,
    secondaryDomain: null,
    usedOptimalAlternative: false,
    statedComplexity: { time: "accurate", space: "accurate" },
    conceptsApplied: [],
    conceptsMissed: [],
  });
  const payload = buildAttemptGradedPayload({
    attempt: {
      id: "att-1",
      phase: "complete",
      problem: twoSum,
      source: "class Solution {}",
      initialSource: "class Solution {}",
      events: [],
      jobs: [],
      evaluations: [],
      annotations: [],
      lastSeq: 0,
      budgetMs: 15 * 60_000,
      startedAt: 1,
      exposure: "new",
    } as any,
    launch: {
      attemptId: "att-1",
      launchSeq: 1,
      prescribed: true,
      rated: true,
      provisionalDomain: "hashing-prefix",
      startedAt: 1,
    } as any,
    attribution: parsed,
    concepts: new Map(),
  });
  assert.equal(payload.primaryDomain, "hashing-prefix");
  assert.equal(payload.updates[0].domain, "hashing-prefix");
});

test("gradeAttemptWithAgent passes timing/rubric/catalogue context, tolerates injected technicalClaims, and constrains Track B slugs", async () => {
  const prevSettingsFile = process.env.C2C_SETTINGS_FILE;
  process.env.C2C_SETTINGS_FILE = path.join(
    tmpdir(),
    "c2c-skill-ratings-integration-settings.json",
  );
  try {
    const db = await database();
    await db.db.exec(
    "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts; DELETE FROM skill_rating_events; DELETE FROM rating_jobs; DELETE FROM practice_launches; DELETE FROM catalog_problems; DELETE FROM library_meta WHERE key IN ('director_preferences', 'onboarding_state', 'catalog_sync_state');",
  );
  const created = await (
    await createAttempt(
      makeRequest("/api/state", {
        problem: twoSum,
        budgetMs: 15 * 60_000,
        language: "java",
      }),
    )
  ).json();
  const a = await db.get(created.attempt.id);
  a.jobs.push({
    id: "job-1",
    kind: "submit",
    state: "complete",
    source: "class Solution {}",
    seq: 0,
    createdAt: a.createdAt + 300_000,
    summary: { verdict: "Accepted" },
  });
  await db.save(a);
  await db.transition(a.id, "finish", a.createdAt + 310_000);
  await db.transition(a.id, "seal", a.createdAt + 310_000);
  const sealed = await db.get(a.id);
  const launch = (await db.ratings.getLaunch(sealed.id))!;

  const expectedChoice = resolveAgentChoice(
    readAgentSettings(),
    "evaluator",
    baselineAgentModel(),
  );
  const runtime = new AgentRuntime(() => lowSettings("test-model"));
  runtime.connect = async () => {};
  runtime.status = async () => ({
    signedIn: true,
    plan: "test",
    model: expectedChoice.model,
    provider: "test",
  });
  runtime.models = async () => [
    { model: "test-model", name: "Test", efforts: ["low"] },
    {
      model: expectedChoice.model,
      name: expectedChoice.model,
      efforts: [expectedChoice.effort],
    },
  ];

  const turnInputs: any[] = [];
  let threadSeq = 0;
  runtime.rpc = async (method, p: any) => {
    if (method === "thread/start")
      return { thread: { id: `rate-${++threadSeq}` }, model: p.model };
    if (method === "turn/start") {
      const payload = JSON.parse(p.input[0].text);
      turnInputs.push({ threadId: p.threadId, payload, outputSchema: p.outputSchema });
      queueMicrotask(() => {
        const text = JSON.stringify({
          rubricRow: 2,
          accepted: true,
          primaryDomain: "hashing-prefix",
          secondaryDomain: null,
          usedOptimalAlternative: false,
          statedComplexity: { time: "accurate", space: "accurate" },
          conceptsApplied: ["hash-map-set"],
          conceptsMissed: [],
        });
        runtime.receive({
          method: "item/completed",
          params: {
            threadId: p.threadId,
            item: { type: "agentMessage", text },
          },
        });
        runtime.receive({
          method: "turn/completed",
          params: {
            threadId: p.threadId,
            turn: { id: `t-${p.threadId}`, status: "completed" },
          },
        });
      });
      return { turn: { id: `t-${p.threadId}` } };
    }
    return {};
  };

  const graded = await gradeAttemptWithAgent(db, sealed, launch, { runtime });
  assert.equal(turnInputs.length, 1); // dedicated structured call (no research/audit)
  assert.equal(turnInputs[0].outputSchema.properties.technicalClaims, undefined);
  const evalPayload = turnInputs[0].payload;
  assert.equal(evalPayload.timing.budgetMs, 15 * 60_000);
  assert.equal(evalPayload.timing.acceptedInTimebox, true);
  assert.match(evalPayload.rubricDefinitions["2"], /before the time limit/);
  assert.ok(
    evalPayload.allowedConceptSlugs.some((c: any) => c.slug === "hash-map-set"),
  );
  // Regression fixture reproducing saved fd0d38c1 failures (technicalClaims + non-catalogue tags)
  const savedFd0d38c1 = {
    rubricRow: 4,
    accepted: true,
    primaryDomain: "hashing-prefix",
    secondaryDomain: "arrays-strings",
    usedOptimalAlternative: false,
    statedComplexity: { time: "accurate", space: "accurate" },
    conceptsApplied: ["hash-table", "counting"],
    conceptsMissed: [],
    technicalClaims: [
      {
        claim: "Sample claim.",
        basis: "documented",
        sourceIds: ["r1"],
        use: "assessment",
      },
    ],
  };
  assert.throws(() => attributionOutputSchema.parse(savedFd0d38c1));
  const { technicalClaims: _drop, ...withoutClaims } = savedFd0d38c1;
  assert.throws(() => attributionOutputSchema.parse(withoutClaims));
  assert.deepEqual(
    buildAttemptGradedPayload({
      attempt: sealed,
      launch,
      attribution: { ...withoutClaims } as any,
      concepts: new Map(),
    }).conceptOutcomes,
    [],
  );
  assert.deepEqual(graded.conceptOutcomes, [
    { slug: "hash-map-set", domain: "hashing-prefix", outcome: "applied" },
  ]);

  // Drain retries apply configured backoff before completing on retry.
  await db.ratings.enqueueRatingJob(sealed.id, Date.now());
  let calls = 0;
  const startedDrain = Date.now();
  const drainRes = await drainPendingRatingJobs(db, {
    bypassSingleFlight: true,
    retryBackoffMs: 25,
    maxJobAttempts: 3,
    gradeFn: async () => {
      if (++calls === 1) throw new Error("transient grader failure");
      return graded;
    },
  });
  assert.equal(calls, 2);
  assert.ok(Date.now() - startedDrain >= 20);
  assert.deepEqual(drainRes.completedJobIds, [sealed.id]);
  } finally {
    if (prevSettingsFile === undefined) delete process.env.C2C_SETTINGS_FILE;
    else process.env.C2C_SETTINGS_FILE = prevSettingsFile;
  }
});

test("rating eligibility: verified submit, mismatched source, later failed submit, late acceptance, inconsistent wrong-submit count, and deterministic fast-fail", async () => {
  const db = await database();
  await db.db.exec(
    "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts; DELETE FROM skill_rating_events; DELETE FROM rating_jobs; DELETE FROM practice_launches; DELETE FROM catalog_problems; DELETE FROM library_meta WHERE key IN ('director_preferences', 'onboarding_state', 'catalog_sync_state');",
  );
  const created = await (
    await createAttempt(
      makeRequest("/api/state", {
        problem: twoSum,
        budgetMs: 15 * 60_000,
        language: "java",
      }),
    )
  ).json();
  const baseAttempt = await db.get(created.attempt.id);
  const launch: any = {
    attemptId: baseAttempt.id,
    launchSeq: 1,
    prescribed: true,
    rated: true,
    provisionalDomain: "hashing-prefix",
    startedAt: baseAttempt.createdAt,
  };
  const optimisticRow2 = attributionOutputSchema.parse({
    rubricRow: 2,
    accepted: true,
    primaryDomain: "hashing-prefix",
    secondaryDomain: null,
    usedOptimalAlternative: false,
    statedComplexity: { time: "accurate", space: "accurate" },
    conceptsApplied: ["hash-map-set"],
    conceptsMissed: [],
  });

  // 1. Valid verified submission within timebox with <= 2 wrong submits -> row 2 & concept applied
  const validAttempt = structuredClone(baseAttempt);
  validAttempt.jobs = [
    {
      id: "sub-valid",
      kind: "submit",
      state: "complete",
      source: validAttempt.source,
      seq: 0,
      createdAt: validAttempt.createdAt + 120_000,
      summary: { verdict: "Accepted" },
      sourceVerification: { matches: true, questionMatches: true },
    },
  ];
  const validPayload = buildAttemptGradedPayload({
    attempt: validAttempt,
    launch,
    attribution: optimisticRow2,
    concepts: new Map(),
  });
  assert.equal(validPayload.updates[0].score, 1.0);
  assert.deepEqual(validPayload.conceptOutcomes, [
    { slug: "hash-map-set", domain: "hashing-prefix", outcome: "applied" },
  ]);

  // 2. Mismatched source -> zero rating/concept writes even if attribution returned row 2
  const mismatchAttempt = structuredClone(validAttempt);
  mismatchAttempt.jobs[0].sourceVerification = {
    matches: false,
    questionMatches: true,
  };
  const mismatchPayload = buildAttemptGradedPayload({
    attempt: mismatchAttempt,
    launch,
    attribution: optimisticRow2,
    concepts: new Map(),
  });
  assert.deepEqual(mismatchPayload.updates, []);
  assert.deepEqual(mismatchPayload.conceptOutcomes, []);

  // 3. Later failed submit after an earlier Accepted submit -> clamped to row 5 (0.4), no applied concept credit
  const laterFailedAttempt = structuredClone(validAttempt);
  laterFailedAttempt.jobs.push({
    id: "sub-later-fail",
    kind: "submit",
    state: "complete",
    source: laterFailedAttempt.source,
    seq: 0,
    createdAt: laterFailedAttempt.createdAt + 240_000,
    summary: { verdict: "Wrong Answer" },
    sourceVerification: { matches: true, questionMatches: true },
  });
  const laterFailedPayload = buildAttemptGradedPayload({
    attempt: laterFailedAttempt,
    launch,
    attribution: optimisticRow2,
    concepts: new Map(),
  });
  assert.equal(laterFailedPayload.updates[0].score, 0.4);
  assert.deepEqual(laterFailedPayload.conceptOutcomes, []);

  // 4. Late acceptance after budgetMs -> acceptedInTimebox=false, clamped to row 5 (0.4), no applied concept credit
  const lateAttempt = structuredClone(validAttempt);
  lateAttempt.jobs[0].createdAt = lateAttempt.createdAt + 20 * 60_000;
  const latePayload = buildAttemptGradedPayload({
    attempt: lateAttempt,
    launch,
    attribution: optimisticRow2,
    concepts: new Map(),
  });
  assert.equal(latePayload.updates[0].score, 0.4);
  assert.deepEqual(latePayload.conceptOutcomes, []);

  // 5. Inconsistent wrong-submit count (>= 3 wrong submits with row 2 attribution) -> clamped to row 3 (0.8)
  const wrongHeavyAttempt = structuredClone(baseAttempt);
  wrongHeavyAttempt.jobs = [
    {
      id: "w1",
      kind: "submit",
      state: "complete",
      source: wrongHeavyAttempt.source,
      seq: 0,
      createdAt: wrongHeavyAttempt.createdAt + 30_000,
      summary: { verdict: "Wrong Answer" },
    },
    {
      id: "w2",
      kind: "submit",
      state: "complete",
      source: wrongHeavyAttempt.source,
      seq: 0,
      createdAt: wrongHeavyAttempt.createdAt + 60_000,
      summary: { verdict: "Time Limit Exceeded" },
    },
    {
      id: "w3",
      kind: "submit",
      state: "complete",
      source: wrongHeavyAttempt.source,
      seq: 0,
      createdAt: wrongHeavyAttempt.createdAt + 90_000,
      summary: { verdict: "Wrong Answer" },
    },
    {
      id: "sub-ok",
      kind: "submit",
      state: "complete",
      source: wrongHeavyAttempt.source,
      seq: 0,
      createdAt: wrongHeavyAttempt.createdAt + 120_000,
      summary: { verdict: "Accepted" },
      sourceVerification: { matches: true, questionMatches: true },
    },
  ];
  const wrongHeavyPayload = buildAttemptGradedPayload({
    attempt: wrongHeavyAttempt,
    launch,
    attribution: optimisticRow2,
    concepts: new Map(),
  });
  assert.equal(wrongHeavyPayload.updates[0].score, 0.8);

  // 6. Deterministic error in drainPendingRatingJobs fails immediately without retry backoff/attempts
  await db.ratings.enqueueRatingJob(baseAttempt.id, Date.now());
  let detCalls = 0;
  const detStarted = Date.now();
  const detRes = await drainPendingRatingJobs(db, {
    bypassSingleFlight: true,
    retryBackoffMs: 500,
    maxJobAttempts: 3,
    gradeFn: async () => {
      detCalls += 1;
      throw new z.ZodError([
        {
          code: "unrecognized_keys",
          keys: ["technicalClaims"],
          path: [],
          message: 'Unrecognized key: "technicalClaims"',
        } as any,
      ]);
    },
  });
  assert.equal(detCalls, 1);
  assert.ok(Date.now() - detStarted < 250);
  assert.deepEqual(detRes.failedJobIds, [baseAttempt.id]);
});
