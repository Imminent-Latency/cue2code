import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { judgeDemo } from "../lib/demo-judge";
import type { JudgeJob } from "../lib/types";
import type { BrowserRunRequest } from "../lib/browser-runtimes/runner";

test("demo runs custom examples and grades submissions without a bridge", async () => {
  const job: JudgeJob = {
    id: "demo", seq: 0, createdAt: 0, kind: "run", state: "sending", input: "[1,1]\n[3,2]",
    source: "const firstRepeated = a => a.find((n,i) => a.indexOf(n) < i) ?? -1;",
  };
  const run = async (request: BrowserRunRequest) => {
    const lines: string[] = [];
    runInNewContext(request.code, { console: { log: (line: string) => lines.push(line) } });
    return { ok: true, status: "ok" as const, exitCode: 0, stdout: lines.join("\n"), stderr: "", compileMs: 0, runMs: 1, engine: "test" };
  };
  assert.deepEqual((await judgeDemo("javascript", job, run)).result?.code_answer, ["1", "-1"]);
  assert.equal((await judgeDemo("javascript", { ...job, kind: "submit" }, run)).summary?.verdict, "Accepted");
  assert.equal((await judgeDemo("javascript", { ...job, source: "const firstRepeated = () => -1;" }, run)).summary?.verdict, "Wrong Answer");
  await assert.rejects(judgeDemo("javascript", { ...job, input: '["bad"]' }, run), /integer readings/);
});
