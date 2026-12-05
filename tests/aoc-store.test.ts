import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AocStore } from "../lib/aoc-store";
import { AttemptStore } from "../lib/store";

test("AocStore persists calendar, merges fetched day updates without overwriting user code/inputs, and tracks stars", () => {
  const store = new AocStore(":memory:");

  const initial = store.getDay(1, "cpp");
  assert.equal(initial.day, 1);
  assert.equal(initial.activeLanguage, "cpp");
  assert.match(initial.sources.java, /public class Main/);
  assert.match(initial.sources.cpp, /int main/);

  store.saveCode(1, "java", "public class Solution { /* my java code */ }");
  store.saveInput(1, "  leading\ninput\n", "bridge");
  store.saveExamples(1, [
    { id: "custom-1", label: "Custom", input: "99\n", expectedPart1: "42" },
  ]);

  // Refetching the day from AoC must preserve code, input, and custom examples.
  const merged = store.saveFetchedDay(
    {
      day: 1,
      title: "Dusty Shed",
      part1Html: "<article><h2>Day 1</h2></article>",
      stars: 1,
      solvedAnswers: { part1: "186276" },
      examples: [
        { id: "ex-1", label: "Example 1", input: "57\n57" },
      ],
    },
    "bridge",
  );

  assert.equal(merged.title, "Dusty Shed");
  assert.equal(merged.stars, 1);
  assert.equal(merged.solvedAnswers.part1, "186276");
  assert.equal(merged.sources.java, "public class Solution { /* my java code */ }");
  assert.equal(merged.puzzleInput, "  leading\ninput\n");
  assert.equal(merged.examples.length, 2);
  assert.equal(merged.examples[0].expectedPart1, "42");

  // Public re-fetch never downgrades stars.
  const publicMerge = store.saveFetchedDay(
    {
      day: 1,
      title: "Dusty Shed",
      part1Html: "<article><h2>Day 1</h2></article>",
      stars: 0,
    },
    "public",
  );
  assert.equal(publicMerge.stars, 1);

  // Recording correct Part 2 updates stars to 2.
  const solved2 = store.recordSubmission(1, {
    id: "sub-2",
    part: 2,
    answer: "777",
    verdict: "correct",
    message: "That's the right answer!",
    submittedAt: Date.now(),
  });
  assert.equal(solved2.stars, 2);
  assert.equal(solved2.solvedAnswers.part2, "777");
});

test("AoC database is completely isolated from AttemptStore, prescriptions, and skill ratings", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-iso-"));
  try {
    const practice = new AttemptStore(path.join(dir, "practice.sqlite"), false, {
      seedHistory: false,
    });
    const aoc = new AocStore(path.join(dir, "aoc.sqlite"));

    aoc.saveCode(2, "java", "public class Solution {}");
    aoc.recordSubmission(2, {
      id: "s1",
      part: 1,
      answer: "123",
      verdict: "correct",
      message: "ok",
      submittedAt: Date.now(),
    });

    assert.equal(practice.list().length, 0);
    assert.equal(practice.history().length, 0);
    assert.equal(practice.memory.export().evidence.length, 0);
    practice.db.close();
    aoc.db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AocStore sanitizes impossible cached or saved calendar stars while keeping valid counts", () => {
  const store = new AocStore(":memory:");

  // Simulate poisoned row cached before the parser fix (totalStars 0 but days have 2 stars).
  store.db
    .prepare("INSERT INTO aoc_meta(key, value) VALUES(?, ?)")
    .run(
      "calendar:2026",
      JSON.stringify({
        year: 2026,
        isSignedIn: true,
        username: "liamstar97",
        totalStars: 0,
        totalDays: 12,
        days: [
          { day: 1, unlocked: true, stars: 2 },
          { day: 2, unlocked: true, stars: 2 },
          { day: 3, unlocked: true, stars: 2 },
          { day: 4, unlocked: true, stars: 2 },
        ],
        fetchedAt: Date.now(),
      }),
    );

  const sanitizedOnRead = store.getCalendar(2026);
  assert.equal(sanitizedOnRead.totalStars, 0);
  assert.deepEqual(
    sanitizedOnRead.days.map((d) => d.stars),
    [0, 0, 0, 0],
  );

  // saveCalendar strips stars when signed-out even if an older payload sends non-zero stars.
  const signedOutSaved = store.saveCalendar({
    year: 2026,
    isSignedIn: false,
    totalStars: 4,
    totalDays: 12,
    days: [
      { day: 1, unlocked: true, stars: 2 },
      { day: 2, unlocked: true, stars: 2 },
    ],
    fetchedAt: Date.now(),
  });
  assert.equal(signedOutSaved.totalStars, 0);
  assert.deepEqual(
    signedOutSaved.days.map((d) => d.stars),
    [0, 0],
  );

  // Valid signed-in stars (dayStarsSum <= totalStars) are preserved intact.
  const validSaved = store.saveCalendar({
    year: 2026,
    isSignedIn: true,
    username: "liamstar97",
    totalStars: 3,
    totalDays: 12,
    days: [
      { day: 1, unlocked: true, stars: 2 },
      { day: 2, unlocked: true, stars: 1 },
      { day: 3, unlocked: true, stars: 0 },
    ],
    fetchedAt: Date.now(),
  });
  assert.equal(validSaved.totalStars, 3);
  assert.deepEqual(
    validSaved.days.map((d) => d.stars),
    [2, 1, 0],
  );
  store.db.close();
});

