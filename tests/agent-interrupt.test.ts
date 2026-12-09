import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST as agentPost } from "../app/api/agent/route";
import { POST as javaHelpPost } from "../app/api/java-help/route";
import { POST as prescriptionPost } from "../app/api/prescription/route";
import {
  AgentInterruptedError,
  currentAbortSignal,
  isAgentInterruptedError,
} from "../lib/agent-abort";
import { shouldAutoRetryReflectError } from "../lib/agent-retry";
import { lowSettings } from "../lib/agent-settings";
import { TraceStore } from "../lib/agent-traces";
import { agent, AgentRuntime } from "../lib/agents";
import { AcpRuntimePool } from "../lib/acp-runtime";
import { FIRST_RESPONSE } from "../lib/coaching";
import { demoProblem } from "../lib/demo";
import { reviewTopics } from "../lib/question-review";
import { saveReflectionIntake } from "../lib/reflection-service";
import { closeProfileStores, database, store } from "../lib/store";

process.env.DUO_DATABASE = ":memory:";

const postReq = (pathname: string, body: unknown) =>
  new Request(`http://127.0.0.1:4318${pathname}`, {
    method: "POST",
    headers: {
      host: "127.0.0.1:4318",
      origin: "http://127.0.0.1:4318",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

function createCodexTestRuntime(db: TraceStore) {
  const r = new AgentRuntime(() => lowSettings("test-model"), db);
  r.connect = async () => {};
  r.status = async () => ({
    signedIn: true,
    plan: "test",
    model: "test-model",
    provider: "test",
  });
  r.models = async () => [
    { model: "test-model", name: "Test", efforts: ["low"] },
    { model: "gpt-6.2-sol", name: "Sol", efforts: ["low"] },
  ];
  return r;
}

function validQuestionReviewValue(
  input: any,
  traceKind: string,
  extraLearnerQuote?: { messageId: string; quote: string },
) {
  const refs = {
    sequences: [0],
    learner: extraLearnerQuote ? [extraLearnerQuote] : [],
    assistanceIds: [],
    sourceUrls: [],
  };
  const question = {
    id: "behavior",
    topic: "correctness",
    kind: "behavior",
    question: "What does the source establish?",
    purpose: "Check the source.",
    priority: "high",
    anchors: refs,
  };
  const answer = {
    questionId: "behavior",
    classification: "unresolved",
    answer: "Needs explanation.",
    justification: "Only a starter is present.",
    supporting: refs,
    conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
    alternatives: [],
    uncertainty: "Intended behavior needs context.",
  };
  const coverage = reviewTopics.map((topic) => ({
    topic,
    questionIds: ["behavior"],
    rationale: "Considered evidence.",
  }));
  if (traceKind === "question-generation") {
    return {
      questions: input.previous ? [] : [question],
      refreshIds: input.previous ? ["behavior"] : [],
      coverage,
    };
  }
  if (traceKind === "question-analysis") {
    return { answers: [answer] };
  }
  return {
    verdicts: [
      {
        ...answer,
        decision: "accept",
        missingEvidence: "none",
        coachingRole: "blocking-question",
        disposition: "ask-user",
      },
    ],
    refreshIds: [],
    missingQuestions: [],
    coverage,
    coverageComplete: true,
    limitations: [],
  };
}

function validReflectionValue(message = "Tell me about your approach.") {
  return {
    askedQuestionIds: ["behavior"],
    surfacedQuestionIds: ["behavior"],
    coachingSelectionNote: "Ask about the core invariant.",
    message,
    status: "exploring",
    focus: {
      startSeq: 0,
      endSeq: 0,
      mode: "snapshot",
      pauseSeq: null,
      label: "Final solution",
    },
    checks: {
      approach: {
        status: "open",
        evidence: [],
        recordingEvidence: [],
        assessment: "Learner explanation not yet available.",
        uncertainty: "No learner explanation for this topic yet.",
      },
      timeComplexity: {
        status: "open",
        evidence: [],
        recordingEvidence: [],
        assessment: "Learner explanation not yet available.",
        uncertainty: "No learner explanation for this topic yet.",
      },
      spaceComplexity: {
        status: "open",
        evidence: [],
        recordingEvidence: [],
        assessment: "Learner explanation not yet available.",
        uncertainty: "No learner explanation for this topic yet.",
      },
    },
    evaluation: {
      summary: "Explanation is still open.",
      strengths: [],
      gaps: [],
      moments: [],
      exercise: {
        skill: "Invariants",
        title: "Check before insert",
        prompt: "Explain why order of operations matters here.",
        rubric: "Explain why checking prior elements precedes updating state.",
      },
    },
    technicalClaims: [],
  };
}

test("1. AgentRuntime Codex turn cancellation via AbortSignal sends turn/interrupt (post-start and mid-turn/start), logs interrupted trace, and skips fallback/retry", async () => {
  const traceDb = await TraceStore.open(":memory:");
  try {
    // Case A: turn/start already resolved with turnId
    {
      const r = createCodexTestRuntime(traceDb);
      const rpcCalls: Array<{ method: string; params: any }> = [];
      let turnStarted!: () => void;
      const startedPromise = new Promise<void>((res) => {
        turnStarted = res;
      });
      r.rpc = async (method, params: any) => {
        rpcCalls.push({ method, params });
        if (method === "thread/start") {
          return { thread: { id: "thr-a" }, model: params.model };
        }
        if (method === "turn/start") {
          queueMicrotask(turnStarted);
          return { turn: { id: "turn-a" } };
        }
        return {};
      };
      const controller = new AbortController();
      const runPromise = r.run(
        "coach",
        "Respond cleanly.",
        { hello: "world" },
        {},
        undefined,
        undefined,
        { signal: controller.signal },
      );
      await startedPromise;
      controller.abort();
      await assert.rejects(runPromise, (err) => {
        assert.ok(isAgentInterruptedError(err));
        return true;
      });
      assert.equal(
        rpcCalls.filter((c) => c.method === "thread/start").length,
        1,
        "must not retry or fall back on user abort",
      );
      const interrupts = rpcCalls.filter((c) => c.method === "turn/interrupt");
      assert.equal(interrupts.length, 1);
      assert.deepEqual(interrupts[0].params, {
        threadId: "thr-a",
        turnId: "turn-a",
      });
      const latest = (await traceDb.list()).runs[0];
      assert.equal(latest.status, "interrupted");
      const detail = await traceDb.detail(latest.id);
      assert.ok(
        detail.events.some(
          (e: any) =>
            e.kind === "turn.interrupted" && e.data?.reason === "user",
        ),
      );
    }

    // Case B: aborted while turn/start RPC is still in flight
    {
      const r = createCodexTestRuntime(traceDb);
      const rpcCalls: Array<{ method: string; params: any }> = [];
      let resolveTurnStart!: (val: any) => void;
      let turnStartEntered!: () => void;
      const enteredPromise = new Promise<void>((res) => {
        turnStartEntered = res;
      });
      r.rpc = async (method, params: any) => {
        rpcCalls.push({ method, params });
        if (method === "thread/start") {
          return { thread: { id: "thr-b" }, model: params.model };
        }
        if (method === "turn/start") {
          turnStartEntered();
          return new Promise((res) => {
            resolveTurnStart = res;
          });
        }
        return {};
      };
      const controller = new AbortController();
      const runPromise = r.run(
        "coach",
        "Respond cleanly.",
        { hello: "world" },
        {},
        undefined,
        undefined,
        { signal: controller.signal },
      );
      await enteredPromise;
      controller.abort();
      await assert.rejects(runPromise, (err) => isAgentInterruptedError(err));
      // Now late turn/start resolves -> must trigger late turn/interrupt cleanup
      resolveTurnStart({ turn: { id: "turn-b-late" } });
      await new Promise((res) => setTimeout(res, 10));
      const interrupts = rpcCalls.filter((c) => c.method === "turn/interrupt");
      assert.equal(interrupts.length, 1);
      assert.deepEqual(interrupts[0].params, {
        threadId: "thr-b",
        turnId: "turn-b-late",
      });
    }
  } finally {
    await traceDb.close();
  }
});

test("2. AcpRuntimePool cancellation via AbortSignal sends session/cancel and rejects with AgentInterruptedError", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "duo-acp-abort-"));
  const fixtureScript = path.join(tempDir, "fixture-acp-abort.mjs");
  const cancelLog = path.join(tempDir, "cancelled.txt");
  writeFileSync(
    fixtureScript,
    `
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { close: {} } },
        agentInfo: { name: "fixture-acp-abort", version: "0.1.0" },
      },
    });
    return;
  }
  if (msg.method === "session/new") {
    send({
      id: msg.id,
      result: {
        sessionId: "acp-abort-1",
        configOptions: [
          { id: "model", category: "model", options: [{ value: "claude-test", name: "Claude Test" }] },
        ],
      },
    });
    return;
  }
  if (msg.method === "session/set_config_option" || msg.method === "session/close") {
    send({ id: msg.id, result: {} });
    return;
  }
  if (msg.method === "session/cancel") {
    writeFileSync(${JSON.stringify(cancelLog)}, msg.params?.sessionId ?? "yes");
    return;
  }
  if (msg.method === "session/prompt") {
    send({
      method: "session/update",
      params: {
        sessionId: "acp-abort-1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "partial..." } },
      },
    });
    // Never completes unless cancelled
  }
});
`,
  );

  const traceDb = await TraceStore.open(":memory:");
  const pool = new AcpRuntimePool(path.join(tempDir, "workspace"), (id) =>
    id === "claude-acp"
      ? {
          id: "claude-acp",
          label: "Claude Fixture",
          shortPrefix: "Fixture",
          command: process.execPath,
          args: [fixtureScript],
        }
      : null,
  );
  (pool as any).checkClaudeCliAuth = () => ({ signedIn: true, plan: "test-max" });
  try {
    const trace = await traceDb.start({ role: "reflection coach", mode: "test" });
    const session = await pool.openSession({
      modelId: "claude-acp/claude-test",
      effort: "low",
      baseInstructions: "Be helpful",
      outputSchema: {},
      dynamicTools: [],
      handleTool: async () => ({ ok: true, data: {} }),
      trace,
    });
    const controller = new AbortController();
    const promptPromise = session.promptTurn(
      { q: "hello" },
      { timeoutMs: 10000, signal: controller.signal },
    );
    await new Promise((res) => setTimeout(res, 100));
    controller.abort();
    await assert.rejects(promptPromise, (err) => {
      assert.ok(isAgentInterruptedError(err));
      assert.equal(err.traceStatus, "interrupted");
      return true;
    });
    await new Promise((res) => setTimeout(res, 100));
    const { readFileSync, existsSync } = await import("node:fs");
    assert.equal(existsSync(cancelLog), true);
    assert.equal(readFileSync(cancelLog, "utf8"), "acp-abort-1");
    session.dispose();
    await trace.finish("interrupted");
    const detail = await traceDb.detail(trace.id);
    assert.ok(
      detail.events.some(
        (e: any) =>
          e.kind === "turn.interrupted" &&
          e.data?.reason === "user" &&
          e.data?.partialOutput === "partial...",
      ),
    );
  } finally {
    pool.close();
    await traceDb.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("3. shouldAutoRetryReflectError returns false for user stop", () => {
  assert.equal(shouldAutoRetryReflectError("Stopped by user."), false);
});

test("4 & 5. POST /api/agent stop mid-flight & idle recall in reflection, including pendingDraft & questionReview rollback and intake protection", async () => {
  const db = await store();
  const a = await db.create(demoProblem, 60000, true);
  await db.transition(a.id, "finish");
  const intakeId = crypto.randomUUID();
  await saveReflectionIntake(db, a.id, {
    id: intakeId,
    familiarity: "new",
    intendedImplementation: "Check pairs using a hash set as we iterate.",
    spaceComplexity: "O(n)",
    timeComplexity: "O(n)",
  });
  const savedIntakeAttempt = await db.get(a.id);
  savedIntakeAttempt.reflection!.preparedReviewAt = Date.now();
  await db.save(savedIntakeAttempt);

  const runtime = agent();
  const originalRun = runtime.run;
  const prevRefreshEnv = process.env.DUO_REFRESH_QUESTION_REVIEW_EVERY_TURN;
  try {
    // 4a. Complete opening turn first so we have a baseline evaluation & questionReview
    runtime.run = async (_role, _ins, input, _sch, _att, _ch, opts) => {
      if (opts?.traceKind?.startsWith("question-")) {
        return {
          threadId: "q-open",
          model: "test",
          effort: "low",
          value: validQuestionReviewValue(input, opts.traceKind),
        };
      }
      return {
        threadId: "r-open",
        model: "test",
        value: validReflectionValue("Opening coach turn."),
      };
    };
    const openRes = await agentPost(
      postReq("/api/agent", { action: "reflect", id: a.id }),
    );
    assert.equal(openRes.status, 200);
    assert.equal((await db.get(a.id)).reflection!.messages.length, 2); // intake + opening assistant

    // 4b. Send a bad follow-up user turn, let question-review taint questionReview & checkpoint pendingDraft, then hit stop mid-flight
    process.env.DUO_REFRESH_QUESTION_REVIEW_EVERY_TURN = "1";
    const badMsgId = crypto.randomUUID();
    let coachEntered!: () => void;
    const coachEnteredPromise = new Promise<void>((res) => {
      coachEntered = res;
    });
    runtime.run = async (_role, _ins, input, _sch, _att, _ch, opts) => {
      if (opts?.traceKind?.startsWith("question-")) {
        return {
          threadId: "q-bad",
          model: "test",
          effort: "low",
          value: validQuestionReviewValue(input, opts.traceKind, {
            messageId: badMsgId,
            quote: "bad typo draft",
          }),
        };
      }
      // Simulate pendingDraft saved for this bad turn just before the slow final turn
      const current = await db.get(a.id);
      current.reflection!.pendingDraft = {
        replyTo: badMsgId,
        draft: validReflectionValue("Half-baked"),
        issues: [],
        model: "test",
        savedAt: Date.now(),
      };
      await db.save(current);

      const signal = opts?.signal ?? currentAbortSignal();
      coachEntered();
      return await new Promise<never>((_resolve, reject) => {
        if (signal?.aborted) {
          reject(new AgentInterruptedError());
          return;
        }
        signal?.addEventListener(
          "abort",
          () => reject(new AgentInterruptedError()),
          { once: true },
        );
      });
    };

    const reflectPromise = agentPost(
      postReq("/api/agent", {
        action: "reflect",
        id: a.id,
        message: { id: badMsgId, text: "bad typo draft" },
      }),
    );
    await coachEnteredPromise;

    const stopRes = await agentPost(
      postReq("/api/agent", {
        action: "stop",
        id: a.id,
        discardPending: true,
        scope: "reflection",
      }),
    );
    assert.equal(stopRes.status, 200);
    const stopBody = await stopRes.json();
    assert.equal(stopBody.stopped, true);
    assert.equal(stopBody.discarded?.id, badMsgId);
    assert.equal(stopBody.discarded?.text, "bad typo draft");

    const interruptedRes = await reflectPromise;
    assert.equal(interruptedRes.status, 400);

    const afterStop = await db.get(a.id);
    assert.equal(afterStop.reflection!.messages.length, 2);
    assert.equal(afterStop.reflection!.pendingDraft, undefined);
    assert.ok(
      !afterStop.reflection!.questionReview?.throughMessageIds.includes(
        badMsgId,
      ),
      "tainted questionReview from stopped turn must be rolled back",
    );

    // Follow-up corrected turn runs cleanly with lock immediately released
    const fixedMsgId = crypto.randomUUID();
    runtime.run = async (_role, _ins, input, _sch, _att, _ch, opts) => {
      if (opts?.traceKind?.startsWith("question-")) {
        return {
          threadId: "q-fixed",
          model: "test",
          effort: "low",
          value: validQuestionReviewValue(input, opts.traceKind),
        };
      }
      return {
        threadId: "r-fixed",
        model: "test",
        value: validReflectionValue("Great correction!"),
      };
    };
    const fixedRes = await agentPost(
      postReq("/api/agent", {
        action: "reflect",
        id: a.id,
        message: { id: fixedMsgId, text: "fixed clear explanation" },
      }),
    );
    assert.equal(fixedRes.status, 200);
    assert.equal((await db.get(a.id)).reflection!.messages.at(-1)?.text, "Great correction!");

    // 5a. Stop when idle refuses to discard an already-answered user message
    const idleAnsweredStop = await (
      await agentPost(
        postReq("/api/agent", {
          action: "stop",
          id: a.id,
          discardPending: true,
          messageId: fixedMsgId,
          scope: "reflection",
        }),
      )
    ).json();
    assert.equal(idleAnsweredStop.stopped, false);
    assert.equal(idleAnsweredStop.discarded, null);

    // 5b. Idle stop discards a previously failed pending user turn
    const failedMsgId = crypto.randomUUID();
    runtime.run = async (_role, _ins, input, _sch, _att, _ch, opts) => {
      if (opts?.traceKind?.startsWith("question-")) {
        return {
          threadId: "q-fail",
          model: "test",
          effort: "low",
          value: validQuestionReviewValue(input, opts.traceKind),
        };
      }
      throw new Error("Simulated transient network error");
    };
    const failRes = await agentPost(
      postReq("/api/agent", {
        action: "reflect",
        id: a.id,
        message: { id: failedMsgId, text: "edit me later" },
      }),
    );
    assert.equal(failRes.status, 400);
    assert.equal((await db.get(a.id)).reflection!.messages.at(-1)?.id, failedMsgId);

    const idleDiscard = await (
      await agentPost(
        postReq("/api/agent", {
          action: "stop",
          id: a.id,
          discardPending: true,
          scope: "reflection",
        }),
      )
    ).json();
    assert.equal(idleDiscard.stopped, false);
    assert.equal(idleDiscard.discarded?.id, failedMsgId);
    assert.equal(idleDiscard.discarded?.text, "edit me later");
    assert.equal((await db.get(a.id)).reflection!.messages.at(-1)?.role, "assistant");

    // 4c. Intake check-in turn is NEVER discarded when stopping opening reflection
    const b = await db.create(demoProblem, 60000, true);
    await db.transition(b.id, "finish");
    await saveReflectionIntake(db, b.id, {
      id: crypto.randomUUID(),
      familiarity: "new",
      intendedImplementation: "Keep intake intact.",
      spaceComplexity: "O(n)",
      timeComplexity: "O(n)",
    });
    const bAtt = await db.get(b.id);
    bAtt.reflection!.preparedReviewAt = Date.now();
    await db.save(bAtt);
    let openingEntered!: () => void;
    const openingEnteredPromise = new Promise<void>((res) => {
      openingEntered = res;
    });
    runtime.run = async (_role, _ins, input, _sch, _att, _ch, opts) => {
      if (opts?.traceKind?.startsWith("question-")) {
        return {
          threadId: "q-b",
          model: "test",
          effort: "low",
          value: validQuestionReviewValue(input, opts.traceKind),
        };
      }
      const signal = opts?.signal ?? currentAbortSignal();
      openingEntered();
      return await new Promise<never>((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => reject(new AgentInterruptedError()),
          { once: true },
        );
      });
    };
    const bReflectPromise = agentPost(
      postReq("/api/agent", { action: "reflect", id: b.id }),
    );
    await openingEnteredPromise;
    const bStop = await (
      await agentPost(
        postReq("/api/agent", {
          action: "stop",
          id: b.id,
          discardPending: true,
          scope: "reflection",
        }),
      )
    ).json();
    assert.equal(bStop.stopped, true);
    assert.equal(bStop.discarded, null);
    await bReflectPromise;
    assert.equal((await db.get(b.id)).reflection!.messages.length, 1);
    assert.equal((await db.get(b.id)).reflection!.messages[0].kind, "intake");
  } finally {
    runtime.run = originalRun;
    if (prevRefreshEnv === undefined) {
      delete process.env.DUO_REFRESH_QUESTION_REVIEW_EVERY_TURN;
    } else {
      process.env.DUO_REFRESH_QUESTION_REVIEW_EVERY_TURN = prevRefreshEnv;
    }
  }
});

test("6. POST /api/agent stop works for FocusedLearning coaching turns and discards bad user turn", async () => {
  const db = await store();
  const a = await db.create(demoProblem, 60000, true);
  await db.transition(a.id, "finish");
  const learning = await db.transition(a.id, "learn");
  learning.evaluations.push({
    summary: "Check invariants",
    strengths: [],
    gaps: [],
    moments: [],
    exercise: {
      title: "Set invariant",
      skill: "reasoning",
      prompt: "Explain why check before insert matters.",
      rubric: "Explain previously seen values.",
    },
    version: "test",
    createdAt: Date.now(),
    evidenceThrough: 0,
  });
  learning.followup = {
    evaluationRevision: 0,
    answer: "The set only stores earlier elements.",
    feedback: "Initial feedback.",
    outcome: "partial",
    messages: [
      {
        id: crypto.randomUUID(),
        role: "assistant",
        text: "Can you say what happens if we insert first?",
        replyTo: FIRST_RESPONSE,
        createdAt: Date.now(),
      },
    ],
    answeredAt: Date.now(),
  };
  await db.save(learning);

  const runtime = agent();
  const originalRun = runtime.run;
  try {
    let entered!: () => void;
    const enteredPromise = new Promise<void>((res) => {
      entered = res;
    });
    runtime.run = async (_r, _i, _in, _s, _a, _c, opts) => {
      const signal = opts?.signal ?? currentAbortSignal();
      entered();
      return await new Promise<never>((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => reject(new AgentInterruptedError()),
          { once: true },
        );
      });
    };

    const badFollowupId = crypto.randomUUID();
    const coachPromise = agentPost(
      postReq("/api/agent", {
        action: "coach",
        id: a.id,
        message: { id: badFollowupId, text: "oops incomplete thought" },
      }),
    );
    await enteredPromise;

    const stopBody = await (
      await agentPost(
        postReq("/api/agent", {
          action: "stop",
          id: a.id,
          discardPending: true,
          scope: "coaching",
        }),
      )
    ).json();
    assert.equal(stopBody.stopped, true);
    assert.equal(stopBody.discarded?.id, badFollowupId);
    assert.equal(stopBody.discarded?.text, "oops incomplete thought");
    assert.equal((await coachPromise).status, 400);
    assert.equal((await db.get(a.id)).followup!.messages!.length, 1);
  } finally {
    runtime.run = originalRun;
  }
});

test("7. POST /api/java-help stop mid-flight cancels lookup, marks failed cleanly, releases lock, and allows immediate resend", async () => {
  const db = await store();
  const a = await db.create(demoProblem, 60000, true, Date.now() - 1000);
  const helpId1 = crypto.randomUUID();
  await db.append(a.id, [
    {
      seq: 1,
      at: a.createdAt + 1,
      type: "assistance",
      assistanceId: helpId1,
      assistanceStage: "request",
      detail: "Java help: typo question",
    },
  ]);

  const runtime = agent();
  const originalRun = runtime.run;
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("https://docs.oracle.com/")) {
        return new Response(
          "<main><h1>Map / HashMap</h1><p>getOrDefault returns the value or defaultValue.</p></main>",
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    let entered!: () => void;
    const enteredPromise = new Promise<void>((res) => {
      entered = res;
    });
    runtime.run = async (_r, _i, _in, _s, _a, _c, opts) => {
      const signal = opts?.signal ?? currentAbortSignal();
      entered();
      return await new Promise<never>((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => reject(new AgentInterruptedError()),
          { once: true },
        );
      });
    };

    const askPromise = javaHelpPost(
      postReq("/api/java-help", {
        action: "ask",
        attemptId: a.id,
        id: helpId1,
        seq: 1,
        question: "What does HashMap.get return?",
      }),
    );
    await enteredPromise;

    const stopRes = await javaHelpPost(
      postReq("/api/java-help", {
        action: "stop",
        attemptId: a.id,
      }),
    );
    assert.equal(stopRes.status, 200);
    const stopBody = await stopRes.json();
    assert.equal(stopBody.stopped, true);
    assert.equal(stopBody.help[0].state, "failed");
    assert.equal(stopBody.help[0].error, "Stopped by user.");
    assert.equal((await askPromise).status, 400);

    // Follow-up lookup succeeds immediately (lock released)
    const helpId2 = crypto.randomUUID();
    await db.append(a.id, [
      {
        seq: 2,
        at: a.createdAt + 2,
        type: "assistance",
        assistanceId: helpId2,
        assistanceStage: "request",
        detail: "Java help: Map.getOrDefault",
      },
    ]);
    runtime.run = async () => ({
      threadId: "jh-2",
      model: "test",
      sources: [
        "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Map.html",
      ],
      value: {
        kind: "reference",
        answer: "`getOrDefault` returns the mapped value or default.",
        topics: ["Map.getOrDefault"],
        technicalClaims: [],
      },
    });
    const ask2 = await javaHelpPost(
      postReq("/api/java-help", {
        action: "ask",
        attemptId: a.id,
        id: helpId2,
        seq: 2,
        question: "What does Map.getOrDefault do?",
      }),
    );
    assert.equal(ask2.status, 200);
    const body2 = await ask2.json();
    assert.equal(body2.help[1].state, "ready");
  } finally {
    globalThis.fetch = originalFetch;
    runtime.run = originalRun;
  }
});

