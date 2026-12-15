import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AttemptStore } from "../lib/store";
import { AocStore } from "../lib/aoc-store";
import { SystemsCheckStore } from "../lib/systemscheck-store";
import { TraceStore, traced } from "../lib/agent-traces";
import { AiFeedbackStore } from "../lib/ai-feedback";
import { ReviewFlags } from "../lib/review-flags";
import { demoProblem } from "../lib/demo";
import { withPlatformContext } from "../lib/platform";
import {
  sha256Hex,
  stripVerbatimProblemContentDeep,
} from "../lib/problem-content";
import {
  cacheAocDay,
  cacheLeetCodeProblem,
  cacheSystemsCheckMission,
  clearProblemCache,
  getCachedAocDay,
  getCachedLeetCodeProblem,
  getCachedSystemsCheckMission,
  hydrateAocDayFromCache,
  hydrateProblemFromCache,
  hydrateSystemsCheckMissionFromCache,
  preserveHydratedAocDay,
  preserveHydratedProblem,
  preserveHydratedSystemsCheckMission,
} from "../lib/client-problem-cache";
import { Recorder } from "../lib/browser";
import { openDB } from "idb";
import { POST as postAttempt } from "../app/api/attempts/[id]/route";
import { createLocalSqliteStorageProvider, withStorageProvider } from "../lib/db";
import type { Problem } from "../lib/types";

const thirdPartyProblem: Problem = {
  questionId: "999",
  questionFrontendId: "999",
  title: "Secret Grid Path",
  titleSlug: "secret-grid-path",
  difficulty: "Medium",
  content: "<p>CONFIDENTIAL_LEETCODE_STATEMENT_XYZ with TreeNode root</p>",
  javaStarter:
    "class Solution { public int maxPath(TreeNode root) { return 0; } }",
  cppStarter:
    "class Solution { public: int maxPath(TreeNode* root) { return 0; } };",
  starters: {
    java: "class Solution { public int maxPath(TreeNode root) { return 0; } }",
    cpp: "class Solution { public: int maxPath(TreeNode* root) { return 0; } };",
  },
  exampleInputs: { raw: "[1,2,3]\n[4,5,6]" },
  acRate: 51.2,
  topicTags: [{ name: "Tree", slug: "tree" }],
};

test("AttemptStore strips third-party LeetCode problems while keeping metadata, hashes, supportCode, user code, and revisits", async () => {
  const store = await AttemptStore.open(":memory:");
  try {
    const a = await store.create(thirdPartyProblem, 25 * 60_000, true, 1000, "java");
    assert.equal(a.problem.content, "");
    assert.equal(a.problem.javaStarter, "");
    assert.equal(a.problem.cppStarter, undefined);
    assert.equal(a.problem.starters, undefined);
    assert.equal(a.problem.exampleInputs.raw, "");
    assert.equal(a.problem.contentSha256, sha256Hex(thirdPartyProblem.content));
    assert.equal(a.problem.contentLength, thirdPartyProblem.content.length);
    assert.ok(a.problem.supportCode?.java?.includes("class TreeNode"));
    assert.equal(a.initialSource, thirdPartyProblem.javaStarter);
    assert.equal(a.source, thirdPartyProblem.javaStarter);

    // Raw DB row contains zero verbatim content or scraped example text.
    const rawRow = await store.db.get<{ data: string }>(
      "SELECT data FROM attempts WHERE id=?",
      [a.id],
    );
    assert.ok(rawRow);
    assert.equal(rawRow.data.includes("CONFIDENTIAL_LEETCODE_STATEMENT_XYZ"), false);
    assert.equal(rawRow.data.includes("[4,5,6]"), false);

    // Saving a transiently hydrated attempt still strips verbatim problem text in DB.
    const hydratedInMem = { ...a, problem: thirdPartyProblem };
    await store.save(hydratedInMem);
    const reloaded = await store.get(a.id);
    assert.equal(reloaded.problem.content, "");
    assert.equal(reloaded.problem.contentSha256, sha256Hex(thirdPartyProblem.content));

    // First-party demoProblem is preserved verbatim.
    const demoAttempt = await store.create(demoProblem, 20 * 60_000, true, 2000, "java");
    assert.equal(demoAttempt.problem.firstParty, true);
    assert.equal(demoAttempt.problem.content, demoProblem.content);
    assert.ok((demoAttempt.problem.starters?.java ?? "").length > 0);
  } finally {
    await store.close();
  }
});

