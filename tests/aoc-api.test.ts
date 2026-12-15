import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as getAoc, POST as postAoc } from "../app/api/aoc/route";
import { GET as getAocActivity, POST as postAocActivity } from "../app/api/aoc/activity/route";
import { GET as getAocDay } from "../app/api/aoc/day/[day]/route";
import { GET as getAocHelp, POST as postAocHelp } from "../app/api/aoc/help/route";
import { POST as postAocRun } from "../app/api/aoc/run/route";
import { aocHelpRunKey, registerActiveRun } from "../lib/agent-abort";
import { aocDatabase } from "../lib/aoc-store";
import { findJavaToolchain } from "../lib/aoc-runner";
import { withPlatformContext } from "../lib/platform";
import { ALL_LANGUAGE_IDS } from "../lib/languages";
import { defaultEntryPath } from "../lib/aoc-project";
import { sha256Hex } from "../lib/problem-content";

process.env.C2C_DATABASE = ":memory:";
process.env.C2C_AOC_DATABASE = ":memory:";

const localHeaders = {
  host: "127.0.0.1:4318",
  origin: "http://127.0.0.1:4318",
  "content-type": "application/json",
};

function makeReq(url: string, body?: unknown) {
  return new Request(url, {
    method: body ? "POST" : "GET",
    headers: localHeaders,
    body: body ? JSON.stringify(body) : undefined,
  });
}

