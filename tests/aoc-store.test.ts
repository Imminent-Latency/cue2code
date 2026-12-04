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
