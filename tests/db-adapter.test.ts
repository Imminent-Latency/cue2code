import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createLocalSqliteStorageProvider,
  openNodeSqlite,
  requireStorageProvider,
  runSqlDatabaseConformanceSuite,
  withStorageProvider,
} from "../lib/db";
import { AttemptStore, database } from "../lib/store";
import { TraceStore, traces } from "../lib/agent-traces";
import { AiFeedbackStore } from "../lib/ai-feedback";
import { ReviewFlags } from "../lib/review-flags";
import { AocStore, aocDatabase } from "../lib/aoc-store";
import { historySeed } from "../lib/history-seed";
import { demoProblem } from "../lib/demo";
import { sha256Hex } from "../lib/problem-content";

runSqlDatabaseConformanceSuite("NodeSqliteAdapter (:memory:)", () =>
  openNodeSqlite(":memory:"),
);

test("NodeSqliteAdapter file-backed WAL, 0o600 permissions, and persistence across reopen", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cue2code-db-adapter-"));
  const file = path.join(dir, "nested", "practice.sqlite");
  try {
    const db1 = openNodeSqlite(file);
    try {
      const modeRow = await db1.get<{ journal_mode: string }>(
        "PRAGMA journal_mode",
      );
      assert.equal(modeRow?.journal_mode, "wal");
      assert.equal(statSync(file).mode & 0o777, 0o600);
      await db1.exec("CREATE TABLE t (id TEXT PRIMARY KEY);");
      await db1.run("INSERT INTO t VALUES (?)", ["persisted"]);
    } finally {
      await db1.close();
    }

    const db2 = openNodeSqlite(file);
    try {
      const row = await db2.get<{ id: string }>(
        "SELECT id FROM t WHERE id = ?",
        ["persisted"],
      );
      assert.equal(row?.id, "persisted");
    } finally {
      await db2.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("withStorageProvider isolates concurrent async scopes without cross-leakage", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cue2code-db-scope-"));
  try {
    const p1 = createLocalSqliteStorageProvider(
      (kind) => path.join(dir, "user-1", `${kind}.sqlite`),
      { scopeId: "user-1" },
    );
    const p2 = createLocalSqliteStorageProvider(
      (kind) => path.join(dir, "user-2", `${kind}.sqlite`),
      { scopeId: "user-2" },
    );

    const [r1, r2] = await Promise.all([
      withStorageProvider(p1, async () => {
        const db = await requireStorageProvider().openDatabase("practice");
        await db.exec("CREATE TABLE who (name TEXT PRIMARY KEY);");
        await new Promise((r) => setTimeout(r, 15));
        await db.run("INSERT INTO who VALUES (?)", ["user-1"]);
        return db.all<{ name: string }>("SELECT name FROM who");
      }),
      withStorageProvider(p2, async () => {
        const db = await requireStorageProvider().openDatabase("practice");
        await db.exec("CREATE TABLE who (name TEXT PRIMARY KEY);");
        await new Promise((r) => setTimeout(r, 5));
        await db.run("INSERT INTO who VALUES (?)", ["user-2"]);
        return db.all<{ name: string }>("SELECT name FROM who");
      }),
    ]);

    assert.deepEqual(r1, [{ name: "user-1" }]);
    assert.deepEqual(r2, [{ name: "user-2" }]);

    await p1.closeScope?.("user-1");
    await p2.closeScope?.("user-2");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AttemptStore.open works with an injected SqlDatabase", async () => {
  const store = await AttemptStore.open(openNodeSqlite(":memory:"), false, {
    seedHistory: false,
  });
  try {
    const attempt = await store.create(demoProblem, 60_000, false);
    assert.equal((await store.get(attempt.id)).id, attempt.id);

    const pref = await store.memory.add({
      text: "Keep loop invariants explicit.",
      scope: "coaching",
    });
    assert.equal(
      (await store.memory.list()).some((p) => p.id === pref.id),
      true,
    );

    await store.ratings.upsertCatalogPage([
      {
        questionFrontendId: "1",
        title: "Two Sum",
        titleSlug: "two-sum",
        difficulty: "Easy",
        acRate: 54,
        isPaidOnly: false,
        topicTags: [{ name: "Array", slug: "array" }],
      },
    ]);
    assert.equal(await store.ratings.catalogCount(), 1);
  } finally {
    await store.close();
  }
});

test("concurrent withStorageProvider scopes isolate AttemptStore, LearnerMemory, and RatingStore per tenant", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cue2code-tenant-iso-"));
  const pA = createLocalSqliteStorageProvider(
    (kind) => path.join(dir, "tenant-a", `${kind}.sqlite`),
    { scopeId: "tenant-a" },
  );
  const pB = createLocalSqliteStorageProvider(
    (kind) => path.join(dir, "tenant-b", `${kind}.sqlite`),
    { scopeId: "tenant-b" },
  );
  try {
    const [resA, resB] = await Promise.all([
      withStorageProvider(pA, async () => {
        const db = await database("practice");
        const attempt = await db.create(
          { ...demoProblem, titleSlug: "tenant-a-problem", title: "Tenant A" },
          60_000,
          false,
        );
        await new Promise((r) => setTimeout(r, 15));
        const pref = await db.memory.add({
          text: "Tenant A coaching preference",
          scope: "coaching",
        });
        await db.ratings.upsertCatalogPage([
          {
            questionFrontendId: "101",
            title: "Tenant A Catalog",
            titleSlug: "tenant-a-catalog",
            difficulty: "Easy",
            acRate: 50,
            isPaidOnly: false,
            topicTags: [{ name: "Array", slug: "array" }],
          },
        ]);
        return {
          attemptId: attempt.id,
          prefId: pref.id,
          attempts: await db.list(),
          prefs: await db.memory.list(),
          catalog: await db.ratings.getCatalogProblems(),
        };
      }),
      withStorageProvider(pB, async () => {
        const db = await database("practice");
        const attempt = await db.create(
          { ...demoProblem, titleSlug: "tenant-b-problem", title: "Tenant B" },
          60_000,
          false,
        );
        await new Promise((r) => setTimeout(r, 5));
        const pref = await db.memory.add({
          text: "Tenant B coaching preference",
          scope: "planning",
        });
        await db.ratings.upsertCatalogPage([
          {
            questionFrontendId: "202",
            title: "Tenant B Catalog",
            titleSlug: "tenant-b-catalog",
            difficulty: "Medium",
            acRate: 45,
            isPaidOnly: false,
            topicTags: [{ name: "Graph", slug: "graph" }],
          },
        ]);
        return {
          attemptId: attempt.id,
          prefId: pref.id,
          attempts: await db.list(),
          prefs: await db.memory.list(),
          catalog: await db.ratings.getCatalogProblems(),
        };
      }),
    ]);

    assert.deepEqual(
      resA.attempts.map((a) => a.id),
      [resA.attemptId],
    );
    assert.deepEqual(
      resB.attempts.map((a) => a.id),
      [resB.attemptId],
    );
    assert.notEqual(resA.attemptId, resB.attemptId);

    assert.ok(resA.prefs.some((p) => p.id === resA.prefId));
    assert.equal(
      resA.prefs.some((p) => p.id === resB.prefId),
      false,
    );
    assert.ok(resB.prefs.some((p) => p.id === resB.prefId));
    assert.equal(
      resB.prefs.some((p) => p.id === resA.prefId),
      false,
    );

    assert.deepEqual(
      resA.catalog.map((c) => c.slug),
      ["tenant-a-catalog"],
    );
    assert.deepEqual(
      resB.catalog.map((c) => c.slug),
      ["tenant-b-catalog"],
    );
  } finally {
    await pA.closeScope?.("tenant-a");
    await pB.closeScope?.("tenant-b");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("TraceStore, AiFeedbackStore, ReviewFlags, and AocStore work with direct SqlDatabase injection", async () => {
  const traceStore = await TraceStore.open(openNodeSqlite(":memory:"));
  const aoc = await AocStore.open(openNodeSqlite(":memory:"));
  const ssDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-di-ss-"));
  try {
    const run = await traceStore.start({
      role: "coach",
      kind: "coach-reply",
      mode: "practice",
      model: "claude-sonnet-4-6",
      effort: "low",
    });
    run.event("note", { text: "Direct DI event" });
    await run.finish("succeeded");

    const feedback = await AiFeedbackStore.open(traceStore);
    const savedFeedback = await feedback.upsert(
      {
        sentiment: "great",
        note: "Clean invariant hint",
        target: {
          kind: "prescription-coach",
          interactionId: "rx-di-1",
          message: "Give me an array problem",
          reply: "Try Two Sum",
          slug: "two-sum",
          language: "java",
        },
      },
      { mode: () => "practice", settings: () => ({}) },
    );
    assert.equal(savedFeedback.sentiment, "great");
    assert.equal((await feedback.list()).total, 1);

    const flags = await ReviewFlags.open(traceStore, ssDir);
    const savedFlag = await flags.create(
      {
        id: "11111111-1111-4111-8111-111111111111",
        category: "Incorrect information",
        note: "Direct DI flag",
        target: {
          kind: "page-report",
          url: "http://127.0.0.1:4318/",
          viewport: { width: 1280, height: 800 },
          capturedAt: Date.now(),
          pageContext: { view: "attempt", traceId: run.id },
        },
      },
      { mode: () => "practice", settings: () => ({}) },
    );
    assert.equal(savedFlag.note, "Direct DI flag");
    assert.equal(savedFlag.traceCount, 1);
    assert.equal((await flags.list()).total, 1);

    await aoc.saveCode(1, "java", "public class Main { /* di */ }");
    await aoc.saveInput(1, "42\n", "manual");
    const day = await aoc.getDay(1, "java");
    assert.equal(day.sources.java, "public class Main { /* di */ }");
    assert.equal(day.puzzleInput, undefined);
    assert.equal(day.hasPuzzleInput, true);
    assert.equal(day.puzzleInputSha256, sha256Hex("42\n"));
  } finally {
    await traceStore.close();
    await aoc.close();
    rmSync(aoc.workspaceRoot, { recursive: true, force: true });
    rmSync(ssDir, { recursive: true, force: true });
  }
});

test("concurrent withStorageProvider scopes isolate TraceStore, AiFeedbackStore, ReviewFlags, and AocStore per tenant", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cue2code-p3-tenant-iso-"));
  const pA = createLocalSqliteStorageProvider(
    (kind) => path.join(dir, "tenant-a", `${kind}.sqlite`),
    { scopeId: "tenant-a" },
  );
  const pB = createLocalSqliteStorageProvider(
    (kind) => path.join(dir, "tenant-b", `${kind}.sqlite`),
    { scopeId: "tenant-b" },
  );
  let wsA: string | undefined;
  let wsB: string | undefined;
  try {
    const runTenant = async (
      tenantId: string,
      delayMs: number,
      dayNum: number,
      flagId: string,
    ) => {
      const t = await traces();
      const span = await t.start({
        role: "coach",
        kind: "coach-reply",
        attemptId: `attempt-${tenantId}`,
        mode: "practice",
      });
      await new Promise((r) => setTimeout(r, delayMs));
      await span.finish("succeeded");

      const feedback = await AiFeedbackStore.open(t);
      await feedback.upsert(
        {
          sentiment: tenantId === "tenant-a" ? "great" : "poor",
          note: `Feedback from ${tenantId}`,
          target: {
            kind: "prescription-coach",
            interactionId: `rx-${tenantId}`,
            message: `msg-${tenantId}`,
            reply: `reply-${tenantId}`,
            slug: "two-sum",
            language: "java",
          },
        },
        { mode: () => "practice", settings: () => ({}) },
      );

      const flags = await ReviewFlags.open(
        t,
        path.join(dir, tenantId, "screenshots"),
      );
      await flags.create(
        {
          id: flagId,
          category: "Other",
          note: `Flag from ${tenantId}`,
          target: {
            kind: "page-report",
            url: "http://127.0.0.1:4318/",
            viewport: { width: 1280, height: 800 },
            capturedAt: Date.now(),
            pageContext: { view: "attempt", traceId: span.id },
          },
        },
        { mode: () => "practice", settings: () => ({}) },
      );

      const aoc = await aocDatabase();
      await aoc.saveCode(dayNum, "java", `// ${tenantId} code`);
      await aoc.saveInput(dayNum, `${tenantId}-input`, "manual");

      return {
        workspaceRoot: aoc.workspaceRoot,
        traceIds: (await t.list()).runs.map((r) => r.id),
        runId: span.id,
        feedbackNotes: (await feedback.list()).items.map((i) => i.note),
        flagNotes: (await flags.list()).flags.map((f) => f.note),
        day: await aoc.getDay(dayNum, "java"),
        otherDay: await aoc.getDay(dayNum === 1 ? 2 : 1, "java"),
      };
    };

    const [resA, resB] = await Promise.all([
      withStorageProvider(pA, () =>
        runTenant("tenant-a", 15, 1, "aaaa1111-1111-4111-8111-111111111111"),
      ),
      withStorageProvider(pB, () =>
        runTenant("tenant-b", 5, 2, "bbbb2222-2222-4222-8222-222222222222"),
      ),
    ]);
    wsA = resA.workspaceRoot;
    wsB = resB.workspaceRoot;

    assert.deepEqual(resA.traceIds, [resA.runId]);
    assert.deepEqual(resB.traceIds, [resB.runId]);
    assert.notEqual(resA.runId, resB.runId);

    assert.deepEqual(resA.feedbackNotes, ["Feedback from tenant-a"]);
    assert.deepEqual(resB.feedbackNotes, ["Feedback from tenant-b"]);

    assert.deepEqual(resA.flagNotes, ["Flag from tenant-a"]);
    assert.deepEqual(resB.flagNotes, ["Flag from tenant-b"]);

    assert.equal(resA.day.sources.java, "// tenant-a code");
    assert.equal(resA.day.puzzleInput, undefined);
    assert.equal(resA.day.hasPuzzleInput, true);
    assert.equal(resA.day.puzzleInputSha256, sha256Hex("tenant-a-input"));
    assert.equal(resA.otherDay.hasPuzzleInput, undefined);

    assert.equal(resB.day.sources.java, "// tenant-b code");
    assert.equal(resB.day.puzzleInput, undefined);
    assert.equal(resB.day.hasPuzzleInput, true);
    assert.equal(resB.day.puzzleInputSha256, sha256Hex("tenant-b-input"));
    assert.equal(resB.otherDay.hasPuzzleInput, undefined);
  } finally {
    await pA.closeScope?.("tenant-a");
    await pB.closeScope?.("tenant-b");
    if (wsA) rmSync(wsA, { recursive: true, force: true });
    if (wsB) rmSync(wsB, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an empty learner database excludes bundled history, searchable evidence and coaching preferences", async () => {
  const sql = openNodeSqlite(":memory:");
  try {
    const provider = { includeBundledLearnerData: false, openDatabase: async () => sql };
    await withStorageProvider(provider, async () => {
      const [history, preferences, evidence] = await Promise.all([
        database().then(s => s.imported()), database().then(s => s.memory.list()), database().then(s => s.memory.search()),
      ]);
      assert.deepEqual([history, preferences, evidence], [[], [], []]);
    });
  } finally {
    await sql.close();
  }
});

test("removing legacy bundled data preserves learner changes, other imports and practice across reopen", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "learner-start-"));
  const file = path.join(dir, "practice.sqlite");
  try {
    const original = await AttemptStore.open(file);
    assert.equal((await original.imported()).length, historySeed.length);
    const attempt = await original.create(demoProblem, 60_000);
    const preference = await original.memory.add({ scope: "reflection", text: "Ask about invariants." });
    await original.memory.edit("pref-formatting", 1, { scope: "all", text: "Give me examples." });
    const [map, sort, range] = historySeed;
    await original.memory.correctEvidence("imported:" + sort.id, 0, "I practiced this again.");
    const updated = { ...range, observation: "A personalized source note." };
    const personal = { ...map, id: "personal-import", observation: "I practiced maps yesterday." };
    await original.db.run("UPDATE historical_evidence SET data=? WHERE id=?", [JSON.stringify(updated), range.id]);
    await original.db.run("INSERT INTO historical_evidence VALUES(?,?)", [personal.id, JSON.stringify(personal)]);
    await original.memory.indexImported([personal]);
    await original.close();

    for (let open = 0; open < 2; open++) {
      const result = await AttemptStore.open(file, false, { includeBundledLearnerData: false });
      try {
        const history = await result.imported();
        assert.deepEqual(history.map(n => n.id).sort(), [sort.id, range.id, personal.id].sort());
        assert.equal(history.find(n => n.id === range.id).observation, updated.observation);
        assert.equal((await result.get(attempt.id)).id, attempt.id);
        assert.deepEqual((await result.memory.list()).map(p => p.id).sort(), ["pref-formatting", preference.id].sort());
        assert.deepEqual(await result.memory.revisions("pref-moving-on"), []);
        assert.equal((await result.memory.revisions("pref-formatting")).length, 2);
        assert.equal(await result.db.get("SELECT 1 FROM skill_evidence_search WHERE id=?", ["imported:" + map.id]), undefined);
        const evidence = await result.memory.search({ includeSuperseded: true });
        assert.deepEqual(evidence.map(e => e.id).sort(), [sort.id, range.id, personal.id].map(id => "imported:" + id).sort());
      } finally {
        await result.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