test("AoC API routes enforce localRequest, manage real per-day project dirs + subfolders, and stream terminal runs", async () => {
  const badOrigin = new Request("http://127.0.0.1:4318/api/aoc", {
    method: "POST",
    headers: {
      host: "127.0.0.1:4318",
      origin: "https://evil.example",
      "content-type": "application/json",
    },
    body: JSON.stringify({ action: "save-input", day: 1, input: "x", source: "manual" }),
  });
  const badRes = await postAoc(badOrigin);
  assert.equal(badRes.status, 400);

  const initRes = await getAoc(makeReq("http://127.0.0.1:4318/api/aoc"));
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.year, 2026);
  assert.equal(initJson.calendar.totalDays, 12);

  const dayRes = await getAocDay(
    makeReq("http://127.0.0.1:4318/api/aoc/day/1"),
    { params: Promise.resolve({ day: "1" }) },
  );
  assert.equal(dayRes.status, 200);
  const dayJson = await dayRes.json();
  assert.equal(dayJson.day.day, 1);
  assert.match(dayJson.starters.java, /public static void main/);
  assert.ok(dayJson.projects.java.rootDir);
  assert.ok(dayJson.projects.java.files["src/Main.java"]);
  assert.equal(dayJson.projects.java.files["input.txt"], "");
  assert.ok(dayJson.projects.cpp.files["src/main.cpp"]);
  assert.equal(dayJson.projects.cpp.files["input.txt"], "");

  // Nested subfolder and file CRUD endpoints
  const mkFolderRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-create-folder",
      day: 1,
      language: "java",
      path: "src/utils/math",
    }),
  );
  assert.equal(mkFolderRes.status, 200);
  const mkFolderJson = await mkFolderRes.json();
  assert.ok(mkFolderJson.project.folders.includes("src/utils"));
  assert.ok(mkFolderJson.project.folders.includes("src/utils/math"));

  const mkFileRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-create-file",
      day: 1,
      language: "java",
      path: "src/utils/Helper.java",
    }),
  );
  assert.equal(mkFileRes.status, 200);
  const mkFileJson = await mkFileRes.json();
  assert.match(mkFileJson.project.files["src/utils/Helper.java"], /package utils;/);

  const renameRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-rename",
      day: 1,
      language: "java",
      oldPath: "src/utils/Helper.java",
      newPath: "src/utils/MathHelper.java",
    }),
  );
  assert.equal(renameRes.status, 200);
  const renamedJson = await renameRes.json();
  assert.ok(renamedJson.project.files["src/utils/MathHelper.java"]);
  assert.equal(renamedJson.project.files["src/utils/Helper.java"], undefined);

  const delRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "fs-delete",
      day: 1,
      language: "java",
      path: "src/utils",
    }),
  );
  assert.equal(delRes.status, 200);
  assert.equal((await delRes.json()).project.files["src/utils/MathHelper.java"], undefined);

  const saveInputRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "save-input",
      day: 1,
      input: "10\n20\n",
      source: "manual",
    }),
  );
  assert.equal(saveInputRes.status, 200);
  const saveInputJson = await saveInputRes.json();
  assert.equal(saveInputJson.day.puzzleInput, undefined);
  assert.equal(saveInputJson.day.hasPuzzleInput, true);
  assert.equal(saveInputJson.day.puzzleInputSha256, sha256Hex("10\n20\n"));
  assert.equal(saveInputJson.projects.java.files["input.txt"], "10\n20\n");

  const saveSubRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "record-submission",
      day: 1,
      submission: {
        part: 1,
        answer: "30",
        verdict: "correct",
        message: "That's the right answer!",
      },
    }),
  );
  assert.equal(saveSubRes.status, 200);
  const savedSubDay = (await saveSubRes.json()).day;
  assert.equal(savedSubDay.stars, 1);
  assert.equal(savedSubDay.activePart, 2);

  if (findJavaToolchain().available) {
    await postAoc(
      makeReq("http://127.0.0.1:4318/api/aoc", {
        action: "fs-write",
        day: 1,
        language: "java",
        path: "src/Main.java",
        content: `import java.nio.file.*;
public class Main {
    public static void main(String[] args) throws Exception {
        long sum = Files.readAllLines(Path.of("input.txt")).stream()
            .filter(s -> !s.isBlank()).mapToLong(Long::parseLong).sum();
        System.out.println("sum=" + sum);
        System.out.println(sum);
    }
}
`,
      }),
    );

    const runRes = await postAocRun(
      makeReq("http://127.0.0.1:4318/api/aoc/run", {
        action: "run-terminal",
        runId: "api-term-run-1",
        day: 1,
        part: 1,
        language: "java",
        entryPath: "src/Main.java",
      }),
    );
    assert.equal(runRes.status, 200);
    const bodyText = await runRes.text();
    const events = bodyText
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.ok(events.some((e) => e.type === "status" && e.phase === "compiling"));
    assert.ok(events.some((e) => e.type === "stdout" && e.chunk.includes("sum=30")));
    const doneEv = events.find((e) => e.type === "done");
    assert.ok(doneEv);
    assert.equal(doneEv.result.status, "ok");
    assert.equal(doneEv.result.answer, "30");
    assert.equal(doneEv.day.runs.length, 1);
  }
});

