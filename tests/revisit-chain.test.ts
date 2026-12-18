import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRevisitHistoryForAgent,
  groupAttemptChains,
  loadRevisitAncestors,
  resolveAttemptChainRootId,
} from "../lib/revisit-chain";
import { reflectionFixture } from "../tools/reflection-fixture";
import type { Attempt, AttemptSummary } from "../lib/types";

function makeSummary(
  id: string,
  createdAt: number,
  extra: Partial<AttemptSummary> = {},
): AttemptSummary {
  return {
    id,
    title: "Two Sum",
    slug: "two-sum",
    difficulty: "Easy",
    language: "java",
    createdAt,
    budgetMs: 900_000,
    phase: "complete",
    exposure: "new",
    verdict: "Accepted",
    events: 10,
    ...extra,
  };
}

test("loadRevisitAncestors walks chain in chronological order, stops on cycles, and tolerates missing ancestors", async () => {
  const r1: Attempt = {
    ...reflectionFixture(),
    id: "round-1",
    createdAt: 1000,
    revisitOf: undefined,
  };
  const r2: Attempt = {
    ...reflectionFixture(),
    id: "round-2",
    createdAt: 2000,
    revisitOf: {
      attemptId: "round-1",
      rootAttemptId: "round-1",
      clockSource: "remaining",
      remainingMs: 600_000,
    },
  };
  const r3: Attempt = {
    ...reflectionFixture(),
    id: "round-3",
    createdAt: 3000,
    revisitOf: {
      attemptId: "round-2",
      rootAttemptId: "round-1",
      clockSource: "extended",
      remainingMs: 600_000,
    },
  };

  const map = new Map<string, Attempt>([
    [r1.id, r1],
    [r2.id, r2],
    [r3.id, r3],
  ]);
  const reader = {
    async get(id: string) {
      const hit = map.get(id);
      if (!hit) throw new Error(`missing ${id}`);
      return hit;
    },
  };

  const ancestors = await loadRevisitAncestors(reader, r3);
  assert.deepEqual(
    ancestors.map((a) => a.id),
    ["round-1", "round-2"],
  );

  // Cycle protection: r1 -> r2 -> r1
  const cyc1: Attempt = {
    ...r1,
    revisitOf: {
      attemptId: "round-2",
      clockSource: "remaining",
      remainingMs: 600_000,
    },
  };
  map.set("round-1", cyc1);
  const cycAncestors = await loadRevisitAncestors(reader, r3);
  assert.deepEqual(
    cycAncestors.map((a) => a.id),
    ["round-1", "round-2"],
  );

  // Missing ancestor stops cleanly without throwing
  map.delete("round-1");
  const partialAncestors = await loadRevisitAncestors(reader, r3);
  assert.deepEqual(
    partialAncestors.map((a) => a.id),
    ["round-2"],
  );
});

