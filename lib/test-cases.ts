import type { Problem, JudgeJob } from "./types";
export type Parameter = { name: string; type: string };
function splitTopLevelParams(paramsText: string): string[] {
  const parts: string[] = [];
  let depth = 0,
    start = 0;
  for (let i = 0; i < paramsText.length; i++) {
    const c = paramsText[i];
    if (c === "<" || c === "(" || c === "[") depth++;
    if (c === ">" || c === ")" || c === "]") depth = Math.max(0, depth - 1);
    if (c === "," && depth === 0) {
      parts.push(paramsText.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(paramsText.slice(start));
  return parts;
}

export function testParameters(problem: Problem): Parameter[] {
  if (problem.metadata?.systemdesign) return [];
  if (problem.metadata?.params?.length) return problem.metadata.params;
  // Legacy saved attempts lack metadata. Only fall back to a simple public
  // method signature; unsupported designs keep the raw-input editor.
  const javaSig = problem.javaStarter?.trim()
    ? /public\s+(?:static\s+)?[\w<>?,.\[\] ]+\s+\w+\s*\(([^)]*)\)/.exec(
        problem.javaStarter,
      )
    : null;
  if (javaSig?.[1]?.trim()) {
    const params = splitTopLevelParams(javaSig[1]).map((p) =>
      /^\s*(.+?)\s+([\w$]+)\s*$/.exec(p),
    );
    return params.every(Boolean)
      ? params.map((p) => ({ type: p![1].trim(), name: p![2] }))
      : [];
  }
  const cppSource = problem.cppStarter
    ?.replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  if (!cppSource?.trim()) return [];
  const cppClass = /class\s+Solution\b[\s\S]*?public\s*:([\s\S]*)/.exec(
    cppSource,
  );
  const cppBody = cppClass?.[1] ?? cppSource;
  const cppSig =
    /(?:^|\n)\s*(?:virtual\s+|static\s+|inline\s+|constexpr\s+)*[\w:<> *&]+\s+[\w~]+\s*\(([^)]*)\)/.exec(
      cppBody,
    );
  if (!cppSig?.[1]?.trim()) return [];
  const cppParams = splitTopLevelParams(cppSig[1]).map((p) =>
    /^\s*(.+?[*&\s])\s*([A-Za-z_]\w*)\s*(?:=\s*[^,]+)?$/.exec(p),
  );
  return cppParams.every(Boolean)
    ? cppParams.map((p) => ({ type: p![1].trim(), name: p![2] }))
    : [];
}
export function splitTestCases(
  raw: string,
  count: number,
): string[][] | undefined {
  const lines = raw.split(/\r?\n/);
  if (
    !raw.trim() ||
    !count ||
    lines.length % count ||
    lines.some((l) => !l.trim())
  )
    return;
  return Array.from({ length: lines.length / count }, (_, i) =>
    lines.slice(i * count, (i + 1) * count),
  );
}
export type RunResultCase = {
  actual: string;
  expected: string | undefined;
  inputs: string[] | undefined;
  stdout?: string;
  passed?: boolean;
};

export function resultCases(
  job: JudgeJob,
  params: Parameter[],
): RunResultCase[] {
  if (job.kind !== "run" || !Array.isArray(job.result?.code_answer)) return [];
  const actual = job.result.code_answer as unknown[];
  const expected = Array.isArray(job.result.expected_code_answer)
    ? job.result.expected_code_answer
    : [];
  const stdOutputs = Array.isArray(job.result.std_output_list)
    ? (job.result.std_output_list as unknown[])
    : Array.isArray(job.result.code_output)
      ? (job.result.code_output as unknown[])
      : [];
  const compareResult =
    typeof job.result.compare_result === "string"
      ? job.result.compare_result
      : undefined;
  const count =
    typeof job.result.total_testcases === "number"
      ? job.result.total_testcases
      : actual.length;
  const inputs = splitTestCases(job.input ?? "", params.length);
  return actual.slice(0, count).map((value, i) => {
    const actualStr = typeof value === "string" ? value : JSON.stringify(value);
    const expectedStr =
      expected[i] === undefined
        ? undefined
        : typeof expected[i] === "string"
          ? (expected[i] as string)
          : JSON.stringify(expected[i]);
    const rawStdout = stdOutputs[i];
    const stdoutStr =
      rawStdout === undefined || rawStdout === null
        ? ""
        : typeof rawStdout === "string"
          ? rawStdout
          : JSON.stringify(rawStdout);
    let passed: boolean | undefined;
    if (
      compareResult &&
      i < compareResult.length &&
      (compareResult[i] === "1" || compareResult[i] === "0")
    ) {
      passed = compareResult[i] === "1";
    } else if (expectedStr !== undefined) {
      passed = actualStr === expectedStr;
    } else if (job.result?.correct_answer === true) {
      passed = true;
    }
    return {
      actual: actualStr,
      expected: expectedStr,
      inputs: inputs?.[i],
      ...(stdoutStr.length > 0 ? { stdout: stdoutStr } : {}),
      ...(passed !== undefined ? { passed } : {}),
    };
  });
}

export function extractFallbackStdout(job: JudgeJob): string | undefined {
  const result = job.result;
  if (!result) return undefined;
  if (result.std_output !== undefined && result.std_output !== null) {
    const text =
      typeof result.std_output === "string"
        ? result.std_output
        : JSON.stringify(result.std_output, null, 2);
    if (text.length > 0) return text;
  }
  if (!Array.isArray(result.std_output_list)) return undefined;
  const entries = (result.std_output_list as unknown[])
    .map((entry, idx) => ({
      idx,
      text:
        entry === undefined || entry === null
          ? ""
          : typeof entry === "string"
            ? entry
            : JSON.stringify(entry, null, 2),
    }))
    .filter((entry) => entry.text.length > 0);
  if (entries.length === 0) return undefined;
  if (entries.length === 1) return entries[0].text;
  return entries
    .map((entry) => `Case ${entry.idx + 1}:\n${entry.text.replace(/\r?\n$/, "")}`)
    .join("\n\n");
}

export type DiffSegment = {
  text: string;
  kind: "equal" | "diff";
};

export type OutputDiff = {
  actual: DiffSegment[];
  expected: DiffSegment[];
  hasDiff: boolean;
};

const LCS_CELL_BUDGET = 250_000;

function coalesceSegments(segments: DiffSegment[]): DiffSegment[] {
  const out: DiffSegment[] = [];
  for (const seg of segments) {
    if (!seg.text) continue;
    const prev = out.at(-1);
    if (prev && prev.kind === seg.kind) prev.text += seg.text;
    else out.push({ ...seg });
  }
  return out;
}

function lcsDiffSequences<T>(
  a: readonly T[],
  b: readonly T[],
  toText: (item: T) => string,
): { actual: DiffSegment[]; expected: DiffSegment[] } {
  const m = a.length;
  const n = b.length;
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextRowOff = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
      } else {
        const down = dp[nextRowOff + j];
        const right = dp[rowOff + j + 1];
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }
  const actualSegs: DiffSegment[] = [];
  const expectedSegs: DiffSegment[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      actualSegs.push({ text: toText(a[i]), kind: "equal" });
      expectedSegs.push({ text: toText(b[j]), kind: "equal" });
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      actualSegs.push({ text: toText(a[i]), kind: "diff" });
      i++;
    } else {
      expectedSegs.push({ text: toText(b[j]), kind: "diff" });
      j++;
    }
  }
  while (i < m) {
    actualSegs.push({ text: toText(a[i]), kind: "diff" });
    i++;
  }
  while (j < n) {
    expectedSegs.push({ text: toText(b[j]), kind: "diff" });
    j++;
  }
  return { actual: actualSegs, expected: expectedSegs };
}

