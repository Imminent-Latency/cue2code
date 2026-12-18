import { test } from "node:test";
import assert from "node:assert/strict";
import { POST as agentAction } from "../app/api/agent/route";
import { POST as change, GET as read } from "../app/api/attempts/[id]/route";
import { agent } from "../lib/agents";
import { store } from "../lib/store";
import { demoProblem } from "../lib/demo";
import { reviewTopics } from "../lib/question-review";
import { nextAssessmentGate } from "../lib/skill-ratings";
process.env.C2C_DATABASE = ":memory:";
const request = (body: unknown) =>
  new Request("http://127.0.0.1:4318/api/agent", {
    method: "POST",
    headers: {
      host: "127.0.0.1:4318",
      origin: "http://127.0.0.1:4318",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
test("reflection API prepares privately, requires intake before chat, and allows skip/reopen", async () => {
  const db = await store(),
    a = await db.create(demoProblem, 60000, true),
    ctx = { params: Promise.resolve({ id: a.id }) };
  assert.equal(
    (await agentAction(request({ action: "reflect", id: a.id }))).status,
    400,
  );
  await db.transition(a.id, "finish");
  const runtime = agent(),
    run = runtime.run;
  let calls = 0;
  runtime.run = async (
    _role,
    _instructions,
    input,
    _schema,
    _attempt,
    choice,
    options,
  ) => {
    if (options?.traceKind?.startsWith("question-")) {
      const refs = {
        sequences: [0],
        learner: [],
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
        conflicting: { ...refs, sequences: [] },
        alternatives: [],
        uncertainty: "Intended behavior needs context.",
      };
      const coverage = reviewTopics.map((topic) => ({
        topic,
        questionIds: ["behavior"],
        rationale: "Considered evidence.",
      }));
      const context = input as any;
      const value =
        options.traceKind === "question-generation"
          ? {
              questions: context.previous ? [] : [question],
              refreshIds: context.previous ? ["behavior"] : [],
              coverage,
            }
          : options.traceKind === "question-analysis"
            ? { answers: [answer] }
            : {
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
      options.validateOutput?.(value);
      return {
        threadId: "question-test",
        model: choice?.model ?? "test",
        effort: choice?.effort ?? "low",
        value,
      };
    }
    calls++;
    const context = input as {
      stage: string;
      conversation: unknown[];
      initialReflection?: { spaceComplexity: string };
      questionReview?: unknown;
    };
    assert.equal(context.stage, "conversation");
    assert.equal(context.initialReflection?.spaceComplexity, "O(n)");
    assert.ok(context.questionReview);
    return {
      threadId: "test",
      model: "test",
      value: {
        askedQuestionIds: ["behavior"],
        surfacedQuestionIds: ["behavior"],
        coachingSelectionNote:
          "Ask for complexity on the recorded approach while crediting observed behavior.",
        message:
          "What is the time and auxiliary space complexity of your approach?",
        status: "exploring",
        focus: {
          startSeq: 0,
          endSeq: 0,
          mode: "snapshot",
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
            skill: "Transfer",
            title: "Transfer",
            prompt: "Explain an alternative.",
            rubric: "Do not disclose this rubric",
          },
        },
      },
    };
  };
  try {
    assert.equal(
      (await agentAction(request({ action: "prepare", id: a.id }))).status,
      200,
    );
    assert.equal(
      (await agentAction(request({ action: "prepare", id: a.id }))).status,
      200,
    );
    assert.equal(calls, 0, "Pre-intake prepare runs reusable question review without a throwaway coach call");
    const response = await read(
      new Request("http://127.0.0.1:4318/api/attempts/" + a.id, {
        headers: { host: "127.0.0.1:4318" },
      }),
      ctx,
    );
    const body = await response.json();
    assert.equal(body.attempt.reflection.messages.length, 0);
    assert.equal(body.attempt.reflection.analysisReady, true);
    assert.equal(body.attempt.reflection.analysis, undefined);
    assert.equal(body.attempt.reflection.questionReview, undefined);
    assert.equal(body.attempt.evaluations.length, 0);
    assert.equal(
      (await agentAction(request({ action: "reflect", id: a.id }))).status,
      400,
    );
    const answers = {
      id: crypto.randomUUID(),
      familiarity: "solved",
      intendedImplementation: "Sort first, then compare adjacent elements.",
      spaceComplexity: "O(n)",
      timeComplexity: "O(n)",
    };
    assert.equal(
      (
        await change(
          request({
            action: "reflection-intake",
            answers: { ...answers, intendedImplementation: " " },
          }),
          ctx,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await change(
          request({
            action: "reflection-intake",
            answers: { ...answers, spaceComplexity: " " },
          }),
          ctx,
        )
      ).status,
      400,
    );
    assert.equal(
      (await change(request({ action: "reflection-intake", answers }), ctx))
        .status,
      200,
    );
    assert.equal(
      (await agentAction(request({ action: "reflect", id: a.id }))).status,
      200,
    );
    assert.equal(calls, 1);
    assert.equal((await db.get(a.id)).reflection?.messages.length, 2);
    const reviewed = await db.get(a.id);
    assert.deepEqual(
      reviewed.evaluations[0].questionReview!.questions[0].askedMessageIds,
      [reviewed.reflection!.messages[1].id],
    );
    const withReply = await read(
      new Request("http://127.0.0.1:4318/api/attempts/" + a.id, {
        headers: { host: "127.0.0.1:4318" },
      }),
      ctx,
    );
    assert.equal(
      (await withReply.json()).attempt.evaluations[0].exercise.rubric,
      undefined,
    );
    assert.equal(
      (await change(request({ action: "complete", reason: "sufficient" }), ctx))
        .status,
      400,
    );
    assert.equal(
      (await change(request({ action: "complete", reason: "skipped" }), ctx))
        .status,
      200,
    );
    assert.equal(
      (await change(request({ action: "reflect" }), ctx)).status,
      200,
    );
    assert.equal((await db.get(a.id)).phase, "review");
    assert.equal((await db.get(a.id)).previousLearningExits?.[0].reason, "skipped");
    assert.equal(
      (
        await agentAction(
          request({
            action: "reflect",
            id: a.id,
            message: {
              id: crypto.randomUUID(),
              text: "What about this?",
              focus: {
                startSeq: 999,
                endSeq: 999,
                mode: "snapshot",
                label: "invalid",
              },
            },
          }),
        )
      ).status,
      400,
    );
  } finally {
    runtime.run = run;
  }
});

test("reflection API supports defer-reflection after check-in and clears coachingDeferred on complete", async () => {
  const db = await store();
  const a = await db.create(demoProblem, 60000, false);
  const ctx = { params: Promise.resolve({ id: a.id }) };
  await db.transition(a.id, "finish");

  // Unsettled check-in rejects defer-reflection
  const unsettledRes = await change(
    request({ action: "defer-reflection" }),
    ctx,
  );
  assert.equal(unsettledRes.status, 400);

  // Settle check-in via intake submission (mode: "continue")
  const intakeRes = await change(
    request({
      action: "reflection-intake",
      answers: {
        id: crypto.randomUUID(),
        familiarity: "new",
        intendedImplementation: "Scan with a HashSet to detect duplicates.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
      },
    }),
    ctx,
  );
  assert.equal(intakeRes.status, 200);
  assert.equal(
    nextAssessmentGate(await db.history()).allowed,
    false,
    "active reflection blocks next assessment before deferral",
  );

  // Deferring keeps phase === "review", sets coachingDeferred, and unblocks gate
  const deferRes = await change(request({ action: "defer-reflection" }), ctx);
  assert.equal(deferRes.status, 200);
  const deferredBody = await deferRes.json();
  assert.equal(deferredBody.attempt.phase, "review");
  assert.equal(deferredBody.attempt.reflection.coachingDeferred, true);
  assert.equal(nextAssessmentGate(await db.history()).allowed, true);

  // Completing clears coachingDeferred and marks phase complete
  const completeRes = await change(request({ action: "complete" }), ctx);
  assert.equal(completeRes.status, 200);
  const completedBody = await completeRes.json();
  assert.equal(completedBody.attempt.phase, "complete");
  assert.equal(completedBody.attempt.reflection.coachingDeferred, false);
});

test("revisit API preserves rootAttemptId & priorComplexity across rounds, returns ordered revisitChain, and allows familiarity-free skip-checkin", async () => {
  const db = await store();
  const root = await db.create(demoProblem, 900_000, false, 1_700_000_000_000);
  const rootCtx = { params: Promise.resolve({ id: root.id }) };
  await db.transition(root.id, "finish", 1_700_000_120_000);

  const attemptReq = (id: string, body: unknown) =>
    new Request(`http://127.0.0.1:4318/api/attempts/${id}`, {
      method: "POST",
      headers: {
        host: "127.0.0.1:4318",
        origin: "http://127.0.0.1:4318",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });

  const intakeRes = await change(
    attemptReq(root.id, {
      action: "reflection-intake",
      answers: {
        id: crypto.randomUUID(),
        familiarity: "new",
        intendedImplementation: "Two nested loops comparing pairs.",
        timeComplexity: "O(n^2)",
        spaceComplexity: "O(1)",
      },
    }),
    rootCtx,
  );
  assert.equal(intakeRes.status, 200);

  // Round 2 created from root
  const r2Res = await change(
    attemptReq(root.id, { action: "start-revisit" }),
    rootCtx,
  );
  assert.equal(r2Res.status, 200);
  const r2Body = (await r2Res.json()) as any;
  const r2 = r2Body.attempt;
  assert.equal(r2.revisitOf?.attemptId, root.id);
  assert.equal(r2.revisitOf?.rootAttemptId, root.id);
  assert.deepEqual(r2.revisitOf?.priorComplexity, {
    timeComplexity: "O(n^2)",
    spaceComplexity: "O(1)",
  });

  // Skip check-in on revisit succeeds without familiarity and stays unrated ("revisit")
  await db.transition(r2.id, "finish", 1_700_000_240_000);
  const r2Ctx = { params: Promise.resolve({ id: r2.id }) };
  const skipRes = await change(attemptReq(r2.id, { action: "skip-checkin" }), r2Ctx);
  assert.equal(skipRes.status, 200);
  const skipBody = (await skipRes.json()) as any;
  assert.equal(skipBody.attempt.exposure, "revisit");
  assert.equal(skipBody.attempt.phase, "complete");
  assert.equal((await db.ratings.getLaunch(r2.id))?.rated, false);

  // Round 3 created from Round 2 preserves rootAttemptId === root.id and falls back to inherited priorComplexity
  const r3Res = await change(
    attemptReq(r2.id, { action: "start-revisit" }),
    r2Ctx,
  );
  assert.equal(r3Res.status, 200);
  const r3 = ((await r3Res.json()) as any).attempt;
  assert.equal(r3.revisitOf?.attemptId, r2.id);
  assert.equal(r3.revisitOf?.rootAttemptId, root.id);
  assert.deepEqual(r3.revisitOf?.priorComplexity, {
    timeComplexity: "O(n^2)",
    spaceComplexity: "O(1)",
  });

  // GET /api/attempts/[id] returns ordered revisitChain [root, r2]
  const getRes = await read(
    new Request(`http://127.0.0.1:4318/api/attempts/${r3.id}`, {
      headers: { host: "127.0.0.1:4318" },
    }),
    { params: Promise.resolve({ id: r3.id }) },
  );
  assert.equal(getRes.status, 200);
  const getBody = (await getRes.json()) as any;
  assert.deepEqual(
    getBody.revisitChain.map((item: any) => item.id),
    [root.id, r2.id],
  );
});
