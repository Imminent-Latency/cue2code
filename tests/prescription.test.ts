import { test } from "node:test";
import assert from "node:assert/strict";
import { AttemptStore } from "../lib/store";
import { prescriptionSchema } from "../lib/prescription-types";
import { problemSchema } from "../lib/validation";
import {
  startPrescription,
  prescriptionStatus,
  answerCatalogRequest,
  savedPrescription,
  prescriptionPolicyFor,
  selectInitialEvidence,
  detectPrescriptionReasonLeaks,
} from "../lib/prescription";
import type { SkillEvidence } from "../lib/learner-memory-types";
import {
  captureSnapshot,
  parseSnapshot,
  replaceLibrary,
} from "../lib/snapshots";
import { demoProblem } from "../lib/demo";
import { recommend } from "../lib/recommendation";
import { AgentRuntime } from "../lib/agents";
import { lowSettings } from "../lib/agent-settings";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { advanceGeneration } from "../lib/data-environment";
import { getPracticeSearchId, withPlatformContext, type PracticeSessionUsage } from "../lib/platform";
const choice = { model: "fixture-planner", effort: "low" };

const problem = {
  ...demoProblem,
  title: "Contains Duplicate",
  titleSlug: "contains-duplicate",
  difficulty: "Easy",
  isPaidOnly: false,
  acRate: 63,
  topicTags: [{ name: "Hash Table", slug: "hash-table" }],
  questionId: "217",
  questionFrontendId: "217",
  locked: false,
};

const altProblem = {
  ...demoProblem,
  title: "Ransom Note",
  titleSlug: "ransom-note",
  difficulty: "Easy",
  isPaidOnly: false,
  acRate: 64,
  topicTags: [{ name: "Hash Table", slug: "hash-table" }],
  questionId: "383",
  questionFrontendId: "383",
  locked: false,
};

type Run = NonNullable<
  NonNullable<Parameters<typeof startPrescription>[2]>["run"]