export function diffOutputStrings(
  actual: string,
  expected: string,
): OutputDiff {
  if (actual === expected) {
    return {
      actual: actual ? [{ text: actual, kind: "equal" }] : [],
      expected: expected ? [{ text: expected, kind: "equal" }] : [],
      hasDiff: false,
    };
  }
  let prefix = 0;
  const minLen = Math.min(actual.length, expected.length);
  while (prefix < minLen && actual.charCodeAt(prefix) === expected.charCodeAt(prefix)) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    actual.charCodeAt(actual.length - 1 - suffix) ===
      expected.charCodeAt(expected.length - 1 - suffix)
  ) {
    suffix++;
  }
  const prefixText = actual.slice(0, prefix);
  const suffixText = suffix > 0 ? actual.slice(actual.length - suffix) : "";
  const aMid = actual.slice(prefix, actual.length - suffix);
  const bMid = expected.slice(prefix, expected.length - suffix);

  let midActual: DiffSegment[];
  let midExpected: DiffSegment[];
  if (aMid.length * bMid.length <= LCS_CELL_BUDGET) {
    const aChars = [...aMid];
    const bChars = [...bMid];
    const res = lcsDiffSequences(aChars, bChars, (c) => c);
    midActual = res.actual;
    midExpected = res.expected;
  } else {
    const tokenRe = /"[^"]*"|-?\d+(?:\.\d+)?|\s+|[^\s\w"]+|\w+/g;
    const aTokens = aMid.match(tokenRe) ?? (aMid ? [aMid] : []);
    const bTokens = bMid.match(tokenRe) ?? (bMid ? [bMid] : []);
    if (aTokens.length * bTokens.length <= LCS_CELL_BUDGET) {
      const res = lcsDiffSequences(aTokens, bTokens, (t) => t);
      midActual = res.actual;
      midExpected = res.expected;
    } else {
      midActual = aMid ? [{ text: aMid, kind: "diff" }] : [];
      midExpected = bMid ? [{ text: bMid, kind: "diff" }] : [];
    }
  }

  return {
    actual: coalesceSegments([
      ...(prefixText ? [{ text: prefixText, kind: "equal" as const }] : []),
      ...midActual,
      ...(suffixText ? [{ text: suffixText, kind: "equal" as const }] : []),
    ]),
    expected: coalesceSegments([
      ...(prefixText ? [{ text: prefixText, kind: "equal" as const }] : []),
      ...midExpected,
      ...(suffixText ? [{ text: suffixText, kind: "equal" as const }] : []),
    ]),
    hasDiff: true,
  };
}