test("AoC activity API records session lifecycle, unsaved flush on pause, linked runs/submissions, and hydrates snapshots", async () => {
  await getAocDay(makeReq("http://127.0.0.1:4318/api/aoc/day/2"), {
    params: Promise.resolve({ day: "2" }),
  });

  const visitId = "api-visit-day2-1";
  const openRes = await postAocActivity(
    makeReq("http://127.0.0.1:4318/api/aoc/activity", {
      action: "session-open",
      visitId,
      day: 2,
      language: "java",
      part: 1,
      activeFile: "src/Main.java",
      entryPath: "src/Main.java",
      openedAt: 10_000,
    }),
  );
  assert.equal(openRes.status, 200);
  const openJson = await openRes.json();
  assert.equal(openJson.ok, true);
  assert.equal(openJson.session.id, visitId);
  assert.ok(openJson.session.openSnapshotId);

  const pauseRes = await postAocActivity(
    makeReq("http://127.0.0.1:4318/api/aoc/activity", {
      action: "session-pause",
      visitId,
      day: 2,
      language: "java",
      part: 1,
      activeFile: "src/Main.java",
      entryPath: "src/Main.java",
      activeMs: 1800,
      at: 12_000,
      unsavedFile: {
        path: "src/Main.java",
        content:
          "public class Main {\n  public static void main(String[] args) {\n    System.out.println(\"4242\");\n  }\n}\n",
      },
    }),
  );
  assert.equal(pauseRes.status, 200);
  const pauseJson = await pauseRes.json();
  assert.equal(pauseJson.session.activeMs, 1800);
  assert.ok(pauseJson.session.leaveSnapshotId);
  assert.notEqual(
    pauseJson.session.leaveSnapshotId,
    openJson.session.openSnapshotId,
  );

  // Linked submission on Day 2 captures winning Part 1 solution.
  const subRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "record-submission",
      day: 2,
      language: "java",
      entryPath: "src/Main.java",
      activeFile: "src/Main.java",
      sessionId: visitId,
      submission: {
        part: 1,
        answer: "4242",
        verdict: "correct",
        message: "That's the right answer!",
        submittedAt: 13_000,
      },
    }),
  );
  assert.equal(subRes.status, 200);

  if (findJavaToolchain().available) {
    const runRes = await postAocRun(
      makeReq("http://127.0.0.1:4318/api/aoc/run", {
        action: "run-terminal",
        runId: "api-term-day2-1",
        day: 2,
        part: 1,
        language: "java",
        entryPath: "src/Main.java",
        activeFile: "src/Main.java",
        sessionId: visitId,
      }),
    );
    assert.equal(runRes.status, 200);
    await runRes.text();
  }

  const leaveRes = await postAocActivity(
    makeReq("http://127.0.0.1:4318/api/aoc/activity", {
      action: "session-leave",
      visitId,
      day: 2,
      language: "java",
      part: 2,
      activeFile: "src/Main.java",
      entryPath: "src/Main.java",
      elapsedMs: 5000,
      activeMs: 4100,
      reason: "navigate-back",
      leftAt: 15_000,
    }),
  );
  assert.equal(leaveRes.status, 200);

  // Duplicate leave is idempotent.
  const dupLeaveRes = await postAocActivity(
    makeReq("http://127.0.0.1:4318/api/aoc/activity", {
      action: "session-leave",
      visitId,
      day: 2,
      language: "java",
      part: 2,
      elapsedMs: 9999,
      activeMs: 9999,
      reason: "unmount",
      leftAt: 20_000,
    }),
  );
  assert.equal(dupLeaveRes.status, 200);
  const dupLeaveJson = await dupLeaveRes.json();
  assert.equal(dupLeaveJson.session.leaveReason, "navigate-back");
  assert.equal(dupLeaveJson.session.elapsedMs, 5000);

  const queryRes = await getAocActivity(
    makeReq("http://127.0.0.1:4318/api/aoc/activity?day=2&kind=submission,problem-opened,problem-left"),
  );
  assert.equal(queryRes.status, 200);
  const queryJson = await queryRes.json();
  assert.equal(queryJson.day, 2);
  assert.equal(queryJson.sessions.length, 1);
  assert.equal(queryJson.solutions.length, 1);
  assert.equal(queryJson.summary.solvedSolutions, 1);
  assert.ok(
    queryJson.events.some(
      (e: any) => e.kind === "submission" && e.sessionId === visitId,
    ),
  );

  const solSnapRes = await getAocActivity(
    makeReq(
      `http://127.0.0.1:4318/api/aoc/activity?snapshot=${queryJson.solutions[0].snapshotId}`,
    ),
  );
  assert.equal(solSnapRes.status, 200);
  const solSnapJson = await solSnapRes.json();
  assert.match(solSnapJson.snapshot.files["src/Main.java"], /4242/);

  const missingSnapRes = await getAocActivity(
    makeReq("http://127.0.0.1:4318/api/aoc/activity?snapshot=nonexistent-snap"),
  );
  assert.equal(missingSnapRes.status, 404);
});