test("start-revisit succeeds from stored stripped attempts for both starter and last modes", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-revisit-strip-"));
  const provider = createLocalSqliteStorageProvider(
    (kind) => path.join(dir, `${kind}.sqlite`),
    { scopeId: "test" },
  );
  try {
    await withStorageProvider(provider, async () => {
      const db = await AttemptStore.open(await provider.openDatabase("practice"));
      const a = await db.create(thirdPartyProblem, 25 * 60_000, true, 1000, "java");
      a.source = "// edited solution\n" + a.initialSource;
      await db.save(a);
      await db.transition(a.id, "finish", 2000);
      await db.transition(a.id, "seal", 2500);

      const makeReq = (body: unknown) =>
        new Request(`http://127.0.0.1:4318/api/attempts/${a.id}`, {
          method: "POST",
          headers: {
            host: "127.0.0.1:4318",
            origin: "http://127.0.0.1:4318",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });

      const resStarter = await postAttempt(
        makeReq({ action: "start-revisit", startFrom: "starter" }),
        { params: Promise.resolve({ id: a.id }) },
      );
      assert.equal(resStarter.status, 200);
      const revStarter = (await resStarter.json()).attempt;
      assert.equal(revStarter.initialSource, a.initialSource);

      await db.transition(revStarter.id, "finish", 3000);
      await db.transition(revStarter.id, "seal", 3500);

      const resLast = await postAttempt(
        makeReq({ action: "start-revisit", startFrom: "last" }),
        { params: Promise.resolve({ id: a.id }) },
      );
      assert.equal(resLast.status, 200);
      const revLast = (await resLast.json()).attempt;
      assert.equal(revLast.initialSource, a.source);
    });
  } finally {
    await provider.closeScope?.("test");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AocStore strips part1Html, part2Html, puzzleInput, scraped examples, and input.txt blobs", async () => {
  const store = await AocStore.open(":memory:");
  try {
    await store.saveExamples(2, [
      { id: "user-1", label: "My Test", input: "custom-in", expectedPart1: "7" },
    ]);
    const fetched = await store.saveFetchedDay(
      {
        day: 2,
        title: "Elf Factory",
        part1Html: "<article>SECRET_AOC_PART1</article>",
        part2Html: "<article>SECRET_AOC_PART2</article>",
        stars: 1 as const,
        examples: [{ id: "scraped-1", label: "Example", input: "SCRAPED_EX_INPUT" }],
      },
      "bridge",
    );
    assert.equal(fetched.part1Html, "");
    assert.equal(fetched.part2Html, undefined);
    assert.equal(fetched.hasPart2, true);
    assert.equal(fetched.part1ContentSha256, sha256Hex("<article>SECRET_AOC_PART1</article>"));
    assert.equal(fetched.part2ContentSha256, sha256Hex("<article>SECRET_AOC_PART2</article>"));
    assert.deepEqual(fetched.examples.map((e) => e.id), ["user-1"]);

    await store.ensureProjectForDay(2, "java");
    await store.saveInput(2, "PERSONAL_SECRET_PUZZLE_INPUT\n", "bridge");
    await store.captureWorkspaceSnapshot(2, "java");

    const dayRow = await store.db.get<{ data: string }>(
      "SELECT data FROM aoc_days WHERE day=2",
    );
    assert.ok(dayRow);
    assert.equal(dayRow.data.includes("SECRET_AOC_PART1"), false);
    assert.equal(dayRow.data.includes("SECRET_AOC_PART2"), false);
    assert.equal(dayRow.data.includes("SCRAPED_EX_INPUT"), false);
    assert.equal(dayRow.data.includes("PERSONAL_SECRET_PUZZLE_INPUT"), false);

    const blobRows = await store.db.all<{ content: string }>(
      "SELECT content FROM aoc_file_blobs",
    );
    assert.equal(
      blobRows.some((r) => r.content.includes("PERSONAL_SECRET_PUZZLE_INPUT")),
      false,
    );

    const session = await store.openSession({
      visitId: "visit-1",
      day: 2,
      language: "java",
      part: 1,
    });
    assert.equal(session.day, 2);
    const openEvents = await store.db.all<{ payload_json: string }>(
      "SELECT payload_json FROM aoc_activity_events WHERE kind = 'problem-opened'",
    );
    assert.equal(openEvents.length, 1);
    assert.equal(JSON.parse(openEvents[0].payload_json).hasInput, true);
  } finally {
    await store.close();
  }
});

test("TraceStore, AiFeedbackStore, and ReviewFlags strip verbatim problem content while preserving user code/chat and running tracePreprocessor", async () => {
  const store = await TraceStore.open(":memory:");
  const preprocessedEvents: string[] = [];
  try {
    await withPlatformContext(
      {
        tracePreprocessor: {
          preprocess(ev) {
            preprocessedEvents.push(`${ev.type}:${ev.role}:${ev.kind}`);
            if (
              ev.payload &&
              typeof ev.payload === "object" &&
              !Array.isArray(ev.payload)
            ) {
              return { ...(ev.payload as Record<string, unknown>), preprocessedTag: true };
            }
            return ev.payload;
          },
        },
      },
      async () => {
        await traced({ role: "evaluator", kind: "model" }, async (trace) => {
          trace.event("workflow.input", {
            problem: thirdPartyProblem,
            problemSnapshot: thirdPartyProblem,
            aocProblemSnapshot: {
              title: "Day 3",
              part1Html: "<p>AOC_SECRET_HTML</p>",
              examples: [{ input: "SECRET_EX" }],
            },
            messages: [{ role: "user", content: "MY_CHAT_MESSAGE_CONTENT" }],
            files: [{ path: "Solution.java", content: "MY_USER_SOURCE_CONTENT" }],
            encodedString: JSON.stringify({ problem: thirdPartyProblem }),
          });
        }, store);
      },
    );

    const rows = await store.db.all<{ data: string }>("SELECT data FROM agent_events");
    const serialized = rows.map((r) => r.data).join("\n");
    assert.ok(preprocessedEvents.some((e) => e.startsWith("workflow.input:evaluator:")));
    assert.equal(serialized.includes("preprocessedTag"), true);
    assert.equal(serialized.includes("CONFIDENTIAL_LEETCODE_STATEMENT_XYZ"), false);
    assert.equal(serialized.includes("AOC_SECRET_HTML"), false);
    assert.equal(serialized.includes("[4,5,6]"), false);
    assert.equal(serialized.includes("MY_CHAT_MESSAGE_CONTENT"), true);
    assert.equal(serialized.includes("MY_USER_SOURCE_CONTENT"), true);

    const directStripped = stripVerbatimProblemContentDeep({
      problem: demoProblem,
      userMessage: { role: "assistant", content: "Keep my message content" },
    }) as { problem: Problem; userMessage: { content: string } };
    assert.equal(directStripped.problem.content, demoProblem.content);
    assert.equal(directStripped.userMessage.content, "Keep my message content");

    const feedback = await AiFeedbackStore.open(store);
    const fbSaved = await feedback.upsert(
      {
        id: "11111111-2222-4333-8444-555555555555",
        sentiment: "good",
        target: {
          kind: "debrief-evaluation",
          attemptId: "22222222-2222-4222-8222-222222222222",
          createdAt: 1000,
        },
      },
      {
        mode: () => "practice",
        settings: () => ({}),
        attempt: async () =>
          ({
            id: "22222222-2222-4222-8222-222222222222",
            language: "java",
            problem: thirdPartyProblem,
            budgetMs: 60000,
            createdAt: 1000,
            deadline: 61000,
            phase: "review",
            initialSource: "code",
            source: "code",
            version: 1,
            lastSeq: 0,
            pauses: [],
            exposure: "new",
            events: [],
            checkpoints: [],
            jobs: [],
            evaluations: [{ createdAt: 1000, strengths: [], gaps: [], verdict: "ok" }],
            annotations: [],
          }) as never,
      },
    );
    const fbBundle = (await feedback.get(fbSaved.id)).bundle;
    assert.equal(
      JSON.stringify(fbBundle).includes("CONFIDENTIAL_LEETCODE_STATEMENT_XYZ"),
      false,
    );

    const flags = await ReviewFlags.open(store);
    const rf = await flags.create(
      {
        id: "33333333-2222-4333-8444-555555555555",
        category: "Other",
        note: "Check stripping",
        target: {
          kind: "page-report",
          url: "http://127.0.0.1:4318/",
          viewport: { width: 1280, height: 800 },
          capturedAt: 1000,
          pageContext: { view: "attempt", problemTitle: thirdPartyProblem.title },
          codeSnapshot: { language: "java", source: "MY_REPORTED_CODE" },
        } as never,
      },
      { mode: () => "practice", settings: () => ({}) },
    );
    assert.equal((rf.bundle.context as { visibleSource?: string }).visibleSource, "MY_REPORTED_CODE");
  } finally {
    await store.close();
  }
});

test("client-problem-cache stores, merges, and hydrates LeetCode and AoC content via IndexedDB", async () => {
  await clearProblemCache();
  await cacheLeetCodeProblem(thirdPartyProblem);
  const lcEntry = await getCachedLeetCodeProblem(thirdPartyProblem.titleSlug);
  assert.equal(lcEntry?.content, thirdPartyProblem.content);

  const strippedProblem: Problem = {
    ...thirdPartyProblem,
    content: "",
    javaStarter: "",
    cppStarter: undefined,
    starters: undefined,
    exampleInputs: { raw: "" },
    contentSha256: sha256Hex(thirdPartyProblem.content),
  };
  const hydratedLc = await hydrateProblemFromCache(strippedProblem);
  assert.equal(hydratedLc.content, thirdPartyProblem.content);
  assert.equal(hydratedLc.exampleInputs.raw, "[1,2,3]\n[4,5,6]");
  assert.equal(hydratedLc.javaStarter, thirdPartyProblem.javaStarter);

  await cacheAocDay(2026, 4, {
    title: "Day 4: Snowy Docks",
    part1Html: "<p>Part 1 HTML</p>",
    part2Html: "<p>Part 2 HTML</p>",
    examples: [{ id: "ex-1", label: "Ex 1", input: "1\n2" }],
  });
  await cacheAocDay(2026, 4, { puzzleInput: "MY_INPUT_DATA\n" });

  const cachedAoc = await getCachedAocDay(2026, 4);
  assert.equal(cachedAoc?.part1Html, "<p>Part 1 HTML</p>");
  assert.equal(cachedAoc?.puzzleInput, "MY_INPUT_DATA\n");

  const hydratedDay = await hydrateAocDayFromCache({
    year: 2026,
    day: 4,
    title: "Day 4: Snowy Docks",
    part1Html: "",
    hasPart2: true,
    stars: 1 as const,
    solvedAnswers: {},
    examples: [{ id: "custom", label: "Custom", input: "custom-only" }],
    hasPuzzleInput: true,
    activeLanguage: "java",
    activePart: 1,
    sources: { java: "code", cpp: "code" },
    runs: [],
    submissions: [],
    help: [],
  });
  assert.equal(hydratedDay.part1Html, "<p>Part 1 HTML</p>");
  assert.equal(hydratedDay.part2Html, "<p>Part 2 HTML</p>");
  assert.equal(hydratedDay.puzzleInput, "MY_INPUT_DATA\n");
  assert.equal(hydratedDay.examples.length, 2);
});

test("preserveHydratedProblem and Recorder.flush keep LeetCode content across pause, resume, and recover", async () => {
  const stripped: Problem = {
    ...thirdPartyProblem,
    content: "",
    javaStarter: "",
    cppStarter: undefined,
    starters: undefined,
    exampleInputs: { raw: "" },
    contentSha256: sha256Hex(thirdPartyProblem.content),
  };

  // Pure preservation keeps hydrated fields on matching slug and respects slug mismatch.
  const preserved = preserveHydratedProblem(stripped, thirdPartyProblem);
  assert.equal(preserved.content, thirdPartyProblem.content);
  assert.equal(preserved.exampleInputs.raw, thirdPartyProblem.exampleInputs.raw);
  assert.equal(preserved.javaStarter, thirdPartyProblem.javaStarter);
  assert.equal(preserved.cppStarter, thirdPartyProblem.cppStarter);
  assert.deepEqual(preserved.starters, thirdPartyProblem.starters);

  const differentSlug = preserveHydratedProblem(
    { ...stripped, titleSlug: "other-problem" },
    thirdPartyProblem,
  );
  assert.equal(differentSlug.content, "");

  // Recorder.flush() during pause and un-pause receives stripped server responses
  // from AttemptStore.append(), yet Recorder must preserve hydrated problem content.
  const store = await AttemptStore.open(":memory:");
  const originalFetch = globalThis.fetch;
  try {
    const stored = await store.create(
      thirdPartyProblem,
      25 * 60_000,
      true,
      10_000,
      "java",
    );
    assert.equal(stored.problem.content, "");

    globalThis.fetch = async (url, init) => {
      assert.equal(url, `/api/attempts/${stored.id}`);
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        events?: unknown[];
      };
      const updated = await store.append(stored.id, (body.events ?? []) as any);
      assert.equal(updated.problem.content, "");
      return Response.json({
        attempt: updated,
        serverTime: Date.now(),
      });
    };

    const hydratedAttempt = {
      ...stored,
      problem: preserveHydratedProblem(stored.problem, thirdPartyProblem),
    };
    assert.equal(hydratedAttempt.problem.content, thirdPartyProblem.content);

    const recorder = new Recorder(hydratedAttempt, 10_000, () => {});
    recorder.record({ type: "pause", origin: "manual", detail: "manual" });
    await recorder.flush();
    assert.equal(recorder.attempt.phase, "paused");
    assert.equal(recorder.attempt.problem.content, thirdPartyProblem.content);
    assert.equal(
      recorder.attempt.problem.exampleInputs.raw,
      thirdPartyProblem.exampleInputs.raw,
    );

    recorder.record({
      type: "resume",
      origin: "manual",
      detail: "explicit user resume",
    });
    await recorder.flush();
    assert.equal(recorder.attempt.phase, "active");
    assert.equal(recorder.attempt.problem.content, thirdPartyProblem.content);
    assert.equal(recorder.attempt.problem.javaStarter, thirdPartyProblem.javaStarter);
    assert.equal(recorder.attempt.problem.cppStarter, thirdPartyProblem.cppStarter);

    // recover() flushing unacknowledged IndexedDB events also preserves hydrated problem.
    const bufferedEvent = {
      seq: recorder.seq + 1,
      at: 11_000,
      type: "pause" as const,
      origin: "tab-hidden",
      detail: "tab-hidden",
    };
    const db = await openDB("duoleetcode-recovery", 1, {
      upgrade(d) {
        if (!d.objectStoreNames.contains("events")) {
          d.createObjectStore("events", { keyPath: ["attemptId", "seq"] });
        }
      },
    });
    await db.put("events", { ...bufferedEvent, attemptId: stored.id });
    db.close();

    const recoveredAttempt = {
      ...(await store.get(stored.id)),
      problem: preserveHydratedProblem(stored.problem, thirdPartyProblem),
    };
    const recovering = new Recorder(recoveredAttempt, 11_000, () => {});
    await recovering.recover();
    assert.equal(recovering.attempt.phase, "paused");
    assert.equal(recovering.attempt.problem.content, thirdPartyProblem.content);
  } finally {
    globalThis.fetch = originalFetch;
    await store.close();
  }
});

