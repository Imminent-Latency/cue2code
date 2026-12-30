import { test } from "node:test";
import assert from "node:assert/strict";
import { CALIBRATION_OVERTIME_MS } from "../lib/assessment-time";
import { AttemptStore } from "../lib/store";
import { withPlatformContext } from "../lib/platform";
import { demoProblem } from "../lib/demo";
import { replay } from "../lib/recording";
import type { EvidenceEvent } from "../lib/types";
const start = 1000000;
test("familiarity defaults to new and remembers only explicit non-test reflections", async () => {
  const db = await AttemptStore.open(":memory:");
  const first = await db.create(demoProblem, 60000, false, start);
  assert.equal(first.exposure, "new");
  assert.equal(first.exposureSource, "default");
  await assert.rejects(
    () => db.setExposure(first.id, "revisit", start + 1),
    /after the assessment/,
  );
  await db.transition(first.id, "finish", start + 2);
  assert.equal((await db.create(demoProblem, 60000, false, start + 3)).exposure, "new");
  const seen = await db.setExposure(first.id, "revisit", start + 4);
  assert.equal(seen.source, first.source);
  assert.deepEqual(seen.events, first.events);
  assert.equal(
    (await db.create(demoProblem, 60000, false, start + 5)).exposure,
    "revisit",
  );
  await db.setExposure(first.id, "solved", start + 6);
  const remembered = await db.create(demoProblem, 60000, false, start + 7);
  assert.equal(remembered.exposure, "solved");
  assert.equal(remembered.exposureSource, "remembered");
  assert.equal(
    (
      await db.create(
        { ...demoProblem, titleSlug: "another-problem" },
        60000,
        false,
        start + 8,
      )
    ).exposure,
    "new",
  );
  const demonstration = await db.create(demoProblem, 60000, true, start + 9);
  assert.equal(demonstration.exposure, "new");
  await db.transition(demonstration.id, "finish", start + 10);
  await db.setExposure(demonstration.id, "new", start + 11);
  assert.equal(
    (await db.create(demoProblem, 60000, false, start + 12)).exposure,
    "solved",
  );
  await db.setExposure(first.id, "new", start + 13);
  await db.setExposure(demonstration.id, "solved", start + 14);
  assert.equal(
    (await db.create(demoProblem, 60000, false, start + 15)).exposure,
    "new",
  );
  assert.equal((await db.get(first.id, start + 16)).exposure, "new");
  assert.equal((await db.get(remembered.id, start + 16)).exposure, "solved");
  await db.close();
});
test("finishing a long explicit pause keeps the real boundary timestamp", async () => {
  const db = await AttemptStore.open(":memory:");
  const a = await db.create(demoProblem, 60000, true, start);
  await db.transition(a.id, "pause", start + 10000);
  await db.append(
    a.id,
    [
      {
        seq: 1,
        at: start + 90000,
        type: "finish",
        detail: "finished while paused",
      },
    ],
    start + 90000,
  );
  const final = await db.transition(a.id, "finish", start + 90000);
  assert.equal(final.endedAt, start + 90000);
  assert.equal(final.events[0].at, final.endedAt);
  assert.equal(final.source, a.initialSource);
  await db.close();
});
test("recording retries are idempotent; conflicts and gaps roll back atomically", async () => {
  const db = await AttemptStore.open(":memory:");
  const a = await db.create(demoProblem, 60000, true, start);
  const e: EvidenceEvent = {
    seq: 1,
    at: start + 1,
    type: "edit",
    version: 2,
    edits: [{ offset: 0, length: 0, text: "// note\n" }],
  };
  await db.append(a.id, [e], start + 2);
  await db.append(a.id, [e], start + 3);
  assert.equal((await db.get(a.id, start + 4)).events.length, 1);
  await assert.rejects(
    () =>
      db.append(
        a.id,
        [
          { ...e, seq: 2, version: 3 },
          { ...e, seq: 4, version: 4 },
        ],
        start + 5,
      ),
    /gap/,
  );
  assert.equal((await db.get(a.id, start + 6)).lastSeq, 1);
  await assert.rejects(
    () => db.append(a.id, [{ ...e, origin: "changed" }], start + 6),
    /Conflicting/,
  );
  await db.close();
});
test("explicit pause excludes editing and extends deadline; focus events do not", async () => {
  const db = await AttemptStore.open(":memory:");
  const a = await db.create(demoProblem, 60000, false, start);
  await db.append(
    a.id,
    [{ seq: 1, at: start + 1000, type: "focus", detail: "hidden" }],
    start + 1000,
  );
  assert.equal((await db.get(a.id, start + 1000)).deadline, start + 60000);
  await db.transition(a.id, "pause", start + 10000);
  assert.equal((await db.get(a.id, start + 100000)).phase, "paused");
  await assert.rejects(
    () =>
      db.append(
        a.id,
        [{ seq: 2, at: start + 11000, type: "edit", version: 2, edits: [] }],
        start + 11000,
      ),
    /pause/,
  );
  const resumed = await db.transition(a.id, "resume", start + 100000);
  assert.equal(resumed.deadline, start + 150000);
  assert.equal((await db.get(a.id, start + 150001)).phase, "review");
  await db.close();
});
test("deadline survives reload; buffered pre-deadline edits recover before sealing", async () => {
  const db = await AttemptStore.open(":memory:");
  const a = await db.create(demoProblem, 60000, false, start);
  assert.equal((await db.get(a.id, start + 70000)).endedAt, start + 60000);
  const e: EvidenceEvent = {
    seq: 1,
    at: start + 59000,
    type: "edit",
    version: 2,
    edits: [{ offset: 0, length: 0, text: "// last valid edit\n" }],
  };
  await db.append(a.id, [e], start + 70001);
  assert.ok(
    (await db.get(a.id, start + 70002)).source.startsWith("// last valid edit"),
  );
  await assert.rejects(
    () =>
      db.append(
        a.id,
        [{ seq: 2, at: start + 60001, type: "edit", version: 3, edits: [] }],
        start + 70002,
      ),
    /interval/,
  );
  await db.transition(a.id, "seal", start + 70003);
  await assert.rejects(
    () =>
      db.append(
        a.id,
        [{ seq: 2, at: start + 59500, type: "edit", version: 3, edits: [] }],
        start + 70004,
      ),
    /sealed/,
  );
  await db.close();
});
test("learning preserves independent work; sufficient completion requires evidence", async () => {
  const db = await AttemptStore.open(":memory:");
  const a = await db.create(demoProblem, 60000, true, start);
  await assert.rejects(
    () => db.transition(a.id, "learn", start + 100),
    /current phase/,
  );
  await db.transition(a.id, "finish", start + 1000);
  await db.transition(a.id, "learn", start + 1100);
  await assert.rejects(
    () => db.transition(a.id, "complete", start + 1200, "sufficient"),
    /not yet enough evidence/,
  );
  const learning = await db.get(a.id, start + 1300);
  learning.followup = {
    answer: "initial response",
    answeredAt: start + 1300,
    feedback: "specific feedback",
    outcome: "partial",
    coachedCode: "other source",
  };
  await db.save(learning);
  const completed = await db.transition(a.id, "complete", start + 1400);
  assert.equal(completed.learningExit?.reason, "manual");
  assert.equal(completed.source, a.initialSource);
  assert.equal(completed.followup?.answer, "initial response");
  assert.equal((await db.history()).length, 0);
  await db.close();
});

