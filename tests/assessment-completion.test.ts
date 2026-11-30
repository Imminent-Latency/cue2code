import { test } from "node:test";
import assert from "node:assert/strict";
import {
  acceptedSubmission,
  attemptCompletionSummary,
  isIncompleteAttempt,
} from "../lib/assessment-completion";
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