test("preserveHydratedAocDay keeps puzzle HTML, input, and examples across stripped server updates", () => {
  const existing = {
    year: 2026,
    day: 5,
    title: "Day 5: Ice Cave",
    part1Html: "<p>Part 1</p>",
    part2Html: "<p>Part 2</p>",
    hasPart2: true,
    stars: 1 as const,
    solvedAnswers: {},
    examples: [
      { id: "saved", label: "Custom", input: "saved-input" },
      { id: "scraped", label: "Example 1", input: "scraped-input" },
    ],
    puzzleInput: "RAW_PUZZLE_INPUT",
    hasPuzzleInput: true,
    activeLanguage: "java" as const,
    activePart: 1 as const,
    sources: { java: "code", cpp: "code" },
    runs: [],
    submissions: [],
    help: [],
  };
  const incomingStripped = {
    ...existing,
    part1Html: "",
    part2Html: undefined,
    puzzleInput: undefined,
    examples: [{ id: "saved", label: "Custom", input: "saved-input" }],
  };

  const merged = preserveHydratedAocDay(incomingStripped, existing);
  assert.equal(merged.part1Html, "<p>Part 1</p>");
  assert.equal(merged.part2Html, "<p>Part 2</p>");
  assert.equal(merged.puzzleInput, "RAW_PUZZLE_INPUT");
  assert.deepEqual(
    merged.examples.map((e) => e.input),
    ["saved-input", "scraped-input"],
  );

  const replacedExamples = preserveHydratedAocDay(incomingStripped, existing, {
    replaceExamples: true,
  });
  assert.deepEqual(
    replacedExamples.examples.map((e) => e.input),
    ["saved-input"],
  );
});

