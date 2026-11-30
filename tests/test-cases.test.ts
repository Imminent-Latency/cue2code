import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { JudgeResults } from "../components/test-workbench";
import {
  appendTestCase,
  describeSubmissionOutcome,
  diffOutputStrings,
  extractFallbackStdout,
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
    passed: false,
  });
  assert.equal(cases[0].passed, true);
  assert.deepEqual(resultCases({ ...job, kind: "submit" }, []), []);
  assert.deepEqual(
    resultCases({ ...job, result: { compile_error: "missing return" } }, []),
    [],
  );
});

test("resultCases extracts per-case std_output_list, honors compare_result, and extractFallbackStdout handles early failures", () => {
  const runJob: JudgeJob = {
    id: "run-stdout",
    kind: "run",
    state: "complete",
    source: "fixture",
    seq: 1,
    createdAt: 1,
    input: '["h","e","l","l","o"]\n["H","a","n","n","a","h"]',
    result: {
      total_testcases: 2,
      code_answer: ['["o","h","l","l","e"]', '["h","a","n","n","a","H"]', ""],
      expected_code_answer: [
        '["o","l","l","e","h"]',
        '["h","a","n","n","a","H"]',
        "",
      ],
      std_output_list: ["i=0 j=4\ni=1 j=4\n", "", ""],
      compare_result: "01",
    },
  };
  const cases = resultCases(runJob, [{ name: "s", type: "character[]" }]);
  assert.equal(cases.length, 2);
  assert.deepEqual(cases[0], {
    inputs: ['["h","e","l","l","o"]'],
    actual: '["o","h","l","l","e"]',
    expected: '["o","l","l","e","h"]',
    stdout: "i=0 j=4\ni=1 j=4\n",
    passed: false,
  });
  assert.deepEqual(cases[1], {
    inputs: ['["H","a","n","n","a","h"]'],
    actual: '["h","a","n","n","a","H"]',
    expected: '["h","a","n","n","a","H"]',
    passed: true,
  });

  // Early Runtime Error Run job without code_answer uses std_output_list in fallback stdout
  const rteRun: JudgeJob = {
    ...runJob,
    result: {
      runtime_error: "ArrayIndexOutOfBoundsException",
      std_output_list: ["before crash case 1\n", "before crash case 2\n", ""],
    },
  };
  assert.equal(resultCases(rteRun, [{ name: "s", type: "character[]" }]).length, 0);
  assert.equal(
    extractFallbackStdout(rteRun),
    "Case 1:\nbefore crash case 1\n\nCase 2:\nbefore crash case 2",
  );

  // Submit stdout continues to use std_output
  const submitStdout = extractFallbackStdout({
    id: "sub-stdout",
    kind: "submit",
    state: "complete",
    source: "fixture",
    seq: 2,
    createdAt: 2,
    result: { std_output: "debug log line\n" },
  });
  assert.equal(submitStdout, "debug log line\n");
});

test("diffOutputStrings highlights localized mismatches and bounds oversized strings", () => {
  const same = diffOutputStrings("[1,2]", "[1,2]");
  assert.equal(same.hasDiff, false);
  assert.deepEqual(same.actual, [{ text: "[1,2]", kind: "equal" }]);

  const reverseDiff = diffOutputStrings(
    '["o","h","l","l","e"]',
    '["o","l","l","e","h"]',
  );
  assert.equal(reverseDiff.hasDiff, true);
  assert.equal(
    reverseDiff.actual.map((s) => s.text).join(""),
    '["o","h","l","l","e"]',
  );
  assert.equal(
    reverseDiff.expected.map((s) => s.text).join(""),
    '["o","l","l","e","h"]',
  );
  assert.ok(reverseDiff.actual.some((s) => s.kind === "diff" && s.text.includes("h")));
  assert.ok(
    reverseDiff.expected.some((s) => s.kind === "diff" && s.text.includes("h")),
  );

  // Oversized unspaced strings fall back safely without excessive memory/time
  const hugeA = "x".repeat(800) + "A" + "y".repeat(400);
  const hugeB = "x".repeat(800) + "B" + "z".repeat(400);
  const hugeDiff = diffOutputStrings(hugeA, hugeB);
  assert.equal(hugeDiff.hasDiff, true);
  assert.equal(hugeDiff.actual.map((s) => s.text).join(""), hugeA);
  assert.equal(hugeDiff.expected.map((s) => s.text).join(""), hugeB);
});

test("JudgeResults renders per-case Stdout, pass/fail indicators, Diff toggle, and mismatch marks", () => {
  const runJob: JudgeJob = {
    id: "run-ui",
    kind: "run",
    state: "complete",
    source: "class Solution { public void reverseString(char[] s) {} }",
    seq: 2,
    createdAt: 2000,
    input: '["h","e","l","l","o"]\n["H","a","n","n","a","h"]',
    summary: { verdict: "Wrong Answer" },
    result: {
      state: "SUCCESS",
      status_code: 10,
      status_msg: "Accepted",
      correct_answer: false,
      total_correct: 1,
      total_testcases: 2,
      code_answer: ['["o","h","l","l","e"]', '["h","a","n","n","a","H"]', ""],
      expected_code_answer: [
        '["o","l","l","e","h"]',
        '["h","a","n","n","a","H"]',
        "",
      ],
      std_output_list: ["i=0 j=4\ni=1 j=4\ni=2 j=3\n", "", ""],
      compare_result: "01",
    },
  };
  const html = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(JudgeResults, {
        jobs: [runJob],
        problem: {
          ...demoProblem,
          javaStarter: "class Solution { public void reverseString(char[] s) {} }",
          exampleInputs: { raw: '["h","e","l","l","o"]' },
        },
      }),
    ),
  );
  assert.match(html, />Stdout<\/span>/);
  assert.match(html, /i=0 j=4/);
  assert.match(html, /class="[^"]*case-status-fail/);
  assert.match(html, /class="[^"]*case-status-pass/);
  assert.match(html, /class="diff-toggle active"[^>]*>Diff<\/button>/);
  assert.match(html, /<mark class="output-diff-actual">/);
  assert.match(html, /<mark class="output-diff-expected">/);
});
