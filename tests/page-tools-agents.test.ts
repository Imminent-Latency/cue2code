import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import assert from "node:assert/strict";
import {
  a2aRpcChangesOrigin,
  agentTurnPrompt,
  type AgentRunTurnRequest,
  buildFeedbackPayload,
  shareableUrl,
  createA2aClient,
  createAgentDispatcher,
  createErrorCollector,
  createHttpAcpClient,
  discoverA2aAgentCard,
  loadSavedAgentTargets,
  parseA2aAgentCard,
  parseSseStream,
  saveAgentTargets,
  type A2aAgentTarget,
  type AcpAgentTarget,
  type AgentStreamEvent,
} from "@cue2code/page-tools";

function sseResponse(frames: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encoder.encode(`data: ${frame}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function ndjsonResponse(events: unknown[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const ev of events) {
        controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson" },
  });
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test("discoverA2aAgentCard supports v1.0 agent-card.json, v0.3 agent.json fallback, and auto proxy fallback", async () => {
  // 1. v1.0 supportedInterfaces
  const seenUrls: string[] = [];
  const resV1 = await discoverA2aAgentCard("https://agent.example.com", {
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      return new Response(
        JSON.stringify({
          name: "Cloud UI Agent",
          version: "1.0.0",
          capabilities: { streaming: true },
          supportedInterfaces: [
            { url: "/rpc/grpc", protocolBinding: "gRPC" },
            { url: "/rpc/json", protocolBinding: "JSONRPC", protocolVersion: "1.0" },
          ],
          skills: [{ id: "fix-ui", name: "Fix UI" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  assert.equal(resV1.usedTransport, "direct");
  assert.equal(resV1.card.name, "Cloud UI Agent");
  assert.equal(resV1.card.rpcUrl, "https://agent.example.com/rpc/json");
  assert.equal(resV1.card.streaming, true);
  assert.equal(resV1.card.protocolVersion, "1.0");
  assert.deepEqual(seenUrls, [
    "https://agent.example.com/.well-known/agent-card.json",
  ]);

  // 2. v0.3 /.well-known/agent.json fallback
  const seenV03: string[] = [];
  const resV03 = await discoverA2aAgentCard("http://127.0.0.1:41241", {
    fetchImpl: async (url) => {
      seenV03.push(String(url));
      if (String(url).endsWith("agent-card.json")) {
        return new Response("not found", { status: 404 });
      }
      return new Response(
        JSON.stringify({
          name: "Legacy Local Agent",
          url: "http://127.0.0.1:41241/a2a",
          capabilities: { streaming: false },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  assert.equal(resV03.card.name, "Legacy Local Agent");
  assert.equal(resV03.card.rpcUrl, "http://127.0.0.1:41241/a2a");
  assert.equal(resV03.card.streaming, false);
  assert.deepEqual(seenV03, [
    "http://127.0.0.1:41241/.well-known/agent-card.json",
    "http://127.0.0.1:41241/.well-known/agent.json",
  ]);

  // 3. Direct network/CORS failure falls back to proxyUrl in auto mode
  const calls: Array<{ url: string; method?: string }> = [];
  const resProxy = await discoverA2aAgentCard("https://cors-blocked.example.com", {
    transportMode: "auto",
    proxyUrl: "/api/page-tools/a2a",
    auth: { kind: "bearer", token: "secret-tok" },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: init?.method });
      if (String(url).startsWith("https://")) {
        throw new TypeError("Failed to fetch");
      }
      const body = JSON.parse(String(init?.body));
      assert.equal(body.action, "discover");
      assert.equal(body.auth.token, "secret-tok");
      return new Response(
        JSON.stringify({
          card: {
            name: "Proxied Agent",
            rpcUrl: "https://cors-blocked.example.com/a2a",
            streaming: true,
            skills: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  assert.equal(resProxy.usedTransport, "proxy");
  assert.equal(resProxy.card.name, "Proxied Agent");
  assert.ok(calls.some((c) => c.url === "/api/page-tools/a2a"));
});

test("agents get a page address without its query, login or tokens", () => {
  for (const [url, shared] of [
    ["https://app.example/reset?token=secret", "https://app.example/reset"],
    ["https://app.example/cb#access_token=secret&state=1", "https://app.example/cb"],
    // A token can look like a route or a word.
    ["https://app.example/#/invite/secret", "https://app.example/"],
    ["https://app.example/#secret", "https://app.example/"],
    ["https://me:secret@app.example/a", "https://app.example/a"],
    ["data:text/html,secret", "data:"],
    ["not a url?token=secret", "not a url"],
  ] as const)
    assert.equal(shareableUrl(url), shared);
  // Agreeing to one hash says nothing about the next one, or about the query.
  assert.equal(
    shareableUrl("https://app.example/?token=secret#/settings", "#/settings"),
    "https://app.example/#/settings",
  );
  assert.equal(
    shareableUrl("https://app.example/#/invite/secret", "#/settings"),
    "https://app.example/",
  );

  const page = "https://app.example/reset?token=secret#/settings";
  const other = "https://app.example/invite#/code/secret";
  const mark = {
    id: "m",
    number: 1,
    createdAt: 1,
    rect: { x: 0, y: 0, width: 10, height: 10 },
  };
  const payload = buildFeedbackPayload({
    url: page,
    sharedHash: "#/settings",
    annotations: [
      {
        ...mark,
        comment: "Move this",
        url: other,
        point: { clientX: 1, clientY: 1, pageX: 1, pageY: 1, xPct: 1, yPct: 1 },
        updatedAt: 1,
      },
    ],
    regions: [{ ...mark, url: page, components: [] }],
  });
  assert.doesNotMatch(JSON.stringify(payload), /secret/);
  assert.match(
    payload.markdown,
    /URL: https:\/\/app\.example\/reset#\/settings \(the rest of the address was left out\)/,
  );
  assert.match(
    payload.markdown,
    /Page: https:\/\/app\.example\/invite \(the rest of the address was left out\)/,
  );
});

test("createA2aClient streams v1.0 & v0.3 SSE, sends structured+file parts, falls back to proxy and message/send, and cancels", async () => {
  const feedback = buildFeedbackPayload({
    url: "http://127.0.0.1:4318/",
    viewport: { width: 1440, height: 900 },
    summaryNote: "Tighten sidebar spacing",
    annotations: [
      {
        id: "p1",
        number: 1,
        comment: "Add a hairline divider",
        url: "http://127.0.0.1:4318/",
        point: { clientX: 100, clientY: 200, pageX: 100, pageY: 200, xPct: 7, yPct: 22 },
        createdAt: 1,
        updatedAt: 1,
        element: {
          label: "aside.sidebar",
          selector: "aside.sidebar",
          tagName: "aside",
          rect: { x: 0, y: 0, width: 248, height: 900 },
          componentPath: ["Workspace"],
        },
      },
    ],
    screenshotDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    includeScreenshot: true,
  });

  const target: A2aAgentTarget = {
    id: "a2a-1",
    protocol: "a2a",
    name: "Design Helper",
    url: "https://a2a.example.com",
    rpcUrl: "https://a2a.example.com/rpc",
    transportMode: "auto",
    streaming: true,
  };

  let sentPayload: any;
  const events: AgentStreamEvent[] = [];
  const client = createA2aClient({
    proxyUrl: "/api/page-tools/a2a",
    generateId: () => "id-1",
    fetchImpl: async (_url, init) => {
      sentPayload = JSON.parse(String(init?.body));
      return sseResponse([
        JSON.stringify({
          jsonrpc: "2.0",
          result: {
            statusUpdate: {
              taskId: "t-1",
              contextId: "ctx-1",
              status: {
                state: "TASK_STATE_WORKING",
                message: {
                  role: "agent",
                  parts: [{ kind: "text", text: "Inspecting CSS…" }],
                },
              },
            },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          result: {
            kind: "artifact-update",
            taskId: "t-1",
            contextId: "ctx-1",
            append: false,
            artifact: {
              artifactId: "patch-1",
              name: "diff.patch",
              parts: [{ kind: "text", text: "- gap: 4px;\n" }],
            },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          result: {
            kind: "artifact-update",
            taskId: "t-1",
            contextId: "ctx-1",
            append: true,
            artifact: {
              artifactId: "patch-1",
              name: "diff.patch",
              parts: [{ kind: "text", text: "+ gap: 8px;\n" }],
            },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          result: {
            kind: "status-update",
            taskId: "t-1",
            contextId: "ctx-1",
            status: { state: "completed" },
          },
        }),
      ]);
    },
  });

  const result = await client.sendTurn({
    target,
    feedback,
    onEvent: (ev) => events.push(ev),
  });
  assert.deepEqual(sentPayload, {
    jsonrpc: "2.0",
    id: "id-1",
    method: "message/stream",
    params: {
      message: {
        kind: "message",
        messageId: "id-1",
        role: "user",
        parts: [
          { kind: "text", text: feedback.markdown },
          { kind: "data", data: feedback.structured },
          { kind: "file", file: {
            name: "page-screenshot.png", mimeType: "image/png", bytes: "iVBORw0KGgo=",
          } },
        ],
      },
    },
  });
  assert.equal(result.status, "completed");
  assert.equal(result.contextId, "ctx-1");
  assert.equal(result.taskId, undefined);
  assert.equal(result.usedTransport, "direct");
  assert.match(result.text, /Inspecting CSS/);
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.artifacts[0]?.text, "- gap: 4px;\n+ gap: 8px;\n");
  assert.ok(events.some((e) => e.type === "session"));

  // -32601 fallback to message/send + proxy fallback on CORS error
  const methodsSeen: string[] = [];
  const urlsSeen: string[] = [];
  const fallbackClient = createA2aClient({
    proxyUrl: "/api/page-tools/a2a",
    fetchImpl: async (url, init) => {
      urlsSeen.push(String(url));
      if (String(url).startsWith("https://")) {
        throw new TypeError("CORS blocked");
      }
      const wrapped = JSON.parse(String(init?.body));
      methodsSeen.push(wrapped.body.method);
      if (wrapped.body.method === "message/stream") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: wrapped.body.id,
            error: { code: -32601, message: "Method not found" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: wrapped.body.id,
          result: {
            kind: "message",
            role: "agent",
            contextId: "ctx-fallback",
            parts: [{ kind: "text", text: "Handled via message/send" }],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  const fbResult = await fallbackClient.sendTurn({
    target,
    followUpText: "Any update?",
  });
  assert.deepEqual(methodsSeen, ["message/stream", "message/send"]);
  assert.ok(urlsSeen.includes("/api/page-tools/a2a"));
  assert.equal(fbResult.usedTransport, "proxy");
  assert.equal(fbResult.text, "Handled via message/send");

  // tasks/cancel call
  let cancelMethod = "";
  let cancelTaskId = "";
  const cancelClient = createA2aClient({
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      cancelMethod = body.method;
      cancelTaskId = body.params.id;
      return new Response("{}", { status: 200 });
    },
  });
  await cancelClient.cancel({ target, taskId: "t-99" });
  assert.equal(cancelMethod, "tasks/cancel");
  assert.equal(cancelTaskId, "t-99");
});

test("createHttpAcpClient discovers providers, streams NDJSON events, continues sessionId, and cancels", async () => {
  const requests: any[] = [];
  const acpClient = createHttpAcpClient({
    endpoint: "/api/page-tools/acp",
    fetchImpl: async (_url, init) => {
      if (init?.method === "GET") {
        return new Response(
          JSON.stringify({
            available: true,
            workspaceDir: "/repo",
            providers: [
              { id: "claude-acp", label: "Claude", installed: true },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const body = JSON.parse(String(init?.body));
      requests.push(body);
      if (body.action === "cancel") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return ndjsonResponse([
        { type: "session", sessionId: "sess-abc" },
        { type: "status", status: "working" },
        { type: "thought", delta: "Reading globals.css. " },
        {
          type: "tool",
          step: { id: "tc1", title: "edit app/globals.css", status: "running" },
        },
        {
          type: "tool",
          step: { id: "tc1", title: "edit app/globals.css", status: "completed" },
        },
        { type: "text", delta: "Updated the divider." },
        { type: "done", status: "completed" },
      ]);
    },
  });

  const disc = await acpClient.discover();
  assert.equal(disc.available, true);
  assert.equal(disc.providers[0]?.id, "claude-acp");

  const target: AcpAgentTarget = {
    id: "acp:claude-acp",
    protocol: "acp",
    name: "Claude",
    providerId: "claude-acp",
    permissionMode: "workspace-write",
  };

  const dispatcher = createAgentDispatcher({
    a2a: createA2aClient(),
    acp: acpClient,
  });

  const turn1 = await dispatcher.sendTurn({
    target,
    followUpText: "Add sidebar divider",
  });
  assert.equal(turn1.sessionId, "sess-abc");
  assert.equal(turn1.usedTransport, "local-acp");
  assert.equal(turn1.text, "Updated the divider.");
  assert.deepEqual(turn1.thoughts, ["Reading globals.css. "]);
  assert.equal(turn1.tools.length, 1);
  assert.equal(turn1.tools[0]?.status, "completed");

  await dispatcher.sendTurn({
    target,
    sessionId: turn1.sessionId,
    followUpText: "Make it thinner",
  });
  assert.equal(requests[1].sessionId, "sess-abc");

  await dispatcher.cancel({ target, sessionId: turn1.sessionId });
  assert.equal(requests[2].action, "cancel");
  assert.equal(requests[2].sessionId, "sess-abc");
});

test("saveAgentTargets and loadSavedAgentTargets isolate auth secrets in sessionStorage", () => {
  const local = makeMemoryStorage();
  const session = makeMemoryStorage();
  const targets: A2aAgentTarget[] = [
    {
      id: "a2a-secret",
      protocol: "a2a",
      name: "Cloud Agent",
      url: "https://cloud.example.com",
      rpcUrl: "https://cloud.example.com/a2a",
      protocolVersion: "1.0",
      auth: { kind: "bearer", token: "super-secret-token" },
      streaming: true,
    },
  ];
  saveAgentTargets(targets, "test:agents", { local, session });
  const rawLocal = local.getItem("test:agents") ?? "";
  assert.ok(!rawLocal.includes("super-secret-token"));
  assert.ok((session.getItem("test:agents:auth") ?? "").includes("super-secret-token"));

  const reloaded = loadSavedAgentTargets("test:agents", { local, session });
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0]?.protocolVersion, "1.0");
  assert.deepEqual(reloaded[0]?.auth, {
    kind: "bearer",
    token: "super-secret-token",
  });

  // Without sessionStorage, target metadata survives without secrets
  const withoutSession = loadSavedAgentTargets("test:agents", { local });
  assert.equal(withoutSession[0]?.auth, undefined);
});

const remote: A2aAgentTarget = {
  id: "remote", protocol: "a2a", name: "Remote", url: "https://agent.example/rpc",
};

const local: AcpAgentTarget = {
  id: "local", protocol: "acp", name: "Local", providerId: "local",
};

test("discovery selects a JSON-RPC binding, not the card's software version or a different transport", () => {
  const card = parseA2aAgentCard({
    version: "1.0",
    protocolVersion: "0.3.0",
    url: "/grpc",
    preferredTransport: "GRPC",
    additionalInterfaces: [{ url: "/rpc", transport: "JSONRPC" }],
  }, remote.url);
  assert.equal(card.rpcUrl, remote.url);
  assert.equal(card.protocolVersion, "0.3.0");
  for (const unsupported of [
    { url: "/grpc", preferredTransport: "GRPC" },
    { supportedInterfaces: [{ url: "/rest", protocolBinding: "HTTP+JSON" }] },
    { name: "Missing interfaces" },
  ]) {
    assert.throws(() => parseA2aAgentCard(unsupported, remote.url), /JSON-RPC/);
  }
});

test("A2A uses the discovered v1 envelope and header for stream, send, get and cancel", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const card = parseA2aAgentCard({
    version: "7.0",
    supportedInterfaces: [
      { protocolBinding: "GRPC", protocolVersion: "0.3", url: "/grpc" },
      { protocolBinding: "JSONRPC", protocolVersion: "1.0", url: "/v1" },
    ],
    capabilities: { streaming: true },
  }, remote.url);
  const target = { ...remote, ...card };
  const feedback = buildFeedbackPayload({
    url: "https://page.example",
    summaryNote: "Retain the footer",
    includeScreenshot: true,
    screenshotDataUrl: "data:image/png;base64,QUJD",
  });
  const calls: RequestInit[] = [];
  const client = createA2aClient({
    generateId: () => "id",
    fetchImpl: async (_, init) => {
      calls.push(init!);
      if (calls.length === 1) return Response.json({ error: { code: -32601, message: "Unsupported" } });
      if (calls.length === 2) return Response.json({
        result: { task: { id: "t", contextId: "c", status: { state: "TASK_STATE_SUBMITTED" } } },
      });
      if (calls.length === 3) return Response.json({
        result: { id: "t", status: { state: "TASK_STATE_WORKING" } },
      });
      return Response.json({
        result: {
          id: "t", status: { state: "TASK_STATE_COMPLETED" },
          history: [{ role: "ROLE_AGENT", parts: [{ text: "Finished" }] }],
          artifacts: [{ artifactId: "img", parts: [
            { url: "https://agent.example/img", filename: "image.png", mediaType: "image/png" },
          ] }],
        },
      });
    },
  });
  const pending = client.sendTurn({ target, feedback, contextId: "c", taskId: "t" });
  await nextTurn();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(250);
  await nextTurn();
  assert.equal(calls.length, 3);
  t.mock.timers.tick(250);
  await nextTurn();
  assert.equal(calls.length, 3, "the second poll backs off");
  t.mock.timers.tick(250);
  const result = await pending;
  assert.equal(result.text, "Finished");
  assert.equal(result.status, "completed");
  assert.equal(result.taskId, undefined);
  assert.equal(result.contextId, "c");
  assert.deepEqual(result.artifacts, [{
    id: "img", name: "image.png", mimeType: "image/png", uri: "https://agent.example/img",
  }]);
  await client.cancel({ target, taskId: "other" });
  const params = { message: {
    messageId: "id", role: "ROLE_USER", contextId: "c", taskId: "t",
    parts: [
      { text: feedback.markdown },
      { data: feedback.structured, mediaType: "application/json" },
      { raw: "QUJD", filename: "page-screenshot.png", mediaType: "image/png" },
    ],
  } };
  assert.deepEqual(calls.map((call) => JSON.parse(String(call.body))), [
    { jsonrpc: "2.0", id: "id", method: "SendStreamingMessage", params },
    { jsonrpc: "2.0", id: "id", method: "SendMessage", params },
    { jsonrpc: "2.0", id: "id", method: "GetTask", params: { id: "t" } },
    { jsonrpc: "2.0", id: "id", method: "GetTask", params: { id: "t" } },
    { jsonrpc: "2.0", id: "id", method: "CancelTask", params: { id: "other" } },
  ]);
  for (const call of calls) {
    assert.equal(call.redirect, "error");
    assert.equal(new Headers(call.headers).get("A2A-Version"), "1.0");
  }
});

test("A2A polls after a working stream and keeps the task ID only for continuations", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const state of ["auth-required", "input-required", "canceled", "failed", "completed"]) {
    const calls: RequestInit[] = [];
    const client = createA2aClient({
      fetchImpl: async (_, init) => {
        calls.push(init!);
        if (calls.length === 1) return sseResponse([JSON.stringify({
          result: {
            kind: "status-update", taskId: "t", contextId: "c",
            status: { state: "working", message: { parts: [{ text: "Started" }] } },
          },
        })]);
        return Response.json({ result: { kind: "task", id: "t", status: { state } } });
      },
    });
    const pending = client.sendTurn({ target: remote });
    await nextTurn();
    t.mock.timers.tick(250);
    const result = await pending;
    assert.deepEqual(calls.map((c) => JSON.parse(String(c.body)).method), ["message/stream", "tasks/get"]);
    assert.equal(new Headers(calls[0]?.headers).get("A2A-Version"), null);
    assert.deepEqual(JSON.parse(String(calls[1]?.body)).params, { id: "t" });
    const resumable = state.endsWith("-required");
    assert.equal(result.status, resumable ? "input-required" : state);
    assert.equal(result.taskId, resumable ? "t" : undefined);
    assert.equal(result.contextId, "c");
    assert.equal(result.text, "Started");
  }
});

test("aborting the polling delay stops a pending task without discarding partial output", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  let calls = 0;
  const client = createA2aClient({
    fetchImpl: async () => {
      calls++;
      return Response.json({ result: {
        kind: "task", id: "t", contextId: "c",
        status: { state: "working", message: { parts: [{ text: "Partial" }] } },
      } });
    },
  });
  const pending = client.sendTurn({ target: remote, signal: controller.signal });
  await nextTurn();
  controller.abort();
  const result = await pending;
  assert.equal(calls, 1);
  assert.equal(result.status, "canceled");
  assert.equal(result.taskId, undefined);
  assert.equal(result.contextId, "c");
  assert.equal(result.text, "Partial");
});

test("discovery uses the URL path for .json, preserves the query, and forbids redirects", async () => {
  const requests: Array<[string, RequestRedirect | undefined]> = [];
  for (const url of ["https://agent.example/sub?key=test.json", "https://agent.example/sub/card.json?key=x"]) {
    await discoverA2aAgentCard(url, {
      fetchImpl: async (candidate, init) => {
        requests.push([String(candidate), init?.redirect]);
        return Response.json({ name: "Agent", url: "/rpc" });
      },
    });
  }
  assert.deepEqual(requests, [
    ["https://agent.example/sub/.well-known/agent-card.json?key=test.json", "error"],
    ["https://agent.example/sub/card.json?key=x", "error"],
  ]);
});

test("credentialed discovery rejects cross-origin RPC addresses without trying another card or proxy", async () => {
  const url = "https://other.example/agent";
  for (const transportMode of ["auto", "proxy"] as const) {
    let calls = 0;
    await assert.rejects(discoverA2aAgentCard(remote.url, {
      transportMode,
      proxyUrl: "/proxy",
      auth: { kind: "header", headerName: "X-API-Key", value: "credential" },
      fetchImpl: async () => {
        calls++;
        return Response.json(transportMode === "proxy" ? { card: { name: "Agent", rpcUrl: url } } : { url });
      },
    }), /Enter https:\/\/other\.example\/agent as the agent URL/);
    assert.equal(calls, 1);
  }
});

test("discovery exposes the message address without credentials, including across loopback names", async () => {
  const enteredUrl = "http://localhost:41241";
  const { card } = await discoverA2aAgentCard(enteredUrl, {
    fetchImpl: async () => Response.json({ url: "http://127.0.0.1:41241/rpc" }),
  });
  assert.equal(card.rpcUrl, "http://127.0.0.1:41241/rpc");
  assert.equal(a2aRpcChangesOrigin(enteredUrl, card.rpcUrl), true);
  assert.equal(a2aRpcChangesOrigin("https://agent.example:443/card.json", remote.url), false);
});

test("A2A reads only an error prefix, cancels the rest and redacts HTTP, RPC, task and network errors", async () => {
  const secret = "token-$123";
  const message = `Denied ${secret} ${secret} ${"x".repeat(1500)}`;
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(message));
      controller.enqueue(new Uint8Array(1024));
      controller.close();
    },
    cancel() { canceled = true; },
  });
  const rpcError = { jsonrpc: "2.0", error: { code: -32000, message } };
  const responses = [
    async () => new Response(body, { status: 403 }),
    async () => Response.json(rpcError),
    async () => sseResponse([JSON.stringify(rpcError)]),
    async () => Response.json({ result: {
      kind: "task", id: "t", status: { state: "failed", message: { parts: [{ text: message }] } },
    } }),
    async () => { throw new Error(message); },
  ];
  const auth = { kind: "header", headerName: "X-API-Key", value: secret } as const;
  for (const fetchImpl of responses) {
    const events: AgentStreamEvent[] = [];
    const result = await createA2aClient({ fetchImpl }).sendTurn({
      target: { ...remote, auth },
      onEvent: (event) => events.push(event),
    });
    assert.equal(result.status, "failed");
    assert.ok(!JSON.stringify({ events, result }).includes(secret));
    const detail = result.error ?? result.text;
    assert.match(detail, /^Denied/);
    assert.ok(detail.length <= 300);
  }
  assert.equal(canceled, true);
  await assert.rejects(discoverA2aAgentCard(remote.url, {
    auth: { kind: "bearer", token: secret },
    fetchImpl: async () => { throw new Error(message); },
  }), (err: Error) => !err.message.includes(secret) && err.message.length <= 300);
});

test("A2A redacts configured credentials from replies, status, history, artifacts, chunks, and card metadata", async () => {
  const secret = "tok-super-secret-789";
  const auth = { kind: "bearer", token: secret } as const;
  const padding = "y".repeat(380);

  // 1. Successful message reply preserves full length (> 300) while redacting the secret.
  const msgResult = await createA2aClient({
    fetchImpl: async () => Response.json({
      result: { kind: "message", parts: [{ text: `OK ${secret} ${padding}` }] },
    }),
  }).sendTurn({ target: { ...remote, auth } });
  assert.equal(msgResult.status, "completed");
  assert.equal(msgResult.text.includes(secret), false);
  assert.ok(msgResult.text.includes("[redacted]"));
  assert.ok(msgResult.text.length > 350, "successful replies must not be truncated");

  // 2. Non-failed status updates, task history, and structured/file artifacts.
  const events: AgentStreamEvent[] = [];
  const taskResult = await createA2aClient({
    fetchImpl: async () => sseResponse([
      JSON.stringify({
        result: {
          kind: "status-update",
          taskId: "t1",
          status: { state: "working", message: { parts: [{ text: `working ${secret}` }] } },
        },
      }),
      JSON.stringify({
        result: {
          kind: "artifact-update",
          taskId: "t1",
          artifact: { artifactId: `a-${secret}`, name: `n-${secret}`, parts: [{ text: "prefix tok-super-" }] },
        },
      }),
      JSON.stringify({
        result: {
          kind: "artifact-update",
          taskId: "t1",
          append: true,
          artifact: { artifactId: `a-${secret}`, name: `n-${secret}`, parts: [{ text: "secret-789 suffix" }] },
        },
      }),
      JSON.stringify({
        result: {
          kind: "task",
          id: "t1",
          status: { state: "completed" },
          history: [{ role: "agent", parts: [{ text: `history ${secret}` }] }],
          artifacts: [{
            artifactId: "data-art",
            name: `file-${secret}`,
            parts: [
              { data: { [`key-${secret}`]: [`val-${secret}`], nested: { note: secret } } },
              { url: `https://agent.example/dl?t=${secret}`, filename: `out-${secret}.txt`, mediaType: "text/plain" },
            ],
          }],
        },
      }),
    ]),
  }).sendTurn({ target: { ...remote, auth }, onEvent: (ev) => events.push(ev) });
  assert.equal(taskResult.status, "completed");
  assert.equal(JSON.stringify({ taskResult, events }).includes(secret), false);
  assert.ok(taskResult.text.includes("history [redacted]"));
  const chunked = taskResult.artifacts.find((a) => a.id === "a-[redacted]");
  assert.equal(chunked?.text, "prefix [redacted] suffix");
  assert.equal(chunked?.name, "n-[redacted]");
  const lastChunkEvent = [...events].reverse().find(
    (ev) => ev.type === "artifact" && ev.artifact.id === "a-[redacted]",
  );
  assert.ok(lastChunkEvent && lastChunkEvent.type === "artifact");
  assert.equal(lastChunkEvent.append, undefined, "cross-chunk redaction replaces instead of appending");
  assert.equal(lastChunkEvent.artifact.text, "prefix [redacted] suffix");
  const dataArt = taskResult.artifacts.find((a) => a.id === "data-art");
  assert.equal(dataArt?.uri, "https://agent.example/dl?t=[redacted]");
  assert.deepEqual(dataArt?.data, { "key-[redacted]": ["val-[redacted]"], nested: { note: "[redacted]" } });

  // 3. Discovery redacts echoed credential in card metadata while keeping rpcUrl valid.
  const { card } = await discoverA2aAgentCard(remote.url, {
    auth,
    fetchImpl: async () => Response.json({
      name: `Agent ${secret}`,
      description: `Desc ${secret}`,
      version: `1.0-${secret}`,
      url: "/rpc",
      skills: [{ id: `s-${secret}`, name: `Skill ${secret}`, description: `Uses ${secret}` }],
    }),
  });
  assert.equal(JSON.stringify(card).includes(secret), false);
  assert.equal(card.rpcUrl, "https://agent.example/rpc");
  assert.equal(card.name, "Agent [redacted]");
  assert.equal(card.skills[0]?.id, "s-[redacted]");
});