test("work segments preserve multi-day pauses and reported continuations without changing the attempt", async () => {
  const db = await AttemptStore.open(":memory:");
  try {
    const initial = await db.create(demoProblem, 60_000, false, start);
    const later = start + 2 * 86_400_000;
    const report = {
      id: crypto.randomUUID(),
      date: "2026-11-10",
      note: "Continued the repair after review.",
    };
    await assert.rejects(
      () => db.recordContinuation(initial.id, report, start + 1),
      /Finish the timed assessment/,
    );
    await db.transition(initial.id, "pause", start + 10_000);
    await db.transition(initial.id, "resume", later);
    const finished = await db.get(initial.id, later + 60_000);
    assert.deepEqual(finished.workSegments, [
      {
        id: "assessment-1",
        kind: "assessment",
        startedAt: start,
        endedAt: start + 10_000,
        endReason: "pause",
      },
      {
        id: "assessment-2",
        kind: "assessment",
        startedAt: later,
        endedAt: later + 50_000,
        endReason: "assessment-ended",
      },
    ]);
    const saved = await db.recordContinuation(initial.id, report, later + 80_000);
    assert.equal(saved.endedAt, finished.endedAt);
    assert.equal(saved.phase, finished.phase);
    assert.equal(saved.source, finished.source);
    assert.deepEqual(saved.events, finished.events);
    assert.deepEqual(
      (await db.recordContinuation(initial.id, report, later + 90_000))
        .workSegments,
      saved.workSegments,
    );
    await assert.rejects(
      () =>
        db.recordContinuation(
          initial.id,
          { ...report, minutes: 20 },
          later + 100_000,
        ),
      /different details/,
    );
    assert.deepEqual(
      (await db.exportLibrary()).attempts[0].workSegments?.at(-1),
      {
        ...report,
        kind: "continuation",
        recordedAt: later + 80_000,
      },
    );

    const paused = await db.create(demoProblem, 60_000, false, start);
    await db.transition(paused.id, "pause", start + 5000);
    assert.deepEqual(
      (await db.transition(paused.id, "finish", later)).workSegments,
      [
        {
          id: "assessment-1",
          kind: "assessment",
          startedAt: start,
          endedAt: start + 5000,
          endReason: "pause",
        },
      ],
    );
  } finally {
    await db.close();
  }
});