test("8. POST /api/prescription stop-coach cancels in-flight steering run without mutating prescription or memory", async () => {
  const prevCueDataDir = process.env.CUE_DATA_DIR;
  const prevDataDir = process.env.DUO_DATA_DIR;
  const prevDb = process.env.DUO_DATABASE;
  const prevSettings = process.env.DUO_SETTINGS_FILE;
  const root = mkdtempSync(path.join(tmpdir(), "duo-rx-stop-"));
  process.env.CUE_DATA_DIR = root;
  process.env.DUO_DATA_DIR = root;
  process.env.DUO_DATABASE = path.join(root, "practice.sqlite");
  process.env.DUO_SETTINGS_FILE = path.join(root, "agent-settings.json");

  const runtime = agent();
  const originalRun = runtime.run;
  try {
    const db = await database();
    const beforeMemories = (await db.memory.list()).length;

    let entered!: () => void;
    const enteredPromise = new Promise<void>((res) => {
      entered = res;
    });
    runtime.run = async (_r, _i, _in, _s, _a, _c, opts) => {
      const signal = opts?.signal ?? currentAbortSignal();
      entered();
      return await new Promise<never>((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => reject(new AgentInterruptedError()),
          { once: true },
        );
      });
    };

    const coachPromise = prescriptionPost(
      postReq("/api/prescription", {
        action: "coach",
        message: "Focus on graphs tonight",
        language: "java",
        isPremium: false,
      }),
    );
    await enteredPromise;

    const stopRes = await prescriptionPost(
      postReq("/api/prescription", { action: "stop-coach" }),
    );
    assert.equal(stopRes.status, 200);
    const stopBody = await stopRes.json();
    assert.equal(stopBody.stopped, true);
    assert.equal((await coachPromise).status, 400);
    assert.equal((await db.memory.list()).length, beforeMemories);
  } finally {
    runtime.run = originalRun;
    await closeProfileStores("default");
    if (prevCueDataDir === undefined) delete process.env.CUE_DATA_DIR;
    else process.env.CUE_DATA_DIR = prevCueDataDir;
    if (prevDataDir === undefined) delete process.env.DUO_DATA_DIR;
    else process.env.DUO_DATA_DIR = prevDataDir;
    if (prevDb === undefined) delete process.env.DUO_DATABASE;
    else process.env.DUO_DATABASE = prevDb;
    if (prevSettings === undefined) delete process.env.DUO_SETTINGS_FILE;
    else process.env.DUO_SETTINGS_FILE = prevSettings;
    rmSync(root, { recursive: true, force: true });
  }
});
