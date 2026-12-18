import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { TraceStore } from "../lib/agent-traces";
import { AiFeedbackStore } from "../lib/ai-feedback";
import { GET, POST } from "../app/api/feedback/route";
import { AttemptStore, store } from "../lib/store";
import { demoProblem } from "../lib/demo";
import type { Attempt } from "../lib/types";
import type { ResearchBundle } from "../lib/research-types";

process.env.C2C_DATABASE = ":memory:";

function makeResearch(traceId: string): ResearchBundle {
  return {
    traceId,
    sources: [],
    claims: [],
    lookups: [],
    symbols: [],
    runtime: { editorJava: 25, executionJava: null },
  };
}

async function makeFixtureAttempt(traceId: string): Promise<Attempt> {
  const attempts = await AttemptStore.open(":memory:", true);
  const a = await attempts.create(demoProblem, 60_000, true);
  a.evaluations = [
    {
      summary: "Good hash map insight.",
      strengths: [],
      gaps: [],
      moments: [],
      exercise: { skill: "Hashing", title: "Complement check", prompt: "Explain." },
      model: "gpt-5.4-mini",
      effort: "medium",
      version: "1",
      createdAt: 1500,
      evidenceThrough: 0,
      research: makeResearch(traceId),
    },
  ];
  a.reflection = {
    messages: [
      {
        id: "r-msg-1",
        role: "assistant",
        text: "Why did you choose a HashMap?",
        createdAt: 1600,
        research: makeResearch(traceId),
      },
    ],
  };
  a.followup = {
    answer: "Use a complement map.",
    answeredAt: 1700,
    messages: [
      {
        id: "c-msg-1",
        role: "assistant",
        text: "Nice explanation!",
        createdAt: 1800,
        research: makeResearch(traceId),
      },
    ],
  };
  a.javaHelp = [
    {
      id: "jh-1",
      question: "What does Map.getOrDefault do?",
      requestSeq: 0,
      askedAt: 1100,
      state: "ready",
      answer: "Returns the default when absent.",
      deliveredAt: 1150,
      model: "gpt-5.4-mini",
      effort: "low",
      research: makeResearch(traceId),
    },
  ];
  return a;
}

test("AiFeedbackStore upserts sentiment + optional written rationale, captures trace/model, and exports JSONL", async () => {
  const log = await TraceStore.open(":memory:");
  try {
    const span = await log.start({
      role: "coach",
      kind: "coach-reply",
      mode: "practice",
      model: "claude-sonnet-4-6",
      effort: "high",
    });
    const runId = span.id;
    await span.finish("succeeded");

    const attempt = await makeFixtureAttempt(runId);
    const feedback = await AiFeedbackStore.open(log);

  // First click selects sentiment with no written note yet.
  const initial = await feedback.upsert(
    {
      sentiment: "great",
      target: { kind: "coaching-session", attemptId: attempt.id },
    },
    { attempt: () => attempt, mode: () => "practice", settings: () => ({ preset: "default" }) },
  );
  assert.equal(initial.kind, "coaching-session");
  assert.equal(initial.sentiment, "great");
  assert.equal(initial.score, 4);
  assert.equal(initial.polarity, "positive");
  assert.equal(initial.note, "");
  assert.equal(initial.traceState, "captured");
  assert.equal(initial.model, "claude-sonnet-4-6");
  assert.equal(initial.effort, "high");

  // Follow-up submit on same subjectKey updates note & sentiment in place (1 row, same id/createdAt).
  const updated = await feedback.upsert(
    {
      sentiment: "good",
      note: "Clear guidance on O(n) space tradeoff.",
      target: { kind: "coaching-session", attemptId: attempt.id },
    },
    { attempt: () => attempt, mode: () => "practice", settings: () => ({ preset: "default" }) },
  );
  assert.equal(updated.id, initial.id);
  assert.equal(updated.createdAt, initial.createdAt);
  assert.equal(updated.sentiment, "good");
  assert.equal(updated.score, 3);
  assert.equal(updated.note, "Clear guidance on O(n) space tradeoff.");

  // Add feedback on other AI interaction kinds too.
  await feedback.upsert(
    {
      sentiment: "mixed",
      note: "Question felt repetitive.",
      target: {
        kind: "reflection-message",
        attemptId: attempt.id,
        messageId: "r-msg-1",
      },
    },
    { attempt: () => attempt, mode: () => "practice", settings: () => ({}) },
  );
  await feedback.upsert(
    {
      sentiment: "poor",
      note: "Incorrect recommendation timing.",
      target: {
        kind: "prescription-coach",
        interactionId: "rx-chat-1",
        message: "Give me DP under 20 min",
        reply: "Switched to Climbing Stairs",
        slug: "climbing-stairs",
        language: "java",
      },
    },
    { mode: () => "practice", settings: () => ({}) },
  );
  await feedback.upsert(
    {
      sentiment: "great",
      target: {
        kind: "aoc-reference-help",
        day: 1,
        year: 2026,
        messageId: "aoc-help-1",
        language: "java",
      },
    },
    {
      aocHelp: () => [
        {
          id: "aoc-help-1",
          language: "java",
          question: "How do I read lines from input.txt?",
          askedAt: 2000,
          state: "ready",
          answer: "Use Files.readAllLines(Path.of(\"input.txt\")).",
          model: "gpt-5.4-mini",
          effort: "low",
          research: makeResearch(runId),
        },
      ],
      settings: () => ({}),
    },
  );

  const listAll = await feedback.list();
  assert.equal(listAll.total, 4);
  assert.equal(listAll.countsBySentiment.good, 1);
  assert.equal(listAll.countsBySentiment.mixed, 1);
  assert.equal(listAll.countsBySentiment.poor, 1);
  assert.equal(listAll.countsBySentiment.great, 1);

  const filteredPoor = await feedback.list({ sentiment: "poor" });
  assert.equal(filteredPoor.total, 1);
  assert.equal(filteredPoor.items[0].kind, "prescription-coach");

  const byKeys = await feedback.forSubjectKeys([
    `coaching-session:${attempt.id}`,
    `reflection-message:${attempt.id}:r-msg-1`,
  ]);
  assert.equal(Object.keys(byKeys).length, 2);

  const jsonlLines = (await feedback.exportJsonl())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.equal(jsonlLines.length, 4);
  assert.equal(jsonlLines[0].bundle.format, "cue2code-ai-feedback");
  } finally {
    await log.close();
  }
});