// Only offer runnable input actually returned by the judge, never hidden or
// truncated display text. Preserve numeric precision and quoted string values.
export function submissionTestCase(job: JudgeJob, parameterCount: number) {
  if (
    job.kind !== "submit" ||
    job.state !== "complete" ||
    job.summary?.verdict === "Accepted" ||
    job.result?.status_code === 10 ||
    typeof job.result?.last_testcase !== "string"
  )
    return;
  const raw = job.result.last_testcase.replace(/\r\n/g, "\n").trim();
  const lines = raw.split("\n");
  if (!raw || (parameterCount && lines.length !== parameterCount)) return;
  try {
    for (const line of lines) JSON.parse(line);
  } catch {
    return;
  }
  return raw;
}

export const MAX_TEST_INPUT_CHARS = 100_000;
export const MAX_TEST_CASE_PREVIEW_CHARS = 4_000;

export type AppendTestCaseErrorReason =
  | "invalid-current"
  | "max-cases"
  | "size-limit";

export function appendTestCase(
  current: string,
  incoming: string,
  parameterCount: number,
):
  | { input: string; index: number; existing: boolean }
  | { error: string; reason: AppendTestCaseErrorReason } {
  const raw = current.replace(/\r\n/g, "\n").trim();
  const cases = raw ? splitTestCases(raw, parameterCount) : [];
  if (parameterCount && !cases)
    return {
      error:
        "Finish or fix your current local Run test inputs before adding another case.",
      reason: "invalid-current",
    };
  const key = (value: string) =>
    value
      .split("\n")
      .map((line) => line.trim())
      .join("\n");
  const index = parameterCount
    ? cases!.findIndex((value) => key(value.join("\n")) === key(incoming))
    : raw === incoming
      ? 0
      : -1;
  if (index >= 0) return { input: current, index, existing: true };
  if (cases && cases.length >= 50)
    return {
      error: "Remove a local Run test case before adding another (50 maximum).",
      reason: "max-cases",
    };
  const input = raw ? raw + "\n" + incoming : incoming;
  if (input.length > MAX_TEST_INPUT_CHARS)
    return {
      error: "Too large to add to local Run test cases (100 KB limit).",
      reason: "size-limit",
    };
  return { input, index: cases?.length ?? 0, existing: false };
}

