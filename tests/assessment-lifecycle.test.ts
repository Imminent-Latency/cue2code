import { test } from "node:test";
import assert from "node:assert/strict";
import { AttemptStore } from "../lib/store";
import { demoProblem } from "../lib/demo";
import {
  acceptedSubmission,
  attemptCompletionSummary,
  isIncompleteAttempt,
} from "../lib/assessment-completion";
import {
  solvingTime,
  pauseMetadata,
  timedEvidence,
} from "../lib/assessment-time";
import { candidateMoments, clockRemaining } from "../lib/recording";
import {
  recordingDuration,
  timeAtSequence,
  focusTimes,
} from "../lib/reflection";
import type { JudgeJob } from "../lib/types";

const accepted: JudgeJob = {
  id: "submission",
  kind: "submit",
  state: "complete",
  source: "class Solution {}",
  seq: 10,
  createdAt: 1000,
  summary: { verdict: "Accepted" },
  result: { status_code: 10, total_correct: 66, total_testcases: 66 },
};

const start = 1700000000000;

test("only an accepted full submission ends an assessment, not passing example tests", () => {
  assert.equal(acceptedSubmission([]), undefined);
  assert.equal(acceptedSubmission([{ ...accepted, kind: "run" }]), undefined);
  assert.equal(
    acceptedSubmission([{ ...accepted, state: "judging" }]),
    undefined,
  );
  assert.equal(
    acceptedSubmission([{ ...accepted, summary: { verdict: "Wrong Answer" } }]),
    undefined,
  );
  assert.equal(acceptedSubmission([accepted]), accepted);
  assert.equal(
    acceptedSubmission([
      accepted,
      { ...accepted, id: "later-run", kind: "run" },
    ]),
    accepted,
  );
});

test("unknown newer submissions and mismatched source verification cannot cause automatic finish", () => {
  assert.equal(
    acceptedSubmission([
      accepted,
      { ...accepted, id: "later-submit", state: "unknown", summary: undefined },
    ]),
    undefined,
  );
  assert.equal(
    acceptedSubmission([
      {
        ...accepted,
        sourceVerification: { matches: false, questionMatches: true },
      },
    ]),
    undefined,
  );
  assert.equal(
    acceptedSubmission([
      {
        ...accepted,
        sourceVerification: { matches: true, questionMatches: false },
      },
    ]),
    undefined,
  );
});

test("attemptCompletionSummary classifies time-expired, finished-early, failing, pending, and accepted attempts", () => {
  assert.equal(isIncompleteAttempt({ jobs: [accepted] }), false);
  assert.deepEqual(
    attemptCompletionSummary({
      jobs: [accepted],
      events: [{ seq: 11, at: 2000, type: "finish", detail: "submission accepted" }],
      endedAt: 2000,
      deadline: 10_000,
    }),
    {
      complete: true,
      incomplete: false,
      reason: "accepted",
      latestSubmitVerdict: "Accepted",
      hasPendingSubmit: false,
    },
  );

  // Timer expires with only example runs (no submit)
  const timerExpired = attemptCompletionSummary({
    jobs: [{ ...accepted, id: "run-1", kind: "run" }],
    events: [{ seq: 5, at: 10_000, type: "finish", detail: "time budget reached" }],
    endedAt: 10_000,
    deadline: 10_000,
  });
  assert.equal(isIncompleteAttempt({ jobs: [{ ...accepted, id: "run-1", kind: "run" }] }), true);
  assert.deepEqual(timerExpired, {
    complete: false,
    incomplete: true,
    reason: "time-expired",
    latestSubmitVerdict: null,
    hasPendingSubmit: false,
  });

  // Timer expires without explicit finish event when endedAt >= deadline
  assert.equal(
    attemptCompletionSummary({
      jobs: [],
      events: [],
      endedAt: 12_000,
      deadline: 10_000,
    }).reason,
    "time-expired",
  );

  // Learner force-finishes early with failing submission and/or pending submit
  assert.deepEqual(
    attemptCompletionSummary({
      jobs: [
        { ...accepted, id: "wa-1", summary: { verdict: "Wrong Answer" } },
        { ...accepted, id: "sub-2", state: "judging", summary: undefined },
      ],
      events: [{ seq: 6, at: 4000, type: "finish", detail: "finished early" }],
      endedAt: 4000,
      deadline: 10_000,
    }),
    {
      complete: false,
      incomplete: true,
      reason: "finished-early",
      latestSubmitVerdict: null,
      hasPendingSubmit: true,
    },
  );

  assert.deepEqual(
    attemptCompletionSummary({
      jobs: [{ ...accepted, id: "tle-1", summary: { verdict: "Time Limit Exceeded" } }],
      events: [{ seq: 6, at: 4000, type: "finish", detail: "finished early" }],
      endedAt: 4000,
      deadline: 10_000,
    }),
    {
      complete: false,
      incomplete: true,
      reason: "finished-early",
      latestSubmitVerdict: "Time Limit Exceeded",
      hasPendingSubmit: false,
    },
  );
});

