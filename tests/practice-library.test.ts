import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import PracticeLibrary from "../components/practice-library";
import { AttemptStore, countPracticeAttempts } from "../lib/store";
import {
  bootstrapLegacy,
  dailyBackup,
  latestBackup,
  manualBackup,
  practiceFile,
  sandboxFile,
  snapshot,
} from "../lib/practice-storage.mjs";
import { demoProblem } from "../lib/demo";
import {
  GET as libraryGet,
  POST as libraryPost,
} from "../app/api/library/route";
import { GET as stateGet, POST as statePost } from "../app/api/state/route";
import { GET as attemptGet } from "../app/api/attempts/[id]/route";

test("legacy WAL records migrate into isolated libraries, with recoverable replay and coaching", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "c2c-library-"));
  const old = { ...process.env };
  const change = (name: string, value?: string) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  change("C2C_DATA_DIR", home);
  change("C2C_SETTINGS_FILE", path.join(home, "agent-settings.json"));
  change("C2C_DATABASE");
  change("C2C_BACKUP_DIR");
  change("C2C_MODE");
  const file = path.join(home, "legacy.sqlite");
  const legacy = await AttemptStore.open(file);
  const now = Date.now();
  const a = await legacy.create(
    { ...demoProblem, titleSlug: "real-one" },
    60_000,
    false,
    now,
  );
  await legacy.append(a.id, [{ seq: 1, at: now + 1, type: "focus" }]);
  const saved = await legacy.get(a.id);
  saved.reflection = {
    messages: [
      {
        id: "saved-coach-message",
        role: "assistant",
        text: "Look at the first loop.",
        createdAt: now + 2,
      },
    ],
  };
  await legacy.save(saved);
  const demo = await legacy.create(demoProblem, 60_000, true, now);
  const existing = await AttemptStore.open(sandboxFile(), true);
  const another = await existing.create(demoProblem, 60_000);
  await existing.close();
  const url = "http://127.0.0.1:4318";
  const req = (pathname: string, body?: unknown) =>
    new Request(url + pathname, {
      method: body === undefined ? "GET" : "POST",
      headers: { host: "127.0.0.1:4318", "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    await bootstrapLegacy(file);
    await bootstrapLegacy(file);
    assert.deepEqual(
      (await legacy.list()).map((x) => x.id).sort(),
      [a.id, demo.id].sort(),
    );
    const practice = await AttemptStore.open(practiceFile());
    const testDb = await AttemptStore.open(sandboxFile(), true);
    try {
      assert.deepEqual(
        (await practice.list()).map((x) => x.id),
        [a.id],
      );
      assert.deepEqual(
        (await testDb.list()).map((x) => x.id).sort(),
        [demo.id, another.id].sort(),
      );
      assert.equal((await practice.get(a.id)).events.length, 1);
      assert.equal((await testDb.imported()).length, 0);
      assert.equal((await testDb.memory.list()).length, 0);
      assert.equal((await testDb.memory.search()).length, 0);
      const daily = await dailyBackup(new Date("2026-11-10T12:00:00Z"));
      assert.ok(daily);
      assert.equal(await dailyBackup(new Date("2026-11-10T22:00:00Z")), daily);
      const manual = await manualBackup();
      assert.ok(latestBackup());
      const restoredFile = path.join(home, "restored.sqlite");
      await snapshot(manual, restoredFile);
      await assert.rejects(snapshot(manual, restoredFile), /EEXIST/);
      const restored = await AttemptStore.open(restoredFile);
      try {
        assert.deepEqual(await restored.get(a.id), await practice.get(a.id));
        assert.equal(await restored.has(demo.id), false);
      } finally {
        await restored.close();
      }

      writeFileSync(
        path.join(home, "pages-import-preview.json"),
        JSON.stringify({ rows: [{ key: "preview-record" }] }),
      );
      const preview = await libraryGet(req("/api/library?kind=preview"));
      assert.equal(
        (await preview.json()).preview.rows[0].key,
        "preview-record",
      );
      assert.equal(
        (await libraryPost(req("/api/library", { action: "import" }))).status,
        400,
      );
      const exported = await libraryGet(req("/api/library?kind=export"));
      const data = await exported.json();
      assert.deepEqual(
        data.attempts.map((item: { id: string }) => item.id),
        [a.id],
      );
      assert.equal(
        data.attempts[0].reflection.messages[0].id,
        "saved-coach-message",
      );
      assert.equal(
        data.importedEvidence.some(
          (e: { id: string }) => e.id === "preview-record",
        ),
        false,
      );

      change("C2C_MODE", "test");
      const sandboxState = await (await stateGet(req("/api/state"))).json();
      assert.equal(sandboxState.sandboxMode, true);
      assert.equal(
        sandboxState.attempts.some((x: { id: string }) => x.id === a.id),
        false,
      );
      assert.equal(
        (
          await attemptGet(req("/api/attempts/" + a.id), {
            params: Promise.resolve({ id: a.id }),
          })
        ).status,
        400,
      );
      assert.equal(
        (await libraryGet(req("/api/library?kind=export"))).status,
        400,
      );
      assert.equal(
        (await libraryGet(req("/api/library?kind=preview"))).status,
        400,
      );
      assert.equal(
        (await libraryPost(req("/api/library", { action: "backup" }))).status,
        400,
      );
      await testDb.transition(another.id, "finish");
      await testDb.transition(demo.id, "finish");
      const created = await statePost(
        req("/api/state", {
          problem: { ...demoProblem, titleSlug: "test-another" },
          budgetMs: 60000,
        }),
      );
      const createdBody = await created.json();
      assert.equal(created.status, 200, JSON.stringify(createdBody));
      assert.equal(createdBody.attempt.demonstration, true);
      assert.equal(await practice.has(createdBody.attempt.id), false);
      assert.equal(await testDb.has(createdBody.attempt.id), true);
    } finally {
      await practice.close();
      await testDb.close();
    }
  } finally {
    await legacy.close();
    for (const key of [
      "C2C_DATA_DIR",
      "C2C_SETTINGS_FILE",
      "C2C_DATABASE",
      "C2C_BACKUP_DIR",
      "C2C_MODE",
    ])
      change(key, old[key]);
    rmSync(home, { recursive: true, force: true });
  }
});