export function formatFailingTestInput(
  raw: string,
  maxChars = MAX_TEST_CASE_PREVIEW_CHARS,
): { preview: string; truncated: boolean; totalChars: number } {
  if (raw.length <= maxChars) {
    return { preview: raw, truncated: false, totalChars: raw.length };
  }
  return {
    preview: `${raw.slice(0, maxChars)}…`,
    truncated: true,
    totalChars: raw.length,
  };
}

export type SubmissionOutcome = {
  pending: boolean;
  accepted: boolean;
  verdictLabel: string;
  errorDetail: unknown;
  isFailedVerdict: boolean;
  showRuntime: boolean;
  showMemory: boolean;
  failedCaseNumber?: number;
  verdictNote?: string;
};

export function describeSubmissionOutcome(job: JudgeJob): SubmissionOutcome {
  const result = job.result;
  const pending = ["sending", "judging"].includes(job.state);
  const accepted =
    job.state === "complete" && job.summary?.verdict === "Accepted";
  const verdictLabel =
    job.summary?.verdict ??
    (job.state === "unknown"
      ? "Outcome unknown"
      : job.state === "sending"
        ? "Sending to LeetCode…"
        : job.state === "judging"
          ? "Running tests…"
          : "No verdict returned");
  const errorDetail =
    result?.full_compile_error ??
    result?.compile_error ??
    result?.full_runtime_error ??
    result?.runtime_error ??
    job.error;
  const isFailedVerdict =
    !pending &&
    !accepted &&
    (Boolean(errorDetail) ||
      Boolean(job.summary?.verdict) ||
      job.state === "failed");
  const showRuntime = Boolean(
    result?.status_runtime &&
      !/^n\/a$/i.test(String(result.status_runtime).trim()),
  );
  const showMemory = Boolean(
    result?.status_memory &&
      !/^n\/a$/i.test(String(result.status_memory).trim()),
  );
  const totalCases =
    typeof result?.total_testcases === "number" && result.total_testcases > 0
      ? result.total_testcases
      : undefined;
  const totalCorrect =
    typeof result?.total_correct === "number"
      ? result.total_correct
      : undefined;
  const failedCaseNumber =
    totalCases !== undefined && totalCorrect !== undefined
      ? Math.min(totalCorrect + 1, totalCases)
      : undefined;
  const caseSuffix =
    failedCaseNumber !== undefined && totalCases !== undefined
      ? ` on test case ${failedCaseNumber} of ${totalCases}`
      : "";

  let verdictNote: string | undefined;
  if (!pending && !accepted) {
    if (/time limit exceeded/i.test(verdictLabel)) {
      verdictNote = `Your submission exceeded LeetCode's time limit${caseSuffix}.`;
    } else if (/memory limit exceeded/i.test(verdictLabel)) {
      verdictNote = `Your submission exceeded LeetCode's memory limit${caseSuffix}.`;
    } else if (/output limit exceeded/i.test(verdictLabel)) {
      verdictNote = `Your submission exceeded LeetCode's output limit${caseSuffix}.`;
    } else if (/wrong answer/i.test(verdictLabel)) {
      verdictNote = `Your submission returned an incorrect answer${caseSuffix}.`;
    } else if (/runtime error/i.test(verdictLabel) && !errorDetail) {
      verdictNote = `Your submission stopped with a runtime error on LeetCode's judge${caseSuffix}.`;
    } else if (/compile error/i.test(verdictLabel) && !errorDetail) {
      verdictNote = "Your submission failed to compile on LeetCode's judge.";
    } else if (/internal error|timeout/i.test(verdictLabel)) {
      verdictNote =
        "LeetCode's judge did not finish evaluating this submission cleanly.";
    }
  }

  return {
    pending,
    accepted,
    verdictLabel,
    errorDetail,
    isFailedVerdict,
    showRuntime,
    showMemory,
    failedCaseNumber,
    verdictNote,
  };
}