test("revisit attempts stay unrated, preserve prior final code as initialSource, and leave parent sealed", async () => {
  const db = await AttemptStore.open(":memory:");
  try {
    const parent = await db.create(demoProblem, 900_000, false, start, "java", {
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
      parent.id,
      [
        {
          seq: 1,
          at: start + 1000,
          type: "edit",
          version: 2,
          edits: [{ offset: 0, length: 0, text: "// edited attempt\n" }],
        },
      ],
      start + 1000,
    );
    const finishedParent = await db.transition(parent.id, "finish", start + 120_000);
    assert.equal(finishedParent.sealed, true);

    const revisit = await db.create(
      finishedParent.problem,
      600_000,
      false,
      start + 130_000,
      "java",
      {
        rated: false,
        initialSourceOverride: finishedParent.source,
        revisitOf: {
          attemptId: finishedParent.id,
          clockSource: "remaining",
          remainingMs: 780_000,
          direction: "Optimize to O(n) single pass",
        },
      },
    );

    assert.equal(revisit.initialSource, finishedParent.source);
    assert.equal(revisit.source, finishedParent.source);
    assert.equal(replay(revisit, 0), finishedParent.source);
    assert.equal(revisit.exposure, "revisit");
    assert.equal(revisit.exposureSource, "remembered");
    assert.equal(revisit.prescription, undefined);
    assert.deepEqual(revisit.revisitOf, {
      attemptId: finishedParent.id,
      clockSource: "remaining",
      remainingMs: 780_000,
      direction: "Optimize to O(n) single pass",
    });

    const launch = await db.ratings.getLaunch(revisit.id);
    assert.ok(launch);
    assert.equal(launch.prescribed, false);
    assert.equal(launch.rated, false);

    // Parent remains sealed and unchanged
    const reloadedParent = await db.get(parent.id);
    assert.equal(reloadedParent.sealed, true);
    assert.equal(reloadedParent.source, finishedParent.source);
  } finally {
    await db.close();
  }
});

test("list() projects revisitOf onto AttemptSummary and create() forwards rootAttemptId to practiceSessionUsage.launch", async () => {
  const launched: Array<{ attemptId: string; rootAttemptId?: string }> = [];
  const db = await AttemptStore.open(":memory:", false, { seedHistory: false });
  try {
    await withPlatformContext(
      {
        capabilities: {
          localLsp: true,
          localRunners: true,
          localCliAgents: true,
          localProfiles: true,
          localSnapshots: true,
          aocWorkspaces: true,
          backgroundWarmups: true,
          questionReviewConcurrency: 1,
        },
        requestAuthorized: () => {},
        practiceSessionUsage: {
          async beginSearch() {},
          async endSearch() {},
          async launch(params) {
            launched.push({
              attemptId: params.attemptId,
              rootAttemptId: params.rootAttemptId,
            });
          },
        },
      },
      async () => {
        const root = await db.create(demoProblem, 60_000, false, start + 100);
        await db.transition(root.id, "finish", start + 200);
        const revisit = await db.create(demoProblem, 60_000, false, start + 300, "java", {
          rated: false,
          revisitOf: {
            attemptId: root.id,
            rootAttemptId: root.id,
            clockSource: "remaining",
            remainingMs: 600_000,
            direction: "Optimize space",
          },
        });

        assert.deepEqual(launched, [
          { attemptId: root.id, rootAttemptId: undefined },
          { attemptId: revisit.id, rootAttemptId: root.id },
        ]);

        const listRows = await db.list();
        const revRow = listRows.find((r) => r.id === revisit.id)!;
        const rootRow = listRows.find((r) => r.id === root.id)!;
        assert.equal(rootRow.revisitOf, undefined);
        assert.deepEqual(revRow.revisitOf, {
          attemptId: root.id,
          rootAttemptId: root.id,
          direction: "Optimize space",
        });
      },
    );
  } finally {
    await db.close();
  }
});

test("calibration overtime keeps attempts active past target, accepts edits and pauses in overtime, and leaves legacy attempts unchanged", async () => {
  const db = await AttemptStore.open(":memory:");
  try {
    const targetMs = 15 * 60_000;
    const overtimeMs = CALIBRATION_OVERTIME_MS;
    const calibration = await db.create(
      demoProblem,
      targetMs,
      false,
      start,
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
        prescribedMinutes: 15,
        rated: true,
        overtimeMs,
      },
    );

    assert.equal(calibration.budgetMs, targetMs);
    assert.equal(calibration.overtimeMs, overtimeMs);
    assert.equal(calibration.deadline, start + targetMs + overtimeMs);
    const launch = await db.ratings.getLaunch(calibration.id);
    assert.equal(launch?.prescribedMinutes, 15);

    const oneMinPastTarget = start + targetMs + 60_000;
    const stillActive = await db.get(calibration.id, oneMinPastTarget);
    assert.equal(stillActive.phase, "active");

    const edited = await db.append(
      calibration.id,
      [
        {
          seq: 1,
          at: oneMinPastTarget,
          type: "edit",
          version: 2,
          edits: [{ offset: 0, length: 0, text: "// overtime edit\n" }],
        },
      ],
      oneMinPastTarget,
    );
    assert.ok(edited.source.startsWith("// overtime edit"));

    const pauseStart = oneMinPastTarget + 60_000;
    const pauseLength = 3 * 60_000;
    await db.transition(calibration.id, "pause", pauseStart);
    const resumed = await db.transition(
      calibration.id,
      "resume",
      pauseStart + pauseLength,
    );
    assert.equal(
      resumed.deadline,
      start + targetMs + overtimeMs + pauseLength,
    );

    const expired = await db.get(calibration.id, resumed.deadline + 1_000);
    assert.equal(expired.phase, "review");
    assert.equal(expired.endedAt, resumed.deadline);

    // Demonstrations and revisits never receive overtimeMs.
    const demo = await db.create(demoProblem, targetMs, true, start, "java", {
      overtimeMs,
    });
    assert.equal(demo.overtimeMs, undefined);
    assert.equal(demo.deadline, start + targetMs);

    const revisit = await db.create(
      demoProblem,
      targetMs,
      false,
      start,
      "java",
      {
        overtimeMs,
        revisitOf: {
          attemptId: calibration.id,
          clockSource: "remaining",
          remainingMs: targetMs,
        },
      },
    );
    assert.equal(revisit.overtimeMs, undefined);
    assert.equal(revisit.deadline, start + targetMs);

    // Legacy attempts without overtimeMs still expire at budgetMs.
    const legacy = await db.create(demoProblem, targetMs, false, start);
    assert.equal(legacy.overtimeMs, undefined);
    assert.equal(legacy.deadline, start + targetMs);
    const expiredLegacy = await db.get(legacy.id, start + targetMs + 1_000);
    assert.equal(expiredLegacy.phase, "review");
    assert.equal(expiredLegacy.endedAt, start + targetMs);

    // list() projects overtimeMs (undefined when absent) and keeps remainingMs until lock.
    const liveNow = Date.now();
    const liveCal = await db.create(
      demoProblem,
      targetMs,
      false,
      liveNow,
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
        overtimeMs,
      },
    );
    const summaries = await db.list();
    const calSummary = summaries.find((s) => s.id === liveCal.id)!;
    const legacySummary = summaries.find((s) => s.id === legacy.id)!;
    assert.equal(calSummary.overtimeMs, overtimeMs);
    assert.ok(
      typeof calSummary.remainingMs === "number" &&
        calSummary.remainingMs > targetMs + overtimeMs - 60_000 &&
        calSummary.remainingMs <= targetMs + overtimeMs,
    );
    assert.equal(legacySummary.overtimeMs, undefined);
  } finally {
    await db.close();
  }
});
