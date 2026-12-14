---
feature: "[[features/assessment-and-recording]]"
type: component
files:
  - lib/test-cases.ts
  - components/test-workbench.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]]"
depends_on:
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
related:
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
aliases:
  - "Test Cases and Judge Workbench"
summary: "Parses LeetCode problem parameter signatures, validates and edits multi-case test inputs, diffs expected vs. actual judge outputs with bounded LCS, and renders run/submission verdict histories with failing-case promotion (lib/test-cases.ts, components/test-workbench.tsx)."
---

# Test Cases and Judge Workbench

> [!abstract] At a glance
> `TestCases` adapts to LeetCode parameter schemas with structured per-case tabs while falling back cleanly to raw text when signatures cannot be parsed. `JudgeResults` computes bounded character or token LCS output diffs and lets users promote failing submission cases straight into their test set.

## Responsibility
Parses LeetCode problem parameter signatures, validates and edits multi-case test inputs, diffs expected vs. actual judge outputs with bounded LCS, and renders run/submission verdict histories with failing-case promotion (`lib/test-cases.ts`, `components/test-workbench.tsx`).

## Architecture & Flow

```mermaid
flowchart TD
    UI[test-cases-and-judge-workbench] --> WS[workspace-controller]
    UI --> LC[leetcode-bridge-and-catalog]
    UI --> API[attempt-api-and-lifecycle]
    class UI,WS,LC,API internal-link;
```

## Internal Logic

### Test Input Parsing, Diffing & Verdict Helpers (`lib/test-cases.ts`)
- **`testParameters(problem)`**:
  - Returns `[]` for `problem.metadata?.systemdesign`.
  - Uses `problem.metadata?.params` when present; otherwise falls back for legacy attempts by extracting `public` Java method parameters (`javaStarter`) or `class Solution` `public:` C++ method parameters (`cppStarter`, after stripping comments) via depth-aware `splitTopLevelParams()`. Returns `[]` when unsupported so the UI stays in raw-input mode.
- **`splitTestCases(raw, count)`**: Splits `raw` on `\r?\n` and groups into `count`-line chunks only when `raw.trim()` is non-empty, `count > 0`, `lines.length % count === 0`, and no blank lines appear.
- **`resultCases(job, params)`**: For `job.kind === "run"` with `result.code_answer[]`, aligns `code_answer`, `expected_code_answer`, `std_output_list` (fallback `code_output`), `compare_result` bitstring (`"1"`/`"0"`), `total_testcases`, and `splitTestCases(job.input, params.length)`. Determines `passed` via `compare_result[i]`, else `actualStr === expectedStr`, else `result.correct_answer === true`.
- **`extractFallbackStdout(job)`**: Formats `result.std_output` or joins non-empty `result.std_output_list` entries (`Case {idx + 1}:`).
- **`diffOutputStrings(actual, expected)`**: Strips common prefix and suffix code units, then runs an `Int32Array` DP LCS diff (`LCS_CELL_BUDGET = 250_000`) over characters if `aMid.length * bMid.length <= 250_000`, otherwise over regex-tokenized chunks (`/"[^"]*"|-?\d+(?:\.\d+)?|\s+|[^\s\w"]+|\w+/g`), or degrades to coarse `"diff"` spans if both exceed the budget, coalescing adjacent same-kind `DiffSegment`s.
- **`submissionTestCase(job, parameterCount)`**: Extracts `result.last_testcase` from failed completed `"submit"` jobs (`verdict !== "Accepted"` and `status_code !== 10`) only when line count matches `parameterCount` (if non-zero) and every line passes `JSON.parse(line)`.
- **`appendTestCase(current, incoming, parameterCount)`**: Deduplicates normalized test cases (`existing: true` + `index`), enforces a `50`-case cap (`reason: "max-cases"`), and enforces `MAX_TEST_INPUT_CHARS` (`100_000`, `reason: "size-limit"`).
- **`formatFailingTestInput(raw, maxChars = MAX_TEST_CASE_PREVIEW_CHARS)`**: Caps inline previews at `4_000` chars with `…`.
- **`describeSubmissionOutcome(job)`**: Computes `pending` (`"sending" | "judging"`), `accepted`, `verdictLabel`, prioritized `errorDetail` (`full_compile_error ?? compile_error ?? full_runtime_error ?? runtime_error ?? job.error`), `isFailedVerdict`, `showRuntime`/`showMemory` (excluding `"n/a"`), `failedCaseNumber` (`Math.min(totalCorrect + 1, totalCases)`), and contextual `verdictNote` strings (TLE, MLE, OLE, Wrong Answer, Runtime/Compile Error, Internal Error/Timeout).

### Workbench Components (`components/test-workbench.tsx`)
- **`TestCases`**:
  - Switches between structured Mantine `Tabs` (`Case 1..N` with per-parameter `TextInput`s, `+` clone-add up to 50 cases, `Remove case`, and `Reset examples`) and a `Raw input` `Textarea` (`raw` toggle disabled when `cases` is `undefined`).
  - Syncs `cases` from `value` only when `value !== cases?.flat().join("\n")` so partially cleared parameter fields do not eject the user into raw mode mid-edit.
- **`JudgeResults`**:
  - Defaults selection to the latest `JudgeJob` (updates when `jobs.at(-1)?.id` changes) with a reverse-chronological `Select` history picker.
  - Displays status icons (`LoaderCircle` / `CheckCircle2` / `AlertCircle`), pass/total counts, runtime/memory stats, `verdictNote`, compiler/runtime errors, per-case `Tabs` with optional `Diff` toggle (`<mark className="output-diff-actual|expected">`), `last_testcase` preview/expand + `"Add to test cases"` / `"View in test cases"` integration via `onAddTestCase`, fallback `Console output`, `"unknown"` job warning, `sourceVerification` status (`matches && questionMatches`), collapsible submitted code snapshot, and external LeetCode submission link.

## Key Exports
- `lib/test-cases.ts`: `Parameter`, `RunResultCase`, `DiffSegment`, `OutputDiff`, `AppendTestCaseErrorReason`, `SubmissionOutcome`, `MAX_TEST_INPUT_CHARS`, `MAX_TEST_CASE_PREVIEW_CHARS`, `testParameters`, `splitTestCases`, `resultCases`, `extractFallbackStdout`, `diffOutputStrings`, `submissionTestCase`, `appendTestCase`, `formatFailingTestInput`, `describeSubmissionOutcome`
- `components/test-workbench.tsx`: `TestCases`, `JudgeResults`

## Relationships
- **Depends on**: [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]] (`JudgeJob`, `Problem`)