>;
const validRun: Run = async (input: any, tools, selectedChoice) => {
  assert.deepEqual(selectedChoice, choice);
  assert.ok(Array.isArray(input.shortlist) && input.shortlist.length > 0);
  const pick = input.shortlist[0];
  await tools.handle("inspect_problem", { slug: pick.slug });
  return {
    value: {
      slug: pick.slug,
      reason:
        "Practice implementation fluency with a clean, grounded baseline challenge.",
      kind: "new-challenge",
      minutes: 15,
      difficultyModifier: 0,
      disguiseVerified: true,
      evidenceIds: input.evidence.slice(0, 1).map((e: any) => e.id),
    },
    ...choice,
  };
};
async function drive(
  db: AttemptStore,
  response: (op: string, args: any) => unknown = (_op, args) =>
    args?.slug === "ransom-note"
      ? altProblem
      : {
          ...problem,
          titleSlug: args?.slug ?? problem.titleSlug,
          title: args?.slug ?? problem.title,
        },
) {
  for (let tick = 0; tick < 100; tick++) {
    const state = await prescriptionStatus(db, choice);
    if (state.job?.state !== "running") return state;
    for (const request of state.job.requests)
      await answerCatalogRequest(
        db,
        state.job.id,
        request.id,
        response(request.op, request.args),
      );
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("Fixture did not finish");
}

test("agent chooses from deterministic shortlist without search_problems, verifies access, and survives snapshot restore", async () => {
  const db = await AttemptStore.open(":memory:");
  const sandbox = await AttemptStore.open(":memory:", true);
  let calls = 0;
  await startPrescription(db, false, {
    choice,
    skipDrain: true,
    run: async (input: any, tools, selectedChoice) => {
      calls++;
      assert.equal(
        tools.definitions.some((d) => d.name === "search_problems"),
        false,
        "Planner must not expose search_problems",
      );
      assert.deepEqual(
        tools.definitions.map((d) => d.name),
        ["find_skill_evidence", "inspect_problem", "request_more_candidates"],
      );
      return validRun(input, tools, selectedChoice);
    },
  });
  const status = await drive(db);
  assert.equal(status.job?.state, "complete", status.job?.error ?? "");
  assert.ok(["contains-duplicate", "ransom-note"].includes(status.prescription?.slug ?? ""));
  assert.equal(status.prescription?.minutes, 15);
  assert.ok(status.prescription?.intent);
  assert.ok(status.prescription?.evidence[0].url);
  assert.equal((await db.memory.uses())[0].attemptId, undefined);
  assert.equal((await db.history()).length, 0);
  await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
  assert.equal(calls, 1);
  const snap = parseSnapshot(
    await captureSnapshot(
      db,
      sandbox,
      { settings: null, browser: {}, pagesPreview: null },
      "Fixture",
    ),
  );
  const restored = await AttemptStore.open(":memory:");
  await replaceLibrary(restored, snap.practice);
  assert.deepEqual(await savedPrescription(restored, choice), status.prescription);
  await db.close();
  await sandbox.close();
  await restored.close();
});

test("search lifecycle links rerolls and their saved assessment while leaving demo attempts unlinked", async () => {
  const db = await AttemptStore.open(":memory:");
  const started: Parameters<PracticeSessionUsage["beginSearch"]>[0][] = [];
  const ended: Parameters<PracticeSessionUsage["endSearch"]>[0][] = [];
  const launched: Parameters<PracticeSessionUsage["launch"]>[0][] = [];
  const scopedSearches: (string | undefined)[] = [];
  const run: Run = async (...args) => {
    scopedSearches.push(getPracticeSearchId());
    return validRun(...args);
  };
  try {
    await withPlatformContext({
      practiceSessionUsage: {
        async beginSearch(search) { started.push(search); },
        async endSearch(search) { ended.push(search); },
        async launch(launch) {
          assert.equal((await db.get(launch.attemptId)).id, launch.attemptId);
          launched.push(launch);
        },
      },
    }, async () => {
      const generate = async (another: boolean, planner = run) => {
        await startPrescription(db, another, { choice, skipDrain: true, run: planner });
        const status = await drive(db);
        await new Promise<void>((resolve) => setImmediate(resolve));
        return status;
      };
      const first = await generate(false);
      const retry = await generate(true, async () => { throw new Error("Model unavailable"); });
      const second = await generate(true);
      assert.equal(first.job?.state, "complete");
      assert.equal(retry.job?.state, "failed");
      assert.equal(second.job?.state, "complete");
      const firstId = first.prescription!.id;
      const secondId = second.prescription!.id;
      assert.deepEqual(scopedSearches, [firstId, secondId]);
      assert.deepEqual(started, [
        { searchId: firstId, previousSearchId: undefined },
        { searchId: retry.job!.id, previousSearchId: firstId },
        { searchId: secondId, previousSearchId: firstId },
      ]);
      assert.deepEqual(ended, [
        { searchId: firstId, outcome: "ready" },
        { searchId: retry.job!.id, outcome: "failed" },
        { searchId: secondId, outcome: "ready" },
      ]);
      await db.create(demoProblem, 900_000, true);
      const attempt = await db.create(
        problem, 900_000, false, undefined, "java",
        { prescriptionId: secondId, intent: second.prescription!.intent },
      );
      assert.deepEqual(launched, [{ attemptId: attempt.id, searchId: secondId }]);
      assert.equal(getPracticeSearchId(), undefined);
    });
  } finally {
    await db.close();
  }
});

test("cold start allows empty evidenceIds when intent is attached without inventing evidence", async () => {
  const db = await AttemptStore.open(":memory:");
  await db.db.exec(
    "DELETE FROM skill_evidence; DELETE FROM skill_evidence_search; DELETE FROM historical_evidence; DELETE FROM coaching_memories;",
  );
  assert.equal(recommend([]), null);
  await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
  const status = await drive(db);
  assert.equal(status.job?.state, "complete", status.job?.error ?? "");
  assert.deepEqual(status.prescription?.evidence, []);
  await db.close();
});

test("F19: unverified choices, invented evidence and inaccessible problems never become prescriptions", async () => {
  for (const kind of [
    "unverified",
    "invented",
    "locked",
    "no-java",
    "identity",
  ]) {
    const db = await AttemptStore.open(":memory:");
    const run: Run = async (input, tools, selectedChoice) => {
      if (kind === "unverified")
        return {
          value: {
            slug: "contains-duplicate",
            reason: "A manageable next challenge without actual verification.",
            kind: "new-challenge",
            minutes: 15,
            difficultyModifier: 0,
            disguiseVerified: true,
            evidenceIds: [],
          },
          ...choice,
        };
      const r = await validRun(input, tools, selectedChoice);
      if (kind === "invented")
        (r.value as any).evidenceIds = ["invented-record"];
      return r;
    };
    await startPrescription(db, false, { choice, skipDrain: true, run });
    const result = await drive(db, () => ({
      ...problem,
      locked: kind === "locked",
      javaStarter: kind === "no-java" ? null : problem.javaStarter,
      titleSlug: kind === "identity" ? "other-problem" : problem.titleSlug,
    }));
    assert.equal(result.job?.state, "failed", kind);
    assert.equal(result.prescription, undefined);
    assert.equal((await db.memory.uses()).length, 0);
    await db.close();
  }
});

test("only active preferences and nonexcluded corrected evidence reach the planner; planning preference invalidates cache", async () => {
  const db = await AttemptStore.open(":memory:");
  const suggested = (await db.memory.list())[0];
  suggested.status = "proposed";
  await db.db.run(
    "UPDATE coaching_memories SET data=? WHERE id=?",
    [JSON.stringify(suggested), suggested.id],
  );
  const [excluded, corrected] = await db.memory.search();
  await db.memory.correctEvidence(
    excluded.id,
    0,
    "Exclude this erroneous interpretation",
    true,
  );
  await db.memory.correctEvidence(
    corrected.id,
    0,
    "This was explained independently",
  );
  const run: Run = async (input: any, tools, selectedChoice) => {
    const activeChecks = await Promise.all(
      input.activePreferences.map(async (p: any) => (await db.memory.get(p.id))?.status === "active"),
    );
    assert.ok(activeChecks.every(Boolean));
    assert.ok(!input.activePreferences.some((p: any) => p.id === suggested.id));
    assert.ok(!input.evidence.some((e: any) => e.id === excluded.id));
    const { records } = (await tools.handle("find_skill_evidence", {
      query: "",
      skillId: null,
    })) as any;
    assert.ok(!records.some((e: any) => e.id === excluded.id));
    assert.equal(
      records.find((e: any) => e.id === corrected.id).correction.text,
      "This was explained independently",
    );
    return validRun(input, tools, selectedChoice);
  };
  await startPrescription(db, false, { choice, skipDrain: true, run });
  const checked = await drive(db);
  assert.equal(checked.job?.state, "complete", checked.job?.error ?? "");
  // Non-planning evidence edits do NOT churn contextKey, whereas planning preferences DO invalidate
  assert.ok(await savedPrescription(db, choice));
  await db.memory.add({ text: "Prefer concise graph drills", scope: "planning" });
  assert.equal(await savedPrescription(db, choice), undefined);
  await db.close();
});

test("another choice excludes prior suggestion, supports batch-2 fallback, and preserves evidence", async () => {
  const db = await AttemptStore.open(":memory:");
  const before = await db.memory.search();
  await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
  const first = await drive(db);
  const firstSlug = first.prescription!.slug;
  assert.ok(["contains-duplicate", "ransom-note"].includes(firstSlug));

  await startPrescription(db, true, {
    choice,
    skipDrain: true,
    run: async (input: any, tools, selectedChoice) => {
      assert.deepEqual(input.skippedSlugs, [firstSlug]);
      assert.ok(input.shortlist.every((c: any) => c.slug !== firstSlug));
      await assert.rejects(
        tools.handle("inspect_problem", { slug: firstSlug }),
        /shortlist/,
      );
      return validRun(input, tools, selectedChoice);
    },
  });
  const second = await drive(db);
  assert.equal(second.job?.state, "complete", second.job?.error ?? "");
  assert.notEqual(second.prescription?.slug, firstSlug);
  assert.deepEqual(await db.memory.search(), before);
  await db.close();
});

test("history changes during generation cannot save stale advice; active/unsettled attempts gate prescriptions", async () => {
  const db = await AttemptStore.open(":memory:");
  await startPrescription(db, false, {
    choice,
    skipDrain: true,
    run: async (...args) => {
      const result = await validRun(...args);
      await db.memory.add({ text: "Prefer brief reasons", scope: "planning" });
      return result;
    },
  });
  const status = await drive(db);
  assert.equal(status.job?.state, "failed");
  assert.match(status.job!.error!, /changed/);
  const a = await db.create({ ...problem, titleSlug: "ransom-note" }, 60000, false);
  assert.equal(recommend(await db.history())?.basedOn, a.id);
  await assert.rejects(
    () => startPrescription(db, false, { choice, skipDrain: true, run: validRun }),
    /current learning session/,
  );
  await db.close();
});

test("planner runtime exposes only scoped prescription tools, honors Low, and cleans up", async () => {
  const runtime = new AgentRuntime(() => lowSettings("fixture-planner"));
  runtime.connect = async () => {};
  runtime.status = async () => ({
    signedIn: true,
    plan: "test",
    model: "fixture-planner",
    provider: "test",
  });
  runtime.models = async () => [
    { model: "fixture-planner", name: "Fixture", efforts: ["low"] },
  ];
  const calls: any[] = [];
  runtime.rpc = async (method, params: any) => {
    calls.push({ method, params });
    if (method === "thread/start")
      return { thread: { id: "prescription-thread" }, model: params.model };
    if (method === "turn/start") {
      queueMicrotask(() => {
        runtime.receive({
          method: "item/completed",
          params: {
            threadId: "prescription-thread",
            item: { type: "agentMessage", text: "{}" },
          },
        });
        runtime.receive({
          method: "turn/completed",
          params: {
            threadId: "prescription-thread",
            turn: { status: "completed" },
          },
        });
      });
      return { turn: { id: "turn" } };
    }
    return {};
  };
  await runtime.run("planner", "Select", {}, {}, undefined, choice, {
    tools: {
      definitions: [
        {
          type: "function",
          name: "inspect_problem",
          description: "Inspect",
          inputSchema: {},
        },
      ],
      handle: async () => ({}),
    },
  });
  assert.deepEqual(
    calls
      .find((c) => c.method === "thread/start")
      .params.dynamicTools.map((t: any) => t.name),
    ["inspect_problem"],
  );
  assert.equal(
    calls.find((c) => c.method === "turn/start").params.effort,
    "low",
  );
  assert.equal(runtime.toolContexts.size, 0);
  assert.equal(calls.filter((c) => c.method === "thread/start").length, 1);
});

test("a library reset cancels pending catalog work without saving stale prescriptions", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-prescription-"));
  const prior = process.env.C2C_DATABASE;
  process.env.C2C_DATABASE = path.join(dir, "practice.sqlite");
  const db = await AttemptStore.open(":memory:");
  try {
    await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
    let pendingStatus = await prescriptionStatus(db, choice);
    for (let i = 0; i < 20 && !pendingStatus.job?.requests.length; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      pendingStatus = await prescriptionStatus(db, choice);
    }
    assert.equal(pendingStatus.job?.requests.length, 1);
    advanceGeneration();
    assert.equal((await prescriptionStatus(db, choice)).job?.state, "failed");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await db.memory.uses()).length, 0);
    await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
    const state = await drive(db);
    assert.equal(state.job?.state, "complete", state.job?.error ?? "");
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
    if (prior === undefined) delete process.env.C2C_DATABASE;
    else process.env.C2C_DATABASE = prior;
  }
});

