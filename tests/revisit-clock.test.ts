import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_REVISIT_BUDGET_MS,
  MIN_REVISIT_BUDGET_MS,
  computeRedoPlan,
  computeRevisitPlan,
} from "../lib/revisit-clock";
import { replay } from "../lib/recording";
import { store } from "../lib/store";
import { demoProblem } from "../lib/demo";
import { POST as attemptAction } from "../app/api/attempts/[id]/route";
import { skipReflectionCheckIn } from "../lib/reflection-service";

process.env.C2C_DATABASE = ":memory:";

const postAttempt = (id: string, body: unknown) =>
  attemptAction(
    new Request(`http://127.0.0.1:4318/api/attempts/${id}`, {
      method: "POST",
      headers: {
        host: "127.0.0.1:4318",
        origin: "http://127.0.0.1:4318",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

test("computeRevisitPlan preserves remaining active clock when >= 5m left and grants bonus clock otherwise", () => {
  const t0 = 1_700_000_000_000;

  // 1. 5.2m used out of 15m -> 9.8m remaining -> ceil to 10m left
  const plentyLeft = computeRevisitPlan({
    budgetMs: 15 * 60_000,
    createdAt: t0,
    endedAt: t0 + Math.round(5.2 * 60_000),
    deadline: t0 + 15 * 60_000,
    pauses: [],
    phase: "review",
    evaluations: [],
  });
  assert.equal(plentyLeft.clockSource, "remaining");
  assert.equal(plentyLeft.minutes, 10);
  assert.equal(plentyLeft.budgetMs, 10 * 60_000);
  assert.equal(plentyLeft.label, "Revisit in editor (10 min left)");

  // 2. Paused time excluded: 20m wall pause during 15m budget with only 4m active work -> 11m remaining
  const withPause = computeRevisitPlan({
    budgetMs: 15 * 60_000,
    createdAt: t0,
    endedAt: t0 + 24 * 60_000,
    deadline: t0 + 35 * 60_000,
    pauses: [{ start: t0 + 2 * 60_000, end: t0 + 22 * 60_000 }],
    phase: "review",
    evaluations: [],
  });
  assert.equal(withPause.clockSource, "remaining");
  assert.equal(withPause.minutes, 11);
  assert.equal(withPause.remainingMs, 11 * 60_000);
  assert.equal(withPause.label, "Revisit in editor (11 min left)");

  // 3. Under 5m remaining (36s left) -> 10m bonus clock
  const lowRemaining = computeRevisitPlan({
    budgetMs: 15 * 60_000,
    createdAt: t0,
    endedAt: t0 + 15 * 60_000 - 36_000,
    deadline: t0 + 15 * 60_000,
    pauses: [],
    phase: "review",
    evaluations: [],
  });
  assert.equal(lowRemaining.clockSource, "extended");
  assert.equal(lowRemaining.remainingMs, 36_000);
  assert.equal(lowRemaining.minutes, 10);
  assert.equal(lowRemaining.budgetMs, 10 * 60_000);
  assert.equal(lowRemaining.label, "Revisit in editor (+10 min)");

  // 4. Timed out (0m left) -> 10m bonus clock
  const timedOut = computeRevisitPlan({
    budgetMs: 20 * 60_000,
    createdAt: t0,
    endedAt: t0 + 20 * 60_000,
    deadline: t0 + 20 * 60_000,
    pauses: [],
    phase: "review",
    evaluations: [],
  });
  assert.equal(timedOut.clockSource, "extended");
  assert.equal(timedOut.remainingMs, 0);
  assert.equal(timedOut.minutes, 10);
  assert.equal(timedOut.label, "Revisit in editor (+10 min)");

  // 5. Short custom budget caps bonus to original budget while keeping >= 5m floor
  const shortSixMin = computeRevisitPlan({
    budgetMs: 6 * 60_000,
    createdAt: t0,
    endedAt: t0 + 6 * 60_000,
    deadline: t0 + 6 * 60_000,
    pauses: [],
    phase: "review",
    evaluations: [],
  });
  assert.equal(shortSixMin.clockSource, "extended");
  assert.equal(shortSixMin.minutes, 6);
  assert.equal(shortSixMin.label, "Revisit in editor (+6 min)");

  const shortThreeMin = computeRevisitPlan({
    budgetMs: 3 * 60_000,
    createdAt: t0,
    endedAt: t0 + 3 * 60_000,
    deadline: t0 + 3 * 60_000,
    pauses: [],
    phase: "review",
    evaluations: [],
  });
  assert.equal(shortThreeMin.clockSource, "extended");
  assert.equal(shortThreeMin.minutes, 5);
  assert.equal(shortThreeMin.label, "Revisit in editor (+5 min)");

  // 6. Extracts revisit direction from optimization.approachId first, else open revisit
  const withOptTarget = computeRevisitPlan({
    budgetMs: 15 * 60_000,
    createdAt: t0,
    endedAt: t0 + 15 * 60_000,
    deadline: t0 + 15 * 60_000,
    pauses: [],
    phase: "review",
    evaluations: [
      {
        summary: "ok",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "", title: "", prompt: "" },
        version: "v1",
        createdAt: t0,
        evidenceThrough: 0,
        development: {
          approaches: [
            {
              id: "opt-1",
              label: "Single-pass frequency map in O(n)",
              origin: "coach-introduced",
              observation: "Single pass frequency counting.",
              focus: null,
              assistanceIds: [],
              learnerEvidence: [],
              intent: {
                status: "unknown",
                statement: "Count pairs in one scan.",
                evidence: [],
              },
            },
          ],
          baselineApproachId: null,
          activeApproachId: null,
          baselineCorrection: [],
          optimization: {
            status: "offered",
            approachId: "opt-1",
          },
          revisits: [
            {
              id: "r1",
              approachId: null,
              skill: "Fallback revisit",
              reason: "Practice later",
              kind: "optimization",
              status: "open",
              evidence: [],
              learnerEvidence: [],
            },
          ],
        },
      },
    ],
  });
  assert.equal(withOptTarget.direction, "Single-pass frequency map in O(n)");

  const withOpenRevisit = computeRevisitPlan({
    budgetMs: 15 * 60_000,
    createdAt: t0,
    endedAt: t0 + 15 * 60_000,
    deadline: t0 + 15 * 60_000,
    pauses: [],
    phase: "review",
    evaluations: [
      {
        summary: "ok",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "", title: "", prompt: "" },
        version: "v1",
        createdAt: t0,
        evidenceThrough: 0,
        development: {
          approaches: [],
          baselineApproachId: null,
          activeApproachId: null,
          baselineCorrection: [],
          optimization: {
            status: "not-discussed",
            approachId: null,
          },
          revisits: [
            {
              id: "r1",
              approachId: null,
              skill: "Resolved item",
              reason: "Done",
              kind: "correctness",
              status: "resolved",
              evidence: [],
              learnerEvidence: [],
            },
            {
              id: "r2",
              approachId: null,
              skill: "Handle empty intervals cleanly",
              reason: "Edge case",
              kind: "implementation",
              status: "open",
              evidence: [],
              learnerEvidence: [],
            },
          ],
        },
      },
    ],
  });
  assert.equal(withOpenRevisit.direction, "Handle empty intervals cleanly");
});

test("POST /api/attempts/[id] start-revisit closes parent cleanly and seeds unrated revisit attempt", async () => {
  const db = await store();
  const baseNow = 1_700_000_000_000;
  const parent = await db.create(
    demoProblem,
    15 * 60_000,
    false,
    baseNow,
    "java",
    {
      prescriptionId: crypto.randomUUID(),
      intent: {
        slotIndex: 0,
        slotKind: "growth",
        targetDomain: "hashing-prefix",
        targetFacet: "implementation",
        targetDifficultyBand: [800, 900],
      },
      rated: true,
    },
  );
  await db.append(
    parent.id,
    [
      {
        seq: 1,
        at: baseNow + 60_000,
        type: "edit",
        version: 2,
        edits: [{ offset: 0, length: 0, text: "// baseline solve\n" }],
      },
    ],
    baseNow + 60_000,
  );
  await db.transition(parent.id, "finish", baseNow + 4 * 60_000);
  await skipReflectionCheckIn(db, parent.id, "new", baseNow + 4 * 60_000 + 100);

  const res = await postAttempt(parent.id, { action: "start-revisit" });
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  assert.equal(body.parentAttempt.phase, "complete");
  assert.equal(body.parentAttempt.sealed, true);

  const revisit = body.attempt;
  assert.notEqual(revisit.id, parent.id);
  assert.equal(revisit.phase, "active");
  assert.equal(revisit.exposure, "revisit");
  assert.equal(revisit.prescription, undefined);
  assert.ok(revisit.initialSource.startsWith("// baseline solve"));
  assert.equal(replay(revisit, 0), revisit.initialSource);
  assert.equal(revisit.revisitOf?.attemptId, parent.id);
  assert.equal(revisit.revisitOf?.clockSource, "remaining");

  const launch = await db.ratings.getLaunch(revisit.id);
  assert.ok(launch);
  assert.equal(launch.prescribed, false);
  assert.equal(launch.rated, false);

  // Clean up revisit and test startFrom: "starter" branch
  await db.transition(revisit.id, "finish", Date.now());
  await skipReflectionCheckIn(db, revisit.id, "revisit", Date.now() + 10);
  await db.transition(revisit.id, "complete", Date.now() + 20);

  const resStarter = await postAttempt(parent.id, {
    action: "start-revisit",
    startFrom: "starter",
  });
  assert.equal(resStarter.status, 200);
  const bodyStarter = (await resStarter.json()) as any;
  assert.equal(bodyStarter.attempt.initialSource, parent.initialSource);
  assert.equal(bodyStarter.attempt.revisitOf?.attemptId, parent.id);
  assert.equal(bodyStarter.attempt.revisitOf?.startFrom, "starter");
  assert.equal(bodyStarter.attempt.revisitOf?.clockSource, "full");
  assert.equal(bodyStarter.attempt.revisitOf?.direction, undefined);
  assert.equal(bodyStarter.attempt.revisitOf?.priorComplexity, undefined);
  assert.equal(bodyStarter.attempt.overtimeMs, undefined);
});

test("computeRedoPlan keeps root target and clamps to revisit budget bounds", () => {
  assert.deepEqual(computeRedoPlan({ budgetMs: 25 * 60_000 }), {
    budgetMs: 25 * 60_000,
    minutes: 25,
  });
  assert.deepEqual(computeRedoPlan({ budgetMs: 30_000 }), {
    budgetMs: MIN_REVISIT_BUDGET_MS,
    minutes: Math.round(MIN_REVISIT_BUDGET_MS / 60_000),
  });
  assert.deepEqual(computeRedoPlan({ budgetMs: 120 * 60_000 }), {
    budgetMs: MAX_REVISIT_BUDGET_MS,
    minutes: Math.round(MAX_REVISIT_BUDGET_MS / 60_000),
  });
});

test("POST /api/attempts/[id] start-revisit starter redo resets to root starter and full target while last preserves code and clock", async () => {
  const db = await store();
  // The previous test leaves a revisit running, which would block a new launch.
  await db.db.exec(
    "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM rating_jobs; DELETE FROM practice_launches; DELETE FROM attempts;",
  );
  const t0 = 1_700_000_500_000;
  const rootBudgetMs = 20 * 60_000;
  const root = await db.create(demoProblem, rootBudgetMs, false, t0, "java", {
    prescriptionId: crypto.randomUUID(),
    intent: {
      slotIndex: 0,
      slotKind: "growth",
      targetDomain: "hashing-prefix",
      targetFacet: "implementation",
      targetDifficultyBand: [800, 900],
    },
    rated: true,
  });
  await db.append(
    root.id,
    [
      {
        seq: 1,
        at: t0 + 60_000,
        type: "edit",
        version: 2,
        edits: [{ offset: 0, length: 0, text: "// root attempt code\n" }],
      },
    ],
    t0 + 60_000,
  );
  // At the deadline the attempt expires unsealed; the client then seals it.
  await db.transition(root.id, "seal", t0 + rootBudgetMs);
  const finishedRoot = await db.get(root.id);
  finishedRoot.reflection = {
    messages: [],
    intake: {
      id: crypto.randomUUID(),
      familiarity: "new",
      timeComplexity: "O(n^2)",
      spaceComplexity: "O(1)",
      submittedAt: t0 + rootBudgetMs + 100,
    },
  };
  finishedRoot.evaluations = [
    {
      summary: "ok",
      strengths: [],
      gaps: [],
      moments: [],
      exercise: { skill: "", title: "", prompt: "" },
      version: "v1",
      createdAt: t0 + rootBudgetMs + 100,
      evidenceThrough: 1,
      development: {
        approaches: [],
        baselineApproachId: null,
        activeApproachId: null,
        baselineCorrection: [],
        optimization: { status: "not-discussed", approachId: null },
        revisits: [
          {
            id: "rev-dir-1",
            approachId: null,
            skill: "Use a hash map for O(n)",
            reason: "Avoid nested loop",
            kind: "optimization",
            status: "open",
            evidence: [],
            learnerEvidence: [],
          },
        ],
      },
    },
  ];
  await db.save(finishedRoot);
  await db.transition(root.id, "complete", t0 + rootBudgetMs + 200);

  // First revisit with startFrom: "last" preserves edited code, bonus clock, direction, and complexity.
  const lastRes = await postAttempt(root.id, {
    action: "start-revisit",
    startFrom: "last",
  });
  assert.equal(lastRes.status, 200);
  const lastBody = (await lastRes.json()) as any;
  const lastRevisit = lastBody.attempt;
  assert.ok(lastRevisit.initialSource.startsWith("// root attempt code\n"));
  assert.equal(lastRevisit.budgetMs, 10 * 60_000);
  assert.equal(lastRevisit.revisitOf?.startFrom, "last");
  assert.equal(lastRevisit.revisitOf?.clockSource, "extended");
  assert.equal(lastRevisit.revisitOf?.remainingMs, 0);
  assert.equal(lastRevisit.revisitOf?.direction, "Use a hash map for O(n)");
  assert.deepEqual(lastRevisit.revisitOf?.priorComplexity, {
    timeComplexity: "O(n^2)",
    spaceComplexity: "O(1)",
  });
  assert.equal(lastRevisit.overtimeMs, undefined);

  // Edit the revisit and close it so a redo starts from a revisit with edited code.
  const editedAt = lastRevisit.createdAt + 30_000;
  await db.append(
    lastRevisit.id,
    [
      {
        seq: 1,
        at: editedAt,
        type: "edit",
        version: 2,
        edits: [{ offset: 0, length: 0, text: "// revisit edit\n" }],
      },
    ],
    editedAt,
  );
  await db.transition(lastRevisit.id, "finish", editedAt + 60_000);
  await skipReflectionCheckIn(db, lastRevisit.id, "revisit", editedAt + 60_010);
  await db.transition(lastRevisit.id, "complete", editedAt + 60_020);

  const redoRes = await postAttempt(lastRevisit.id, {
    action: "start-revisit",
    startFrom: "starter",
  });
  assert.equal(redoRes.status, 200);
  const redoBody = (await redoRes.json()) as any;
  const redo = redoBody.attempt;

  assert.equal(redo.initialSource, root.initialSource);
  assert.equal(replay(redo, 0), root.initialSource);
  assert.ok(!redo.initialSource.includes("root attempt code"));
  assert.ok(!redo.initialSource.includes("revisit edit"));
  assert.equal(redo.budgetMs, rootBudgetMs);
  assert.equal(redo.revisitOf?.attemptId, lastRevisit.id);
  assert.equal(redo.revisitOf?.rootAttemptId, root.id);
  assert.equal(redo.revisitOf?.startFrom, "starter");
  assert.equal(redo.revisitOf?.clockSource, "full");
  assert.equal(redo.revisitOf?.remainingMs, rootBudgetMs);
  assert.equal(redo.revisitOf?.direction, undefined);
  assert.equal("direction" in redo.revisitOf, false);
  assert.equal(redo.revisitOf?.priorComplexity, undefined);
  assert.equal("priorComplexity" in redo.revisitOf, false);
  assert.equal(redo.overtimeMs, undefined);

  const redoLaunch = await db.ratings.getLaunch(redo.id);
  assert.ok(redoLaunch);
  assert.equal(redoLaunch.prescribed, false);
  assert.equal(redoLaunch.rated, false);

  // Without the first attempt there is no starter code, so the redo is refused before closing the parent.
  await db.transition(redo.id, "finish", redo.createdAt + 60_000);
  await skipReflectionCheckIn(db, redo.id, "revisit", redo.createdAt + 60_010);
  const orphan = await db.get(redo.id);
  orphan.revisitOf = {
    ...orphan.revisitOf!,
    rootAttemptId: crypto.randomUUID(),
  };
  await db.save(orphan);
  const phaseBefore = (await db.get(redo.id)).phase;

  const missingRootRes = await postAttempt(redo.id, {
    action: "start-revisit",
    startFrom: "starter",
  });
  assert.equal(missingRootRes.status, 400);
  assert.match(
    ((await missingRootRes.json()) as { error: string }).error,
    /starter code is unavailable/,
  );
  assert.equal((await db.get(redo.id)).phase, phaseBefore);

  // Older revisits have no rootAttemptId. The chain redo -> last revisit -> root must still be followed.
  const legacyRevisit = await db.get(lastRevisit.id);
  delete legacyRevisit.revisitOf!.rootAttemptId;
  await db.save(legacyRevisit);
  delete orphan.revisitOf!.rootAttemptId;
  await db.save(orphan);
  const legacyRes = await postAttempt(redo.id, {
    action: "start-revisit",
    startFrom: "starter",
  });
  assert.equal(legacyRes.status, 200);
  const legacyRedo = ((await legacyRes.json()) as { attempt: typeof root })
    .attempt;
  assert.equal(legacyRedo.initialSource, root.initialSource);
  assert.equal(legacyRedo.budgetMs, rootBudgetMs);
  assert.equal(legacyRedo.revisitOf?.rootAttemptId, root.id);
});
