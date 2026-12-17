import type { LanguageId } from "./languages";
import type { JudgeJob } from "./types";
import type { BrowserRunRequest, BrowserRunResponse } from "./browser-runtimes/runner";

const suite = [[8, 3, 5, 3, 8], [2], [4, 5, 6], [0, 0], [9, 8, 7, 9, 7]];
const marker = "C2C_DEMO_RESULT=";

function readCases(input: string): number[][] {
  const rows = input.trim().split(/\r?\n/);
  if (rows.length > 50) throw new Error("Run up to 50 test cases at once.");
  return rows.map(line => {
    let values;
    try { values = JSON.parse(line); } catch { /* Validated below. */ }
    if (!Array.isArray(values) || !values.length || values.length > 10000 ||
        !values.every(n => Number.isInteger(n) && n >= 0 && n <= 1000000)) {
      throw new Error("Enter one JSON array per line with 1–10,000 integer readings between 0 and 1,000,000.");
    }
    return values;
  });
}

function program(language: LanguageId, source: string, cases: number[][]): BrowserRunRequest {
  const calls = (render: (items: string) => string) => cases.map(row => render(row.join(","))).join("\n");
  let code: string;
  switch (language) {
    case "java":
      return { language, entryPath: "Main.java", files: { "Solution.java": source }, code:
        `public class Main { public static void main(String[] args) {\n${calls(v => `System.out.println("${marker}" + new Solution().firstRepeated(new int[]{${v}}));`)}\n} }` };
    case "cpp":
      code = `#include <iostream>\n#include <vector>\n#include <unordered_set>\n#include <unordered_map>\n#include <algorithm>\nusing namespace std;\n${source}\nint main() {\n${calls(v => `{ vector<int> readings{${v}}; cout << "${marker}" << Solution().firstRepeated(readings) << endl; }`)}\n}`;
      break;
    case "rust":
      code = `struct Solution;\n${source}\nfn main() {\n${calls(v => `println!("${marker}{}", Solution::first_repeated(vec![${v}]));`)}\n}`;
      break;
    case "csharp":
      return {
        language,
        entryPath: "Program.cs",
        files: { "Solution.cs": source },
        code: `using System;\nusing System.Collections.Generic;\nvar sol = new Solution();\n${calls(v => `Console.WriteLine("${marker}" + sol.FirstRepeated(new int[] { ${v} }));`)}`,
      };
    case "python":
      code = `from typing import List\n${source}\n${calls(v => `print("${marker}" + str(Solution().firstRepeated([${v}])))`)}`;
      break;
    case "javascript":
    case "typescript":
      code = `${source}\n${calls(v => `console.log("${marker}" + firstRepeated([${v}]));`)}`;
      break;
  }
  return { language, code };
}

export async function judgeDemo(
  language: LanguageId,
  job: JudgeJob,
  run: (request: BrowserRunRequest) => Promise<BrowserRunResponse>,
  options?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<JudgeJob> {
  const cases = job.kind === "submit" ? suite : readCases(job.input ?? "");
  const expected = cases.map(row => {
    const seen = new Set<number>();
    for (const n of row) {
      if (seen.has(n)) return String(n);
      seen.add(n);
    }
    return "-1";
  });
  const result = await run({
    ...program(language, job.source, cases),
    ...(options?.signal ? { signal: options.signal } : {}),
    ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });
  const actual = result.stdout.split(/\r?\n/).filter(l => l.startsWith(marker)).map(l => l.slice(marker.length).trim());
  const passed = expected.filter((n, i) => n === actual[i]).length;
  const verdict = result.ok ? (passed === cases.length && actual.length === cases.length ? "Accepted" : "Wrong Answer")
    : result.status === "compile-error" ? "Compile Error" : result.status === "timeout" ? "Time Limit Exceeded" : "Runtime Error";
  return {
    ...job, state: "complete", summary: { verdict }, result: {
      status_msg: verdict, total_correct: passed, total_testcases: cases.length,
      code_answer: actual, expected_code_answer: expected,
      ...(result.compileError ? { full_compile_error: result.compileError } : {}),
      ...(result.stderr ? { full_runtime_error: result.stderr } : {}),
    },
  };
}