test("/api/feedback POST and GET endpoints upsert, filter, and download JSONL", async () => {
  const s = await store();
  const a = await s.create(demoProblem, 60_000, true);
  a.reflection = {
    messages: [
      {
        id: randomUUID(),
        role: "assistant",
        text: "Explain your approach.",
        createdAt: Date.now(),
      },
    ],
  };
  await s.save(a);

  const postRes = await POST(
    new Request("http://127.0.0.1:4318/api/feedback", {
      method: "POST",
      headers: {
        host: "127.0.0.1:4318",
        "Content-Type": "application/json",
        origin: "http://127.0.0.1:4318",
      },
      body: JSON.stringify({
        action: "upsert",
        feedback: {
          sentiment: "great",
          note: "Super clear explanation",
          target: { kind: "reflection-session", attemptId: a.id },
        },
      }),
    }),
  );
  assert.equal(postRes.status, 200);
  const posted = await postRes.json();
  assert.equal(posted.item.sentiment, "great");

  const getAttemptRes = await GET(
    new Request(
      `http://127.0.0.1:4318/api/feedback?attemptId=${encodeURIComponent(a.id)}`,
      { headers: { host: "127.0.0.1:4318" } },
    ),
  );
  assert.equal(getAttemptRes.status, 200);
  const attemptData = await getAttemptRes.json();
  assert.equal(attemptData.items.length, 1);
  assert.equal(attemptData.items[0].note, "Super clear explanation");

  const second = await POST(new Request("http://127.0.0.1:4318/api/feedback", {
    method: "POST",
    headers: { host: "127.0.0.1:4318", "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "upsert",
      feedback: {
        sentiment: "good",
        note: "Second record",
        target: {
          kind: "reflection-message",
          attemptId: a.id,
          messageId: a.reflection.messages[0].id,
        },
      },
    }),
  }));
  assert.equal(second.status, 200);

  const exportRes = await GET(
    new Request("http://127.0.0.1:4318/api/feedback?format=jsonl", {
      headers: { host: "127.0.0.1:4318" },
    }),
  );
  assert.equal(exportRes.status, 200);
  assert.match(exportRes.headers.get("content-type") ?? "", /ndjson/);
  const jsonlBody = await exportRes.text();
  const exported = jsonlBody.split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(exported.map((row) => row.note), ["Super clear explanation", "Second record"]);
  assert.ok(exported.every((row) => row.bundle.format === "cue2code-ai-feedback"));
  const filteredExport = await GET(new Request(
    "http://127.0.0.1:4318/api/feedback?format=jsonl&sentiment=good",
    { headers: { host: "127.0.0.1:4318" } },
  ));
  assert.equal(JSON.parse(await filteredExport.text()).note, "Second record");

  // Deleting an inline rating removes it so accidental clicks can be undone cleanly.
  const delRes = await POST(
    new Request("http://127.0.0.1:4318/api/feedback", {
      method: "POST",
      headers: { host: "127.0.0.1:4318", "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "delete",
        target: {
          kind: "reflection-message",
          attemptId: a.id,
          messageId: a.reflection.messages[0].id,
        },
      }),
    }),
  );
  assert.equal(delRes.status, 200);
  assert.deepEqual(await delRes.json(), { deleted: true });

  const afterDelRes = await GET(
    new Request(
      `http://127.0.0.1:4318/api/feedback?attemptId=${encodeURIComponent(a.id)}`,
      { headers: { host: "127.0.0.1:4318" } },
    ),
  );
  const afterDelData = await afterDelRes.json();
  assert.equal(afterDelData.items.length, 1);

  const secondDelRes = await POST(
    new Request("http://127.0.0.1:4318/api/feedback", {
      method: "POST",
      headers: { host: "127.0.0.1:4318", "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "delete",
        subjectKey: `reflection-message:${a.id}:${a.reflection.messages[0].id}`,
      }),
    }),
  );
  assert.equal(secondDelRes.status, 200);
  assert.deepEqual(await secondDelRes.json(), { deleted: false });
});

