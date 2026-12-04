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
  assert.match(initial.sources.java, /public class Solution/);
  assert.match(initial.sources.cpp, /class Solution/);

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
