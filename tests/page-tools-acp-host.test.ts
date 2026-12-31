import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { AcpSessionManager } from "../packages/page-tools-extension/native-host/acp-manager.mjs";
import {
  MAX_ACP_LINE_BYTES,
  MAX_NATIVE_OUTBOUND_BYTES,
  chunkStreamEvent,
  encodeNative,
  redactDiagnostic,
} from "../packages/page-tools-extension/native-host/framing.mjs";

type Event = { type: string; status?: string; delta?: string; message?: string; text?: string };

function agent(t: TestContext, handler: string, options: { promptIdleMs?: number } = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), "pt-acp-host-"));
  const script = path.join(cwd, "agent.mjs");
  writeFileSync(script, `
    import { createInterface } from "node:readline";
    import { writeFileSync } from "node:fs";
    import { spawn } from "node:child_process";
    writeFileSync("pid", String(process.pid));
    const send = msg => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
    const update = (update, sessionId = "s") => send({ method: "session/update", params: { sessionId, update } });
    const say = (text, sessionId) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } }, sessionId);
    let promptId;
    const done = (stopReason = "end_turn") => send({ id: promptId, result: { stopReason } });
    const capabilities = { loadSession: true, sessionCapabilities: { resume: {} } };
    const requests = [];
    createInterface({ input: process.stdin }).on("line", line => {
      const { id, method, params, result } = JSON.parse(line);
      requests.push({ method, params });
      if (method === "session/prompt") promptId = id;
      ${handler}
      if (method === "initialize") send({ id, result: { protocolVersion: 1, agentCapabilities: capabilities } });
      else if (method === "session/new") send({ id, result: { sessionId: "s" } });
      else if (["session/resume", "session/load", "session/set_mode"].includes(method)) send({ id, result: {} });
    });
  `);
  const manager = new AcpSessionManager({
    config: { allowedWorkspaceRoots: [cwd] },
    specResolver: (id: string) => ({ id, label: id, command: process.execPath, args: [script] }),
    cancelGraceMs: 200,
    ...options,
  });
  t.after(async () => {
    await manager.dispose();
    rmSync(cwd, { recursive: true, force: true });
  });
  const file = (name: string) => path.join(cwd, name);
  const read = (name: string) => readFileSync(file(name), "utf8");
  const run = async (input: Record<string, unknown> = {}, receive?: (event: Event) => void) => {
    const events: Event[] = [];
    await manager.runPromptTurn({
      cwd,
      requestId: "r",
      providerId: "claude-acp",
      prompt: "test",
      ...input,
      onEvent: (event: Event) => {
        events.push(event);
        receive?.(event);
      },
    });
    assert.equal(events.filter((e) => e.type === "done").length, 1);
    return events;
  };
  return { manager, file, read, run };
}

function exited(pid: number) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ESRCH") return true;
    throw err;
  }
}

test("a silent agent is canceled and exits before the turn fails, even if it ignores SIGTERM", { timeout: 5000 }, async (t) => {
  const { read, run } = agent(t, `
    if (method === "session/prompt") {
      process.on("SIGTERM", () => writeFileSync("term", "received"));
    }
    if (method === "session/cancel") writeFileSync("cancel", params.sessionId);
  `, { promptIdleMs: 100 });
  let goneAtDone = false;
  const events = await run({}, (e) => {
    if (e.type === "done") goneAtDone = exited(Number(read("pid")));
  });
  assert.equal(read("cancel"), "s");
  assert.equal(read("term"), "received");
  assert.equal(goneAtDone, true);
  assert.match(events.find((e) => e.type === "error")!.message!, /stopped responding/);
  assert.deepEqual(events.at(-1), { type: "done", status: "failed" });
});

test("an idle timeout remains a failure when the agent acknowledges cancellation", { timeout: 3000 }, async (t) => {
  const { run, read } = agent(t, `
    if (method === "session/cancel") { say("late"); done("cancelled"); }
  `, { promptIdleMs: 100 });
  const events = await run();
  assert.deepEqual(events.at(-1), { type: "done", status: "failed" });
  assert.equal(exited(Number(read("pid"))), true);
});

test("updates refresh the inactivity timer throughout a long prompt", async (t) => {
  // Exercise real Timeout.refresh() across the pipe. Node's mock clock does not reschedule it.
  const { run } = agent(t, `
    if (method === "session/prompt") {
      let next = 0;
      const timer = setInterval(() => {
        say(String(++next));
        if (next === 8) { clearInterval(timer); done(); }
      }, 40);
    }
  `, { promptIdleMs: 250 });
  assert.deepEqual((await run()).at(-1), { type: "done", status: "completed", text: "12345678" });
});