test("SSE preserves multi-line data across every byte boundary and all line endings", async () => {
  for (const eol of ["\n", "\r\n", "\r"]) {
    const wire = [": note", "data: one", "data: two", "", "data: café", "", ""].join(eol);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of new TextEncoder().encode(wire)) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    const frames: string[] = [];
    await parseSseStream(stream, (frame) => frames.push(frame));
    assert.deepEqual(frames, ["one\ntwo", "café"]);
  }
});

test("empty, truncated and malformed A2A streams fail and keep valid partial output", async () => {
  const partial = JSON.stringify({ result: {
    kind: "status-update", taskId: "t", contextId: "c",
    status: { state: "working", message: { parts: [{ text: "Partial" }] } },
  } });
  const end = JSON.stringify({ result: { kind: "task", id: "t", status: { state: "completed" } } });
  for (const suffix of [
    "",
    "data: {",
    `data: ${end}\n`,
    `data: bad\n\ndata: ${end}\n\n`,
    "data: {}\n\n",
    'data: {"result":{"kind":"message","parts":[{}]}}\n\n',
  ]) {
    const wire = suffix && `data: ${partial}\n\n${suffix}`;
    const client = createA2aClient({
      fetchImpl: async () => new Response(wire, { headers: { "Content-Type": "text/event-stream" } }),
    });
    const result = await client.sendTurn({ target: remote, taskId: "t" });
    assert.equal(result.status, "failed");
    assert.equal(result.text, suffix ? "Partial" : "");
    assert.equal(result.taskId, undefined);
    assert.ok(result.error);
  }
});