test("catalog failures are retryable and a successful retry leaves attempts untouched", async () => {
  const db = await AttemptStore.open(":memory:");
  await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
  let state = await prescriptionStatus(db, choice);
  for (let i = 0; i < 20 && !state.job?.requests.length; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    state = await prescriptionStatus(db, choice);
  }
  await answerCatalogRequest(
    db,
    state.job!.id,
    state.job!.requests[0].id,
    undefined,
    "Browser bridge unavailable",
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal((await prescriptionStatus(db, choice)).job?.state, "failed");
  assert.equal((await db.memory.uses()).length, 0);
  await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
  assert.equal((await drive(db)).job?.state, "complete");
  assert.equal((await db.history()).length, 0);
  await db.close();
});

test("explicit revisit targets reach the planner after reflection completion and excluded targets do not", async () => {
  const { developmentFixture } = await import("../tools/reflection-fixture");
  for (const excluded of [false, true]) {
    const db = await AttemptStore.open(":memory:");
    const a = await db.create(demoProblem, 60000, false);
    await db.transition(a.id, "finish");
    const saved = await db.get(a.id);
    saved.phase = "complete";
    saved.learningExit = { reason: "manual", at: Date.now() };
    const development = developmentFixture();
    development.approaches[0].focus = {
      startSeq: 0,
      endSeq: 0,
      mode: "snapshot",
      label: "Final draft",
      pauseSeq: 0,
    };
    development.revisits = [
      {
        id: "reimplement",
        approachId: "solution",
        skill: "Independent implementation",
        reason:
          "The discussed repair needs independent implementation in a later attempt.",
        kind: "implementation",
        status: "open",
        evidence: [0],
        learnerEvidence: [],
      },
    ];
    saved.evaluations = [
      {
        development,
        summary: "Reflection finished; later practice remains.",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "Recall", title: "Recall", prompt: "Recall" },
        version: "test",
        createdAt: Date.now(),
        evidenceThrough: saved.lastSeq,
      },
    ];
    await db.save(saved);
    const target = (await db.memory.search({ attemptId: a.id })).find(
      (e) => e.outcome === "revisit",
    )!;
    if (excluded)
      await db.memory.correctEvidence(
        target.id,
        0,
        "Do not use this target.",
        true,
      );
    await db.memory.indexImported(
      Array.from({ length: 205 }, (_, i) => ({
        id: `newer-${i}`,
        skill: `Recent topic ${i}`,
        observation: "A newer unrelated observation.",
        date: new Date(Date.now() + 10000 + i).toISOString(),
      })),
    );
    assert.equal(
      (await db.memory.search({ limit: 200 })).some((e) => e.id === target.id),
      false,
    );

    let inspected = false;
    await startPrescription(db, false, {
      choice,
      skipDrain: true,
      run: async (input: any, ...rest) => {
        inspected = true;
        assert.equal(
          input.outstandingRevisits.some((e: any) => e.id === target.id),
          !excluded,
        );
        assert.equal(
          input.evidence.some((e: any) => e.id === target.id),
          !excluded,
        );
        return validRun(input, ...rest);
      },
    });
    const status = await drive(db);
    assert.equal(status.job?.state, "complete", status.job?.error ?? "");
    assert.equal(inspected, true);
    await db.close();
  }
});

