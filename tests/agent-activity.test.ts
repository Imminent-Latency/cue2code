import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { TraceStore, traces } from "../lib/agent-traces";
import { projectActivity, readActivity } from "../lib/agent-activity";
import { AgentRuntime } from "../lib/agents";
import { lowSettings } from "../lib/agent-settings";
import { GET } from "../app/api/agent/activity/route";
import { store } from "../lib/store";
import { demoProblem } from "../lib/demo";
process.env.DUO_DATABASE = ":memory:";
test("activity pairs tools, retains provider summaries without duplication, and reflects audit/revision state", async () => {
  const db = await TraceStore.open(":memory:"),
    attemptId = randomUUID();
  const root = await db.start({ role: "reflect", kind: "workflow", attemptId });
  const model = await db.start({ role: "reflection coach" }, root);
  model.event("request", { instructions: "private harness prompt" });
  model.event("reasoning.summary.delta", {
    itemId: "r",
    summaryIndex: 0,
    delta: "Check ",
  });
  model.event("reasoning.summary.delta", {
    itemId: "r",
    summaryIndex: 0,
    delta: "the evidence.",
  });
  model.event("reasoning.summary.completed", {
    itemId: "r",
    summary: ["Check the evidence."],
  });
  model.event("tool.started", {
    callId: 1,
    tool: "read_evidence",
    arguments: { seq: 2 },
  });
  let activity = (await readActivity(db, {
    attemptId,
    feature: "reflection",
    details: true,
  }))!;
  assert.equal(activity.label, "Inspecting the recording");
  assert.equal(
    activity.steps.find((s) => s.kind === "reasoning")!.text,
    "Check the evidence.",
  );
  assert.ok(!JSON.stringify(activity).includes("private harness"));
  model.event("tool.completed", {
    callId: 1,
    tool: "read_evidence",
    durationMs: 10,
    result: { success: true, contentItems: [{ text: "visible code" }] },
  });
  const audit = await db.start({ role: "reflection coach", kind: "audit" }, model);
  activity = (await readActivity(db, {
    attemptId,
    feature: "reflection",
    details: true,
  }))!;
  assert.equal(activity.label, "Checking the response");
  await audit.finish("succeeded");
  model.event("audit.result", {
    traceId: audit.id,
    ok: false,
    issues: ["Clarify support"],
  });
  model.event("validation.failed", { issues: ["Revise claim"] });
  const hidden = (await readActivity(
    db,
    { attemptId, feature: "reflection", details: true },
    false,
  ))!;
  assert.ok(
    hidden.steps.every(
      (s) =>
        s.input === undefined && s.output === undefined && s.text === undefined,
    ),
  );
  assert.equal(hidden.detailsHidden, true);
  await model.finish("succeeded");
  await root.finish("succeeded");
  activity = (await readActivity(db, {
    attemptId,
    feature: "reflection",
    traceId: model.id,
    details: true,
  }))!;
  assert.equal(activity.status, "succeeded");
  assert.equal(activity.label, "View reply activity");
  assert.deepEqual(activity.steps.find((s) => s.kind === "audit")?.output, {
    ok: false,
    issues: ["Clarify support"],
  });
  assert.equal(
    await readActivity(db, { attemptId, feature: "java-help", traceId: model.id }),
    null,
  );
  assert.ok(activity.steps.every((s) => s.state !== "running"));
  assert.equal(activity.steps.find((s) => s.kind === "tool")!.durationMs, 10);
  assert.equal(
    await readActivity(db, {
      attemptId: randomUUID(),
      feature: "reflection",
      traceId: model.id,
    }),
    null,
  );
  await db.close();
});
test("runtime requests public reasoning summaries and ignores raw reasoning even when both are emitted", async () => {
  const db = await TraceStore.open(":memory:"),
    r = new AgentRuntime(() => lowSettings("test"), db);
  r.connect = async () => {};
  r.status = async () => ({
    signedIn: true,
    plan: "test",
    model: "test",
    provider: "test",
  });
  r.models = async () => [{ model: "test", name: "test", efforts: ["low"] }];
  r.rpc = async (method, p: any) => {
    if (method === "thread/start")
      return { thread: { id: "thread" }, model: "test" };
    if (method === "turn/start") {
      assert.equal(p.summary, "detailed");
      queueMicrotask(() => {
        r.receive({
          method: "item/reasoning/textDelta",
          params: { threadId: "thread", delta: "RAW SECRET REASONING" },
        });
        r.receive({
          method: "item/reasoning/summaryTextDelta",
          params: {
            threadId: "thread",
            turnId: "turn",
            itemId: "thought",
            summaryIndex: 0,
            delta: "Public summary",
          },
        });
        r.receive({
          method: "item/completed",
          params: {
            threadId: "thread",
            item: {
              type: "reasoning",
              id: "thought",
              summary: ["Public summary"],
              content: ["RAW SECRET REASONING"],
            },
          },
        });
        r.receive({
          method: "item/completed",
          params: {
            threadId: "thread",
            item: { type: "agentMessage", text: '{"ok":true}' },
          },
        });
        r.receive({
          method: "turn/completed",
          params: { threadId: "thread", turn: { status: "completed" } },
        });
      });
      return { turn: { id: "turn" } };
    }
    return {};
  };
  const result = await r.run(
    "planner",
    "Test",
    {},
    {},
    undefined,
    { model: "test" },
    {
      audit: true,
    },
  );
  const raw = JSON.stringify(await db.export(result.traceId));
  assert.ok(raw.includes("Public summary"));
  assert.ok(!raw.includes("RAW SECRET"));
  await db.close();
});
test("live Java activity exposes progress but withholds details until the saved answer has been delivered", async () => {
  const db = await store(),
    a = await db.create(demoProblem, 60000, true),
    id = randomUUID();
  a.javaHelp = [
    {
      id,
      question: "Reference question",
      requestSeq: 0,
      askedAt: Date.now(),
      state: "pending",
    },
  ];
  await db.save(a);
  const traceStore = await traces();
  const root = await traceStore.start({
    role: "java help",
    kind: "workflow",
    attemptId: a.id,
    subjectId: id,
  });
  const model = await traceStore.start({ role: "java reference" }, root);
  model.event("tool.started", {
    callId: 1,
    tool: "read_java_reference",
    arguments: { query: "sensitive answer" },
  });
  model.event("reasoning.summary.completed", {
    itemId: "r",
    summary: ["sensitive answer"],
  });
  const req = (feature = "java-help", origin = "http://127.0.0.1:4318") =>
    new Request(
      `http://127.0.0.1:4318/api/agent/activity?attemptId=${a.id}&feature=${feature}&subjectId=${id}&details=1`,
      { headers: { host: "127.0.0.1:4318", origin } },
    );
  let response = await GET(req());
  assert.equal(response.status, 200);
  let data = await response.json();
  assert.equal(data.activity.detailsHidden, true);
  assert.ok(!JSON.stringify(data).includes("sensitive answer"));
  a.javaHelp![0].deliveredAt = Date.now();
  await db.save(a);
  response = await GET(req());
  data = await response.json();
  assert.equal(data.activity.detailsHidden, false);
  assert.ok(JSON.stringify(data).includes("sensitive answer"));
  assert.equal((await GET(req("reflection"))).status, 400);
  assert.equal(
    (await GET(req("java-help", "https://other.example"))).status,
    400,
  );
  await model.finish("succeeded");
  await root.finish("succeeded");
});
test("turn lifecycle timing, run_notebook previews, liveReasoning fallback, and privacy stripping", async () => {
  const db = await TraceStore.open(":memory:"),
    attemptId = randomUUID();
  const root = await db.start({ role: "reflect", kind: "workflow", attemptId });
  const model = await db.start({ role: "reflection coach", kind: "model" }, root);
  const t0 = (await db.detail(model.id)).run.startedAt;
  model.event(
    "turn.started",
    { ordinal: 1, turnId: "t1" },
  );
  model.event("tool.started", {
    callId: 10,
    tool: "run_notebook",
    arguments: {
      code: "print(diff(1, 2))",
      purpose: "Check why loop swapped twice",
    },
  });
  model.event("tool.completed", {
    callId: 10,
    tool: "run_notebook",
    durationMs: 4,
    result: { success: true, contentItems: [{ type: "inputText", text: '{"ok":true}' }] },
  });
  // Without reasoning summary, liveReasoning falls back to the latest stage/tool preview
  let live = (await readActivity(db, {
    attemptId,
    feature: "reflection",
    details: true,
  }))!;
  const nbStep = live.steps.find((s) => s.id.endsWith(":tool:10"))!;
  assert.equal(nbStep.label, "Inspecting the recording");
  assert.equal(nbStep.nested, true);
  assert.equal(nbStep.preview, "Check why loop swapped twice");
  assert.equal(live.liveReasoning?.source, "stage");
  assert.equal(live.liveReasoning?.text, "Check why loop swapped twice");

  // Privacy guard: details=false / allowDetails=false must strip preview & liveReasoning
  const redacted = (await readActivity(
    db,
    { attemptId, feature: "reflection", details: true },
    false,
  ))!;
  assert.equal(redacted.liveReasoning, undefined);
  assert.ok(redacted.steps.every((s) => s.preview === undefined));

  // Streaming reasoning summary takes precedence for liveReasoning
  model.event("reasoning.summary.delta", {
    itemId: "r1",
    summaryIndex: 0,
    delta: "**Tracing loop bounds**\nLooking at indices",
  });
  live = (await readActivity(db, { attemptId, feature: "reflection", details: true }))!;
  assert.equal(live.liveReasoning?.source, "reasoning");
  assert.equal(live.liveReasoning?.running, true);
  assert.match(live.liveReasoning?.text ?? "", /Tracing loop bounds/);

  model.event("turn.idle_stall", { ordinal: 1, idleMs: 40000 });
  model.event("turn.started", { ordinal: 2, turnId: "t2" });
  model.event("turn.completed", { ordinal: 2, turn: { status: "completed" } });
  const audit = await db.start({ role: "reflection coach", kind: "audit" }, model);
  await audit.finish("succeeded");
  model.event("audit.result", {
    traceId: audit.id,
    ok: false,
    issues: [{ kind: "unsupported-claim", message: "Verify loop exit condition" }],
  });
  model.event("validation.failed", {
    stage: "evidence-audit",
    issues: [{ kind: "unsupported-claim", message: "Verify loop exit condition" }],
  });
  model.event("turn.started", { ordinal: 3, turnId: "t3" });
  model.event("turn.completed", { ordinal: 3, turn: { status: "completed" } });
  await model.finish("succeeded");
  await root.finish("succeeded");

  const done = (await readActivity(db, {
    attemptId,
    feature: "reflection",
    traceId: model.id,
    details: true,
  }))!;
  assert.equal(typeof done.serverNow, "number");
  const draftStep = done.steps.find((s) => s.label === "Drafting the response")!;
  assert.equal(draftStep.state, "interrupted");
  assert.ok((draftStep.durationMs ?? -1) >= 0);
  assert.match(draftStep.preview ?? "", /Stalled after 40s/);
  assert.equal(draftStep.at, t0);

  const retryStep = done.steps.find((s) => s.label === "Retrying response draft")!;
  assert.equal(retryStep.state, "complete");
  assert.ok((retryStep.durationMs ?? -1) >= 0);

  const revisionSteps = done.steps.filter((s) => s.kind === "revision");
  assert.equal(revisionSteps.length, 1);
  assert.equal(revisionSteps[0].state, "complete");
  assert.ok((revisionSteps[0].durationMs ?? -1) >= 0);
  assert.match(revisionSteps[0].preview ?? "", /Verify loop exit condition/);
  await db.close();
});
