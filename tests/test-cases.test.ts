import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { JudgeResults } from "../components/test-workbench";
import {
  appendTestCase,
  describeSubmissionOutcome,
  formatFailingTestInput,
  submissionTestCase,
  testParameters,
  splitTestCases,
  resultCases,
} from "../lib/test-cases";
import { demoProblem } from "../lib/demo";
import type { JudgeJob } from "../lib/types";

test("test-case grouping preserves method argument order and falls back for custom input", () => {
  const p = {
    ...demoProblem,
    javaStarter:
      "class Solution { public int[] twoSum(int[] nums, int target) { } }",
  };
  const params = testParameters(p);
  assert.deepEqual(params, [
    { name: "nums", type: "int[]" },
    { name: "target", type: "int" },
  ]);
  const raw = "[2,7,11,15]\n9\n[3,3]\n6";
  const cases = splitTestCases(raw, params.length)!;
  assert.deepEqual(cases, [
    ["[2,7,11,15]", "9"],
    ["[3,3]", "6"],
  ]);
  assert.equal(cases.flat().join("\n"), raw);
  assert.equal(splitTestCases("[1,2]\n3\n[4,5]", 2), undefined);
  assert.equal(splitTestCases("[1,2]\n\n3", 1), undefined);
  assert.equal(splitTestCases("[1,2]\n", 1), undefined);
  assert.deepEqual(
    testParameters({ ...p, metadata: { systemdesign: true } }),
    [],
  );
  assert.deepEqual(
    testParameters({
      ...p,
      javaStarter: "public List<Integer> f(Map<String, Integer> map, int k) {}",
    }),
    [
      { name: "map", type: "Map<String, Integer>" },
      { name: "k", type: "int" },
    ],
  );
});

const failedSubmission: JudgeJob = {
  id: "failed-submission",
  kind: "submit",
  state: "complete",
  source: "fixture",
  seq: 1,
  createdAt: 1,
  summary: { verdict: "Wrong Answer" },
  result: { status_code: 11, last_testcase: '"badc"\n"baba"' },
};

test("only complete, exposed failing submission inputs can be reused", () => {
  assert.equal(submissionTestCase(failedSubmission, 2), '"badc"\n"baba"');
  for (const last_testcase of [
    undefined,
    null,
    [],
    "",
    "Hidden",
    "[1,2,...]",
    '"one argument"',
  ])
    assert.equal(
      submissionTestCase({ ...failedSubmission, result: { last_testcase } }, 2),
      undefined,
    );
  for (const job of [
    { ...failedSubmission, kind: "run" as const },
    { ...failedSubmission, state: "judging" },
    { ...failedSubmission, summary: { verdict: "Accepted" } },
    {
      ...failedSubmission,
      result: { ...failedSubmission.result, status_code: 10 },
    },
  ])
    assert.equal(submissionTestCase(job, 2), undefined);
  assert.equal(
    submissionTestCase(
      { ...failedSubmission, result: { last_testcase: '""\r\n"a\\nb"\r\n' } },
      2,
    ),
    '""\n"a\\nb"',
  );
  assert.equal(
    submissionTestCase(
      { ...failedSubmission, result: { last_testcase: "9007199254740993" } },
      1,
    ),
    "9007199254740993",
  );
});

test("adding a failure preserves existing cases, selects the new case and prevents duplicates", () => {
  const input = '"egg"\n"add"\n"foo"\n"bar"';
  const incoming = submissionTestCase(failedSubmission, 2)!;
  const added = appendTestCase(input, incoming, 2);
  assert.deepEqual(added, {
    input: input + "\n" + incoming,
    index: 2,
    existing: false,
  });
  assert.ok(!("error" in added));
  assert.deepEqual(appendTestCase(added.input, incoming, 2), {
    ...added,
    existing: true,
  });
  assert.deepEqual(appendTestCase("", incoming, 2), {
    input: incoming,
    index: 0,
    existing: false,
  });
  assert.deepEqual(appendTestCase(input + "\r\n", incoming, 2), added);
  assert.equal(
    (appendTestCase('"incomplete"', incoming, 2) as any).reason,
    "invalid-current",
  );
  assert.equal(
    (appendTestCase(Array(50).fill('"egg"\n"add"').join("\n"), incoming, 2) as any).reason,
    "max-cases",
  );
  assert.equal(
    (appendTestCase('"' + "a".repeat(100_000) + '"\n"b"', incoming, 2) as any).reason,
    "size-limit",
  );
});