test("HTTP ACP sends the summary once and fails empty, unfinished or malformed streams", async () => {
  const feedback = buildFeedbackPayload({ url: remote.url, summaryNote: "Make the text larger" });
  const partial = '{"type":"text","delta":"Partial"}\n';
  const done = '{"type":"done","status":"completed"}\n';
  for (const body of [null, "", partial, partial + "{\n" + done, partial + '{"type":"done"}', partial + "{}\n" + done]) {
    let prompt = "";
    const client = createHttpAcpClient({
      endpoint: "/acp",
      fetchImpl: async (_, init) => {
        prompt = JSON.parse(String(init?.body)).prompt;
        return new Response(body);
      },
    });
    const events: AgentStreamEvent[] = [];
    const result = await client.sendTurn({ target: local, feedback, onEvent: (ev) => events.push(ev) });
    assert.equal(prompt, feedback.markdown);
    assert.equal(result.status, "failed");
    assert.match(result.error ?? "", /interrupted/);
    assert.equal(result.text, body ? "Partial" : "");
    assert.deepEqual(events.filter((ev) => ev.type === "done").map((ev) => ev.status), ["failed"]);
  }
});

test("an instruction of several lines is sent once", () => {
  const feedback = buildFeedbackPayload({
    url: "http://localhost/",
    summaryNote: "First line\n- second line\nthird",
  });
  const prompt = agentTurnPrompt({ feedback, onEvent: () => {} } as unknown as AgentRunTurnRequest);
  assert.equal(prompt.match(/second line/g)?.length, 1);
});