test("POST /api/aoc/help scopes clear to a single threadId", async () => {
  const store = await aocDatabase();
  await store.upsertHelp(4, {
    id: crypto.randomUUID(),
    threadId: "chat-1",
    language: "java",
    question: "Chat 1 question",
    askedAt: 1000,
    state: "ready",
    answer: "Chat 1 answer",
    generatedAt: 1010,
  });
  await store.upsertHelp(4, {
    id: crypto.randomUUID(),
    threadId: "chat-2",
    language: "java",
    question: "Chat 2 question",
    askedAt: 2000,
    state: "ready",
    answer: "Chat 2 answer",
    generatedAt: 2010,
  });

  const clearRes = await postAocHelp(
    makeReq("http://127.0.0.1:4318/api/aoc/help", {
      action: "clear",
      day: 4,
      threadId: "chat-1",
    }),
  );
  assert.equal(clearRes.status, 200);
  const clearJson = await clearRes.json();
  assert.equal(clearJson.help.length, 1);
  assert.equal(clearJson.help[0].threadId, "chat-2");

  const getRes = await getAocHelp(
    makeReq("http://127.0.0.1:4318/api/aoc/help?day=4"),
  );
  assert.equal(getRes.status, 200);
  assert.equal((await getRes.json()).help.length, 1);
});

test("GET /api/aoc/help and GET /api/aoc/day/[day] reconcile orphaned pending entries only when no run is active", async () => {
  const store = await aocDatabase();
  const activeId = crypto.randomUUID();
  await store.upsertHelp(5, {
    id: activeId,
    threadId: "chat-live",
    language: "java",
    question: "Live lookup in progress",
    askedAt: 1000,
    state: "pending",
  });

  // While a run is actively registered for day 5, pending state is preserved.
  const active = registerActiveRun(aocHelpRunKey(5));
  try {
    const liveRes = await getAocHelp(
      makeReq("http://127.0.0.1:4318/api/aoc/help?day=5"),
    );
    assert.equal(liveRes.status, 200);
    const liveJson = await liveRes.json();
    assert.equal(liveJson.help[0].state, "pending");
  } finally {
    active.release();
  }

  // Once no run is active, GET /api/aoc/help reconciles the orphaned pending entry.
  const orphanRes = await getAocHelp(
    makeReq("http://127.0.0.1:4318/api/aoc/help?day=5"),
  );
  assert.equal(orphanRes.status, 200);
  const orphanJson = await orphanRes.json();
  assert.equal(orphanJson.help[0].state, "failed");
  assert.match(orphanJson.help[0].error, /interrupted before it finished/i);

  // Verify GET /api/aoc/day/[day] also reconciles orphaned pending entries on initial load.
  await store.upsertHelp(6, {
    id: crypto.randomUUID(),
    threadId: "chat-day",
    language: "java",
    question: "Orphaned day lookup",
    askedAt: 2000,
    state: "pending",
  });
  const dayRes = await getAocDay(
    makeReq("http://127.0.0.1:4318/api/aoc/day/6"),
    { params: Promise.resolve({ day: "6" }) },
  );
  assert.equal(dayRes.status, 200);
  const dayJson = await dayRes.json();
  assert.equal(dayJson.day.help[0].state, "failed");
  assert.match(dayJson.day.help[0].error, /interrupted before it finished/i);
});

test("browser-only AoC days open a saved solution for every language", async () => {
  await withPlatformContext({ capabilities: { aocWorkspaces: false, localRunners: false } }, async () => {
    const day = 11;
    const source = "console.log(42);";
    const saved = await postAoc(makeReq("http://localhost:4318/api/aoc", {
      action: "save-code", day, language: "javascript", source,
    }));
    assert.equal(saved.status, 200);
    const response = await getAocDay(makeReq("http://localhost:4318/api/aoc/day/11"), {
      params: Promise.resolve({ day: String(day) }),
    });
    assert.equal(response.status, 200);
    const { filesystemProjects, projects, starters } = await response.json();
    assert.equal(filesystemProjects, false);
    for (const language of ALL_LANGUAGE_IDS) {
      const entry = defaultEntryPath(language, day);
      assert.deepEqual(projects[language].files, { [entry]: language === "javascript" ? source : starters[language] });
    }
  });
});