test("inspect_problem attaches supportAnalysis and persists planner supportCode onto prescription", async () => {
  const db = await AttemptStore.open(":memory:");
  const customStarter = `class Solution {
    public CustomGridCell nextCell(CustomGridCell cell) {
        return cell;
    }
}`;
  const customProblem = {
    ...problem,
    title: "Custom Grid Problem",
    titleSlug: "contains-duplicate",
    javaStarter: customStarter,
  };
  let inspectedToolOut: any;
  await startPrescription(db, false, {
    choice,
    skipDrain: true,
    run: async (input: any, tools, selectedChoice) => {
      const pick = input.shortlist[0];
      inspectedToolOut = await tools.handle("inspect_problem", { slug: pick.slug });
      return {
        value: {
          slug: pick.slug,
          reason:
            "Practice structural reasoning with custom grid helper definitions preserved cleanly.",
          kind: "new-challenge",
          minutes: 15,
          difficultyModifier: 0,
          disguiseVerified: true,
          supportCode: "class CustomGridCell { int r; int c; }",
          evidenceIds: [],
        },
        ...selectedChoice,
      };
    },
  });
  const state = await drive(db, (_op, args) => ({
    ...customProblem,
    titleSlug: args?.slug ?? customProblem.titleSlug,
  }));
  assert.equal(state.job?.state, "complete", state.job?.error ?? "");
  assert.deepEqual(inspectedToolOut.supportAnalysis.unresolvedTypes, [
    "CustomGridCell",
  ]);
  assert.match(
    state.prescription?.supportCode?.java ?? "",
    /class CustomGridCell/,
  );
  await db.close();
});

