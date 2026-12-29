import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  findCppToolchain,
  findJavaToolchain,
  runAocBatch,
  stopAocRun,
} from "../lib/aoc-runner";

const javaTool = findJavaToolchain();
const cppTool = findCppToolchain();

test("Java 25 local runner executes part1/part2, preserves stdout, and compiles once per batch", async (t) => {
  if (!javaTool.available) {
    t.skip("No local JDK available");
    return;
  }

  const src = `import java.util.*;

public class Solution {
    public Object part1(String input) {
        var lines = Arrays.stream(input.stripTrailing().split("\\\\R"))
                          .filter(s -> !s.isEmpty())
                          .toList();
        System.out.println("first=" + lines.getFirst());
        long sum = 0;
        for (var l : lines) sum += Long.parseLong(l.trim());
        return sum;
    }

    public static String part2(String input) {
        return "p2:" + input.lines().count();
    }
}`;

  const p1Results = await runAocBatch({
    runId: "test-java-batch",
    language: "java",
    part: 1,
    source: src,
    targets: [
      { kind: "example", id: "ex1", label: "Ex 1", input: "10\n20\n30\n", expected: "60" },
      { kind: "example", id: "ex2", label: "Ex 2", input: "5\n5\n", expected: "99" },
    ],
  });
  assert.equal(p1Results.length, 2);
  assert.equal(p1Results[0].status, "ok");
  assert.equal(p1Results[0].answer, "60");
  assert.equal(p1Results[0].matched, true);
  assert.match(p1Results[0].stdout, /first=10/);
  assert.equal(p1Results[1].status, "ok");
  assert.equal(p1Results[1].answer, "10");
  assert.equal(p1Results[1].matched, false);

  const p2Results = await runAocBatch({
    runId: "test-java-p2",
    language: "java",
    part: 2,
    source: src,
    targets: [{ kind: "puzzle", label: "Puzzle", input: "a\nb\nc\n" }],
  });
  assert.equal(p2Results[0].status, "ok");
  assert.equal(p2Results[0].answer, "p2:3");
});

test("Java local runner supports main(String[]) fallback, compile errors, runtime exceptions, and timeouts", async (t) => {
  if (!javaTool.available) {
    t.skip("No local JDK available");
    return;
  }

  const mainFallback = await runAocBatch({
    runId: "test-java-main",
    language: "java",
    part: 1,
    source: `import java.util.*;
public class Solution {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int sum = 0;
        while (sc.hasNextInt()) sum += sc.nextInt();
        System.out.println("debug info");
        System.out.println(sum);
    }
}`,
    targets: [{ kind: "example", label: "Main", input: "3 4 5\n" }],
  });
  assert.equal(mainFallback[0].status, "ok");
  assert.equal(mainFallback[0].answer, "12");
  assert.match(mainFallback[0].stdout, /debug info/);

  const compileErr = await runAocBatch({
    runId: "test-java-ce",
    language: "java",
    part: 1,
    source: `public class Solution { public Object part1(String input) { return unknownVar; } }`,
    targets: [{ kind: "example", label: "CE", input: "1" }],
  });
  assert.equal(compileErr[0].status, "compile-error");
  assert.match(compileErr[0].compileError ?? "", /Solution\.java/);

  const runtimeErr = await runAocBatch({
    runId: "test-java-re",
    language: "java",
    part: 1,
    source: `public class Solution { public Object part1(String input) { throw new IllegalStateException("boom"); } }`,
    targets: [{ kind: "example", label: "RE", input: "1" }],
  });
  assert.equal(runtimeErr[0].status, "runtime-error");
  assert.match(runtimeErr[0].stderr, /IllegalStateException: boom/);

  const timedOut = await runAocBatch({
    runId: "test-java-to",
    language: "java",
    part: 1,
    source: `public class Solution { public Object part1(String input) { while (true) {} } }`,
    targets: [{ kind: "example", label: "TO", input: "1" }],
    timeoutMs: 1000,
  });
  assert.equal(timedOut[0].status, "timeout");
});

