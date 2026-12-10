import { test } from "node:test";
import assert from "node:assert/strict";
import { AttemptStore } from "../lib/store";
import { demoProblem } from "../lib/demo";
import { askJavaHelp, deliverJavaHelp } from "../lib/java-help-service";
import { publicJavaHelp, referenceEvidence } from "../lib/java-help";
import { javaReferenceUrl } from "../lib/java-reference";
import {
  DEFAULT_PROMPTBOOK_THREAD_ID,
  autoTitleFromQuestion,
  derivePromptbookThreads,
  normalizePromptbookChatTitle,
  normalizePromptbookThreadId,
  promptbookThreadLabel,
} from "../lib/promptbook";
import { sameEvent } from "../lib/recording";
import { GET, POST } from "../app/api/java-help/route";
async function fixture() {
  const db = await AttemptStore.open(":memory:");
  const a = await db.create(demoProblem, 60000, true, Date.now() - 1000);
  const input = {
    id: crypto.randomUUID(),
    question: "What does HashSet.add return?",
    seq: 1,
  };
  await db.append(a.id, [
    {
      seq: 1,
      at: a.createdAt + 1,
      type: "assistance",
      assistanceId: input.id,
      assistanceStage: "request",
      detail: input.question,
    },
  ]);
  return { db, id: a.id, input };
}
const answer = {
  answer: "Whether the set changed.",
  kind: "reference" as const,
  sources: [
    "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/HashSet.html",
  ],
  topics: ["Set.add"],
  model: "test",
  effort: "low",
  research: {
    sources: [],
    claims: [],
    symbols: [],
    lookups: [],
    runtime: { editorJava: 25, executionJava: null },
  },
};
test("reference requests are durable and idempotent; answers require a saved delivery marker", async () => {
  const { db, id, input } = await fixture();
  let calls = 0;
  const run = async (question: string, history: unknown[]) => {
    calls++;
    assert.equal(question, input.question);
    assert.deepEqual(history, []);
    assert.equal((await db.get(id)).javaHelp?.[0].state, "pending");
    return answer;
  };
  const before = await db.get(id);
  await askJavaHelp(db, id, input, run);
  await askJavaHelp(db, id, input, run);
  assert.equal(calls, 1);
  assert.equal(publicJavaHelp(await db.get(id))[0].answer, undefined);
  assert.equal(publicJavaHelp(await db.get(id))[0].research, undefined);
  assert.equal(referenceEvidence(await db.get(id))[0].answer, undefined);
  await assert.rejects(
    () => deliverJavaHelp(db, id, input.id, 1),
    /recording event/,
  );
  const at = Date.now() + 2;
  await db.append(id, [
    {
      seq: 2,
      at,
      type: "assistance",
      assistanceId: input.id,
      assistanceStage: "response",
    },
  ]);
  await deliverJavaHelp(db, id, input.id, 2, at + 1);
  await deliverJavaHelp(db, id, input.id, 2, at + 1);
  assert.equal(publicJavaHelp(await db.get(id))[0].answer, answer.answer);
  assert.equal(referenceEvidence(await db.get(id))[0].responseSeq, 2);
  assert.equal((await db.get(id)).source, before.source);
  assert.equal((await db.get(id)).deadline, before.deadline);
  await assert.rejects(
    askJavaHelp(db, id, { ...input, question: "replace" }, run),
    /cannot be replaced/,
  );
  await db.close();
});
test("late reference answers cannot be delivered after finish and are not counted as assistance received", async () => {
  const { db, id, input } = await fixture();
  let release!: (v: typeof answer) => void;
  let markStarted!: () => void;
  const runStarted = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const pending = askJavaHelp(
    db,
    id,
    input,
    () =>
      new Promise((resolve) => {
        release = resolve;
        markStarted();
      }),
  );
  await runStarted;
  await db.transition(id, "finish");
  const sealed = await db.get(id);
  release(answer);
  await pending;
  assert.equal((await db.get(id)).javaHelp?.[0].state, "ready");
  assert.equal((await db.get(id)).javaHelp?.[0].deliveredAt, undefined);
  assert.equal(publicJavaHelp(await db.get(id))[0].answer, undefined);
  await assert.rejects(
    () => deliverJavaHelp(db, id, input.id, 2),
    /timer is running/,
  );
  assert.deepEqual((await db.get(id)).events, sealed.events);
  assert.equal((await db.get(id)).source, sealed.source);
  assert.match(
    referenceEvidence(await db.get(id))[0].meaning,
    /no answer was delivered/,
  );
  await db.close();
});
test("paused/expired assessments and invented anchors cannot request new help; failures keep the question for retry", async () => {
  const { db, id, input } = await fixture();
  await assert.rejects(
    askJavaHelp(db, id, { ...input, seq: 9 }, async () => answer),
    /recording event/,
  );
  await assert.rejects(
    askJavaHelp(db, id, input, async () => {
      throw new Error("offline");
    }),
    /offline/,
  );
  assert.equal((await db.get(id)).javaHelp?.[0].state, "failed");
  await db.transition(id, "pause");
  await assert.rejects(
    askJavaHelp(db, id, input, async () => answer),
    /timer is running/,
  );
  await db.transition(id, "resume");
  await askJavaHelp(db, id, input, async () => answer);
  assert.equal((await db.get(id)).javaHelp?.length, 1);
  const a = await db.get(id);
  await assert.rejects(
    () => deliverJavaHelp(db, id, input.id, 2, a.deadline + 1),
    /timer is running/,
  );
  await db.close();
});
test("help identities participate in immutable recording conflict checks", () => {
  const e = {
    seq: 1,
    at: 1,
    type: "assistance" as const,
    assistanceId: crypto.randomUUID(),
    assistanceStage: "request" as const,
  };
  assert.equal(sameEvent(e, { ...e }), true);
  assert.equal(
    sameEvent(e, { ...e, assistanceId: crypto.randomUUID() }),
    false,
  );
  assert.equal(sameEvent(e, { ...e, assistanceStage: "response" }), false);
});
test("Java documentation tool accepts only official API/JLS paths", () => {
  assert.equal(
    javaReferenceUrl({
      document: "api",
      path: "java.base/java/util/HashSet.html",
      section: "add(E)",
    }).url,
    answer.sources[0],
  );
  assert.match(
    javaReferenceUrl({
      document: "language",
      path: "jls-14.html",
      section: null,
    }).url,
    /docs.oracle.com\/javase\/specs\/jls\/se25\/html\/jls-14.html$/,
  );
  for (const path of [
    "../secret.html",
    "https://evil.example/x.html",
    "//evil.example/x.html",
    "java.base/../../secret.html",
    "x.html?token=abc",
    "x%2f..%2fsecret.html",
  ]) {
    assert.throws(() =>
      javaReferenceUrl({ document: "api", path, section: null }),
    );
    assert.throws(() =>
      javaReferenceUrl({ document: "java.base", path, section: null }),
    );
  }
  assert.equal(
    javaReferenceUrl({
      document: "java.base",
      path: "java/util/Arrays.html",
      section: null,
    }).url,
    "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html",
  );
  assert.equal(
    javaReferenceUrl({
      document: "api",
      path: "java/util/Arrays.html",
      section: null,
    }).url,
    "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html",
  );
  assert.equal(
    javaReferenceUrl({
      version: 8,
      document: "api",
      path: "java/util/Arrays.html",
      section: null,
    }).url,
    "https://docs.oracle.com/javase/8/docs/api/java/util/Arrays.html",
  );
});
test("help API rejects other origins before accessing attempts", async () => {
  const headers = {
    host: "127.0.0.1:4318",
    origin: "https://elsewhere.example",
    "content-type": "application/json",
  };
  assert.equal(
    (
      await GET(
        new Request(
          "http://127.0.0.1:4318/api/java-help?id=" + crypto.randomUUID(),
          { headers },
        ),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await POST(
        new Request("http://127.0.0.1:4318/api/java-help", {
          method: "POST",
          headers,
          body: "{}",
        }),
      )
    ).status,
    400,
  );
});

test("Promptbook threads organize chronological chats and isolate LLM history per thread in askJavaHelp", async () => {
  assert.equal(normalizePromptbookThreadId(undefined), DEFAULT_PROMPTBOOK_THREAD_ID);
  assert.equal(normalizePromptbookThreadId("  "), DEFAULT_PROMPTBOOK_THREAD_ID);
  assert.equal(normalizePromptbookThreadId("thread-2"), "thread-2");

  const emptyThreads = derivePromptbookThreads([]);
  assert.equal(emptyThreads.length, 1);
  assert.equal(emptyThreads[0].id, DEFAULT_PROMPTBOOK_THREAD_ID);
  assert.equal(emptyThreads[0].isDraft, true);
  assert.equal(promptbookThreadLabel(emptyThreads[0]), "New chat");

  assert.equal(normalizePromptbookChatTitle('  "Java `record` syntax:"  '), "Java `record` syntax");
  assert.equal(normalizePromptbookChatTitle("   "), undefined);
  assert.equal(
    autoTitleFromQuestion("remind me how to create a java record"),
    "Create a java record",
  );
  assert.equal(
    autoTitleFromQuestion("how do you read from a file in java again?"),
    "Read from a file in java",
  );
  assert.equal(
    autoTitleFromQuestion("What does HashSet.add return?"),
    "HashSet.add return",
  );
  assert.equal(
    autoTitleFromQuestion("Can you explain std::vector::reserve?"),
    "std::vector::reserve",
  );

  const derived = derivePromptbookThreads(
    [
      { id: "q1", question: "What does HashSet.add return?", askedAt: 100, chatTitle: "Java `record` syntax:" },
      { id: "q2", threadId: "t2", question: "how to sort int[] descending?", askedAt: 200 },
      { id: "q3", question: "What about HashMap.put?", askedAt: 300 },
    ],
    ["draft-3", "t2"],
  );
  assert.equal(derived.length, 3);
  assert.equal(derived[0].id, DEFAULT_PROMPTBOOK_THREAD_ID);
  assert.equal(derived[0].label, "Java `record` syntax");
  assert.equal(promptbookThreadLabel(derived[0]), "Java `record` syntax (2)");
  assert.equal(derived[0].count, 2);
  assert.equal(derived[1].id, "t2");
  assert.equal(derived[1].label, "Sort int[] descending");
  assert.equal(derived[1].count, 1);
  assert.equal(derived[2].id, "draft-3");
  assert.equal(derived[2].isDraft, true);

  const db = await AttemptStore.open(":memory:");
  try {
    const a = await db.create(demoProblem, 60000, true, Date.now() - 1000);
    const id1 = crypto.randomUUID();
    const id2 = crypto.randomUUID();
    const id3 = crypto.randomUUID();

    const t0 = a.createdAt + 1;
    await db.append(a.id, [
      { seq: 1, at: t0, type: "assistance", assistanceId: id1, assistanceStage: "request", detail: "Q1" },
      { seq: 2, at: t0 + 10, type: "assistance", assistanceId: id1, assistanceStage: "response" },
      { seq: 3, at: t0 + 20, type: "assistance", assistanceId: id2, assistanceStage: "request", detail: "Q2" },
      { seq: 4, at: t0 + 30, type: "assistance", assistanceId: id3, assistanceStage: "request", detail: "Q3" },
    ]);

    const seenHistories: Array<{ id: string; questions: string[] }> = [];

    // Thread 1 Q1 (default thread) -> delivered
    await askJavaHelp(
      db,
      a.id,
      { id: id1, threadId: "thread-1", question: "Thread 1 Q1", seq: 1 },
      async (_q, history) => {
        seenHistories.push({ id: id1, questions: history.map((h) => h.question) });
        return answer;
      },
      t0 + 5,
    );
    await deliverJavaHelp(db, a.id, id1, 2, t0 + 15);

    // Thread 2 Q1 -> must receive empty history (isolated from Thread 1)
    await askJavaHelp(
      db,
      a.id,
      { id: id2, threadId: "thread-2", question: "Thread 2 Q1", seq: 3 },
      async (_q, history) => {
        seenHistories.push({ id: id2, questions: history.map((h) => h.question) });
        return answer;
      },
      t0 + 25,
    );

    // Deliver Thread 2 Q1 before Thread 1 Q2
    await db.append(a.id, [
      { seq: 5, at: t0 + 31, type: "assistance", assistanceId: id2, assistanceStage: "response" },
    ]);
    await deliverJavaHelp(db, a.id, id2, 5, t0 + 32);

    // Thread 1 Q2 -> must see ONLY Thread 1 Q1 in history, NOT Thread 2 Q1
    await askJavaHelp(
      db,
      a.id,
      { id: id3, threadId: "thread-1", question: "Thread 1 Q2", seq: 4 },
      async (_q, history) => {
        seenHistories.push({ id: id3, questions: history.map((h) => h.question) });
        return answer;
      },
      t0 + 35,
    );

    assert.deepEqual(seenHistories, [
      { id: id1, questions: [] },
      { id: id2, questions: [] },
      { id: id3, questions: ["Thread 1 Q1"] },
    ]);

    const saved = await db.get(a.id);
    assert.equal(saved.javaHelp?.length, 3);
    assert.equal(publicJavaHelp(saved)[0].threadId, "thread-1");
    assert.equal(publicJavaHelp(saved)[1].threadId, "thread-2");
    assert.equal(referenceEvidence(saved).length, 3);
  } finally {
    await db.close();
  }
});