test("savedPrescription invalidates after launching/completing the prescribed attempt without falling back to skipped rows", async () => {
  const db = await AttemptStore.open(":memory:");
  await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
  const first = await drive(db);
  assert.equal(first.job?.state, "complete", first.job?.error ?? "");

  await startPrescription(db, true, { choice, skipDrain: true, run: validRun });
  const second = await drive(db);
  assert.equal(second.job?.state, "complete", second.job?.error ?? "");
  const p = second.prescription!;
  assert.equal((await savedPrescription(db, choice))?.id, p.id);

  const launchProblem =
    p.slug === altProblem.titleSlug
      ? altProblem
      : { ...problem, titleSlug: p.slug, title: p.title };
  const attempt = await db.create(
    launchProblem,
    (p.minutes ?? 15) * 60_000,
    false,
    p.createdAt + 1000,
    "java",
    {
      prescriptionId: p.id,
      intent: p.intent,
      difficultyScore: p.difficultyScore,
      difficultyModifier: p.difficultyModifier,
      standardMinutes: p.standardMinutes,
      prescribedMinutes: p.minutes,
      rated: true,
    },
  );
  await db.transition(attempt.id, "finish");
  const finished = await db.get(attempt.id);
  finished.phase = "complete";
  await db.save(finished);

  assert.equal(await savedPrescription(db, choice), undefined);
  await db.close();
});