test("a forty-minute pause collapses in replay while retaining timestamped pause metadata", async () => {
  const db = await AttemptStore.open(":memory:");
  try {
    const a = await db.create(demoProblem, 300000, true, start);
    await db.append(
      a.id,
      [
        { seq: 1, at: start + 10000, type: "edit", version: 2, edits: [] },
        { seq: 2, at: start + 20000, type: "pause", origin: "manual" },
        { seq: 3, at: start + 30000, type: "focus", detail: "hidden" },
        {
          seq: 4,
          at: start + 2400000,
          type: "focus",
          detail: "window focused",
        },
        {
          seq: 5,
          at: start + 2410000,
          type: "pause-activity",
          detail: "Pointer interaction",
        },
        { seq: 6, at: start + 2420000, type: "resume" },
        { seq: 7, at: start + 2430000, type: "edit", version: 3, edits: [] },
      ],
      start + 2430000,
    );
    const done = await db.transition(a.id, "finish", start + 2440000);
    assert.equal(recordingDuration(done), 40000);
    assert.equal(timeAtSequence(done, 7), 30000);
    assert.deepEqual(
      focusTimes(done, {
        startSeq: 1,
        endSeq: 7,
        mode: "range",
        label: "change",
      }),
      [10000, 30000],
    );
    assert.equal(timeAtSequence(done, 3), timeAtSequence(done, 5));
    assert.deepEqual(candidateMoments(done.events, done), []);
    assert.deepEqual(
      pauseMetadata(done)[0].activity.map((e) => e.seq),
      [3, 4, 5],
    );
    assert.equal(pauseMetadata(done)[0].durationMs, 2400000);
    assert.equal(pauseMetadata(done)[0].activity[1].afterPauseMs, 2380000);
    assert.deepEqual(
      timedEvidence(done).map((e) => e.seq),
      [1, 2, 6, 7],
    );
    assert.equal(done.events[3].at, start + 2400000);
  } finally {
    await db.close();
  }
});

test("legacy pause boundaries and open pauses use the same active clock; genuine active gaps still flag", () => {
  const a = {
    createdAt: start,
    pauses: [
      { start: start + 10000, end: start + 1810000 },
      { start: start + 1820000 },
    ],
  };
  assert.equal(solvingTime(a, start + 4000000), 20000);
  assert.equal(solvingTime(a, start - 1), 0);
  assert.equal(
    solvingTime(
      {
        createdAt: start,
        pauses: [
          { start: start + 10, end: start + 50 },
          { start: start + 30, end: start + 60 },
        ],
      },
      start + 100,
    ),
    50,
  );
  const events = [
    { seq: 1, at: start + 1000, type: "edit" as const, edits: [] },
    { seq: 2, at: start + 1820000, type: "edit" as const, edits: [] },
  ];
  assert.deepEqual(
    candidateMoments(events, { ...a, pauses: a.pauses.slice(0, 1) }),
    [],
  );
  assert.equal(
    candidateMoments(events, { ...a, pauses: [] })[0].label,
    "Work resumed",
  );
});

test("pause events recover after the original deadline, remain idempotent and only explicit resume restarts the clock", async () => {
  const db = await AttemptStore.open(":memory:");
  try {
    const a = await db.create(demoProblem, 60000, true, start);
    const pause = {
      seq: 1,
      at: start + 10000,
      type: "pause" as const,
      origin: "window-blur",
    };
    await db.append(a.id, [pause], start + 2000000);
    await db.append(a.id, [pause], start + 2000000);
    await db.append(
      a.id,
      [
        {
          seq: 2,
          at: start + 2000000,
          type: "focus",
          detail: "window focused",
        },
      ],
      start + 2000000,
    );
    const paused = await db.get(a.id, start + 2000000);
    assert.equal(paused.phase, "paused");
    assert.equal(paused.pauses.length, 1);
    assert.equal(paused.pauses[0].reason, "window-blur");
    assert.equal(clockRemaining(paused, start + 2000000), 50000);
    const resumed = await db.append(
      a.id,
      [{ seq: 3, at: start + 2005000, type: "resume" }],
      start + 2005000,
    );
    assert.equal(resumed.phase, "active");
    assert.equal(clockRemaining(resumed, start + 2010000), 45000);
    assert.equal(
      pauseMetadata(resumed)[0].activity[0].detail,
      "window focused",
    );
  } finally {
    await db.close();
  }
});
