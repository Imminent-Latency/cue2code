import { test } from "node:test";
import assert from "node:assert/strict";
import { GET as getAoc, POST as postAoc } from "../app/api/aoc/route";
import { GET as getAocDay } from "../app/api/aoc/day/[day]/route";
import { POST as postAocRun } from "../app/api/aoc/run/route";
import { findJavaToolchain } from "../lib/aoc-runner";

process.env.DUO_DATABASE = ":memory:";
process.env.DUO_AOC_DATABASE = ":memory:";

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

test("AoC API routes enforce localRequest, load day records, save code/input/examples/submissions, and run locally", async () => {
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
  assert.ok(dayJson.starters.java.includes("part1"));

  const saveInputRes = await postAoc(
    makeReq("http://127.0.0.1:4318/api/aoc", {
      action: "save-input",
      day: 1,
      input: "10\n20\n",
      source: "manual",
    }),
  );
  assert.equal(saveInputRes.status, 200);
  assert.equal((await saveInputRes.json()).day.puzzleInput, "10\n20\n");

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
    const runRes = await postAocRun(
      makeReq("http://127.0.0.1:4318/api/aoc/run", {
        action: "run",
        runId: "api-test-run-1",
        day: 1,
        part: 1,
        language: "java",
        source: `public class Solution { public Object part1(String input) { return input.trim().lines().mapToInt(Integer::parseInt).sum(); } }`,
        targets: [{ kind: "puzzle", label: "Puzzle Input", input: "10\n20\n" }],
      }),
    );
    assert.equal(runRes.status, 200);
    const runJson = await runRes.json();
    assert.equal(runJson.results[0].status, "ok");
    assert.equal(runJson.results[0].answer, "30");
    assert.equal(runJson.day.runs.length, 1);
  }
});