test("savedPrescription invalidates after a newer non-prescribed practice attempt but ignores demonstration attempts", async () => {
  const db = await AttemptStore.open(":memory:");
  await startPrescription(db, false, { choice, skipDrain: true, run: validRun });
  const status = await drive(db);
  assert.equal(status.job?.state, "complete", status.job?.error ?? "");
  const p = status.prescription!;
  assert.equal((await savedPrescription(db, choice))?.id, p.id);

  await db.create(
    demoProblem,
    15 * 60_000,
    true,
    p.createdAt + 1000,
    "java",
  );
  assert.equal((await savedPrescription(db, choice))?.id, p.id);

  await db.create(
    { ...problem, titleSlug: "two-sum", title: "Two Sum" },
    15 * 60_000,
    false,
    p.createdAt + 2000,
    "java",
  );
  assert.equal(await savedPrescription(db, choice), undefined);
  await db.close();
});

test("prescriptionPolicyFor enforces strict spoiler-free and jargon-free reasons", () => {
  for (const lang of ["java", "cpp"] as const) {
    const policy = prescriptionPolicyFor(lang);
    assert.doesNotMatch(policy, /Assign Cookies/);
    assert.doesNotMatch(policy, /Building on your earlier/);
    assert.match(policy, /evidenceIds: \[\]/);
    assert.match(policy, /targetDomainAttempts === 0/);
    assert.match(policy, /NEVER reveal or hint at the algorithm/);
    assert.match(policy, /NEVER mention internal system jargon/);
    assert.match(
      policy,
      /Never list specific input shapes or edge-case values/i,
    );
    assert.match(policy, /avoid stiff filler phrases like "no new machinery"/i);
  }
});

