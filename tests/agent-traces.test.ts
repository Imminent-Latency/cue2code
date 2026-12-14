import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  AgentRuntime,
  codexAppServerArgs,
  codexModelProvider,
} from "../lib/agents";
import { compactJobsForPrompt } from "../lib/implementation-evidence";
import {
  TraceStore,
  currentTrace,
  redact,
  traced,
  traceFile,
} from "../lib/agent-traces";
import { presentTraceDetail } from "../lib/agent-trace-presentation";
import { withPlatformContext } from "../lib/platform";
import { ReviewFlags } from "../lib/review-flags";
import { lowSettings } from "../lib/agent-settings";
import { GET, POST } from "../app/api/diagnostics/route";

function runtime(db: TraceStore) {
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
  ];
  return r;
}
function output(
  r: AgentRuntime,
  threadId: string,
  text: string,
  status = "completed",
) {
  r.receive({
    method: "item/completed",
    params: { threadId, item: { type: "agentMessage", text } },
  });
  r.receive({
    method: "turn/completed",
    params: { threadId, turn: { status } },
  });
}
test("diagnostics persist incremental events, credentials are redacted, and test defaults are isolated", async () => {
  assert.equal(traceFile(), ":memory:");
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-traces-"));
  const file = path.join(dir, "diagnostics.sqlite");
  const db = await TraceStore.open(file);
  try {
    const run = await db.start({ role: "coach", mode: "test" });
    run.event("input", {
      source: "class Solution {}",
      cookie: "private",
      inputTokens: 30,
      nested: { Authorization: "Bearer token" },
      payload: JSON.stringify({ api_key: "private" }),
    });
    const reader = await TraceStore.open(file);
    assert.equal((await reader.detail(run.id)).run.status, "running");
    const data: any = (await reader.detail(run.id)).events[1].data;
    assert.equal(data.source, "class Solution {}");
    assert.equal(data.cookie, "[REDACTED]");
    assert.equal(data.inputTokens, 30);
    assert.equal(JSON.parse(data.payload).api_key, "[REDACTED]");
    await run.finish("failed", "Bearer topsecret");
    assert.equal((await reader.detail(run.id)).run.status, "failed");
    assert.ok(!JSON.stringify(await reader.export()).includes("topsecret"));
    assert.equal(
      redact("token sk-abcdefghijklmnopqrstuvwxyz"),
      "token [REDACTED]",
    );
    await reader.close();
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("run families preserve active calls, apply retention together, and recover crashed owners", async () => {
  const db = await TraceStore.open(":memory:");
  const parent = await db.start({ role: "workflow", kind: "workflow" });
  const child = await db.start({ role: "research" }, parent);
  await parent.finish("succeeded");
  await assert.rejects(() => db.clear(parent.id), /finish/);
  assert.equal(await db.clear(), 0);
  await db.db.run("UPDATE agent_runs SET endedAt=1 WHERE id=?", [parent.id]);
  assert.equal(await db.prune(), 0);
  await child.finish("succeeded");
  assert.equal(await db.prune(), 0); // recent child preserves old parent
  await db.db.run("UPDATE agent_runs SET endedAt=1");
  assert.equal(await db.prune(), 2);
  assert.equal(
    (await db.db.get<{ n: number }>("SELECT COUNT(*) n FROM agent_events"))!.n,
    0,
  );
  const interrupted = await db.start({ role: "coach" });
  interrupted.event("message.delta", { text: "partial" });
  await db.db.run(
    "UPDATE agent_runs SET ownerInstance='previous-process' WHERE id=?",
    [interrupted.id],
  );
  await db.recover();
  assert.equal((await db.detail(interrupted.id)).run.status, "interrupted");
  assert.ok(JSON.stringify(await db.export()).includes("partial"));
  await db.setRetention(null);
  await db.prune(Date.now() + 999999999999);
  assert.equal((await db.list()).total, 1);
  assert.equal(await db.clear(interrupted.id), 1);
  await db.close();
});
test("overlapping workflows and async tool-triggered research retain their own parent and exact tool receipts", async () => {
  const db = await TraceStore.open(":memory:");
  const r = runtime(db);
  let serial = 0;
  const pending = new Map<string, () => void>();
  r.rpc = async (method, p: any) => {
    if (method === "thread/start")
      return { thread: { id: `t${++serial}` }, model: p.model };
    if (method === "turn/start") {
      if (JSON.parse(p.input[0].text).nested) {
        queueMicrotask(() => output(r, p.threadId, '{"ok":true}'));
      } else
        pending.set(p.threadId, () =>
          r.receive({
            id: p.threadId,
            method: "item/tool/call",
            params: {
              threadId: p.threadId,
              tool: "lookup",
              arguments: { query: p.threadId, cookie: "secret" },
            },
          }),
        );
      return { turn: { id: `turn-${p.threadId}` } };
    }
    return {};
  };
  r.process = {
    stdin: {
      write: (data: string) => {
        const m = JSON.parse(data);
        if (m.result) queueMicrotask(() => output(r, m.id, '{"ok":true}'));
      },
    },
  } as any;
  const run = (id: string) =>
    traced(
      { role: "workflow", kind: "workflow", attemptId: id, mode: "test" },
      async () => {
        return r.run(
          "planner",
          "Exact instructions",
          { id },
          { type: "object" },
          undefined,
          { model: "test-model" },
          {
            tools: {
              definitions: [
                {
                  type: "function",
                  name: "lookup",
                  description: "Lookup",
                  inputSchema: {},
                },
              ],
              handle: async () => {
                const parent = currentTrace()!.id;
                await r.run(
                  "java reference",
                  "Nested research",
                  { nested: true },
                  {},
                  undefined,
                  { model: "test-model" },
                  { audit: true },
                );
                return { parent, answer: "reference", api_key: "secret" };
              },
            },
          },
        );
      },
      db,
    );
  const a = run("a"),
    b = run("b");
  while (pending.size < 2)
    await new Promise((resolve) => setImmediate(resolve));
  // Simulate delivery from the external readline callback, outside either scope.
  for (const invoke of pending.values()) invoke();
  const results = await Promise.all([a, b]);
  for (const [index, res] of results.entries()) {
    const d = await db.detail(res.traceId!);
    assert.equal(d.run.attemptId, index === 0 ? "a" : "b");
    assert.equal(d.family.length, 3);
    assert.equal(
      d.family.find((r) => r.kind === "audit")!.parentId,
      res.traceId,
    );
    assert.equal(d.events.filter((e) => e.kind === "tool.started").length, 1);
    assert.equal(d.events.filter((e) => e.kind === "tool.completed").length, 1);
    assert.deepEqual(
      d.events.map((e) => e.seq),
      d.events.map((_, i) => i + 1),
    );
    assert.ok(!JSON.stringify(d).includes('"secret"'));
    assert.ok(JSON.stringify(d).includes("Exact instructions"));
  }
  await db.close();
});
test("model failure, startup failure, interruption and timeout retain inputs and partial outputs", async () => {
  for (const behavior of ["startup", "json", "interrupt", "timeout"]) {
    const db = await TraceStore.open(":memory:");
    const r = runtime(db);
    r.turnTimeoutMs = behavior === "timeout" ? 15 : 1000;
    if (behavior === "startup")
      r.connect = async () => {
        throw new Error("startup failed");
      };
    r.rpc = async (method, p: any) => {
      if (method === "thread/start")
        return { thread: { id: "thread" }, model: p.model };
      if (method === "turn/start") {
        setImmediate(() => {
          r.receive({
            method: "item/agentMessage/delta",
            params: { threadId: "thread", delta: "partial output" },
          });
          r.receive({
            method: "item/completed",
            params: {
              threadId: "thread",
              item: { type: "reasoning", content: ["private reasoning"] },
            },
          });
          if (behavior === "json") output(r, "thread", "not JSON");
          if (behavior === "interrupt")
            output(r, "thread", "partial", "interrupted");
        });
        return { turn: { id: "turn" } };
      }
      return {};
    };
    await assert.rejects(
      r.run(
        "planner",
        "Task",
        { source: "code" },
        {},
        undefined,
        { model: "test-model" },
        { audit: true },
      ),
    );
    const run = (await db.list()).runs[0];
    assert.equal(
      run.status,
      behavior === "timeout"
        ? "timed-out"
        : behavior === "interrupt"
          ? "interrupted"
          : "failed",
    );
    const data = JSON.stringify(await db.detail(run.id));
    assert.ok(data.includes("code"));
    assert.ok(!data.includes("private reasoning"));
    if (behavior !== "startup") assert.ok(data.includes("partial output"));
    await db.close();
  }
});
test("usage is latest cumulative total, audit repairs are linked, and application validation can fail after model success", async () => {
  const db = await TraceStore.open(":memory:");
  const r = runtime(db);
  let n = 0,
    audits = 0;
  const auditThreads = new Set<string>();
  r.rpc = async (method, p: any) => {
    if (method === "thread/start") {
      const id = `thread${++n}`;
      if (!p.dynamicTools.length) auditThreads.add(id);
      return { thread: { id }, model: p.model };
    }
    if (method === "turn/start") {
      queueMicrotask(() => {
        const isAudit = auditThreads.has(p.threadId);
        for (const total of [10, 20])
          r.receive({
            method: "thread/tokenUsage/updated",
            params: {
              threadId: p.threadId,
              turnId: "t",
              tokenUsage: {
                total: { totalTokens: total, inputTokens: 15, outputTokens: 5 },
                last: { totalTokens: 10 },
              },
            },
          });
        output(
          r,
          p.threadId,
          JSON.stringify(
            isAudit
              ? {
                  ok: ++audits > 1,
                  issues:
                    audits === 1
                      ? [
                          {
                            kind: "unsupported-interpretation",
                            domain: "technical",
                            message: "Support claim",
                            sequences: [],
                          },
                        ]
                      : [],
                }
              : { message: "Reply", technicalClaims: [] },
          ),
        );
      });
      return { turn: { id: "turn" } };
    }
    return {};
  };
  await assert.rejects(
    traced(
      { role: "reflection", kind: "workflow" },
      async () => {
        await r.run(
          "reflection coach",
          "Coach",
          { answer: "Reasoning" },
          {},
          undefined,
          { model: "test-model" },
        );
        throw new Error("Application citation validation failed");
      },
      db,
    ),
    /citation/,
  );
  const all = (await db.list()).runs;
  assert.equal(all.length, 4);
  assert.equal(all.find((r) => r.kind === "workflow")!.status, "failed");
  const model = all.find((r) => r.kind === "model")!;
  assert.equal(model.status, "succeeded");
  assert.equal(model.usage!.totalTokens, 20);
  const events = (await db.detail(model.id)).events;
  assert.equal(events.filter((e) => e.kind === "audit.result").length, 2);
  assert.equal(events.filter((e) => e.kind === "turn.input").length, 2);
  assert.ok(events.some((e) => e.kind === "validation.failed"));
  assert.equal((await db.export(model.id)).runs.length, 4);
  await db.close();
});
test("diagnostics API protects local data and requires explicit clear intent", async () => {
  const req = (method: string, origin: string, body?: unknown) =>
    new Request("http://127.0.0.1:4318/api/diagnostics", {
      method,
      headers: {
        host: "127.0.0.1:4318",
        origin,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  assert.equal((await GET(req("GET", "https://other.example"))).status, 400);
  assert.equal(
    (
      await POST(
        req("POST", "https://other.example", {
          action: "clear",
          confirmed: true,
        }),
      )
    ).status,
    400,
  );
  assert.equal(
    (await POST(req("POST", "http://127.0.0.1:4318", { action: "clear" })))
      .status,
    400,
  );
  assert.equal(
    (
      await POST(
        req("POST", "http://127.0.0.1:4318", { action: "retention", days: 0 }),
      )
    ).status,
    400,
  );
  assert.equal((await GET(req("GET", "http://127.0.0.1:4318"))).status, 200);
});

test("UI trace presentation folds delta streams, pairs tools, unwraps JSON envelopes, and leaves DB/raw/export intact", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-trace-view-"));
  const file = path.join(dir, "diagnostics.sqlite");
  const prevTraceDb = process.env.C2C_TRACE_DATABASE;
  process.env.C2C_TRACE_DATABASE = file;
  const db = await TraceStore.open(file);
  try {
    // 1. Completed planner-like run with callId=0, double-encoded tool JSON,
    //    ACP-style usage updates between deltas and message.completed, and reasoning summary deltas.
    const planner = await db.start({
      role: "planner",
      kind: "model",
      mode: "test",
      model: "test-model",
      effort: "low",
    });
    planner.event("turn.started", { ordinal: 1, turnId: "t1" });
    planner.event("tool.started", {
      callId: 0,
      tool: "search_problems",
      arguments: { difficulty: "EASY", search: "Merge" },
    });
    planner.event("tool.completed", {
      callId: 0,
      tool: "search_problems",
      durationMs: 420,
      result: {
        success: true,
        contentItems: [
          {
            type: "inputText",
            text: JSON.stringify({
              totalNum: 1,
              questions: [{ titleSlug: "merge-two-sorted-lists" }],
            }),
          },
        ],
      },
    });
    planner.event("reasoning.summary.delta", {
      turnId: "t1",
      itemId: "rs_1",
      summaryIndex: 0,
      delta: "**Checking ",
    });
    planner.event("reasoning.summary.delta", {
      turnId: "t1",
      itemId: "rs_1",
      summaryIndex: 0,
      delta: "catalog**",
    });
    planner.event("reasoning.summary.completed", {
      turnId: "t1",
      itemId: "rs_1",
      summary: ["**Checking catalog**"],
    });
    const fullReply = JSON.stringify({
      slug: "merge-two-sorted-lists",
      reason: "Targeted linked-list practice.",
      minutes: 30,
      kind: "new-challenge",
      evidenceIds: ["ev-1"],
    });
    for (const chunk of [
      '{"slug":',
      '"merge-two-sorted-lists",',
      fullReply.slice(33),
    ]) {
      planner.event("message.delta", { ordinal: 1, turnId: "t1", text: chunk });
    }
    planner.event("usage.updated", {
      turnId: "t1",
      tokenUsage: { used: 1000, size: 100000 },
    });
    planner.event("usage.updated", {
      turnId: "t1",
      tokenUsage: { totalTokens: 1200, inputTokens: 1000, outputTokens: 200 },
    });
    planner.event("message.completed", {
      ordinal: 1,
      turnId: "t1",
      text: fullReply,
    });
    planner.event("turn.completed", {
      ordinal: 1,
      turn: {
        id: "t1",
        status: "completed",
        items: [{ type: "agentMessage", text: fullReply }],
      },
      output: fullReply,
    });
    await planner.finish("succeeded");

    // Raw DB detail and export remain completely untouched.
    const rawDetail = await db.detail(planner.id);
    assert.equal(
      rawDetail.events.filter((e) => e.kind === "message.delta").length,
      3,
    );
    assert.equal(
      rawDetail.events.filter((e) => e.kind === "tool.started").length,
      1,
    );
    assert.equal(
      (await db.export(planner.id)).runs[0].events.length,
      rawDetail.events.length,
    );

    // API default GET returns post-processed presentation view; raw=1 returns raw events.
    const req = (query: string) =>
      new Request(`http://127.0.0.1:4318/api/diagnostics?${query}`, {
        headers: { host: "127.0.0.1:4318", origin: "http://127.0.0.1:4318" },
      });
    const uiRes = await (await GET(req(`id=${planner.id}`))).json();
    assert.equal(uiRes.view, "condensed");
    assert.equal(uiRes.rawEventCount, rawDetail.events.length);
    assert.equal(
      uiRes.events.filter((e: any) => e.kind === "message.delta").length,
      0,
    );
    assert.equal(
      uiRes.events.filter((e: any) => e.kind === "reasoning.summary.delta")
        .length,
      0,
    );

    const toolCall = uiRes.events.find((e: any) => e.kind === "tool.call");
    assert.ok(toolCall);
    assert.equal(toolCall.seqLabel, "3–4");
    assert.match(toolCall.summary, /search_problems.*420ms/);
    assert.equal(toolCall.data.output.totalNum, 1);

    const coalescedUsage = uiRes.events.find(
      (e: any) => e.kind === "usage.updated",
    );
    assert.equal(coalescedUsage.collapsedCount, 2);
    assert.match(coalescedUsage.summary, /1,200 tokens.*2 updates/);

    const completedMsg = uiRes.events.find(
      (e: any) => e.kind === "message.completed",
    );
    assert.equal(completedMsg.data.stream.chunks, 3);
    assert.equal(completedMsg.data.output.slug, "merge-two-sorted-lists");

    const rawRes = await (await GET(req(`id=${planner.id}&raw=1`))).json();
    assert.equal(rawRes.view, "raw");
    assert.equal(rawRes.events.length, rawDetail.events.length);
    assert.equal(
      rawRes.events.filter((e: any) => e.kind === "message.delta").length,
      3,
    );

    // 2. Interrupted run without message.completed preserves collapsed message.stream & in-progress tool.
    const partial = await db.start({ role: "planner", mode: "test" });
    partial.event("message.delta", { ordinal: 1, text: '{"slug":"two-' });
    partial.event("message.delta", { ordinal: 1, text: 'sum"' });
    partial.event("tool.started", {
      callId: 1,
      tool: "inspect_problem",
      arguments: { slug: "two-sum" },
    });
    await partial.finish("interrupted", "Stopped mid-stream");

    const partialView = presentTraceDetail(await db.detail(partial.id));
    const stream = partialView.events.find((e) => e.kind === "message.stream");
    assert.ok(stream);
    assert.equal(stream.seqLabel, "2–3");
    assert.equal((stream.data as any).text, '{"slug":"two-sum"');
    const inFlight = partialView.events.find((e) => e.kind === "tool.started");
    assert.ok(inFlight);
    assert.match(inFlight.summary ?? "", /inspect_problem.*in progress/);

    // 3. SDK/HTTP tool.started using `input` and tool.completed with `ok: false` pairs cleanly.
    const sdkRun = await db.start({ role: "reflection coach", kind: "model", mode: "test" });
    sdkRun.event("tool.started", {
      callId: "sdk_cell_1",
      tool: "run_notebook",
      input: { code: "print(1 / 0)" },
    });
    sdkRun.event("tool.completed", {
      callId: "sdk_cell_1",
      tool: "run_notebook",
      ok: false,
      durationMs: 12,
    });
    await sdkRun.finish("failed", "ZeroDivisionError");
    const sdkView = presentTraceDetail(await db.detail(sdkRun.id));
    const pairedSdk = sdkView.events.find((e) => e.kind === "tool.call");
    assert.ok(pairedSdk);
    assert.equal((pairedSdk.data as any).arguments?.code, "print(1 / 0)");
    assert.equal((pairedSdk.data as any).success, false);
    assert.match(pairedSdk.summary ?? "", /error/);
  } finally {
    if (prevTraceDb === undefined) delete process.env.C2C_TRACE_DATABASE;
    else process.env.C2C_TRACE_DATABASE = prevTraceDb;
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("idle-stall retries on a fresh thread, falls back to Sol after repeat Astra stalls, and pauses idle timer during slow tools", async () => {
  // 1. Single idle stall -> fresh-thread retry on same model succeeds.
  {
    const db = new TraceStore(":memory:");
    const r = runtime(db);
    r.idleStallMs = 25;
    r.turnTimeoutMs = 500;
    let threadCount = 0;
    const interrupted: string[] = [];
    r.rpc = async (method, p: any) => {
      if (method === "thread/start")
        return { thread: { id: `retry-${++threadCount}` }, model: p.model };
      if (method === "turn/interrupt") {
        interrupted.push(p.threadId);
        return {};
      }
      if (method === "turn/start") {
        if (p.threadId === "retry-2")
          queueMicrotask(() => output(r, p.threadId, '{"recovered":true}'));
        return { turn: { id: `turn-${p.threadId}` } };
      }
      return {};
    };
    const res = await traced(
      { role: "coach", mode: "test" },
      () =>
        r.run(
          "planner",
          "Task",
          {},
          {},
          undefined,
          { model: "test-model", effort: "low" },
          { audit: true },
        ),
      db,
    );
    assert.deepEqual(res.value, { recovered: true });
    assert.equal(threadCount, 2);
    assert.deepEqual(interrupted, ["retry-1"]);
    const detail = await db.detail(res.traceId!);
    assert.ok(detail.events.some((e) => e.kind === "turn.idle_stall"));
    assert.ok(!detail.events.some((e) => e.kind === "model.fallback"));
    await db.close();
  }

  // 2. Two consecutive idle stalls on gpt-6.2-astra -> falls back to gpt-6.2-sol.
  {
    const db = new TraceStore(":memory:");
    const r = new AgentRuntime(
      () => ({ ...lowSettings("gpt-6.2-astra"), preset: "low" }),
      db,
    );
    r.connect = async () => {};
    r.status = async () => ({
      signedIn: true,
      plan: "test",
      model: "gpt-6.2-astra",
      provider: "test",
    });
    r.models = async () => [
      { model: "gpt-6.2-astra", name: "Astra 6.2", efforts: ["low", "high"] },
      { model: "gpt-6.2-sol", name: "Sol 6.2", efforts: ["low", "medium"] },
    ];
    r.idleStallMs = 20;
    r.turnTimeoutMs = 500;
    const startedModels: string[] = [];
    let serial = 0;
    r.rpc = async (method, p: any) => {
      if (method === "thread/start") {
        startedModels.push(p.model);
        return { thread: { id: `fb-${++serial}` }, model: p.model };
      }
      if (method === "turn/start" && p.threadId === "fb-3") {
        queueMicrotask(() => output(r, p.threadId, '{"ok":true}'));
        return { turn: { id: `turn-${p.threadId}` } };
      }
      if (method === "turn/start") return { turn: { id: `turn-${p.threadId}` } };
      return {};
    };
    const res = await traced(
      { role: "coach", mode: "test" },
      () =>
        r.run(
          "coach",
          "Task",
          {},
          {},
          undefined,
          { model: "gpt-6.2-astra", effort: "low" },
          { audit: true },
        ),
      db,
    );
    assert.deepEqual(startedModels, [
      "gpt-6.2-astra",
      "gpt-6.2-astra",
      "gpt-6.2-sol",
    ]);
    assert.equal(res.model, "gpt-6.2-sol");
    const rawDetail = await db.detail(res.traceId!);
    assert.equal(rawDetail.run.model, "gpt-6.2-sol");
    assert.equal(
      rawDetail.events.filter((e) => e.kind === "turn.idle_stall").length,
      2,
    );
    assert.equal(
      rawDetail.events.filter((e) => e.kind === "model.fallback").length,
      1,
    );
    const uiDetail = presentTraceDetail(rawDetail);
    assert.match(
      uiDetail.events.find((e) => e.kind === "turn.idle_stall")?.summary ?? "",
      /Attempt \d+/,
    );
    assert.match(
      uiDetail.events.find((e) => e.kind === "model.fallback")?.summary ?? "",
      /gpt-6\.2-astra -> gpt-6\.2-sol/,
    );
    await db.close();
  }

  // 3. Slow dynamic tool pauses the idle timer so no false stall occurs.
  {
    const db = new TraceStore(":memory:");
    const r = runtime(db);
    r.idleStallMs = 25;
    r.turnTimeoutMs = 500;
    let threadCount = 0;
    r.rpc = async (method, p: any) => {
      if (method === "thread/start")
        return { thread: { id: `tool-${++threadCount}` }, model: p.model };
      if (method === "turn/start") {
        queueMicrotask(() => {
          r.receive({
            id: "call-1",
            method: "item/tool/call",
            params: { threadId: p.threadId, tool: "slow_tool", arguments: {} },
          });
        });
        return { turn: { id: "turn-tool" } };
      }
      return {};
    };
    r.process = {
      stdin: {
        write: (data: string) => {
          const m = JSON.parse(data);
          if (m.result) queueMicrotask(() => output(r, "tool-1", '{"slowOk":true}'));
        },
      },
    } as any;
    const res = await traced(
      { role: "coach", mode: "test" },
      () =>
        r.run(
          "planner",
          "Task",
          {},
          {},
          undefined,
          { model: "test-model", effort: "low" },
          {
            audit: true,
            tools: {
              definitions: [
                {
                  type: "function",
                  name: "slow_tool",
                  description: "Slow tool",
                  inputSchema: {},
                },
              ],
              handle: async () => {
                await new Promise((resolve) => setTimeout(resolve, 60));
                return { done: true };
              },
            },
          },
        ),
      db,
    );
    assert.deepEqual(res.value, { slowOk: true });
    assert.equal(threadCount, 1);
    assert.ok(
      !(await db.detail(res.traceId!)).events.some((e) => e.kind === "turn.idle_stall"),
    );
    await db.close();
  }
});

test("mid-stream freeze triggers at midStreamIdleStallMs, resets research budget on retry, caches searchTechnical, and skips ACP on Codex runs", async () => {
  // 1. Mid-stream delta stall triggers quickly via midStreamIdleStallMs and resets research cap.
  {
    const oldFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response("line 1\nline 2\nline 3", { status: 200 });
    const db = new TraceStore(":memory:");
    const r = runtime(db);
    r.idleStallMs = 200;
    r.midStreamIdleStallMs = 25;
    r.turnTimeoutMs = 1500;
    let threadCount = 0;
    r.rpc = async (method, p: any) => {
      if (method === "thread/start")
        return { thread: { id: `mid-${++threadCount}` }, model: p.model };
      if (method === "turn/start") {
        if (p.threadId === "mid-1") {
          queueMicrotask(() => {
            r.receive({
              method: "item/agentMessage/delta",
              params: { threadId: p.threadId, turnId: "t1", delta: '{"partial":' },
            });
          });
        } else {
          queueMicrotask(() =>
            output(r, p.threadId, '{"ok":true,"technicalClaims":[]}'),
          );
        }
        return { turn: { id: `turn-${p.threadId}` } };
      }
      return {};
    };
    try {
      const started = Date.now();
      const res = await traced(
        { role: "coach", mode: "test" },
        () =>
          r.run(
            "coach",
            "Task",
            {},
            { type: "object", properties: { ok: { type: "boolean" } } },
            undefined,
            { model: "test-model", effort: "low" },
            { skipEvidenceAudit: true },
          ),
        db,
      );
      assert.equal(res.value.ok, true);
      assert.equal(threadCount, 2);
      assert.ok(Date.now() - started < 180);
      const stall = (await db.detail(res.traceId!))
        .events.find((e) => e.kind === "turn.idle_stall");
      assert.ok(stall);
      assert.equal((stall.data as any).idleMs, 25);
      assert.equal((stall.data as any).partialOutput, '{"partial":');
    } finally {
      globalThis.fetch = oldFetch;
      await db.close();
    }
  }

  // 2. Native Codex run skips ACP polling and caches status/models + searchTechnical.
  {
    const db = new TraceStore(":memory:");
    const r = new AgentRuntime(() => lowSettings("test-model"), db);
    r.includeAcpModels = true;
    r.connect = async () => {};
    let acpCalls = 0;
    let rpcCalls: Record<string, number> = {};
    (r.acp as any).statuses = async () => {
      acpCalls++;
      return [];
    };
    (r.acp as any).listModels = async () => {
      acpCalls++;
      return [];
    };
    r.rpc = async (method, p: any) => {
      rpcCalls[method] = (rpcCalls[method] ?? 0) + 1;
      if (method === "account/read")
        return { account: { type: "chatgpt", planType: "team" } };
      if (method === "model/list")
        return {
          data: [
            {
              model: "test-model",
              displayName: "Test",
              supportedReasoningEfforts: [{ reasoningEffort: "low" }],
              hidden: false,
            },
          ],
          nextCursor: null,
        };
      if (method === "thread/start")
        return { thread: { id: `codex-${rpcCalls[method]}` }, model: p.model };
      if (method === "turn/start") {
        queueMicrotask(() => {
          r.receive({
            method: "item/completed",
            params: {
              threadId: `codex-${rpcCalls["thread/start"]}`,
              item: { type: "webSearch" },
            },
          });
          output(
            r,
            `codex-${rpcCalls["thread/start"]}`,
            JSON.stringify({
              results: [
                {
                  title: "HashMap",
                  url: "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/HashMap.html",
                },
              ],
            }),
          );
        });
        return { turn: { id: "turn-s" } };
      }
      return {};
    };
    const s1 = await r.searchTechnical(
      "Java 25 HashMap allocation",
      "official",
      { model: "test-model", effort: "low" },
    );
    const s2 = await r.searchTechnical(
      "  java 25 HashMap  allocation ",
      "official",
      { model: "test-model", effort: "low" },
    );
    assert.equal(s1.results.length, 1);
    assert.equal(s2.results.length, 1);
    assert.equal(acpCalls, 0);
    assert.equal(rpcCalls["account/read"], 1);
    assert.equal(rpcCalls["model/list"], 1);
    assert.equal(rpcCalls["thread/start"], 1);
    await db.close();
  }

  // 3. Stalled attempt preserves verified sources across retries and bounds recovery allowance; child audit inherits remaining deadline.
  {
    const oldFetch = globalThis.fetch;
    let fetchCount = 0;
    globalThis.fetch = async () => {
      fetchCount++;
      return new Response("public class RetryFixture {}", { status: 200 });
    };
    const db = new TraceStore(":memory:");
    const r = runtime(db);
    r.idleStallMs = 30;
    r.turnTimeoutMs = 900;
    let threadCount = 0;
    const auditTimeouts: number[] = [];
    const origRun = r.runInternal.bind(r);
    r.runInternal = (async (...args: any[]) => {
      if (args[6]?.audit && args[6]?.timeoutMs !== undefined) {
        auditTimeouts.push(args[6].timeoutMs);
      }
      return origRun(...(args as Parameters<AgentRuntime["runInternal"]>));
    }) as any;

    r.rpc = async (method, p: any) => {
      if (method === "thread/start") {
        return { thread: { id: `res-${++threadCount}` }, model: p.model };
      }
      if (method === "turn/start") {
        if (p.threadId === "res-1") {
          // Consume all 14 reads (F1..F14), then stall so Attempt 2 tests preserved sources + recovery reserve.
          queueMicrotask(() => {
            for (let i = 1; i <= 14; i++) {
              r.receive({
                id: `c1-${i}`,
                method: "item/tool/call",
                params: {
                  threadId: "res-1",
                  tool: "read_java_source",
                  arguments: {
                    version: 25,
                    module: "java.base",
                    path: `java/util/F${i}.java`,
                    startLine: 1,
                    endLine: 1,
                  },
                },
              });
            }
          });
        } else if (p.threadId === "res-2") {
          // Attempt 2: first re-read F1 (0 fetch, 0 cap cost), then send 4+1 new reads after c2-re resolves.
          queueMicrotask(() => {
            r.receive({
              id: "c2-re",
              method: "item/tool/call",
              params: {
                threadId: "res-2",
                tool: "read_java_source",
                arguments: {
                  version: 25,
                  module: "java.base",
                  path: "java/util/F1.java",
                  startLine: 1,
                  endLine: 1,
                },
              },
            });
          });
        } else {
          // Child audit thread res-3
          queueMicrotask(() =>
            output(r, "res-3", JSON.stringify({ ok: true, issues: [] })),
          );
        }
        return { turn: { id: `turn-${p.threadId}` } };
      }
      return {};
    };
    const seen = {
      fetchesAtRetryStart: 0,
      newErrors: [] as string[],
      reReadOk: false,
    };
    r.process = {
      stdin: {
        write: (data: string) => {
          const m = JSON.parse(data);
          if (m.id === "c2-re") {
            seen.reReadOk = Boolean(m.result?.success);
            seen.fetchesAtRetryStart = fetchCount;
            queueMicrotask(() => {
              for (let i = 1; i <= 5; i++) {
                r.receive({
                  id: `c2-new-${i}`,
                  method: "item/tool/call",
                  params: {
                    threadId: "res-2",
                    tool: "read_java_source",
                    arguments: {
                      version: 25,
                      module: "java.base",
                      path: `java/util/Fresh${i}.java`,
                      startLine: 1,
                      endLine: 1,
                    },
                  },
                });
              }
            });
          }
          if (typeof m.id === "string" && m.id.startsWith("c2-new-") && m.result) {
            const payloadText = m.result.contentItems?.[0]?.text ?? "";
            if (!m.result.success) seen.newErrors.push(payloadText);
            if (m.id === "c2-new-5") {
              queueMicrotask(() =>
                output(r, "res-2", '{"ok":true,"technicalClaims":[]}'),
              );
            }
          }
        },
      },
    } as any;
    try {
      const res = await traced(
        { role: "coach", mode: "test" },
        () =>
          r.run(
            "coach",
            "Task",
            {},
            { type: "object", properties: { ok: { type: "boolean" } } },
            undefined,
            { model: "test-model", effort: "low" },
          ),
        db,
      );
      assert.equal(res.value.ok, true);
      assert.equal(seen.reReadOk, true);
      assert.equal(seen.fetchesAtRetryStart, 14); // F1 came from inherited verifiedSources cache, no extra fetch
      assert.equal(seen.newErrors.length, 1); // 4 reserved allowed, 5th hit bounded reserve cap
      assert.match(seen.newErrors[0], /Research lookup limit reached/);
      assert.equal(auditTimeouts.length, 1);
      assert.ok(auditTimeouts[0] <= 900); // Child audit received remaining parent deadline
    } finally {
      globalThis.fetch = oldFetch;
      await db.close();
    }
  }
});

test("deadline starts before setup, fresh-thread revision keeps original input, search provenance stays per-thread, audit strips tracking IDs, and resumeFrom skips draft regeneration", async () => {
  const { stripInternalAuditFields } = await import("../lib/agents");

  // 1. Deadline starts before connect/status/models setup: 25ms budget with 65ms setup fails with timeout.
  {
    const db = new TraceStore(":memory:");
    const r = runtime(db);
    r.turnTimeoutMs = 25;
    r.activeStreamGraceMs = 0;
    r.finalAuditAllowanceMs = 0;
    r.connect = () => new Promise((resolve) => setTimeout(resolve, 65));
    await assert.rejects(
      () =>
        r.run(
          "coach",
          "Task",
          { prompt: "hi" },
          { type: "object", properties: { ok: { type: "boolean" } } },
          undefined,
          { model: "test-model", effort: "low" },
        ),
      /took too long/i,
    );
    await db.close();
  }

  // 2. Search provenance: an abandoned thread's webSearch must not make a replacement thread count as searched.
  {
    const db = new TraceStore(":memory:");
    const r = runtime(db);
    r.idleStallMs = 25;
    r.turnTimeoutMs = 900;
    r.activeStreamGraceMs = 0;
    let threadCount = 0;
    r.rpc = async (method, p: any) => {
      if (method === "thread/start")
        return { thread: { id: `sr-${++threadCount}` }, model: p.model };
      if (method === "turn/start") {
        if (p.threadId === "sr-1") {
          // Thread 1 completes a webSearch, then stalls before producing output.
          queueMicrotask(() => {
            r.receive({
              method: "item/completed",
              params: { threadId: "sr-1", item: { type: "webSearch" } },
            });
          });
        } else {
          // Thread 2 returns an allowed URL WITHOUT performing any webSearch.
          queueMicrotask(() =>
            output(
              r,
              p.threadId,
              JSON.stringify({
                results: [
                  {
                    title: "String",
                    url: "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/lang/String.html",
                  },
                ],
              }),
            ),
          );
        }
        return { turn: { id: `turn-${p.threadId}` } };
      }
      return {};
    };
    await assert.rejects(
      () =>
        r.searchTechnical("Java 25 String charAt", "official", {
          model: "test-model",
          effort: "low",
        }),
      /Search did not execute/,
    );
    assert.equal((r as any).technicalSearchCache.size, 0);
    await db.close();
  }

  // 3. Fresh-thread revision preserves originalInput, previousResponse, issues, and retrievedEvidence;
  //    resumeFrom skips Pass 1 draft generation and revises the checkpointed draft directly;
  //    audit strips askedQuestionIds / surfacedQuestionIds / coachingSelectionNote.
  {
    const db = new TraceStore(":memory:");
    const r = runtime(db);
    r.idleStallMs = 30;
    r.turnTimeoutMs = 2000;
    r.activeStreamGraceMs = 0;
    r.finalAuditAllowanceMs = 0;
    let threadSeq = 0;
    const turnInputs: any[] = [];
    const auditInputs: any[] = [];
    const schema = {
      type: "object",
      properties: {
        message: { type: "string" },
        askedQuestionIds: { type: "array" },
        surfacedQuestionIds: { type: "array" },
        coachingSelectionNote: { type: "string" },
      },
      required: [
        "message",
        "askedQuestionIds",
        "surfacedQuestionIds",
        "coachingSelectionNote",
      ],
    };

    const origRunInternal = r.runInternal.bind(r);
    r.runInternal = (async (...args: any[]) => {
      if (args[6]?.audit) {
        auditInputs.push(args[2]);
      }
      return origRunInternal(...(args as Parameters<AgentRuntime["runInternal"]>));
    }) as any;

    let failRevOnThread = true;
    r.rpc = async (method, p: any) => {
      if (method === "thread/start")
        return { thread: { id: `rev-${++threadSeq}` }, model: p.model };
      if (method === "turn/start") {
        const parsedInput = JSON.parse(p.input[0].text);
        turnInputs.push({ threadId: p.threadId, input: parsedInput });
        if (parsedInput.candidate) {
          // Audit turn: reject once on first draft, accept revised draft.
          const isFirstPass = auditInputs.length === 1;
          queueMicrotask(() =>
            output(
              r,
              p.threadId,
              JSON.stringify(
                isFirstPass
                  ? {
                      ok: false,
                      issues: [
                        {
                          kind: "unsupported-interpretation",
                          domain: "learner",
                          message: "Keep space open.",
                          sequences: [],
                        },
                      ],
                    }
                  : { ok: true, issues: [] },
              ),
            ),
          );
        } else if (failRevOnThread && parsedInput.task) {
          // Stall during in-thread revision so a replacement thread runs.
          failRevOnThread = false;
        } else {
          queueMicrotask(() =>
            output(
              r,
              p.threadId,
              JSON.stringify({
                message: parsedInput.task ? "Revised reply" : "Initial draft",
                askedQuestionIds: ["q1"],
                surfacedQuestionIds: ["q2"],
                coachingSelectionNote: "Internal note",
                technicalClaims: [],
              }),
            ),
          );
        }
        return { turn: { id: `turn-${p.threadId}` } };
      }
      return {};
    };

    const captured: any[] = [];
    const res = await traced(
      { role: "reflection coach", mode: "test" },
      () =>
        r.run(
          "reflection coach",
          "Task",
          { learnerPrompt: "are we done?" },
          schema,
          { id: "att-1", source: "", events: [], annotations: [] } as any,
          { model: "test-model", effort: "low" },
          {
            onAuditFailed: (cp) => captured.push(cp),
          },
        ),
      db,
    );
    assert.equal(res.value.message, "Revised reply");
    assert.equal(captured.length, 1);
    assert.equal(captured[0].issues[0].message, "Keep space open.");
    // Auditor never receives internal tracking fields
    assert.equal(auditInputs[0].candidate.askedQuestionIds, undefined);
    assert.equal(auditInputs[0].candidate.surfacedQuestionIds, undefined);
    assert.equal(auditInputs[0].candidate.coachingSelectionNote, undefined);
    assert.equal(auditInputs[0].candidateSchema.properties.askedQuestionIds, undefined);
    // Replacement thread after stalled in-thread revision receives originalInput + previousResponse
    const fallbackRevCall = turnInputs.find(
      (t) => !t.input.candidate && t.input.previousResponse && t.input.originalInput,
    );
    assert.ok(fallbackRevCall);
    assert.deepEqual(fallbackRevCall.input.originalInput, {
      learnerPrompt: "are we done?",
    });
    assert.equal(fallbackRevCall.input.previousResponse.message, "Initial draft");

    // Cross-retry resumeFrom goes straight to revision without regenerating Pass 1 initial draft
    const preLen = turnInputs.length;
    const resumed = await r.run(
      "reflection coach",
      "Task",
      { learnerPrompt: "are we done?" },
      schema,
      { id: "att-1", source: "", events: [], annotations: [] } as any,
      { model: "test-model", effort: "low" },
      {
        resumeFrom: {
          draft: captured[0].draft,
          issues: captured[0].issues,
          retrievedEvidence: captured[0].retrievedEvidence,
          sources: captured[0].sources,
        },
      },
    );
    assert.equal(resumed.value.message, "Revised reply");
    const resumedCoachTurns = turnInputs
      .slice(preLen)
      .filter((t) => !t.input.candidate);
    assert.equal(resumedCoachTurns.length, 1);
    assert.ok(resumedCoachTurns[0].input.task);
    assert.deepEqual(resumedCoachTurns[0].input.originalInput, {
      learnerPrompt: "are we done?",
    });

    const checkStrip = stripInternalAuditFields(
      { message: "ok", askedQuestionIds: ["x"], surfacedQuestionIds: ["y"], coachingSelectionNote: "n" },
      schema,
    );
    assert.deepEqual(checkStrip.candidate, { message: "ok" });
    assert.deepEqual((checkStrip.candidateSchema as any).required, ["message"]);
    await db.close();
  }
});

test("HTTP transport config, mid-stream grace threshold, job compaction, and resumeFrom extra repair turn", async () => {
  const { z } = await import("zod");
  const prevTransport = process.env.C2C_CODEX_TRANSPORT;
  try {
    delete process.env.C2C_CODEX_TRANSPORT;
    assert.equal(codexModelProvider(), "openai_http");
    const httpArgs = codexAppServerArgs().join(" ");
    assert.match(httpArgs, /supports_websockets=false/);
    assert.match(httpArgs, /supports_standalone_web_search=true/);

    process.env.C2C_CODEX_TRANSPORT = "websocket";
    assert.equal(codexModelProvider(), "openai");
    assert.doesNotMatch(codexAppServerArgs().join(" "), /openai_http/);
  } finally {
    if (prevTransport === undefined) delete process.env.C2C_CODEX_TRANSPORT;
    else process.env.C2C_CODEX_TRANSPORT = prevTransport;
  }

  // compactJobsForPrompt bounds huge judge payloads without mutating inputs
  const hugeTestcase = "[1,8,6,".padEnd(354_528, "4,") + "99]";
  const hugeInput = "[2,3,".padEnd(10_000, "5,") + "7]";
  const rawJobs = [
    {
      id: "job-tle",
      kind: "submit" as const,
      state: "complete",
      source: "class Solution { int maxArea(int[] h) { return 0; } }",
      seq: 12,
      createdAt: 1,
      input: hugeInput,
      summary: { verdict: "Time Limit Exceeded" },
      result: {
        status_msg: "Time Limit Exceeded",
        last_testcase: hugeTestcase,
        expected_output: "721777500",
        compile_error: "e".repeat(3000),
      },
    },
  ];
  const compacted = compactJobsForPrompt(rawJobs);
  assert.equal(rawJobs[0].result.last_testcase.length, hugeTestcase.length);
  assert.equal(compacted[0].source, rawJobs[0].source);
  assert.equal(compacted[0].result?.expected_output, "721777500");
  const compactedTc = String(compacted[0].result?.last_testcase);
  assert.ok(compactedTc.length <= 1250);
  assert.match(compactedTc, new RegExp(`${hugeTestcase.length} chars total; tail:`));
  assert.ok(compactedTc.endsWith("99]]"));
  assert.ok(String(compacted[0].input).length <= 1250);
  assert.ok(String(compacted[0].result?.compile_error).length <= 2450);

  // resumeFrom allows one follow-up repair turn when first post-resume audit fails
  const db = new TraceStore(":memory:");
  try {
    const r = runtime(db);
    assert.equal(r.midStreamIdleStallMs, 40000);
    r.idleStallMs = 200;
    let threadCount = 0;
    let auditMode: "pass-second" | "always-fail" = "pass-second";
    let auditCount = 0;
    let draftRevCount = 0;
    let lastProvider: string | undefined;

    r.rpc = async (method, params: any) => {
      if (method === "thread/start") {
        lastProvider = params.modelProvider;
        return { thread: { id: `th-${++threadCount}` }, model: params.model };
      }
      if (method === "turn/start") {
        const turnId = `turn-${params.threadId}`;
        const parsed = JSON.parse(params.input[0].text);
        const isAudit = Boolean(parsed?.candidate);
        queueMicrotask(() => {
          r.receive({
            method: "turn/started",
            params: { threadId: params.threadId, turn: { id: turnId } },
          });
          if (isAudit) {
            auditCount++;
            const shouldFail = auditMode === "always-fail" || auditCount === 1;
            output(
              r,
              params.threadId,
              JSON.stringify(
                shouldFail
                  ? {
                      ok: false,
                      issues: [
                        {
                          kind: "contradicted-claim",
                          domain: "recording",
                          message: "Fix claim.",
                          sequences: [1],
                        },
                      ],
                    }
                  : { ok: true, issues: [] },
              ),
            );
          } else {
            draftRevCount++;
            output(
              r,
              params.threadId,
              JSON.stringify({
                message: `Resumed v${draftRevCount}`,
                technicalClaims: [],
              }),
            );
          }
        });
        return { turn: { id: turnId } };
      }
      return {};
    };

    const schema = z.toJSONSchema(z.object({ message: z.string() }));
    const attemptStub = { id: "att-2", source: "", events: [], annotations: [] } as any;
    const resumePayload = {
      draft: { message: "Old draft" },
      issues: [
        { kind: "missing-evidence" as const, domain: "recording" as const, message: "Inspect", sequences: [] },
      ],
      retrievedEvidence: { receipts: [] },
      sources: [],
    };

    const okRes = await r.run(
      "reflection coach",
      "Task",
      { learnerPrompt: "continue" },
      schema,
      attemptStub,
      { model: "test-model", effort: "low" },
      { resumeFrom: resumePayload },
    );
    assert.equal(lastProvider, codexModelProvider());
    assert.equal(okRes.value.message, "Resumed v2");
    assert.equal(draftRevCount, 2);
    assert.equal(auditCount, 2);

    auditMode = "always-fail";
    auditCount = 0;
    draftRevCount = 0;
    await assert.rejects(
      () =>
        r.run(
          "reflection coach",
          "Task",
          { learnerPrompt: "continue" },
          schema,
          attemptStub,
          { model: "test-model", effort: "low" },
          { resumeFrom: resumePayload },
        ),
      /conflicts with the supplied evidence/,
    );
    assert.equal(draftRevCount, 2);
    assert.equal(auditCount, 2);
  } finally {
    await db.close();
  }
});

test("429 error notification triggers immediate Sol fallback, cooldown on subsequent runs, and resumeFrom recovery", async () => {
  const { z } = await import("zod");
  const db = new TraceStore(":memory:");
  try {
    const r = new AgentRuntime(
      () => ({ ...lowSettings("gpt-6.2-astra"), preset: "low" }),
      db,
    );
    r.connect = async () => {};
    r.status = async () => ({
      signedIn: true,
      plan: "test",
      model: "gpt-6.2-astra",
      provider: "test",
    });
    r.models = async () => [
      { model: "gpt-6.2-astra", name: "Astra 6.2", efforts: ["low", "high"] },
      { model: "gpt-6.2-sol", name: "Sol 6.2", efforts: ["low", "medium"] },
    ];
    r.idleStallMs = 5000;
    r.midStreamIdleStallMs = 5000;
    r.turnTimeoutMs = 15000;

    const startedModels: string[] = [];
    const interruptedThreads: string[] = [];
    const turnInputs: any[] = [];
    let serial = 0;
    const threadModel = new Map<string, string>();
    r.rpc = async (method, p: any) => {
      if (method === "thread/start") {
        const id = `rl-${++serial}`;
        startedModels.push(p.model);
        threadModel.set(id, p.model);
        return { thread: { id }, model: p.model };
      }
      if (method === "turn/interrupt") {
        interruptedThreads.push(p.threadId);
        return {};
      }
      if (method === "turn/start") {
        const turnId = `turn-${p.threadId}`;
        turnInputs.push(JSON.parse(p.input[0].text));
        const model = threadModel.get(p.threadId);
        queueMicrotask(() => {
          r.receive({
            method: "turn/started",
            params: { threadId: p.threadId, turn: { id: turnId } },
          });
          if (model === "gpt-6.2-astra") {
            setImmediate(() => {
              r.receive({
                method: "error",
                params: {
                  threadId: p.threadId,
                  turnId,
                  willRetry: true,
                  error: {
                    message: "Reconnecting... 1/5",
                    codexErrorInfo: {
                      responseStreamDisconnected: { httpStatusCode: 429 },
                    },
                    additionalDetails: "exceeded retry limit, last status: 429 Too Many Requests",
                  },
                },
              });
            });
          } else {
            output(
              r,
              p.threadId,
              JSON.stringify({ ok: true, modelUsed: model }),
            );
          }
        });
        return { turn: { id: turnId } };
      }
      return {};
    };

    const startedAt = Date.now();
    const first = await traced(
      { role: "reflection coach", mode: "test" },
      () =>
        r.run(
          "reflection coach",
          "Task",
          { step: 1 },
          {},
          undefined,
          { model: "gpt-6.2-astra", effort: "low" },
          { audit: true },
        ),
      db,
    );
    assert.ok(
      Date.now() - startedAt < 2000,
      "Should fall back immediately on 429 instead of waiting for idleStallMs",
    );
    assert.deepEqual(startedModels, ["gpt-6.2-astra", "gpt-6.2-sol"]);
    assert.deepEqual(interruptedThreads, ["rl-1"]);
    assert.equal(first.model, "gpt-6.2-sol");
    const firstFallback = (await db.detail(first.traceId!))
      .events.find((e) => e.kind === "model.fallback");
    assert.equal((firstFallback?.data as any)?.reason, "rate-limit-429");

    // Subsequent run starts directly on Sol during cooldown window
    startedModels.length = 0;
    const second = await traced(
      { role: "reflection coach", mode: "test" },
      () =>
        r.run(
          "reflection coach",
          "Task",
          { step: 2 },
          {},
          undefined,
          { model: "gpt-6.2-astra", effort: "low" },
          { audit: true },
        ),
      db,
    );
    assert.deepEqual(startedModels, ["gpt-6.2-sol"]);
    assert.equal(second.model, "gpt-6.2-sol");
    const secondFallback = (await db.detail(second.traceId!))
      .events.find((e) => e.kind === "model.fallback");
    assert.equal((secondFallback?.data as any)?.reason, "rate-limit-cooldown");

    // Reset cooldown via a fresh runtime and verify resumeFrom also recovers immediately on 429
    const r2 = new AgentRuntime(
      () => ({ ...lowSettings("gpt-6.2-astra"), preset: "low" }),
      db,
    );
    r2.connect = r.connect;
    r2.status = r.status;
    r2.models = r.models;
    r2.idleStallMs = 5000;
    r2.turnTimeoutMs = 15000;
    const r2Models: string[] = [];
    const r2Inputs: any[] = [];
    let r2Serial = 0;
    const r2ThreadModel = new Map<string, string>();
    r2.rpc = async (method, p: any) => {
      if (method === "thread/start") {
        const id = `res-${++r2Serial}`;
        r2Models.push(p.model);
        r2ThreadModel.set(id, p.model);
        return { thread: { id }, model: p.model };
      }
      if (method === "turn/start") {
        const turnId = `turn-${p.threadId}`;
        const parsed = JSON.parse(p.input[0].text);
        r2Inputs.push(parsed);
        const model = r2ThreadModel.get(p.threadId);
        queueMicrotask(() => {
          r2.receive({
            method: "turn/started",
            params: { threadId: p.threadId, turn: { id: turnId } },
          });
          if (model === "gpt-6.2-astra") {
            r2.receive({
              method: "error",
              params: {
                threadId: p.threadId,
                turnId,
                error: {
                  message: "429 Too Many Requests",
                  codexErrorInfo: {
                    responseStreamDisconnected: { httpStatusCode: 429 },
                  },
                },
              },
            });
          } else {
            output(
              r2,
              p.threadId,
              JSON.stringify(
                parsed.candidate
                  ? { ok: true, issues: [] }
                  : { message: "Recovered resume", technicalClaims: [] },
              ),
            );
          }
        });
        return { turn: { id: turnId } };
      }
      return {};
    };
    const schema = z.toJSONSchema(z.object({ message: z.string() }));
    const resumed = await r2.run(
      "reflection coach",
      "Task",
      { learnerPrompt: "continue" },
      schema,
      { id: "att-rl", source: "", events: [], annotations: [] } as any,
      { model: "gpt-6.2-astra", effort: "low" },
      {
        skipEvidenceAudit: true,
        resumeFrom: {
          draft: { message: "Old draft" },
          issues: [
            {
              kind: "unsupported-interpretation",
              domain: "learner",
              message: "Change check to inferred.",
              sequences: [],
            },
          ],
          retrievedEvidence: { receipts: [] },
          sources: [],
        },
      },
    );
    assert.deepEqual(r2Models, ["gpt-6.2-astra", "gpt-6.2-sol"]);
    assert.equal(resumed.value.message, "Recovered resume");
    assert.equal(r2Inputs.length, 2);
    assert.deepEqual(r2Inputs[1].originalInput, { learnerPrompt: "continue" });
    assert.deepEqual(r2Inputs[1].previousResponse, { message: "Old draft" });
    assert.equal(r2Inputs[1].issues[0].kind, "unsupported-interpretation");

    // Selected model at capacity (httpStatusCode: null) triggers immediate Sol fallback + cooldown
    const r3 = new AgentRuntime(
      () => ({ ...lowSettings("gpt-6.2-astra"), preset: "low" }),
      db,
    );
    r3.connect = r.connect;
    r3.status = r.status;
    r3.models = r.models;
    r3.idleStallMs = 5000;
    r3.turnTimeoutMs = 15000;
    r3.rateLimitCooldownMs = 60000;
    const r3Models: string[] = [];
    let r3Serial = 0;
    const r3ThreadModel = new Map<string, string>();
    r3.rpc = async (method, p: any) => {
      if (method === "thread/start") {
        const id = `cap-${++r3Serial}`;
        r3Models.push(p.model);
        r3ThreadModel.set(id, p.model);
        return { thread: { id }, model: p.model };
      }
      if (method === "turn/start") {
        const turnId = `turn-${p.threadId}`;
        const model = r3ThreadModel.get(p.threadId);
        queueMicrotask(() => {
          r3.receive({
            method: "turn/started",
            params: { threadId: p.threadId, turn: { id: turnId } },
          });
          if (model === "gpt-6.2-astra") {
            setImmediate(() => {
              r3.receive({
                method: "error",
                params: {
                  threadId: p.threadId,
                  turnId,
                  willRetry: true,
                  error: {
                    message: "Reconnecting... 1/5",
                    codexErrorInfo: {
                      responseStreamDisconnected: { httpStatusCode: null },
                    },
                    additionalDetails:
                      "Selected model is at capacity. Please try a different model.",
                  },
                },
              });
            });
          } else {
            output(
              r3,
              p.threadId,
              JSON.stringify({ ok: true, modelUsed: model }),
            );
          }
        });
        return { turn: { id: turnId } };
      }
      return {};
    };
    const capStartedAt = Date.now();
    const capFirst = await traced(
      { role: "reflection coach", mode: "test" },
      () =>
        r3.run(
          "reflection coach",
          "Task",
          { step: "cap-1" },
          {},
          undefined,
          { model: "gpt-6.2-astra", effort: "low" },
          { audit: true },
        ),
      db,
    );
    assert.ok(Date.now() - capStartedAt < 2000);
    assert.deepEqual(r3Models, ["gpt-6.2-astra", "gpt-6.2-sol"]);
    assert.equal(capFirst.model, "gpt-6.2-sol");
    const capFallback = (await db.detail(capFirst.traceId!))
      .events.find((e) => e.kind === "model.fallback");
    assert.equal((capFallback?.data as any)?.reason, "model-capacity");

    r3Models.length = 0;
    const capSecond = await traced(
      { role: "reflection coach", mode: "test" },
      () =>
        r3.run(
          "reflection coach",
          "Task",
          { step: "cap-2" },
          {},
          undefined,
          { model: "gpt-6.2-astra", effort: "low" },
          { audit: true },
        ),
      db,
    );
    assert.deepEqual(r3Models, ["gpt-6.2-sol"]);
    assert.equal(capSecond.model, "gpt-6.2-sol");
    const capCooldownFallback = (await db.detail(capSecond.traceId!))
      .events.find((e) => e.kind === "model.fallback");
    assert.equal(
      (capCooldownFallback?.data as any)?.reason,
      "rate-limit-cooldown",
    );
  } finally {
    await db.close();
  }
});

test("M3 trace compaction: capped request never dangles turn.input, parallel runs stay isolated, GC preserves shared static blobs, and frozen reports survive clear", async () => {
  const db = await TraceStore.open(":memory:");
  try {
    // 1. Capped request omits input cleanly -> turn.input is not replaced by dangling ref
    await withPlatformContext(
      {
        traceStoragePolicy: {
          maxEventBytes: 600,
          dedupTurnInputRefs: true,
          internStaticBlobs: true,
        },
      },
      async () => {
        const cappedRun = await db.start({ role: "coach", mode: "test" });
        const hugeInput = "x".repeat(1200);
        await db.event(cappedRun.id, "request", {
          harness: "test",
          input: hugeInput,
        });
        await db.event(cappedRun.id, "turn.input", {
          payload: "y".repeat(300),
        });
        await db.finish(cappedRun.id, "succeeded");
        const detail = await db.detail(cappedRun.id);
        const turnInput = detail.events.find((e) => e.kind === "turn.input");
        assert.ok(turnInput);
        assert.equal((turnInput!.data as any)?.payload?.unavailable, undefined);
        assert.equal((turnInput!.data as any)?.payload?.ref, undefined);
      },
    );

    // 2. Parallel runs isolate committedRequestInputs & share/GC static blobs safely
    const sharedInstructions = "System instructions " + "A".repeat(400);
    const sharedSchema = { type: "object", properties: { a: { type: "string" }, pad: { type: "string", description: "B".repeat(300) } } };
    const altInstructions = "Alternate instructions " + "C".repeat(400);
    const run1Payload = "Run 1 prompt " + "1".repeat(320);
    const run2Payload = "Run 2 prompt " + "2".repeat(320);

    const run1 = await db.start({ role: "coach", mode: "test" });
    const run2 = await db.start({ role: "auditor", mode: "test" });

    await Promise.all([
      (async () => {
        await db.event(run1.id, "request", {
          input: run1Payload,
          instructions: sharedInstructions,
          schema: sharedSchema,
        });
        await db.event(run1.id, "turn.input", {
          payload: run1Payload,
          outputSchema: sharedSchema,
        });
        await db.finish(run1.id, "succeeded");
      })(),
      (async () => {
        await db.event(run2.id, "request", {
          input: run2Payload,
          instructions: sharedInstructions,
          schema: sharedSchema,
        });
        await db.event(run2.id, "thread.configuration", {
          baseInstructions: altInstructions,
          outputSchema: sharedSchema,
        });
        await db.event(run2.id, "turn.input", {
          payload: run2Payload,
        });
        await db.finish(run2.id, "succeeded");
      })(),
    ]);

    // Check raw DB rows are compacted while detail() and export() resolve cleanly.
    const rawRun1TurnInput = await db.db.get<{ data: string }>(
      "SELECT data FROM agent_events WHERE runId=? AND kind='turn.input'",
      [run1.id],
    );
    const parsedRawTurn1 = JSON.parse(rawRun1TurnInput!.data);
    assert.equal(parsedRawTurn1.payload.ref, "event");
    assert.equal(parsedRawTurn1.outputSchema.ref, "static");

    const d1 = await db.detail(run1.id);
    const d2 = await db.detail(run2.id);
    assert.equal((d1.events.find((e) => e.kind === "turn.input")?.data as any)?.payload, run1Payload);
    assert.equal(
      (d1.events.find((e) => e.kind === "request")?.data as any)?.instructions,
      sharedInstructions,
    );
    assert.deepEqual(
      (d1.events.find((e) => e.kind === "turn.input")?.data as any)?.outputSchema,
      sharedSchema,
    );
    assert.equal((d2.events.find((e) => e.kind === "turn.input")?.data as any)?.payload, run2Payload);
    assert.equal(
      (d2.events.find((e) => e.kind === "thread.configuration")?.data as any)?.baseInstructions,
      altInstructions,
    );

    const exported = await db.export(run1.id);
    assert.equal(
      (exported.runs[0].events.find((e) => e.kind === "request")?.data as any)?.instructions,
      sharedInstructions,
    );

    // Freeze a report snapshot referencing run1, then clear run1:
    // shared blob must survive because run2 still references it, and frozen report keeps full prompt even after all runs clear.
    const flags = await ReviewFlags.open(db);
    const flag = await flags.create({
      id: "11111111-1111-4111-8111-111111111111",
      target: { kind: "agent-run", traceId: run1.id },
      category: "Other",
      note: "compaction freeze check",
    });
    await db.clear(run1.id);

    const blobsAfterPartialClear = await db.db.all<{ hash: string }>(
      "SELECT hash FROM trace_static_blobs",
    );
    assert.ok(
      blobsAfterPartialClear.length >= 2,
      "shared static blobs survive while run2 still references them",
    );
    const d2AfterPartial = await db.detail(run2.id);
    assert.equal(
      (d2AfterPartial.events.find((e) => e.kind === "request")?.data as any)?.instructions,
      sharedInstructions,
    );

    // Clear remaining runs; unreachable static blobs must be deleted.
    await db.clear();
    const blobsAfterFullClear = await db.db.all<{ hash: string }>(
      "SELECT hash FROM trace_static_blobs",
    );
    assert.equal(blobsAfterFullClear.length, 0);

    // Frozen report still retains full materialized prompt & instructions.
    const savedFlag = await flags.get(flag.id);
    const bundle = savedFlag.bundle as any;
    const savedReq = bundle?.traces?.runs?.[0]?.events?.find((e: any) => e.kind === "request");
    assert.equal(savedReq?.data?.instructions, sharedInstructions);
    assert.equal(savedReq?.data?.input, run1Payload);
  } finally {
    await db.close();
  }
});
