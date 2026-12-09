import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AttemptStore } from "../lib/store";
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
  const home = mkdtempSync(path.join(os.tmpdir(), "duo-library-"));
  const old = { ...process.env };
  const change = (name: string, value?: string) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  change("CUE_DATA_DIR", home);
  change("DUO_DATA_DIR", home);
  change("DUO_SETTINGS_FILE", path.join(home, "agent-settings.json"));
  change("DUO_DATABASE");
  change("DUO_BACKUP_DIR");
  change("DUO_MODE");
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

      change("DUO_MODE", "test");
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
      "CUE_DATA_DIR",
      "DUO_DATA_DIR",
      "DUO_SETTINGS_FILE",
      "DUO_DATABASE",
      "DUO_BACKUP_DIR",
      "DUO_MODE",
    ])
      change(key, old[key]);
    rmSync(home, { recursive: true, force: true });
  }
});