test("AiFeedbackStore captures all reflection turns + question-review traces and supports QR targets", async () => {
  const log = await TraceStore.open(":memory:");
  try {
    const attemptStore = await AttemptStore.open(":memory:", true);
    const a = await attemptStore.create(demoProblem, 60_000, true);

    const qrRoot = await log.start({
      role: "prepare",
      kind: "workflow",
      mode: "practice",
      attemptId: a.id,
    });
    const qrWorkflow = await log.start(
      {
        role: "reflection coach",
        kind: "question-review",
        mode: "practice",
        attemptId: a.id,
        model: "openai-compat/ollama-cloud/glm-5.3-flash",
        effort: "low",
      },
      qrRoot,
    );
    const qrAnalyst = await log.start(
      {
        role: "reflection coach",
        kind: "question-analysis",
        mode: "practice",
        attemptId: a.id,
        model: "openai-compat/ollama-cloud/glm-5.3-flash",
        effort: "low",
      },
      qrWorkflow,
    );
    await qrAnalyst.finish("succeeded");
    const qrJudge = await log.start(
      {
        role: "reflection coach",
        kind: "question-judgment",
        mode: "practice",
        attemptId: a.id,
        model: "openai-compat/ollama-cloud/glm-5.3-flash",
        effort: "low",
      },
      qrWorkflow,
    );
    await qrJudge.finish("succeeded");
    await qrWorkflow.finish("succeeded");
    await qrRoot.finish("succeeded");

    const turn1Root = await log.start({
      role: "reflect",
      kind: "workflow",
      mode: "practice",
      attemptId: a.id,
    });
    const turn1Coach = await log.start(
      {
        role: "reflection coach",
        kind: "model",
        mode: "practice",
        attemptId: a.id,
        model: "agy-acp/gemini-4-hydrogen",
        effort: "low",
      },
      turn1Root,
    );
    await turn1Coach.finish("succeeded");
    await turn1Root.finish("succeeded");

    const turn2Root = await log.start({
      role: "reflect",
      kind: "workflow",
      mode: "practice",
      attemptId: a.id,
    });
    const turn2Coach = await log.start(
      {
        role: "reflection coach",
        kind: "model",
        mode: "practice",
        attemptId: a.id,
        model: "agy-acp/gemini-4-hydrogen",
        effort: "low",
      },
      turn2Root,
    );
    await turn2Coach.finish("succeeded");
    await turn2Root.finish("succeeded");

    const sampleQr = {
      version: "question-evidence-1",
      revision: 1,
      inputHash: "h1",
      recordingHash: "r1",
      throughMessageIds: [],
      createdAt: 1000,
      model: "openai-compat/ollama-cloud/glm-5.3-flash",
      effort: "low",
      traceId: qrRoot.id,
      sources: [],
      coverageComplete: true,
      coverage: [],
      limitations: [],
      questions: [
        {
          question: {
            id: "q-sort-order",
            topic: "correctness",
            kind: "understanding",
            question: "Did you plan to sort the output lists before returning?",
            purpose: "Check missing sorting step.",
            priority: "high",
            anchors: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
          },
          candidate: {
            questionId: "q-sort-order",
            decision: "accept",
            classification: "observed",
            answer: "The final code omits sorting on the result lists.",
            justification: "Output requires ascending order.",
            uncertainty: null,
            alternatives: [],
            technicalClaims: [],
            supporting: { sequences: [0], learner: [], assistanceIds: [], sourceUrls: [] },
            conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
          },
          verdict: {
            questionId: "q-sort-order",
            decision: "accept",
            classification: "observed",
            answer: "The final code omits sorting on the result lists.",
            justification: "Output requires ascending order.",
            uncertainty: null,
            alternatives: [],
            technicalClaims: [],
            supporting: { sequences: [0], learner: [], assistanceIds: [], sourceUrls: [] },
            conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
            missingEvidence: "none",
            disposition: "resolved-internally",
            coachingRole: "worth-sharing",
          },
          updatedRevision: 1,
          askedMessageIds: [],
          surfacedMessageIds: [],
          analystTraceId: qrAnalyst.id,
          judgeTraceId: qrJudge.id,
        },
      ],
    } as any;

    a.reflection = {
      messages: [
        {
          id: "msg-1",
          role: "assistant",
          text: "Your core set update loop is sound.",
          createdAt: 1200,
          research: makeResearch(turn1Coach.id),
        },
        {
          id: "msg-2",
          role: "assistant",
          text: "Good catch on sorting the result lists.",
          createdAt: 1400,
          research: makeResearch(turn2Coach.id),
        },
      ],
      questionReview: sampleQr,
    };

    const feedback = await AiFeedbackStore.open(log);
    const deps = { attempt: () => a, mode: () => "practice" as const, settings: () => ({}) };

    const sessionSummary = await feedback.upsert(
      {
        sentiment: "mixed",
        note: "Turn 1 questioned working code.",
        target: { kind: "reflection-session", attemptId: a.id },
      },
      deps,
    );
    assert.equal(sessionSummary.traceState, "captured");
    assert.equal(sessionSummary.traceCount, 8);
    const sessionDetail = await feedback.get(sessionSummary.id);
    const sessionRunIds = new Set(
      ((sessionDetail.bundle.traces as any).runs as any[]).map((r) => r.id),
    );
    assert.ok(sessionRunIds.has(turn1Coach.id));
    assert.ok(sessionRunIds.has(turn2Coach.id));
    assert.ok(sessionRunIds.has(qrAnalyst.id));
    assert.ok(sessionRunIds.has(qrJudge.id));

    const msgSummary = await feedback.upsert(
      {
        sentiment: "poor",
        note: "Quoted internal machinery.",
        target: { kind: "reflection-message", attemptId: a.id, messageId: "msg-1" },
      },
      deps,
    );
    const msgDetail = await feedback.get(msgSummary.id);
    assert.ok((msgDetail.bundle.context as any).questionReview);
    const msgRunIds = new Set(
      ((msgDetail.bundle.traces as any).runs as any[]).map((r) => r.id),
    );
    assert.ok(msgRunIds.has(turn1Coach.id));
    assert.ok(msgRunIds.has(qrJudge.id));

    const qrSummary = await feedback.upsert(
      {
        sentiment: "good",
        note: "Caught missing sort.",
        target: { kind: "question-review", attemptId: a.id },
      },
      deps,
    );
    assert.equal(qrSummary.kind, "question-review");
    assert.equal(qrSummary.subjectKey, `question-review:${a.id}`);
    assert.equal(qrSummary.traceState, "captured");
    assert.equal(qrSummary.model, "openai-compat/ollama-cloud/glm-5.3-flash");

    const itemSummary = await feedback.upsert(
      {
        sentiment: "great",
        note: "Spot on finding.",
        target: {
          kind: "question-review-item",
          attemptId: a.id,
          questionId: "q-sort-order",
        },
      },
      deps,
    );
    assert.equal(itemSummary.kind, "question-review-item");
    assert.equal(itemSummary.subjectKey, `question-review-item:${a.id}:q-sort-order`);
    assert.equal(itemSummary.traceId, qrJudge.id);
    const itemDetail = await feedback.get(itemSummary.id);
    assert.equal((itemDetail.bundle.context as any).entry.question.id, "q-sort-order");

    const jsonl = await feedback.exportJsonl();
    assert.match(jsonl, /"question-review"/);
    assert.match(jsonl, /"question-review-item"/);
  } finally {
    await log.close();
  }
});