test("a non-JSON stdout notice does not interrupt the prompt", async (t) => {
  const { run } = agent(t, `
    if (method === "session/prompt") {
      process.stdout.write("loading agent settings\\n");
      say("answer");
      done();
    }
  `);
  assert.deepEqual((await run()).at(-1), { type: "done", status: "completed", text: "answer" });
});

test("closing a session stops workers in the agent's process group", { skip: process.platform === "win32", timeout: 5000 }, async (t) => {
  const worker = `
    process.on("SIGTERM", () => {
      require("node:fs").writeFileSync("worker", "stopped");
      process.exit(0);
    });
    process.stdout.write("ready");
    process.stdin.resume();
  `;
  const { run, manager, read } = agent(t, `
    if (method === "session/prompt") {
      const child = spawn(process.execPath, ["-e", ${JSON.stringify(worker)}]);
      process.on("SIGTERM", () => {});
      child.on("exit", () => process.exit(0));
      child.stdout.once("data", () => say("ready"));
    }
  `);
  const events = await run({}, (e) => {
    if (e.delta === "ready") manager.closeSession("s");
  });
  assert.equal(events.at(-1)?.status, "failed");
  assert.equal(read("worker"), "stopped");
  assert.equal(exited(Number(read("pid"))), true);
});

for (const [name, output, message] of [
  ["malformed", '"{bad json"', /malformed/i],
  ["oversized", `"x".repeat(${MAX_ACP_LINE_BYTES + 1})`, /exceeds transport limit/],
] as const) {
  test(`${name} RPC output ends the process and ignores later updates`, { timeout: 5000 }, async (t) => {
    const { run, read } = agent(t, `
      if (method === "session/prompt") {
        process.stdout.write(${output} + "\\n");
        say("too late");
        done();
      }
    `);
    const events = await run();
    assert.match(events.find((e) => e.type === "error")!.message!, message);
    assert.deepEqual(events.at(-1), { type: "done", status: "failed" });
    assert.equal(exited(Number(read("pid"))), true);
  });
}

test("Stop discards every later update but keeps earlier text", async (t) => {
  const { run, manager } = agent(t, `
    if (method === "session/prompt") say("before");
    if (method === "session/cancel") {
      say("after");
      update({ sessionUpdate: "agent_thought_chunk", content: "thinking" });
      update({ sessionUpdate: "tool_call", title: "Read file" });
      update({ sessionUpdate: "plan", entries: [{ status: "pending", content: "later" }] });
      done();
    }
  `);
  const events = await run({}, (e) => {
    if (e.delta === "before") manager.cancelTurn("r", "s");
  });
  assert.deepEqual(events.slice(events.findIndex((e) => e.type === "text")), [
    { type: "text", delta: "before" },
    { type: "done", status: "canceled", text: "before" },
  ]);
});

test("prompt stop reasons retain partial output and explain incomplete turns", async (t) => {
  const { run } = agent(t, `
    if (method === "session/prompt") { say("draft"); done(params.prompt[0].text); }
  `);
  for (const [prompt, status, explanation] of [
    ["end_turn", "completed", null],
    ["cancelled", "canceled", null],
    ["refusal", "failed", /declined/],
    ["max_tokens", "failed", /token limit/],
    ["max_turn_requests", "failed", /request limit/],
  ] as const) {
    const events = await run({ prompt, sessionId: "s" });
    assert.deepEqual(events.at(-1), { type: "done", status, text: "draft" });
    const error = events.find((e) => e.type === "error");
    if (explanation) assert.match(error!.message!, explanation);
    else assert.equal(error, undefined);
  }
});

for (const method of ["session/new", "session/resume", "session/load"]) {
  for (const providerId of ["omp-acp", "codex-acp", "claude-acp", "agy-acp"]) {
    test(`${providerId} enforces read-only access for ${method}`, async (t) => {
      const { run, file } = agent(t, `
        if ("${method}" === "session/load") delete capabilities.sessionCapabilities;
        if (method === "session/prompt") {
          writeFileSync("prompted", "yes");
          say(JSON.stringify({ args: process.argv.slice(2), requests }));
          done();
        }
      `);
      const events = await run({
        providerId,
        permissionMode: "read-only",
        sessionId: method === "session/new" ? undefined : "s",
      });
      if (providerId === "agy-acp") {
        assert.equal(existsSync(file("prompted")), false);
        assert.match(events.find((e) => e.type === "error")!.message!, /Switch to Write/);
        assert.equal(events.at(-1)?.status, "failed");
        return;
      }
      assert.equal(events.at(-1)?.status, "completed");
      const { args, requests } = JSON.parse(events.at(-1)!.text!);
      assert.equal(requests[1].method, method);
      if (providerId === "omp-acp") {
        assert.deepEqual(args, ["--approval-mode", "always-ask", "--no-tools", "--tools", "read,grep,glob"]);
      } else {
        assert.deepEqual(requests[2], {
          method: "session/set_mode",
          params: { sessionId: "s", modeId: providerId === "codex-acp" ? "read-only" : "default" },
        });
        if (providerId === "claude-acp") {
          const options = requests[1].params._meta.claudeCode.options;
          assert.deepEqual(options.tools, ["Read", "Glob", "Grep"]);
          assert.equal(options.strictMcpConfig, true);
          assert.equal(options.allowDangerouslySkipPermissions, false);
        }
      }
    });
  }
}