test("attempt summaries preserve ordering, expiry, verdict and continuation dates without recording hydration", async () => {
  const db = await AttemptStore.open(":memory:", false, { seedHistory: false });
  try {
    const now = Date.now();
    const expired = await db.create(
      { ...demoProblem, titleSlug: "expired-fixture" }, 60_000, false, now - 120_000,
    );
    const paused = await db.create(
      { ...demoProblem, titleSlug: "paused-fixture" }, 60_000, false, now - 120_000,
    );
    await db.transition(paused.id, "pause", now - 110_000);
    const finished = await db.create(
      { ...demoProblem, titleSlug: "finished-fixture" }, 60_000, false, now - 90_000,
    );
    const record = await db.transition(finished.id, "finish", now - 85_000);
    const job = {
      id: "fixture-job",
      state: "complete" as const,
      source: record.source,
      seq: 0,
      createdAt: now - 86_000,
    };
    record.jobs = [
      { ...job, kind: "submit", summary: { verdict: "Wrong Answer" } },
      { ...job, kind: "submit", summary: { verdict: "Accepted" } },
      { ...job, kind: "run", summary: { verdict: "Runtime Error" } },
    ] as typeof record.jobs;
    await db.save(record);
    const date = new Date(now).toISOString().slice(0, 10);
    await db.recordContinuation(finished.id, { id: "continued", date, minutes: 10, note: "" });

    const previousDate = new Date(now - 86_400_000).toISOString().slice(0, 10);
    await db.recordContinuation(finished.id, { id: "backdated", date: previousDate, minutes: 5, note: "" });

    const summaries = await db.list();
    assert.deepEqual(summaries.map((row) => row.id), [finished.id, paused.id, expired.id]);
    assert.equal(summaries[0].verdict, "Accepted");
    assert.deepEqual(summaries[0].continuationDates, [date, previousDate]);
    assert.equal(summaries[1].phase, "paused");
    assert.equal(summaries[1].endedAt, undefined);
    assert.equal(summaries[2].phase, "review");
    assert.equal(summaries[2].endedAt, expired.deadline);
    assert.equal((await db.get(expired.id)).phase, "review");
    assert.ok(summaries.every((row) => !("source" in row) && !("deadline" in row)));
  } finally {
    await db.close();
  }
});

test("practice count and prescription projections ignore newer demonstration attempts", async () => {
  const db = await AttemptStore.open(":memory:", false, { seedHistory: false });
  try {
    assert.equal(await countPracticeAttempts(db.db), 0);
    assert.deepEqual(await db.practicePrescriptionUsage(), {
      usedPrescriptionIds: new Set(),
      latestAttemptCreatedAt: 0,
    });
    const now = Date.now();
    const practice = await db.create(
      { ...demoProblem, titleSlug: "practice-projection" }, 60_000, false, now - 60,
    );
    practice.prescription = { id: "used-prescription" };
    await db.save(practice);
    const demo = await db.create(demoProblem, 60_000, true, now);
    demo.prescription = { id: "test-prescription" };
    await db.save(demo);

    assert.equal(await countPracticeAttempts(db.db), 1);
    assert.deepEqual(await db.practicePrescriptionUsage(), {
      usedPrescriptionIds: new Set(["used-prescription"]),
      latestAttemptCreatedAt: practice.createdAt,
    });
    assert.deepEqual((await db.history()).map((attempt) => attempt.id), [practice.id]);
    assert.deepEqual((await db.snapshotRecords()).map((attempt) => attempt.id), [demo.id, practice.id]);
  } finally {
    await db.close();
  }
});

test("PracticeLibrary SSR groups revisit chains into one session row with round count badge", () => {
  const html = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(PracticeLibrary, {
        attempts: [
          {
            id: "r1",
            title: "Two Sum",
            slug: "two-sum",
            difficulty: "Easy",
            language: "java",
            createdAt: 1000,
            budgetMs: 900_000,
            phase: "complete",
            exposure: "new",
            verdict: "Accepted",
            events: 12,
          },
          {
            id: "r2",
            title: "Two Sum",
            slug: "two-sum",
            difficulty: "Easy",
            language: "java",
            createdAt: 2000,
            budgetMs: 600_000,
            phase: "review",
            exposure: "revisit",
            verdict: "Not submitted",
            events: 5,
            revisitOf: {
              attemptId: "r1",
              rootAttemptId: "r1",
              direction: "Optimize space",
            },
          },
        ],
        outcome: "all",
        onOutcomeChange: () => {},
        timedOutAttemptIds: new Set<string>(),
        sandboxMode: false,
        onOpen: () => {},
      }),
    ),
  );
  assert.match(html, /2 rounds/);
  assert.match(html, /17 events/);
  assert.match(html, /Accepted/);
});