test("SystemsCheckStore and stripVerbatimProblemContentDeep strip Systems Check HTML, inputs, and scraped examples", async () => {
  const store = await SystemsCheckStore.open(":memory:");
  try {
    await store.saveExamples(1, [
      { id: "user-sc-1", label: "Custom Case", input: "t=0 #0 disabled\n", expectedPart1: "1" },
    ]);
    const saved = await store.saveFetchedMission(
      {
        mission: 1,
        title: "critical capacity",
        parts: [
          {
            part: 1,
            html: "<article>SECRET_SC_PART1_HTML</article>",
            statText: "part 1 // 61%",
            locked: false,
            solved: false,
            hasSubmitForm: true,
          },
          {
            part: 2,
            html: "<article>SECRET_SC_PART2_HTML</article>",
            locked: false,
            solved: true,
            solvedAnswer: "42",
            hasSubmitForm: false,
          },
        ],
        hasInputLink: true,
        examples: [{ id: "scraped-sc-1", label: "Example 1", input: "SCRAPED_SC_EX_INPUT" }],
      },
      "java",
    );
    assert.equal(saved.parts[0].html, undefined);
    assert.equal(saved.parts[1].html, undefined);
    assert.equal(saved.parts[0].htmlSha256, sha256Hex("<article>SECRET_SC_PART1_HTML</article>"));
    assert.deepEqual(saved.examples.map((e) => e.id), ["user-sc-1"]);

    await store.ensureProjectForMission(1, "java");
    await store.saveInput(1, "SECRET_SC_LOG_INPUT\n", "bridge");
    await store.openSession({ visitId: "sc-visit-1", mission: 1, language: "java", part: 1 });

    const row = await store.db.get<{ data: string }>("SELECT data FROM sc_missions WHERE mission=1");
    assert.ok(row);
    assert.equal(row.data.includes("SECRET_SC_PART1_HTML"), false);
    assert.equal(row.data.includes("SECRET_SC_PART2_HTML"), false);
    assert.equal(row.data.includes("SCRAPED_SC_EX_INPUT"), false);
    assert.equal(row.data.includes("SECRET_SC_LOG_INPUT"), false);

    const blobRows = await store.db.all<{ content: string }>("SELECT content FROM sc_file_blobs");
    assert.equal(blobRows.some((r) => r.content.includes("SECRET_SC_LOG_INPUT")), false);

    // Zero-verbatim policy in hosted DB mode (aocWorkspaces: false): putProjectFile/createProjectFile must never store input.txt.
    await withPlatformContext({ capabilities: { aocWorkspaces: false, localRunners: false } }, async () => {
      await store.putProjectFile(1, "java", "input.txt", "HOSTED_SECRET_SC_INPUT\n");
      const fileRows = await store.db.all<{ path: string; content: string }>(
        "SELECT path, content FROM sc_project_files WHERE content LIKE '%HOSTED_SECRET_SC_INPUT%'",
      );
      assert.equal(fileRows.length, 0);

      const aocMem = await AocStore.open(":memory:");
      try {
        await aocMem.createProjectFile(1, "java", "input.txt", "HOSTED_SECRET_AOC_INPUT\n");
        const aocFileRows = await aocMem.db.all<{ path: string; content: string }>(
          "SELECT path, content FROM aoc_project_files WHERE content LIKE '%HOSTED_SECRET_AOC_INPUT%'",
        );
        assert.equal(aocFileRows.length, 0);
      } finally {
        await aocMem.close();
      }
    });

    const deepStripped = stripVerbatimProblemContentDeep({
      scProblemSnapshot: {
        mission: 1,
        title: "critical capacity",
        parts: [{ part: 1, html: "<article>SECRET_DEEP_SC</article>", locked: false, solved: false, hasSubmitForm: true }],
        puzzleInput: "SECRET_DEEP_INPUT",
        examples: [{ id: "scraped-1", label: "Example 1", input: "SECRET_DEEP_EX" }],
      },
      systemsCheckMission: {
        mission: 2,
        title: "relay drift",
        parts: [{ part: 1, html: "<article>SECRET_DEEP_SC_2</article>", locked: false, solved: false, hasSubmitForm: true }],
        puzzleInput: "SECRET_DEEP_INPUT_2",
        examples: [
          { id: "scraped-2", label: "Example 1", source: "scraped", input: "SECRET_DEEP_EX_2" },
          { id: "user-2", label: "Custom", input: "USER_KEPT_EX" },
        ],
      },
    }) as {
      scProblemSnapshot: { parts: Array<{ html?: string }>; puzzleInput?: string; examples?: unknown[] };
      systemsCheckMission: { parts: Array<{ html?: string }>; puzzleInput?: string; examples: Array<{ id: string }> };
    };
    assert.equal(deepStripped.scProblemSnapshot.parts[0].html, undefined);
    assert.equal(deepStripped.scProblemSnapshot.puzzleInput, undefined);
    assert.equal(deepStripped.scProblemSnapshot.examples, undefined);
    assert.equal(deepStripped.systemsCheckMission.parts[0].html, undefined);
    assert.equal(deepStripped.systemsCheckMission.puzzleInput, undefined);
    assert.deepEqual(deepStripped.systemsCheckMission.examples.map((e) => e.id), ["user-2"]);
  } finally {
    await store.close();
  }
});