test("detectPrescriptionReasonLeaks and generatePrescription sanitize spoiled breadth rationales", async () => {
  const spoiledReason =
    "Building on your earlier **Assign Cookies** session, this is a first look at the Sorting & Intervals domain with a clean implementation focus: sort, then walk the sorted order and count how each boundary contributes to the answer. The statement is crisp, the Java starter compiles as-is, and the scale (n up to 5·10⁴) invites an O(n log n) sort-and-count approach consistent with the Pacing Director's breadth slot at your current band. It is self-contained greedy/counting reasoning similar to what you handled recently, without relying on heavier structures like the alternate queued-reconstruction candidate would.";

  const intent = {
    slotIndex: 1,
    slotKind: "breadth" as const,
    targetDomain: "sorting-intervals" as const,
    targetFacet: "implementation" as const,
    targetDifficultyBand: [1005, 1060] as [number, number],
  };

  const leaks = detectPrescriptionReasonLeaks(spoiledReason, intent);
  assert.ok(leaks.includes("domain-leak"), leaks.join(","));
  assert.ok(leaks.includes("complexity-spoiler"), leaks.join(","));
  assert.ok(leaks.includes("algorithm-spoiler"), leaks.join(","));
  assert.ok(leaks.includes("internal-meta-leak"), leaks.join(","));

  const db = await AttemptStore.open(":memory:");
  await startPrescription(db, false, {
    choice,
    skipDrain: true,
    override: { slotOverride: "breadth", domainOverride: "sorting-intervals" },
    run: async (input: any, tools, selectedChoice) => {
      const pick = input.shortlist[0];
      await tools.handle("inspect_problem", { slug: pick.slug });
      return {
        value: {
          slug: pick.slug,
          reason: spoiledReason,
          kind: "new-challenge",
          minutes: 20,
          difficultyModifier: 0,
          disguiseVerified: true,
          evidenceIds: input.evidence.slice(0, 2).map((e: any) => e.id),
        },
        ...selectedChoice,
      };
    },
  });
  const status = await drive(db);
  assert.equal(status.job?.state, "complete", status.job?.error ?? "");
  assert.doesNotMatch(
    status.prescription!.reason,
    /Sorting & Intervals|sort,|O\(n log n\)|Pacing Director|breadth slot|queued-reconstruction/i,
  );
  assert.deepEqual(status.prescription!.evidence, []);
  await db.close();
});

test("selectInitialEvidence preserves distinct approach decisions up to cap and keeps revisits", () => {
  const mk = (
    id: string,
    skillId: string,
    skill: string,
    approachId?: string,
    outcome = "confirmed",
  ): SkillEvidence => ({
    id,
    skillId,
    skill,
    kind: "assessment",
    observation: `Obs ${id}`,
    outcome,
    support: "test",
    at: 1000,
    current: true,
    source: {
      attemptId: "att-1",
      label: "Assign Cookies",
      ...(approachId ? { approachId } : {}),
    },
  });

  const revisits = [mk("rev-1", "topic.shared", "Counting edge case", undefined, "revisit")];
  const recent = [
    mk("imp-1", "topic.impl", "Implementation decisions", "cookie-heap-sort"),
    mk("imp-2", "topic.impl", "Implementation decisions", "two-max-heaps"),
    mk("imp-3", "topic.impl", "Implementation decisions", "sort-and-walk"),
    mk("imp-4", "topic.impl", "Implementation decisions", "bucket-match"),
    mk("imp-5", "topic.impl", "Implementation decisions", "fifth-approach"),
    mk("str-1", "topic.shared", "Counting edge case", undefined, "strength"),
    mk("str-2", "topic.shared", "Counting edge case", undefined, "strength"),
  ];

  const selected = selectInitialEvidence(recent, revisits);
  assert.ok(selected.has("rev-1"));
  assert.ok(selected.has("imp-1"));
  assert.ok(selected.has("imp-2"));
  assert.ok(selected.has("imp-3"));
  assert.ok(selected.has("imp-4"));
  assert.equal(selected.has("imp-5"), false, "Implementation decisions capped at 4");
  assert.ok(selected.has("str-1"), "Revisit should not block recent observation");
  assert.equal(selected.has("str-2"), false, "Non-impl skills deduplicate 1 per skillId");
});