test("Claude cannot fall back to an unrestricted session if tools are rejected", async (t) => {
  const { run, file } = agent(t, `
    if (method === "session/new" && params._meta) {
      return send({ id, error: { code: -32602, message: "unsupported options" } });
    }
    if (method === "session/prompt") { writeFileSync("prompted", "yes"); done(); }
  `);
  const events = await run({ permissionMode: "read-only" });
  assert.equal(existsSync(file("prompted")), false);
  assert.match(events.find((e) => e.type === "error")!.message!, /Switch to Write/);
  assert.equal(events.at(-1)?.status, "failed");
});

for (const providerId of ["claude-acp", "codex-acp"]) {
  test(`${providerId} never receives a prompt if it rejects read-only mode`, async (t) => {
    const { file, run } = agent(t, `
      if (method === "session/set_mode") return send({ id, error: { code: -32602, message: "unsupported" } });
      if (method === "session/prompt") { writeFileSync("prompted", "yes"); done(); }
    `);
    const events = await run({ providerId, permissionMode: "read-only" });
    assert.equal(existsSync(file("prompted")), false);
    assert.match(events.find((e) => e.type === "error")!.message!, /Switch to Write/);
    assert.equal(events.at(-1)?.status, "failed");
  });
}

test("session/load replay and unrelated session updates stay out of the current prompt", async (t) => {
  const { run } = agent(t, `
    delete capabilities.sessionCapabilities;
    if (method === "session/load") {
      say("old");
      update({ sessionUpdate: "tool_call", title: "saved step" });
    }
    if (method === "session/prompt") {
      say("unrelated", "another-session");
      say("new");
      done();
    }
  `);
  const events = await run({ sessionId: "s" });
  assert.deepEqual(events.filter((e) => e.type === "text" || e.type === "tool"), [{ type: "text", delta: "new" }]);
  assert.deepEqual(events.at(-1), { type: "done", status: "completed", text: "new" });
});

test("native streaming budgets escaped UTF-8 bytes and preserves complete code points", () => {
  const delta = "\u0000".repeat(200_000) + ('漢\u0000"\\\n\ud800' + String.fromCodePoint(0x10437)).repeat(110_000);
  for (const type of ["text", "thought"]) {
    const chunks = chunkStreamEvent({ type, delta, replace: true });
    assert.equal(chunks.map((c: { delta: string }) => c.delta).join(""), delta);
    for (const [index, event] of chunks.entries()) {
      const frame = encodeNative({ reqId: "r".repeat(128), type: "event", event });
      assert.ok(frame.length - 4 <= MAX_NATIVE_OUTBOUND_BYTES);
      assert.ok(!event.delta.startsWith("\udc37"));
      if (type === "text") assert.equal(event.replace, index === 0);
    }
  }
  for (const text of ["streamed", "\u0001".repeat(190_000)]) {
    const done = chunkStreamEvent({ type: "done", status: "completed", text });
    assert.deepEqual(done, [{ type: "done", status: "completed" }]);
    encodeNative({ reqId: "r", type: "event", event: done[0] });
  }
});

test("diagnostics hide serialized secrets and Basic credentials without removing ordinary text", () => {
  const data = JSON.stringify({ token: "abc", password: 'sp ace"x', note: "Basic setup" });
  assert.deepEqual(JSON.parse(redactDiagnostic(data)), {
    token: "[REDACTED]", password: "[REDACTED]", note: "Basic setup",
  });
  assert.equal(redactDiagnostic("HTTP 403 Authorization: Basic dXNlcjpwYXNz+/== retry later"),
    "HTTP 403 Authorization: [REDACTED] retry later");
  assert.equal(redactDiagnostic("token=abc Authorization: Bearer abc.def-xyz fault"),
    "token=[REDACTED] Authorization: [REDACTED] fault");
});