test("a one-entry error collector keeps only the latest message", () => {
  const errors = createErrorCollector({ maxEntries: 1 });
  errors.push("first");
  errors.push("latest");
  assert.deepEqual(errors.list(), ["latest"]);
});

test("feedback without page context omits page metadata and nested URLs without changing the selections", () => {
  const url = "https://private.example/page";
  const input = {
    pageTitle: "Confidential title",
    viewport: { width: 1234, height: 567 },
    annotations: [{
      url, id: "a", number: 1, comment: "Fix contrast", createdAt: 1, updatedAt: 1,
      point: { clientX: 1, clientY: 1, pageX: 1, pageY: 1, xPct: 1, yPct: 1 },
    }],
    regions: [{
      url, id: "r", number: 1, createdAt: 1, components: [],
      rect: { x: 0, y: 0, width: 10, height: 10 },
    }],
  };
  const hidden = buildFeedbackPayload(input);
  assert.doesNotMatch(JSON.stringify(hidden), /private\.example|Confidential title|1234|"url"|viewport/i);
  assert.match(hidden.markdown, /Fix contrast/);
  assert.equal(hidden.structured.annotations[0]?.comment, "Fix contrast");
  assert.equal(hidden.structured.regions?.[0]?.id, "r");
  const visible = buildFeedbackPayload({ ...input, url });
  assert.equal(visible.structured.annotations[0]?.url, url);
  assert.equal(visible.structured.regions?.[0]?.url, url);
  assert.equal(visible.structured.pageTitle, input.pageTitle);
  assert.deepEqual(visible.structured.viewport, input.viewport);
});
