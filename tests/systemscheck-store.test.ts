import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openNodeSqlite } from "../lib/db";
import { AocStore } from "../lib/aoc-store";
import { defaultEntryPath } from "../lib/aoc-project";
import { withPlatformContext } from "../lib/platform";
import { SystemsCheckStore } from "../lib/systemscheck-store";

const NO_DISK_WS = {
  capabilities: {
    localLsp: false,
    localRunners: false,
    localCliAgents: false,
    localProfiles: false,
    localSnapshots: false,
    aocWorkspaces: false,
    backgroundWarmups: false,
    evalSuite: false,
    questionReviewConcurrency: 1,
  },
};

test("SystemsCheckStore shares :memory: SQLite with AocStore cleanly and manages manifest/summaries", async () => {
  const sharedDb = openNodeSqlite(":memory:");
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-sc-store-"));
  const aoc = new AocStore(sharedDb, path.join(dir, "ws"));
  const sc = new SystemsCheckStore(sharedDb, path.join(dir, "ws"));
  try {
    await aoc.ready();
    await sc.ready();

    const tables = await sharedDb.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
    );
    const names = tables.map((t) => t.name);
    assert.ok(names.includes("aoc_days"));
    assert.ok(names.includes("sc_missions"));
    assert.ok(names.includes("sc_solutions"));
    assert.ok(names.includes("sc_sessions"));

    await sc.saveManifest({
      isSignedIn: true,
      username: "liamstar@gmail.com",
      missions: [
        {
          id: 1,
          title: "critical capacity",
          unlocked: true,
          solved: false,
          complete: false,
          score: 0,
          maxScore: 3,
          statusText: "0 / 3",
        },
      ],
      fetchedAt: 1000,
    });
    const manifest = await sc.getManifest();
    assert.equal(manifest.username, "liamstar@gmail.com");
    assert.equal(manifest.missions[0].title, "critical capacity");

    await sc.saveFetchedMission(
      {
        mission: 1,
        title: "critical capacity",
        publishedDate: "2026-07-19",
        parts: [
          { part: 1, html: "<article>PART_1_SECRET</article>", locked: false, solved: false, hasSubmitForm: true },
          { part: 2, locked: true, lockedMessage: "part 2 locked", solved: false, hasSubmitForm: false },
          { part: 3, locked: true, lockedMessage: "part 3 locked", solved: false, hasSubmitForm: false },
        ],
        hasInputLink: true,
        examples: [{ id: "ex-1", label: "Example 1", input: "t=0 #0 disabled" }],
      },
      "python",
    );
    await sc.saveInput(1, "t=0 #0 disabled\nt=5 #0 enabled\n", "bridge");

    const summaries = await sc.listMissionSummaries();
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].mission, 1);
    assert.equal(summaries[0].totalParts, 3);
    assert.equal(summaries[0].hasInput, true);
  } finally {
    await sharedDb.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SystemsCheckStore supports DB-backed file CRUD, dynamic 1..N part submissions, sessions, and snapshots when aocWorkspaces is disabled", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-sc-db-"));
  try {
    await withPlatformContext(NO_DISK_WS, async () => {
      const store = await SystemsCheckStore.open(":memory:", dir);
      try {
        await store.saveFetchedMission(
          {
            mission: 2,
            title: "relay drift",
            parts: [
              { part: 1, html: "<article>P1</article>", locked: false, solved: false, hasSubmitForm: true },
              { part: 2, html: "<article>P2</article>", locked: false, solved: false, hasSubmitForm: true },
              { part: 3, locked: true, lockedMessage: "locked", solved: false, hasSubmitForm: false },
            ],
            hasInputLink: true,
            examples: [],
          },
          "python",
        );

        const entryPath = defaultEntryPath("python", 2);
        const initial = await store.ensureProjectForMission(2, "python");
        assert.ok(entryPath in initial.files);

        await store.createProjectFolder(2, "python", "helpers");
        await store.createProjectFile(2, "python", "helpers/parser.py", "def parse(x):\n    return x\n");
        const renamed = await store.renameProjectPath(
          2,
          "python",
          "helpers/parser.py",
          "helpers/log_parser.py",
        );
        assert.equal("helpers/parser.py" in renamed.files, false);
        assert.match(renamed.files["helpers/log_parser.py"], /def parse/);

        await store.putProjectFile(2, "python", entryPath, "print(42)\n");
        const customProj = await store.getProjectAsync(2, "python");
        assert.equal(customProj.files[entryPath], "print(42)\n");

        const session = await store.openSession({
          visitId: "visit-sc-1",
          mission: 2,
          language: "python",
          part: 1,
          activeFile: entryPath,
          entryPath,
          openedAt: 10_000,
        });
        assert.equal(session.mission, 2);
        assert.ok(session.openSnapshotId);

        const snap = await store.getSnapshot(session.openSnapshotId);
        assert.ok(snap);
        assert.equal(snap.files[entryPath], "print(42)\n");
        assert.match(snap.files["helpers/log_parser.py"], /def parse/);

        const paused = await store.pauseSession({
          visitId: "visit-sc-1",
          mission: 2,
          language: "python",
          part: 1,
          activeMs: 4200,
          at: 15_000,
        });
        assert.equal(paused?.activeMs, 4200);

        // Submit part 1 and part 2 dynamically
        const afterP1 = await store.recordSubmission(
          2,
          {
            id: "sub-1",
            part: 1,
            answer: "42",
            verdict: "correct",
            message: "Accepted",
            submittedAt: 16_000,
          },
          { language: "python", sessionId: "visit-sc-1" },
        );
        assert.equal(afterP1.parts[0].solved, true);
        assert.equal(afterP1.parts[0].solvedAnswer, "42");
        assert.equal(afterP1.activePart, 2);

        const afterP2 = await store.recordSubmission(
          2,
          {
            id: "sub-2",
            part: 2,
            answer: "99",
            verdict: "correct",
            message: "Accepted",
            submittedAt: 17_000,
          },
          { language: "python", sessionId: "visit-sc-1" },
        );
        assert.equal(afterP2.parts[1].solved, true);
        assert.equal(afterP2.submissions.length, 2);

        const left = await store.leaveSession({
          visitId: "visit-sc-1",
          mission: 2,
          language: "python",
          part: 2,
          elapsedMs: 8000,
          activeMs: 7000,
          reason: "navigate-back",
          leftAt: 18_000,
        });
        assert.equal(left.leaveSolvedParts, 2);
        assert.equal(left.activeMs, 7000);

        const afterReset = await store.resetMissionStarter(2, "python", {
          sessionId: "visit-sc-1",
        });
        assert.notEqual(afterReset.files[entryPath], "print(42)\n");

        const afterDelete = await store.deleteProjectPath(
          2,
          "python",
          "helpers/log_parser.py",
        );
        assert.equal("helpers/log_parser.py" in afterDelete.files, false);

        const events = await store.listActivityEvents({ mission: 2 });
        assert.ok(events.some((e) => e.kind === "problem-opened"));
        assert.ok(events.some((e) => e.kind === "solution-captured"));
        assert.ok(events.some((e) => e.kind === "workspace-reset"));
        assert.ok(events.some((e) => e.kind === "problem-left"));
      } finally {
        await store.close();
      }
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