test("DB-backed multi-file AoC projects support folders, classes, entry selection, reset, and never persist input.txt when aocWorkspaces is disabled", async () => {
  await withPlatformContext(
    { capabilities: { aocWorkspaces: false, localRunners: false } },
    async () => {
      const day = 12;

      const folderRes = await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-create-folder",
          day,
          language: "java",
          path: "src/models",
        }),
      );
      assert.equal(folderRes.status, 200);
      const folderData = await folderRes.json();
      assert.ok(folderData.project.files["src/Main.java"]);
      assert.ok(folderData.project.folders.includes("src/models"));

      // Creating a new Java file with omitted content generates starter class + package header and preserves src/Main.java.
      const createRes = await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-create-file",
          day,
          language: "java",
          path: "src/models/Node.java",
        }),
      );
      assert.equal(createRes.status, 200);
      const created = (await createRes.json()).project;
      assert.match(created.files["src/models/Node.java"], /package models;/);
      assert.match(created.files["src/models/Node.java"], /public class Node/);
      assert.ok(created.files["src/Main.java"]);

      // Editing a helper file must not overwrite day.sources.java.
      const store = await aocDatabase();
      const starterJava = (await store.getDay(day, "java")).sources.java;
      const helperWrite = await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-write",
          day,
          language: "java",
          path: "src/models/Node.java",
          content: "package models;\npublic class Node { int v; }\n",
        }),
      );
      assert.equal(helperWrite.status, 200);
      assert.equal((await helperWrite.json()).day.sources.java, starterJava);

      // Selecting an entry file and renaming its parent folder updates both files and entryFiles.
      await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "set-entry-file",
          day,
          language: "java",
          entryPath: "src/models/Node.java",
        }),
      );
      const renameRes = await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-rename",
          day,
          language: "java",
          oldPath: "src/models",
          newPath: "src/domain",
        }),
      );
      assert.equal(renameRes.status, 200);
      const renamedJson = await renameRes.json();
      assert.equal(renamedJson.project.files["src/models/Node.java"], undefined);
      assert.match(renamedJson.project.files["src/domain/Node.java"], /public class Node/);
      assert.equal(renamedJson.day.entryFiles.java, "src/domain/Node.java");

      // Editing Main.java then resetting starter preserves custom helper files.
      await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-write",
          day,
          language: "java",
          path: "src/Main.java",
          content: "public class Main { public static void main(String[] a) { System.out.println(1); } }\n",
        }),
      );
      const resetRes = await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-reset-day",
          day,
          language: "java",
        }),
      );
      assert.equal(resetRes.status, 200);
      const resetJson = await resetRes.json();
      assert.match(resetJson.project.files["src/domain/Node.java"], /public class Node/);
      assert.doesNotMatch(resetJson.project.files["src/Main.java"], /println\(1\)/);

      // Zero-verbatim policy: fs-write on input.txt updates metadata/hash only and never stores content in aoc_project_files.
      const inputRes = await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-write",
          day,
          language: "java",
          path: "input.txt",
          content: "SECRET_AOC_DB_INPUT\n",
        }),
      );
      assert.equal(inputRes.status, 200);
      const inputJson = await inputRes.json();
      assert.equal(inputJson.project.files["input.txt"], undefined);
      assert.equal(inputJson.day.hasPuzzleInput, true);
      assert.equal(inputJson.day.puzzleInputSha256, sha256Hex("SECRET_AOC_DB_INPUT\n"));
      const dbInputRows = await store.db.all<{ path: string; content: string }>(
        "SELECT path, content FROM aoc_project_files WHERE path LIKE '%input.txt'",
      );
      assert.equal(dbInputRows.length, 0);

      // Deleting a folder removes it and its children.
      const delRes = await postAoc(
        makeReq("http://localhost:4318/api/aoc", {
          action: "fs-delete",
          day,
          language: "java",
          path: "src/domain",
        }),
      );
      assert.equal(delRes.status, 200);
      const delJson = await delRes.json();
      assert.equal(delJson.project.files["src/domain/Node.java"], undefined);
      assert.equal(delJson.project.folders.includes("src/domain"), false);
    },
  );
});