test("buildRevisitHistoryForAgent summarizes prior rounds without leaking problem statement fields and caps excerpts", () => {
  const base = reflectionFixture();
  const round1: Attempt = {
    ...base,
    id: "r1",
    createdAt: 1000,
    endedAt: 120_000,
    problem: {
      ...base.problem,
      content: "LEAKED_PROBLEM_HTML_DO_NOT_INCLUDE",
    },
    source: "class Solution { int[] twoSum() { return new int[0]; } }",
    jobs: [
      {
        id: "j1",
        kind: "submit",
        state: "complete",
        source: "class Solution {}",
        seq: 1,
        createdAt: 100_000,
        summary: { verdict: "Wrong Answer" },
      },
    ],
    reflection: {
      intake: {
        id: "i1",
        familiarity: "new",
        timeComplexity: "O(n^2)",
        spaceComplexity: "O(1)",
        submittedAt: 121_000,
      },
      messages: [
        {
          id: "u1",
          role: "user",
          text: "I used nested loops.",
          createdAt: 122_000,
        },
        {
          id: "a1",
          role: "assistant",
          text: "A".repeat(2500),
          createdAt: 123_000,
        },
      ],
    },
  };
  const round2: Attempt = {
    ...base,
    id: "r2",
    createdAt: 200_000,
    revisitOf: {
      attemptId: "r1",
      rootAttemptId: "r1",
      clockSource: "remaining",
      remainingMs: 600_000,
      direction: "Optimize with a hash map",
    },
  };

  assert.equal(buildRevisitHistoryForAgent([], round2), undefined);

  const ctx = buildRevisitHistoryForAgent([round1], round2);
  assert.ok(ctx);
  assert.equal(ctx.roundNumber, 2);
  assert.equal(ctx.rootAttemptId, "r1");
  assert.equal(ctx.revisitGoal, "Optimize with a hash map");
  assert.equal(ctx.priorRounds.length, 1);
  assert.equal(ctx.priorRounds[0]!.roundNumber, 1);
  assert.equal(ctx.priorRounds[0]!.completion.latestSubmitVerdict, "Wrong Answer");
  assert.equal(ctx.priorRounds[0]!.intake?.timeComplexity, "O(n^2)");
  assert.equal(ctx.priorRounds[0]!.coachingMessages.length, 2);
  assert.ok(ctx.priorRounds[0]!.coachingMessages[1]!.text.length <= 2000);
  const serialized = JSON.stringify(ctx);
  assert.doesNotMatch(serialized, /LEAKED_PROBLEM_HTML_DO_NOT_INCLUDE/);
});

test("resolveAttemptChainRootId and groupAttemptChains group both rootAttemptId and legacy attemptId chains", () => {
  const attempts: AttemptSummary[] = [
    // New-style chain using rootAttemptId
    makeSummary("root-new", 1000, { verdict: "Wrong Answer" }),
    makeSummary("rev-new-2", 2000, {
      exposure: "revisit",
      verdict: "Accepted",
      revisitOf: {
        attemptId: "root-new",
        rootAttemptId: "root-new",
        direction: "Fix edge case",
      },
    }),
    makeSummary("rev-new-3", 3000, {
      exposure: "revisit",
      verdict: "Not submitted",
      phase: "review",
      continuationDates: ["2026-12-19"],
      revisitOf: {
        attemptId: "rev-new-2",
        rootAttemptId: "root-new",
        direction: "Explore O(1) space",
      },
    }),
    // Legacy chain with attemptId only (no rootAttemptId)
    makeSummary("root-leg", 4000, { verdict: "Time Limit Exceeded" }),
    makeSummary("rev-leg-2", 5000, {
      exposure: "revisit",
      verdict: "Accepted",
      revisitOf: { attemptId: "root-leg" },
    }),
    makeSummary("rev-leg-3", 6000, {
      exposure: "revisit",
      verdict: "Accepted",
      revisitOf: { attemptId: "rev-leg-2" },
    }),
  ];

  const byId = new Map(attempts.map((a) => [a.id, a]));
  assert.equal(resolveAttemptChainRootId(attempts[2]!, byId), "root-new");
  assert.equal(resolveAttemptChainRootId(attempts[5]!, byId), "root-leg");

  const groups = groupAttemptChains(attempts);
  assert.equal(groups.length, 2);
  // Ordered by latest activity descending
  assert.equal(groups[0]!.rootId, "root-leg");
  assert.equal(groups[0]!.roundCount, 3);
  assert.equal(groups[0]!.latest.id, "rev-leg-3");
  assert.equal(groups[0]!.acceptedInChain, true);

  assert.equal(groups[1]!.rootId, "root-new");
  assert.equal(groups[1]!.roundCount, 3);
  assert.equal(groups[1]!.latest.id, "rev-new-3");
  assert.equal(groups[1]!.acceptedInChain, true);
  assert.equal(groups[1]!.displayVerdict, "Accepted");
  assert.deepEqual(groups[1]!.continuationDates, ["2026-12-19"]);
});
