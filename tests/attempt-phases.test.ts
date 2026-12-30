import { test } from "node:test";
import assert from "node:assert/strict";
import { demoProblem } from "../lib/demo";
import { attemptPhases } from "../lib/attempt-phases";
import type { Attempt } from "../lib/types";

function makeAttempt(overrides: Partial<Attempt> = {}): Attempt {
  const createdAt = overrides.createdAt ?? 1_000_000;
  const budgetMs = overrides.budgetMs ?? 20 * 60_000;
  return {
    id: "att-1",
    language: "java",
    problem: demoProblem,
    createdAt,
    budgetMs,
    deadline: createdAt + budgetMs,
    phase: "complete",
    initialSource: "",
    source: "",
    version: 1,
    lastSeq: 1,
    pauses: [],
    endedAt: createdAt + 10 * 60_000,
    exposure: "new",
    events: [],
    checkpoints: [],
    jobs: [],
    evaluations: [],
    annotations: [],
    ...overrides,
  };
}

test("attemptPhases excludes pauses from every phase timestamp", () => {
  const t0 = 1_000_000;
  const pauseStart = t0 + 60_000;
  const pauseEnd = pauseStart + 5 * 60_000;
  const attempt = makeAttempt({
    createdAt: t0,
    deadline: t0 + 25 * 60_000,
    endedAt: t0 + 15 * 60_000,
    pauses: [{ start: pauseStart, end: pauseEnd }],
    events: [
      { seq: 1, at: pauseEnd + 30_000, type: "edit" },
      { seq: 2, at: pauseEnd + 2 * 60_000, type: "run" },
      { seq: 3, at: pauseEnd + 4 * 60_000, type: "submit", jobId: "j-ac" },
    ],
    jobs: [
      {
        id: "j-ac",
        kind: "submit",
        state: "complete",
        source: "",
        seq: 3,
        createdAt: pauseEnd + 4 * 60_000,
        summary: { verdict: "Accepted" },
      },
    ],
  });

  assert.deepEqual(attemptPhases(attempt), {
    firstEditMs: 90_000,
    firstCheckMs: 180_000,
    acceptedMs: 300_000,
    activeMs: 10 * 60_000,
  });
});

test("attemptPhases reads acceptedMs from the submit event and not the finish event", () => {
  const t0 = 1_000_000;
  const attempt = makeAttempt({
    createdAt: t0,
    endedAt: t0 + 12 * 60_000,
    events: [
      { seq: 1, at: t0 + 60_000, type: "edit" },
      { seq: 2, at: t0 + 4 * 60_000, type: "submit", jobId: "j-ac" },
      { seq: 3, at: t0 + 10 * 60_000, type: "finish", jobId: "j-ac" },
    ],
    jobs: [
      {
        id: "j-ac",
        kind: "submit",
        state: "complete",
        source: "",
        seq: 2,
        createdAt: t0 + 6 * 60_000,
        summary: { verdict: "Accepted" },
      },
    ],
  });

  assert.deepEqual(attemptPhases(attempt), {
    firstEditMs: 60_000,
    firstCheckMs: 4 * 60_000,
    acceptedMs: 4 * 60_000,
    activeMs: 12 * 60_000,
  });
});

test("attemptPhases handles missing edit events", () => {
  const t0 = 1_000_000;
  const attempt = makeAttempt({
    createdAt: t0,
    endedAt: t0 + 8 * 60_000,
    events: [{ seq: 1, at: t0 + 3 * 60_000, type: "run" }],
    jobs: [
      {
        id: "j-run",
        kind: "run",
        state: "complete",
        source: "",
        seq: 1,
        createdAt: t0 + 3 * 60_000,
        summary: { verdict: "Wrong Answer" },
      },
    ],
  });

  assert.deepEqual(attemptPhases(attempt), {
    firstEditMs: null,
    firstCheckMs: 3 * 60_000,
    acceptedMs: null,
    activeMs: 8 * 60_000,
  });
});

test("attemptPhases handles no run or submit events and falls back to earliest job createdAt", () => {
  const t0 = 1_000_000;
  const noCheckAttempt = makeAttempt({
    createdAt: t0,
    endedAt: t0 + 7 * 60_000,
    events: [{ seq: 1, at: t0 + 2 * 60_000, type: "edit" }],
    jobs: [],
  });
  assert.deepEqual(attemptPhases(noCheckAttempt), {
    firstEditMs: 2 * 60_000,
    firstCheckMs: null,
    acceptedMs: null,
    activeMs: 7 * 60_000,
  });

  const jobOnlyAttempt = makeAttempt({
    createdAt: t0,
    endedAt: t0 + 9 * 60_000,
    events: [{ seq: 1, at: t0 + 60_000, type: "edit" }],
    jobs: [
      {
        id: "j-later",
        kind: "submit",
        state: "complete",
        source: "",
        seq: 3,
        createdAt: t0 + 5 * 60_000,
        summary: { verdict: "Accepted" },
      },
      {
        id: "j-first",
        kind: "run",
        state: "complete",
        source: "",
        seq: 2,
        createdAt: t0 + 3 * 60_000,
        summary: { verdict: "Wrong Answer" },
      },
    ],
  });
  assert.deepEqual(attemptPhases(jobOnlyAttempt), {
    firstEditMs: 60_000,
    firstCheckMs: 3 * 60_000,
    acceptedMs: 5 * 60_000,
    activeMs: 9 * 60_000,
  });
});