test("C++23 local runner executes part1/part2, supports preamble + stdout, and strips temp paths from compile errors", async (t) => {
  if (!cppTool.available) {
    t.skip("No local C++ compiler available");
    return;
  }
  assert.equal(cppTool.standard, "c++23");

  const src = `static_assert(__cplusplus == 202302L);
class Solution {
public:
    long long part1(string_view input) {
        cout << "len=" << input.size() << "\\n";
        long long total = 0;
        long long cur = 0;
        bool neg = false;
        for (char c : input) {
            if (c == '-') neg = true;
            else if (c >= '0' && c <= '9') cur = cur * 10 + (c - '0');
            else { total += neg ? -cur : cur; cur = 0; neg = false; }
        }
        return total + (neg ? -cur : cur);
    }

    string part2(const string& input) {
        return std::format("bytes={}", input.size());
    }
};`;

  const p1 = await runAocBatch({
    runId: "test-cpp-p1",
    language: "cpp",
    part: 1,
    source: src,
    targets: [
      { kind: "example", id: "e1", label: "Ex 1", input: "100 200 -50", expected: "250" },
    ],
  });
  assert.equal(p1[0].status, "ok");
  assert.equal(p1[0].answer, "250");
  assert.equal(p1[0].matched, true);
  assert.match(p1[0].stdout, /len=11/);

  const p2 = await runAocBatch({
    runId: "test-cpp-p2",
    language: "cpp",
    part: 2,
    source: src,
    targets: [{ kind: "puzzle", label: "Puzzle", input: "hello" }],
  });
  assert.equal(p2[0].status, "ok");
  assert.equal(p2[0].answer, "bytes=5");

  const ce = await runAocBatch({
    runId: "test-cpp-ce",
    language: "cpp",
    part: 1,
    source: `class Solution {\npublic:\n    int part1(string_view s) { return missing_symbol; }\n};`,
    targets: [{ kind: "example", label: "CE", input: "1" }],
  });
  assert.equal(ce[0].status, "compile-error");
  assert.match(ce[0].compileError ?? "", /solution\.cpp:3:/);
  assert.doesNotMatch(ce[0].compileError ?? "", /cue2code-aoc-cpp-/);
});

test("C++23 local runner supports int main() fallback and stopAocRun cancellation", async (t) => {
  if (!cppTool.available) {
    t.skip("No local C++ compiler available");
    return;
  }

  const mainRes = await runAocBatch({
    runId: "test-cpp-main",
    language: "cpp",
    part: 1,
    source: `int main() {
    long long x, sum = 0;
    while (cin >> x) sum += x;
    cout << "trace\\n" << sum << "\\n";
    return 0;
}`,
    targets: [{ kind: "example", label: "Main", input: "7 8 9" }],
  });
  assert.equal(mainRes[0].status, "ok");
  assert.equal(mainRes[0].answer, "24");
  assert.match(mainRes[0].stdout, /trace/);

  // Stopping during compilation reports a compile error, so wait until the program itself is running.
  // It is a separate process with no event to await, so poll for the file it writes.
  const markerDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-stop-test-"));
  t.after(() => rmSync(markerDir, { recursive: true, force: true }));
  const started = path.join(markerDir, "started");
  const runId = "test-cpp-stop";
  let settled = false;
  const pending = runAocBatch({
    runId,
    language: "cpp",
    part: 1,
    source: `#include <fstream>
class Solution { public: int part1(string_view) { ofstream(${JSON.stringify(started)}) << 1; volatile int x = 0; while (true) { x++; } return x; } };`,
    targets: [{ kind: "example", label: "Loop", input: "1" }],
    timeoutMs: 20_000,
  }).finally(() => {
    settled = true;
  });
  while (!settled && !existsSync(started)) await delay(20);
  stopAocRun(runId);
  const stoppedRes = await pending;
  assert.equal(stoppedRes[0].status, "runtime-error");
  assert.match(stoppedRes[0].stderr, /stopped/i);
});