test("generatePrescription passes directorContext to planner run input", async () => {
  const db = await AttemptStore.open(":memory:");
  let capturedDirectorContext: any;
  await startPrescription(db, false, {
    choice,
    skipDrain: true,
    run: async (input: any, tools, selectedChoice) => {
      capturedDirectorContext = input.directorContext;
      return validRun(input, tools, selectedChoice);
    },
  });
  const status = await drive(db);
  assert.equal(status.job?.state, "complete", status.job?.error ?? "");
  assert.ok(capturedDirectorContext);
  assert.equal(typeof capturedDirectorContext.targetDomainLabel, "string");
  assert.equal(capturedDirectorContext.targetDomainAttempts, 0);
  assert.equal(capturedDirectorContext.targetDomainLastDay, null);
  assert.equal(capturedDirectorContext.prescribedCount, 0);
  assert.equal(typeof capturedDirectorContext.globalRating, "number");
  assert.match(capturedDirectorContext.slotRationale, /untried domain/i);
  await db.close();
});

test("problemSchema and prescriptionSchema accept supportCode for all seven languages", () => {
  const allLangSupportCode = {
    java: "class Helper {}",
    cpp: "struct Helper {};",
    python: "class Helper: pass",
    javascript: "class Helper {}",
    typescript: "export class Helper {}",
    rust: "pub struct Helper;",
    csharp: "public class Helper {}",
  };
  const parsedProblem = problemSchema.parse({
    ...problem,
    supportCode: allLangSupportCode,
  });
  assert.equal(parsedProblem.supportCode?.csharp, "public class Helper {}");

  const parsedPrescription = prescriptionSchema.parse({
    id: "00000000-0000-4000-8000-000000000001",
    language: "csharp",
    title: "Custom drill",
    slug: "custom-drill",
    difficulty: "Easy",
    reason: "Practice custom drill.",
    minutes: 15,
    kind: "new-challenge",
    evidence: [],
    model: "fixture-planner",
    effort: "low",
    createdAt: Date.now(),
    contextKey: "ctx-1",
    skippedSlugs: [],
    supportCode: allLangSupportCode,
  });
  assert.equal(parsedPrescription.supportCode?.csharp, "public class Helper {}");
  assert.equal(parsedPrescription.supportCode?.rust, "pub struct Helper;");
});

test("startPrescription emits startedAt and spoiler-free live job steps", async () => {
  const db = await AttemptStore.open(":memory:");
  let inspectedSlug = "";
  let targetDomain = "";
  await startPrescription(db, false, {
    choice,
    skipDrain: true,
    run: async (input: any, tools, selectedChoice) => {
      const pick = input.shortlist[0];
      inspectedSlug = pick.slug;
      targetDomain = input.intent.targetDomain;
      await tools.handle("inspect_problem", { slug: pick.slug });
      return {
        value: {
          slug: pick.slug,
          reason:
            "A clean focused Java challenge calibrated to your current pace for practicing steady implementation and edge-case reasoning.",
          kind: "new-challenge",
          minutes: 20,
          difficultyModifier: 0,
          disguiseVerified: true,
          evidenceIds: [],
        },
        ...selectedChoice,
      };
    },
  });
  const status = await drive(db);
  assert.equal(status.job?.state, "complete", status.job?.error ?? "");
  assert.equal(typeof status.job?.startedAt, "number");
  assert.ok(Array.isArray(status.job?.steps) && status.job!.steps!.length >= 4);
  const kinds = new Set(status.job!.steps!.map((s) => s.kind));
  assert.ok(kinds.has("stage"), "expected stage steps");
  assert.ok(kinds.has("thinking"), "expected thinking step");
  assert.ok(kinds.has("tool"), "expected tool step for inspect_problem");
  assert.ok(
    status.job!.steps!.every((s) => s.state === "complete" && typeof s.endedAt === "number"),
    "all completed job steps should record endedAt",
  );
  const inspectStep = status.job!.steps!.find(
    (s) => s.kind === "tool" && /starter/i.test(s.label),
  );
  assert.ok(inspectStep, "expected spoiler-free starter inspection step");
  for (const step of status.job!.steps!) {
    const text = `${step.label} ${step.note ?? ""}`;
    assert.ok(!text.includes(inspectedSlug), `step leaked slug: ${text}`);
    assert.ok(!text.includes(targetDomain), `step leaked domain: ${text}`);
  }
  await db.close();
});