test("AocStore deduplicates content-addressed snapshots, preserves >20 runs, retains cleared help events, and captures separate Part 1 & Part 2 solutions", () => {
  const store = new AocStore(":memory:");
  try {
    store.ensureProjectForDay(1, "java");
    store.saveInput(1, "100\n200\n300\n", "manual");
    store.putProjectFile(
      1,
      "java",
      "src/Main.java",
      "public class Main {\n  public static void main(String[] args) {\n    System.out.println(111);\n  }\n}\n",
    );

    // Identical workspace reuses exact snapshot ID and deduplicates blobs.
    const snap1 = store.captureWorkspaceSnapshot(1, "java");
    const snap2 = store.captureWorkspaceSnapshot(1, "java");
    assert.equal(snap1.id, snap2.id);
    assert.equal(snap1.manifestSha256, snap2.manifestSha256);
    assert.equal(snap1.codeFiles, 1);
    assert.equal(snap1.codeLines, 6);
    assert.equal(snap1.hasCustomCode, true);

    const hydrated = store.getSnapshot(snap1.id);
    assert.ok(hydrated);
    assert.equal(hydrated.files["input.txt"], "100\n200\n300\n");
    assert.match(hydrated.files["src/Main.java"], /111/);

    // Edit only Java source (input.txt unchanged -> blob reused).
    store.putProjectFile(
      1,
      "java",
      "src/Main.java",
      "public class Main {\n  public static void main(String[] args) {\n    System.out.println(222);\n  }\n}\n",
    );
    const snap3 = store.captureWorkspaceSnapshot(1, "java");
    assert.notEqual(snap3.id, snap1.id);
    const blobCountRow = store.db
      .prepare("SELECT COUNT(*) AS cnt FROM aoc_file_blobs")
      .get() as { cnt: number };
    assert.equal(blobCountRow.cnt, 3); // 1 input.txt + 2 Main.java variants

    // Appending 25 runs trims day.runs to 20, retains all 25 events, and updates summary count.
    const sess = store.openSession({
      visitId: "visit-store-1",
      day: 1,
      language: "java",
      part: 1,
      activeFile: "src/Main.java",
      entryPath: "src/Main.java",
      openedAt: 1000,
    });
    assert.equal(sess.openSnapshotId, snap3.id);

    for (let i = 0; i < 25; i++) {
      store.appendRuns(
        1,
        [
          {
            id: `run-${i}`,
            targetKind: i % 5 === 0 ? "example" : "terminal",
            targetLabel: `Run ${i}`,
            part: 1,
            language: "java",
            status: i === 2 ? "compile-error" : i === 4 ? "runtime-error" : "ok",
            compileError: i === 2 ? "Main.java:3: error" : undefined,
            stdout: `out-${i}\n`,
            stderr: i === 4 ? "NullPointerException" : "",
            ranAt: 2000 + i,
          },
        ],
        2026,
        { sessionId: sess.id, activeFile: "src/Main.java" },
      );
    }

    const afterRuns = store.getDay(1, "java");
    assert.equal(afterRuns.runs.length, 20);
    assert.equal(afterRuns.runs[0].id, "run-5");
    assert.ok(afterRuns.runs.every((r) => r.snapshotId === snap3.id && r.sessionId === sess.id));

    const runEvents = store.listActivityEvents({
      day: 1,
      kinds: ["run", "test-run"],
      limit: 100,
    });
    assert.equal(runEvents.length, 25);
    assert.equal(runEvents.filter((e) => e.kind === "test-run").length, 5);
    assert.equal(
      store.listDaySummaries().find((s) => s.day === 1)?.runCount,
      25,
    );

    // Solve Part 1 -> captures Part 1 winning snapshot.
    const part1Code =
      "public class Main {\n  public static void main(String[] args) {\n    System.out.println(\"PART1_ANS\");\n  }\n}\n";
    store.putProjectFile(1, "java", "src/Main.java", part1Code);
    store.recordSubmission(
      1,
      {
        id: "sub-p1",
        part: 1,
        answer: "PART1_ANS",
        verdict: "correct",
        message: "Right answer!",
        submittedAt: 3000,
      },
      2026,
      { language: "java", entryPath: "src/Main.java", sessionId: sess.id },
    );

    // Overwrite Main.java for Part 2 and solve Part 2 -> Part 1 snapshot remains intact.
    const part2Code =
      "public class Main {\n  public static void main(String[] args) {\n    System.out.println(\"PART2_ANS\");\n  }\n}\n";
    store.putProjectFile(1, "java", "src/Main.java", part2Code);
    store.recordSubmission(
      1,
      {
        id: "sub-p2",
        part: 2,
        answer: "PART2_ANS",
        verdict: "correct",
        message: "Right answer!",
        submittedAt: 4000,
      },
      2026,
      { language: "java", entryPath: "src/Main.java", sessionId: sess.id },
    );

    const p1Solutions = store.listSolutions({ day: 1, part: 1 });
    const p2Solutions = store.listSolutions({ day: 1, part: 2 });
    assert.equal(p1Solutions.length, 1);
    assert.equal(p2Solutions.length, 1);
    assert.notEqual(p1Solutions[0].snapshotId, p2Solutions[0].snapshotId);
    assert.match(store.getSnapshot(p1Solutions[0].snapshotId)!.files["src/Main.java"], /PART1_ANS/);
    assert.match(store.getSnapshot(p2Solutions[0].snapshotId)!.files["src/Main.java"], /PART2_ANS/);

    // Help lifecycle + clearHelp retains permanent events.
    const helpId = "help-1";
    store.upsertHelp(1, {
      id: helpId,
      language: "java",
      question: "How does Files.readString work?",
      askedAt: 4100,
      state: "pending",
      part: 2,
      activeFile: "src/Main.java",
      entryPath: "src/Main.java",
      sessionId: sess.id,
    });
    store.upsertHelp(1, {
      id: helpId,
      language: "java",
      question: "How does Files.readString work?",
      askedAt: 4100,
      state: "ready",
      answer: "Use Files.readString(Path.of(...)).",
      kind: "reference",
      topics: ["nio.file.Files"],
      generatedAt: 4350,
      part: 2,
      activeFile: "src/Main.java",
      entryPath: "src/Main.java",
      sessionId: sess.id,
    });
    store.upsertHelp(1, {
      id: "help-2",
      language: "java",
      question: "What causes NPE?",
      askedAt: 4400,
      state: "failed",
      error: "Network error",
      sessionId: sess.id,
    });
    assert.deepEqual(store.clearHelp(1, 2026, { sessionId: sess.id }), []);
    assert.equal(store.getHelp(1).length, 0);

    const helpEvents = store.listActivityEvents({
      day: 1,
      kinds: ["help-asked", "help-answered", "help-failed", "help-cleared"],
    });
    assert.equal(helpEvents.filter((e) => e.kind === "help-asked").length, 2);
    assert.equal(helpEvents.filter((e) => e.kind === "help-answered").length, 1);
    assert.equal(helpEvents.filter((e) => e.kind === "help-failed").length, 1);
    assert.equal(helpEvents.filter((e) => e.kind === "help-cleared").length, 1);

    // Pause + leave session (idempotent) + resetDayStarter pre-reset snapshot.
    const paused = store.pauseSession({
      visitId: sess.id,
      day: 1,
      language: "java",
      part: 2,
      activeMs: 2500,
      at: 4500,
    });
    assert.equal(paused?.activeMs, 2500);
    const left1 = store.leaveSession({
      visitId: sess.id,
      day: 1,
      language: "java",
      part: 2,
      elapsedMs: 4000,
      activeMs: 3200,
      reason: "navigate-back",
      leftAt: 5000,
    });
    const left2 = store.leaveSession({
      visitId: sess.id,
      day: 1,
      language: "java",
      part: 2,
      elapsedMs: 9999,
      activeMs: 9999,
      reason: "unmount",
      leftAt: 6000,
    });
    assert.equal(left1.elapsedMs, 4000);
    assert.equal(left2.elapsedMs, 4000);
    assert.equal(left2.leaveReason, "navigate-back");

    store.resetDayStarter(1, "java", 2026, { sessionId: sess.id });
    const resetEvents = store.listActivityEvents({
      day: 1,
      kinds: ["workspace-reset"],
    });
    assert.equal(resetEvents.length, 1);
    assert.equal(resetEvents[0].snapshotId, p2Solutions[0].snapshotId);

    const summary = store.getActivitySummary({ day: 1 });
    assert.equal(summary.totalSessions, 1);
    assert.equal(summary.totalRuns, 25);
    assert.equal(summary.testRuns, 5);
    assert.equal(summary.compileErrors, 1);
    assert.equal(summary.runtimeErrors, 1);
    assert.equal(summary.helpQuestions, 2);
    assert.equal(summary.helpAnswered, 1);
    assert.equal(summary.submissions, 2);
    assert.equal(summary.solvedSolutions, 2);

    // Multi-thread Promptbook: clearing one thread removes only that thread from day.help
    // while retaining all help events across both threads in aoc_activity_events.
    store.upsertHelp(1, {
      id: "help-t1",
      threadId: "thread-a",
      language: "java",
      question: "Thread A question",
      askedAt: 5100,
      state: "ready",
      answer: "Thread A answer",
      generatedAt: 5200,
    });
    store.upsertHelp(1, {
      id: "help-t2",
      threadId: "thread-b",
      language: "java",
      question: "Thread B question",
      askedAt: 5300,
      state: "ready",
      answer: "Thread B answer",
      generatedAt: 5400,
    });

    const afterThreadAClear = store.clearHelp(1, 2026, {
      sessionId: sess.id,
      threadId: "thread-a",
    });
    assert.equal(afterThreadAClear.length, 1);
    assert.equal(afterThreadAClear[0].id, "help-t2");
    assert.equal(afterThreadAClear[0].threadId, "thread-b");

    const allHelpEvents = store.listActivityEvents({
      day: 1,
      kinds: ["help-asked", "help-answered", "help-cleared"],
    });
    assert.equal(
      allHelpEvents.filter((e) => e.kind === "help-asked").length,
      4,
    );
    assert.equal(
      allHelpEvents.filter((e) => e.kind === "help-answered").length,
      3,
    );
  } finally {
    store.db.close();
  }
});
