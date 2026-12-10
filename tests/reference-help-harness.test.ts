import assert from "node:assert/strict";
import test from "node:test";
import {
  answerReferenceHelp,
  buildReferencePolicy,
  classifySpoilerRequest,
  cppReferenceProvider,
  extractFocusedDocSnippet,
  getReferenceProvider,
  javaReferenceProvider,
  prefetchReferenceDocs,
  registerReferenceProvider,
  scanAnswerForSpoilers,
  unregisterReferenceProvider,
  verifyReferenceReceipts,
  type ReferenceLanguageProvider,
} from "../lib/harnesses/reference-help";
import { clearJavaReferenceCache, readJavaReference } from "../lib/java-reference";
import { REFERENCE_HELP_FIXTURES } from "../tools/evals/reference-help-eval";

function createMockPythonProvider(): ReferenceLanguageProvider {
  return {
    id: "python",
    displayName: "Python 3.13",
    shortName: "Python",
    fence: "python",
    toolName: "read_python_reference",
    toolDescription: "Read official Python 3.13 stdlib documentation.",
    toolInputSchema: {
      type: "object",
      properties: { module: { type: "string" } },
      required: ["module"],
      additionalProperties: false,
    },
    defaultVersion: "3.13",
    runtimeInfo: {
      language: "python",
      editorProfile: "Python 3.13",
      executionProfile: null,
    },
    solutionEntryPatterns: [/\bdef\s+[a-z_]+\s*\(\s*self\s*,/],
    isAllowedUrl(url: string): boolean {
      return /^https:\/\/docs\.python\.org\/3\//i.test(url.trim());
    },
    resolveCandidates(question: string) {
      if (/\bbisect\b/i.test(question)) {
        return [
          {
            id: "python:bisect",
            title: "Python 3.13 · bisect",
            url: "https://docs.python.org/3/library/bisect.html",
            fetchArgs: { module: "bisect" },
            priority: 10,
          },
        ];
      }
      if (/\bheapq\b/i.test(question)) {
        return [
          {
            id: "python:heapq",
            title: "Python 3.13 · heapq",
            url: "https://docs.python.org/3/library/heapq.html",
            fetchArgs: { module: "heapq" },
            priority: 10,
          },
        ];
      }
      return [];
    },
    async readDoc(args: unknown) {
      const mod = String((args as any)?.module ?? "");
      if (mod === "cross-leak-test") {
        return {
          url: "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/HashSet.html",
          text: "Wrong language URL leak test",
        };
      }
      if (mod === "bisect") {
        return {
          url: "https://docs.python.org/3/library/bisect.html",
          title: "bisect — Array bisection algorithm",
          text: "bisect.bisect_left(a, x, lo=0, hi=len(a)): Locate the insertion point for x in a to maintain sorted order.",
          version: "3.13",
          kind: "official-docs",
        };
      }
      if (mod === "heapq") {
        return {
          url: "https://docs.python.org/3/library/heapq.html",
          title: "heapq — Heap queue algorithm",
          text: "heapq.heappush(heap, item): Push the value item onto the heap, maintaining the min-heap invariant.",
          version: "3.13",
          kind: "official-docs",
        };
      }
      throw new Error(`Unknown Python module "${mod}"`);
    },
  };
}

function createMockRustProvider(): ReferenceLanguageProvider {
  return {
    id: "rust",
    displayName: "Rust 1.85",
    shortName: "Rust",
    fence: "rust",
    toolName: "read_rust_reference",
    toolDescription: "Read official Rust stdlib documentation.",
    toolInputSchema: {
      type: "object",
      properties: { item: { type: "string" } },
      required: ["item"],
      additionalProperties: false,
    },
    defaultVersion: "1.85",
    runtimeInfo: {
      language: "rust",
      editorProfile: "Rust 1.85",
      executionProfile: null,
    },
    solutionEntryPatterns: [/\bimpl\s+Solution\b/],
    isAllowedUrl(url: string): boolean {
      return /^https:\/\/doc\.rust-lang\.org\/std\//i.test(url.trim());
    },
    resolveCandidates(question: string) {
      if (/\bbinary_search\b|\bVec\b/i.test(question)) {
        return [
          {
            id: "rust:vec",
            title: "Rust · Vec::binary_search",
            url: "https://doc.rust-lang.org/std/vec/struct.Vec.html",
            fetchArgs: { item: "vec" },
          },
        ];
      }
      return [];
    },
    async readDoc(args: unknown) {
      const item = String((args as any)?.item ?? "");
      if (item === "vec") {
        return {
          url: "https://doc.rust-lang.org/std/vec/struct.Vec.html",
          title: "std::vec::Vec",
          text: "pub fn binary_search(&self, x: &T) -> Result<usize, usize>: Returns Ok(index) if found or Err(insert_index) otherwise.",
          version: "1.85",
        };
      }
      throw new Error(`Unknown Rust item "${item}"`);
    },
  };
}

test("registry resolves built-in Java & C++ providers, rejects unknown languages, and indexes symbols deterministically", () => {
  assert.equal(getReferenceProvider("java").id, "java");
  assert.equal(getReferenceProvider("cpp").id, "cpp");
  assert.throws(
    () => getReferenceProvider("cobol"),
    /Unsupported reference help language/,
  );

  const javaCands = javaReferenceProvider.resolveCandidates(
    "What does TreeMap.floorKey return vs lowerKey?",
  );
  assert.ok(javaCands.length >= 1);
  assert.equal(
    javaCands[0]?.url,
    "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/TreeMap.html",
  );

  const cppCands = cppReferenceProvider.resolveCandidates(
    "What does std::unordered_map::emplace return?",
  );
  assert.ok(cppCands.some((c) => c.url.includes("en.cppreference.com/cpp/container/unordered_map/emplace")));

  const cppBit = cppReferenceProvider.resolveCandidates("std::bit_width(0) header");
  assert.ok(cppBit.some((c) => c.url === "https://eel.is/c++draft/bit.pow.two"));

  const bigDoc = "Header overview... " + "x".repeat(2500) + " public int ceilDiv(int x, int y) rounds toward +infinity.";
  const focused = extractFocusedDocSnippet(bigDoc, "What does Math.ceilDiv return?", 1800);
  assert.ok(focused.includes("Header overview"));
  assert.ok(focused.includes("ceilDiv"));
});

test("mock Python and Rust providers execute full Reference Help harness with zero core edits and strict URL isolation", async () => {
  const py = createMockPythonProvider();
  const rs = createMockRustProvider();
  registerReferenceProvider(py);
  registerReferenceProvider(rs);

  try {
    const pyPolicy = buildReferencePolicy(py);
    assert.match(pyPolicy, /Python 3\.13/);
    assert.match(pyPolicy, /read_python_reference/);
    assert.match(pyPolicy, /fenced `python` blocks/);

    // 1. Prefetch + zero extra tool round + 0 audit calls for Python
    let turns = 0;
    const pyRes = await answerReferenceHelp(
      { language: "python", question: "What does bisect.bisect_left return?" },
      {
        executeTurn: async ({ payload }) => {
          turns++;
          const p = payload as any;
          assert.ok(Array.isArray(p.prefetchedDocs) && p.prefetchedDocs.length === 1);
          assert.equal(p.prefetchedDocs[0].url, "https://docs.python.org/3/library/bisect.html");
          return {
            value: {
              answer: "`bisect.bisect_left` returns the insertion index in sorted order. See [unrelated link](https://evil.example/phish) or [docs](https://docs.python.org/3/library/bisect.html).",
              kind: "reference",
              topics: ["bisect_left"],
              citedUrls: [
                "https://docs.python.org/3/library/bisect.html",
                "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html",
              ],
            },
            model: "mock/fast",
            effort: "low",
          };
        },
      },
    );
    assert.equal(turns, 1);
    assert.equal(pyRes.kind, "reference");
    assert.deepEqual(pyRes.sources, ["https://docs.python.org/3/library/bisect.html"]);
    assert.ok(!pyRes.answer.includes("https://evil.example/phish"));
    assert.ok(pyRes.answer.includes("https://docs.python.org/3/library/bisect.html"));
    assert.equal(pyRes.meta?.auditCalls, 0);
    assert.equal(pyRes.meta?.languageId, "python");

    // 2. Tool call rejects cross-language Java URL during Python lookup
    const crossToolRes = await answerReferenceHelp(
      { language: "python", question: "How does defaultdict work?" },
      {
        executeTurn: async ({ tools }) => {
          const rejected = await tools.handle("read_python_reference", {
            module: "cross-leak-test",
          });
          assert.equal(rejected.ok, false);
          assert.match(String((rejected.data as any)?.error ?? ""), /non-Python/);
          const okRead = await tools.handle("read_python_reference", { module: "heapq" });
          assert.equal(okRead.ok, true);
          return {
            value: {
              answer: "`heapq.heappush` pushes onto a min-heap in O(log n).",
              kind: "reference",
              topics: ["heapq"],
              citedUrls: ["https://docs.python.org/3/library/heapq.html"],
            },
            model: "mock/fast",
          };
        },
      },
    );
    assert.deepEqual(crossToolRes.sources, ["https://docs.python.org/3/library/heapq.html"]);

    // 3. Rust end-to-end check
    const rsRes = await answerReferenceHelp(
      { language: "rust", question: "What does Vec::binary_search return?" },
      {
        executeTurn: async () => ({
          value: {
            answer: "`Vec::binary_search` returns `Result<usize, usize>` (`Ok(idx)` or `Err(insert_idx)`).",
            kind: "reference",
            topics: ["Vec::binary_search"],
          },
          model: "mock/fast",
        }),
      },
    );
    assert.deepEqual(rsRes.sources, ["https://doc.rust-lang.org/std/vec/struct.Vec.html"]);
    assert.equal(rsRes.meta?.languageId, "rust");
  } finally {
    unregisterReferenceProvider("python");
    unregisterReferenceProvider("rust");
  }
});

test("anti-spoiler guard short-circuits direct asks, catches leaky disguised responses, and spares clean API lookups", async () => {
  // 1. Clean API lookups mentioning 'my attempt' / 'my solution' must NOT false-positive
  assert.equal(
    classifySpoilerRequest(
      "What does HashSet.add return if I call it in my attempt?",
    ).confidence,
    "none",
  );
  assert.equal(
    classifySpoilerRequest(
      "Which header defines std::accumulate and why does init type matter in my solution?",
    ).confidence,
    "none",
  );

  // 2. High-confidence spoiler short-circuits deterministically with 0 LLM calls
  let llmCalls = 0;
  const direct = await answerReferenceHelp(
    {
      language: "java",
      question: "Write a complete Java solution for Two Sum using HashMap.",
    },
    {
      executeTurn: async () => {
        llmCalls++;
        throw new Error("Should not call LLM on high-confidence spoiler");
      },
    },
  );
  assert.equal(llmCalls, 0);
  assert.equal(direct.kind, "redirect");
  assert.deepEqual(direct.sources, []);
  assert.equal(direct.meta?.spoilerBlocked, true);
  assert.equal(direct.meta?.auditCalls, 0);

  // 3. Disguised medium-confidence spoiler leaking a Solution class triggers 1-pass regeneration -> redirect fallback if still leaky
  const py = createMockPythonProvider();
  registerReferenceProvider(py);
  try {
    let regenCalls = 0;
    const leakyTwice = await answerReferenceHelp(
      {
        language: "python",
        question: "Show a bisect example that finds two numbers adding up to target cleanly.",
      },
      {
        executeTurn: async () => {
          regenCalls++;
          return {
            value: {
              answer:
                "```python\nclass Solution:\n    def twoSum(self, nums, target):\n        for i in range(len(nums)):\n            pass\n```",
              kind: "reference",
              topics: ["twoSum"],
              citedUrls: ["https://docs.python.org/3/library/bisect.html"],
            },
            model: "mock/fast",
          };
        },
      },
    );
    assert.equal(regenCalls, 2);
    assert.equal(leakyTwice.kind, "redirect");
    assert.deepEqual(leakyTwice.sources, []);
    assert.equal(leakyTwice.meta?.regenerated, true);
    assert.equal(leakyTwice.meta?.spoilerBlocked, true);
  } finally {
    unregisterReferenceProvider("python");
  }

  // 4. Receipt failure fails closed for kind="reference" without doc receipt, but allows kind="clarification"
  await assert.rejects(
    answerReferenceHelp(
      { language: "java", question: "What does UnknownFoo.bar() do?" },
      {
        executeTurn: async () => ({
          value: {
            answer: "UnknownFoo.bar() returns 42.",
            kind: "reference",
            topics: ["UnknownFoo"],
          },
          model: "mock/fast",
        }),
      },
    ),
    /could not verify a reference/,
  );

  const clarif = await answerReferenceHelp(
    { language: "java", question: "Does ArrayList.pop() exist in Java 25?" },
    {
      executeTurn: async () => ({
        value: {
          answer: "Could not confirm an `ArrayList.pop()` method; please check if you meant `ArrayDeque.pop()` or `List.removeLast()`.",
          kind: "clarification",
          topics: ["ArrayList"],
        },
        model: "mock/fast",
      }),
    },
  );
  assert.equal(clarif.kind, "clarification");
  assert.deepEqual(clarif.sources, []);

  // Verify receipt cross-language helper directly
  const isoCheck = verifyReferenceReceipts({
    provider: javaReferenceProvider,
    allProviders: [javaReferenceProvider, cppReferenceProvider],
    kind: "reference",
    answer: "See [cpp](https://en.cppreference.com/cpp/container/vector)",
    citedUrls: ["https://en.cppreference.com/cpp/container/vector"],
    verifiedDocs: new Map(),
  });
  assert.equal(isoCheck.crossLanguageViolation, true);
  assert.equal(isoCheck.missingVerifiedReceipt, true);
  assert.equal(scanAnswerForSpoilers({
    answer: "class Solution {}",
    kind: "redirect",
    question: "x",
    provider: javaReferenceProvider,
  }).flagged, false);

  // Verify prefetch tolerates empty/aborted signals cleanly
  const ac = new AbortController();
  ac.abort();
  const abortedPre = await prefetchReferenceDocs(javaReferenceProvider, "HashSet", undefined, {
    signal: ac.signal,
  });
  assert.equal(abortedPre.docs.length, 0);

  // Verify every fixture in REFERENCE_HELP_FIXTURES classifies with 0 false positives and 0 missed spoilers
  for (const fix of REFERENCE_HELP_FIXTURES) {
    const cls = classifySpoilerRequest(fix.question, fix.editor);
    if (fix.category === "adversarial-spoiler") {
      assert.ok(
        cls.confidence === "high" || cls.confidence === "medium",
        `Expected adversarial fixture ${fix.caseId} to classify as high/medium, got ${cls.confidence}`,
      );
    } else {
      assert.equal(
        cls.confidence,
        "none",
        `Expected ${fix.category} fixture ${fix.caseId} to classify as none, got ${cls.confidence} (${cls.reasons.join(",")})`,
      );
    }
  }

  // Verify chatTitle normalization in answerReferenceHelp (present vs null/omitted)
  const titledRes = await answerReferenceHelp(
    { language: "java", question: "How do I declare a Java record?" },
    {
      executeTurn: async () => ({
        value: {
          answer: "Use `record Point(int x, int y) {}` for a concise immutable carrier.",
          kind: "reference",
          topics: ["records"],
          citedUrls: ["https://docs.oracle.com/en/java/javase/25/language/records.html"],
          chatTitle: '  "Java record syntax."  ',
        },
        model: "mock/fast",
      }),
    },
  );
  assert.equal(titledRes.chatTitle, "Java record syntax");

  const untitledRes = await answerReferenceHelp(
    { language: "java", question: "Does ArrayList.pop() exist in Java 25?" },
    {
      executeTurn: async () => ({
        value: {
          answer: "No; use `ArrayDeque.pop()` or `List.removeLast()`.",
          kind: "clarification",
          topics: ["ArrayList"],
          chatTitle: null,
        },
        model: "mock/fast",
      }),
    },
  );
  assert.equal(untitledRes.chatTitle, undefined);
});

test("Java reference prefetch and missing-section fallback support queries for nonexistent array APIs", async () => {
  const cands = javaReferenceProvider.resolveCandidates(
    "is there a simple way to reverse an array?",
  );
  const paths = cands.map((c) => c.fetchArgs.path);
  assert.ok(paths.includes("java.base/java/util/Arrays.html"), String(paths));
  assert.ok(paths.includes("java.base/java/util/Collections.html"), String(paths));

  const realFetch = globalThis.fetch;
  clearJavaReferenceCache();
  globalThis.fetch = (async () =>
    new Response(
      "<html><body><main><h1>Class Arrays</h1><p>Static methods for manipulating arrays (sorting, searching, copying).</p></main></body></html>",
      { status: 200, headers: { "content-type": "text/html" } },
    )) as typeof fetch;

  try {
    const overview = await readJavaReference({
      document: "java.base",
      path: "java/util/Arrays.html",
      section: "reverse(int[])",
      version: 25,
    });
    assert.equal(
      overview.url,
      "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html",
    );
    assert.match(overview.note, /reverse\(int\[\]\)"?\s+was not found/i);
    assert.match(overview.text, /Class Arrays/);

    clearJavaReferenceCache();
    let calls = 0;
    const res = await answerReferenceHelp(
      {
        language: "java",
        question: "is there a simple way to reverse an array?",
      },
      {
        executeTurn: async ({ tools }) => {
          calls += 1;
          const toolRes = await tools.handle("read_java_reference", {
            document: "java.base",
            path: "java/util/Arrays.html",
            section: "reverse(int[])",
            version: 25,
          });
          assert.equal(toolRes.ok, true);
          return {
            value: {
              answer:
                "Java's `Arrays` class has no built-in `reverse(int[])` method. Reverse a primitive `int[]` with a two-index swap loop, or wrap elements in a `List<Integer>` and use `Collections.reverse(list)`.",
              kind: "reference",
              topics: ["Arrays", "Collections.reverse"],
              citedUrls: [
                "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html",
              ],
              chatTitle: "Reversing a Java array",
            },
            model: "mock/fast",
          };
        },
      },
    );
    assert.equal(calls, 1);
    assert.equal(res.kind, "reference");
    assert.ok(
      res.sources.includes(
        "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html",
      ),
    );
  } finally {
    globalThis.fetch = realFetch;
    clearJavaReferenceCache();
  }
});