test("describeSubmissionOutcome, formatFailingTestInput, and JudgeResults surface verdicts cleanly and never show red size-limit errors", () => {
  const largeCase = `[${Array(50_000).fill("12345").join(",")}]`;
  const tleJob: JudgeJob = {
    id: "tle-job",
    kind: "submit",
    state: "complete",
    source: "class Solution { public int maxArea(int[] height) { return 0; } }",
    seq: 4,
    createdAt: 1000,
    summary: { verdict: "Time Limit Exceeded" },
    result: {
      status_code: 14,
      status_msg: "Time Limit Exceeded",
      total_correct: 59,
      total_testcases: 65,
      status_runtime: "N/A",
      status_memory: "N/A",
      last_testcase: largeCase,
      expected_output: "721777500",
    },
  };

  const tleOutcome = describeSubmissionOutcome(tleJob);
  assert.equal(tleOutcome.accepted, false);
  assert.equal(tleOutcome.isFailedVerdict, true);
  assert.equal(tleOutcome.showRuntime, false);
  assert.equal(tleOutcome.showMemory, false);
  assert.equal(tleOutcome.failedCaseNumber, 60);
  assert.equal(
    tleOutcome.verdictNote,
    "Your submission exceeded LeetCode's time limit on test case 60 of 65.",
  );

  const preview = formatFailingTestInput(largeCase, 4000);
  assert.equal(preview.truncated, true);
  assert.equal(preview.totalChars, largeCase.length);
  assert.equal(preview.preview.length, 4001);

  assert.equal(
    describeSubmissionOutcome({
      ...tleJob,
      summary: { verdict: "Memory Limit Exceeded" },
    }).verdictNote,
    "Your submission exceeded LeetCode's memory limit on test case 60 of 65.",
  );
  assert.equal(
    describeSubmissionOutcome({
      ...tleJob,
      summary: { verdict: "Wrong Answer" },
    }).verdictNote,
    "Your submission returned an incorrect answer on test case 60 of 65.",
  );
  assert.equal(
    describeSubmissionOutcome({
      ...tleJob,
      summary: { verdict: "Output Limit Exceeded" },
    }).verdictNote,
    "Your submission exceeded LeetCode's output limit on test case 60 of 65.",
  );
  assert.equal(
    describeSubmissionOutcome({
      ...tleJob,
      summary: { verdict: "Runtime Error" },
      result: { total_correct: 3, total_testcases: 10 },
    }).verdictNote,
    "Your submission stopped with a runtime error on LeetCode's judge on test case 4 of 10.",
  );
  assert.equal(
    describeSubmissionOutcome({
      ...tleJob,
      summary: { verdict: "Compile Error" },
      result: { full_compile_error: "cannot find symbol" },
    }).verdictNote,
    undefined,
  );
  assert.equal(
    describeSubmissionOutcome({
      ...tleJob,
      summary: { verdict: "Accepted" },
      result: { status_runtime: "4 ms", status_memory: "57.2 MB" },
    }).accepted,
    true,
  );

  const html = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(JudgeResults, {
        jobs: [tleJob],
        problem: {
          ...demoProblem,
          javaStarter: "class Solution { public int maxArea(int[] height) { } }",
        },
        testInput: "[1,8,6,2,5,4,8,3,7]",
        onAddTestCase: () => {},
      }),
    ),
  );
  assert.match(html, /class="error-text"[^>]*>.*Time Limit Exceeded/);
  assert.match(html, /exceeded LeetCode&#x27;s time limit on test case 60 of 65/);
  assert.doesNotMatch(html, />N\/A<\/strong>\s*(runtime|memory)/);
  assert.match(html, /Too large for Run/);
  assert.match(html, /class="small failing-case-note"/);
  assert.doesNotMatch(html, /class="small error-text"[^>]*>Too large/);
  assert.match(html, /Show full input/);
});

test("per-case results use the original run input and exclude LeetCode's trailing sentinel", () => {
  const job: JudgeJob = {
    id: "fixture",
    kind: "run",
    state: "complete",
    source: "fixture",
    seq: 1,
    createdAt: 1,
    input: "[2,7]\n9\n[3,3]\n6",
    result: {
      total_testcases: 2,
      code_answer: ["[0,1]", "[1,0]", ""],
      expected_code_answer: ["[0,1]", "[0,1]", ""],
    },
  };
  const cases = resultCases(job, [
    { name: "nums", type: "int[]" },
    { name: "target", type: "int" },
  ]);
  assert.equal(cases.length, 2);
  assert.deepEqual(cases[1], {
    inputs: ["[3,3]", "6"],
    actual: "[1,0]",
    expected: "[0,1]",
  });
  assert.deepEqual(resultCases({ ...job, kind: "submit" }, []), []);
  assert.deepEqual(
    resultCases({ ...job, result: { compile_error: "missing return" } }, []),
    [],
  );
});