test("client-problem-cache stores, hydrates, and preserves Systems Check mission HTML, input, and examples", async () => {
  await clearProblemCache();
  await cacheSystemsCheckMission(1, {
    title: "critical capacity",
    parts: [
      { part: 1, html: "<article>PART_1_CACHE</article>", locked: false, solved: false, hasSubmitForm: true },
      { part: 2, locked: true, lockedMessage: "locked", solved: false, hasSubmitForm: false },
    ],
    examples: [{ id: "ex-1", label: "Example 1", input: "t=0 #0 disabled" }],
  });
  await cacheSystemsCheckMission(1, { puzzleInput: "t=0 #0 disabled\nt=5 #0 enabled\n" });

  const cached = await getCachedSystemsCheckMission(1);
  assert.equal(cached?.parts?.[0]?.html, "<article>PART_1_CACHE</article>");
  assert.equal(cached?.puzzleInput, "t=0 #0 disabled\nt=5 #0 enabled\n");

  const strippedRecord = {
    mission: 1,
    title: "critical capacity",
    parts: [
      { part: 1, locked: false, solved: false, hasSubmitForm: true },
      { part: 2, locked: true, lockedMessage: "locked", solved: false, hasSubmitForm: false },
    ],
    hasInputLink: true,
    hasPuzzleInput: true,
    examples: [{ id: "user-1", label: "Custom", input: "custom-in" }],
    activeLanguage: "java" as const,
    activePart: 1,
    sources: { java: "class Solution {}", cpp: "int main(){}" },
    runs: [],
    submissions: [],
    help: [],
    updatedAt: 1000,
  };
  const hydrated = await hydrateSystemsCheckMissionFromCache(strippedRecord);
  assert.equal(hydrated.parts[0].html, "<article>PART_1_CACHE</article>");
  assert.equal(hydrated.puzzleInput, "t=0 #0 disabled\nt=5 #0 enabled\n");
  assert.equal(hydrated.examples.length, 2);

  const preserved = preserveHydratedSystemsCheckMission(strippedRecord, hydrated);
  assert.equal(preserved.parts[0].html, "<article>PART_1_CACHE</article>");
  assert.equal(preserved.puzzleInput, "t=0 #0 disabled\nt=5 #0 enabled\n");
  assert.equal(preserved.examples.length, 2);
});
