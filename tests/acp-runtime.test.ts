import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  AcpRuntimePool,
  JsonLineDecoder,
  applyAcpTurnUpdate,
  choosePermissionOption,
  createAcpTurn,
  extractStructuredJson,
  finishAcpTurn,
  formatAcpJsonRpcError,
  isAcpModelId,
  mergeAcpTurnUsage,
  parseAcpModelId,
  redactAcpDiagnostic,
  resolveAcpAdapterSpec,
} from "../lib/acp-runtime";
import { AgentRuntime } from "../lib/agents";
import {
  availableTeamProfiles,
  lowSettings,
} from "../lib/agent-settings";

test("ACP JSONL decoder handles fragmented UTF-8 lines and rejects malformed or oversized payloads", () => {
  const received: any[] = [];
  const decoder = new JsonLineDecoder((msg) => received.push(msg), 128);
  const bytes = Buffer.from('{"text":"héllo 🌍"}\n\n{"id":2}\n', "utf8");
  for (const byte of bytes) decoder.push(Buffer.from([byte]));
  decoder.end();
  assert.deepEqual(received, [{ text: "héllo 🌍" }, { id: 2 }]);

  assert.throws(() => new JsonLineDecoder(() => {}).push("not-json\n"));
  assert.throws(
    () => new JsonLineDecoder(() => {}, 16).push("x".repeat(20) + "\n"),
    /limit/,
  );
});

test("ACP turn state merges message, thought, and partial tool updates and marks cancelled tools", () => {
  const turn = createAcpTurn("prompt", 100);
  applyAcpTurnUpdate(
    turn,
    {
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "Checking bounds..." },
    },
    110,
  );
  applyAcpTurnUpdate(
    turn,
    {
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      name: "read_evidence",
      status: "in_progress",
      rawInput: { seq: 4 },
    },
    120,
  );
  applyAcpTurnUpdate(
    turn,
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "t1",
      status: "completed",
      rawOutput: { ok: true },
    },
    130,
  );
  applyAcpTurnUpdate(
    turn,
    {
      sessionUpdate: "tool_call",
      toolCallId: "t2",
      name: "read_java_reference",
      status: "pending",
    },
    135,
  );
  applyAcpTurnUpdate(
    turn,
    {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: '{"answer":"ok"}' },
    },
    140,
  );
  assert.deepEqual(turn.tools.t1.rawInput, { seq: 4 });
  assert.equal(turn.tools.t1.endedAt, 130);

  finishAcpTurn(turn, "cancelled", undefined, 150);
  assert.equal(turn.status, "cancelled");
  assert.equal(turn.tools.t2.status, "cancelled");
  assert.equal(turn.tools.t2.endedAt, 150);
});

test("extractStructuredJson parses raw JSON, fenced json blocks, and framed JSON objects", () => {
  assert.deepEqual(extractStructuredJson('{"ok":true}'), { ok: true });
  assert.deepEqual(extractStructuredJson('```json\n{"a":1,"b":"x"}\n```'), {
    a: 1,
    b: "x",
  });
  assert.deepEqual(
    extractStructuredJson('Here is the JSON:\n{"msg":"brace { inside } string"}\n'),
    { msg: "brace { inside } string" },
  );
  assert.throws(() => extractStructuredJson("no braces here"));
});

test("choosePermissionOption allows only registered Cue2Code MCP tools or scoped web search and rejects host tools", () => {
  const allowed = new Set(["read_evidence", "read_java_reference"]);
  const options = [
    { optionId: "allow-1", kind: "allow_once" },
    { optionId: "reject-1", kind: "reject_once" },
  ];

  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "mcp__cue2code__read_evidence" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  // Legacy duoleetcode MCP prefix also remains accepted.
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "mcp__duoleetcode__read_evidence" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          title: "cue2code - read_evidence (MCP)",
          _meta: { claudeCode: { toolName: "mcp__cue2code__read_evidence" } },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "mcp_cue2code_read_evidence" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { title: "Run mcp_cue2code_read_evidence" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "mcp_cue2code_unlisted" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "Bash" }, options },
      allowed,
      true,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "WebSearch", kind: "search" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "WebSearch", kind: "search" }, options },
      allowed,
      true,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  // agy-acp lazy MCP wrapper (`call_mcp_tool`) with ServerName/ToolName in rawInput or args
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool read_evidence",
          rawInput: {
            ServerName: "cue2code",
            ToolName: "read_evidence",
            Arguments: { kind: "summary" },
          },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool read_evidence",
          args: {
            ServerName: "duoleetcode",
            ToolName: "read_evidence",
            Arguments: {},
          },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool read_evidence",
          rawInput: {
            ServerName: "doctrack_obsidian",
            ToolName: "read_evidence",
          },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool unlisted",
          rawInput: {
            ServerName: "cue2code",
            ToolName: "unlisted",
          },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  // codex-acp dot-separated title and structured rawInput
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          title: "mcp.cue2code.read_evidence",
          rawInput: { server: "cue2code", tool: "read_evidence", arguments: {} },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          title: "mcp.other.read_evidence",
          rawInput: { server: "other", tool: "read_evidence", arguments: {} },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { title: "mcp.cue2code.unlisted" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  // Non-MCP host tools cannot spoof structured server/tool fields to bypass rejection
  assert.deepEqual(
    choosePermissionOption(
      {
        toolCall: {
          name: "Bash",
          rawInput: { server: "cue2code", tool: "read_evidence" },
        },
        options,
      },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
  // claude-acp built-in MCP helpers allowed only when dynamic tools are configured
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "ToolSearch" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "WaitForMcpServers" }, options },
      allowed,
      false,
    ),
    { outcome: "selected", optionId: "allow-1" },
  );
  assert.deepEqual(
    choosePermissionOption(
      { toolCall: { name: "ToolSearch" }, options },
      new Set(),
      false,
    ),
    { outcome: "selected", optionId: "reject-1" },
  );
});

test("parseAcpModelId distinguishes ACP provider models from native Codex models", () => {
  assert.equal(isAcpModelId("gpt-6.1-sol"), false);
  assert.deepEqual(parseAcpModelId("claude-acp/sonnet"), {
    provider: "claude-acp",
    rawModel: "sonnet",
  });
  assert.deepEqual(parseAcpModelId("codex-acp/gpt-6.1-sol"), {
    provider: "codex-acp",
    rawModel: "gpt-6.1-sol",
  });
  assert.deepEqual(parseAcpModelId("agy-acp/gemini-4-neon"), {
    provider: "agy-acp",
    rawModel: "gemini-4-neon",
  });
  assert.equal(isAcpModelId("agy-acp/gemini-4-neon"), true);

  const profiles = availableTeamProfiles([
    { model: "gpt-6-astra", name: "Astra", efforts: ["low", "high"] },
    { model: "gpt-6.2-astra", name: "Astra 6.2", efforts: ["low", "high"] },
    { model: "gpt-6.1-sol", name: "Sol", efforts: ["low", "medium"] },
    { model: "gpt-6.2-sol", name: "Sol 6.2", efforts: ["low", "medium"] },
    { model: "claude-acp/opus", name: "Claude · Opus 5.5", efforts: ["low", "high"] },
    { model: "claude-acp/sonnet", name: "Claude · Sonnet 5.5", efforts: ["low", "high"] },
  ]);
  assert.deepEqual(
    profiles.map((p) => p.id),
    ["openai-low", "claude-low"],
  );

  const geminiProfiles = availableTeamProfiles([
    { model: "agy-acp/gemini-4-neon", name: "Antigravity · Gemini 4 Neon", efforts: ["low", "high"] },
    { model: "agy-acp/gemini-4-hydrogen", name: "Antigravity · Gemini 4 Hydrogen", efforts: ["low", "high"] },
  ]);
  assert.deepEqual(
    geminiProfiles.map((p) => p.id),
    ["gemini-low"],
  );
  assert.equal(geminiProfiles[0]!.recommended, true);
  assert.equal(geminiProfiles[0]!.features.reflection.model, "agy-acp/gemini-4-hydrogen");
  assert.equal(geminiProfiles[0]!.features.auditor.model, "agy-acp/gemini-4-hydrogen");
  assert.equal(geminiProfiles[0]!.features.reference.model, "agy-acp/gemini-4-hydrogen");
  assert.equal(geminiProfiles[0]!.features.planning.model, "agy-acp/gemini-4-hydrogen");
  const openaiTeam = profiles.find((p) => p.id === "openai-low")!;
  assert.equal(openaiTeam.features.reflection.model, "gpt-6.2-astra");
  assert.equal(openaiTeam.features.evaluation.model, "gpt-6.2-astra");
  assert.equal(openaiTeam.features.coaching.model, "gpt-6.2-astra");
  assert.equal(openaiTeam.features.reference.model, "gpt-6.2-astra");
  assert.equal(openaiTeam.features.planning.model, "gpt-6.2-sol");

  const fallbackProfiles = availableTeamProfiles([
    { model: "gpt-6-astra", name: "Astra", efforts: ["low", "high"] },
    { model: "gpt-6.1-sol", name: "Sol", efforts: ["low", "medium"] },
  ]);
  const fallbackOpenai = fallbackProfiles.find((p) => p.id === "openai-low")!;
  assert.equal(fallbackOpenai.features.reflection.model, "gpt-6-astra");
  assert.equal(fallbackOpenai.features.evaluation.model, "gpt-6-astra");
  assert.equal(fallbackOpenai.features.coaching.model, "gpt-6-astra");
  assert.equal(fallbackOpenai.features.reference.model, "gpt-6.1-sol");
  assert.equal(fallbackOpenai.features.planning.model, "gpt-6.1-sol");

  const claudeTeam = profiles.find((p) => p.id === "claude-low")!;
  assert.equal(claudeTeam.features.reflection.model, "claude-acp/sonnet");
  assert.equal(claudeTeam.features.coaching.model, "claude-acp/sonnet");
  assert.equal(claudeTeam.features.evaluation.model, "claude-acp/sonnet");
  assert.equal(claudeTeam.features.auditor.model, "claude-acp/sonnet");
  assert.equal(claudeTeam.features.reference.model, "claude-acp/sonnet");
  assert.equal(claudeTeam.features.planning.model, "claude-acp/sonnet");
});

test("AcpRuntimePool + AgentRuntime execute end-to-end ACP turns with MCP Unix-socket tools, JSON fence repair, and permission guard", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "c2c-acp-e2e-"));
  const fixtureScript = path.join(tempDir, "fixture-acp-agent.mjs");
  writeFileSync(
    fixtureScript,
    `
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";

let sessionParams = null;
let turnCount = 0;
let pendingBashId = null;
let activePromptId = null;
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          sessionCapabilities: { systemPrompt: { mode: { override: {} } }, close: {} },
        },
        agentInfo: { name: "fixture-acp", version: "0.1.0" },
      },
    });
    return;
  }
  if (msg.method === "session/new") {
    sessionParams = msg.params;
    send({
      id: msg.id,
      result: {
        sessionId: "acp-session-1",
        configOptions: [
          { id: "model", category: "model", options: [{ value: "claude-test", name: "Claude Test" }] },
          { id: "thought_level", category: "thought_level", options: [{ value: "low", name: "Low" }] },
        ],
      },
    });
    return;
  }
  if (msg.method === "session/set_config_option" || msg.method === "session/close") {
    send({ id: msg.id, result: {} });
    return;
  }
  if (msg.method === "session/prompt") {
    activePromptId = msg.id;
    turnCount++;
    // First attempt to request Bash permission — must be rejected by Cue2Code!
    pendingBashId = "perm-bash-" + turnCount;
    send({
      id: pendingBashId,
      method: "session/request_permission",
      params: {
        sessionId: "acp-session-1",
        toolCall: { name: "Bash" },
        options: [
          { optionId: "allow", kind: "allow_once" },
          { optionId: "deny", kind: "reject_once" },
        ],
      },
    });
    return;
  }
  if (msg.id === pendingBashId && msg.result) {
    const bashDenied = msg.result.outcome?.optionId === "deny";
    const claudeOpts = sessionParams?._meta?.claudeCode?.options ?? {};
    const allowedTools = claudeOpts.allowedTools ?? [];
    const claudeToolsOk =
      allowedTools.includes("mcp__cue2code__custom_lookup") &&
      claudeOpts.strictMcpConfig === true &&
      claudeOpts.persistSession === false;
    const mcp = sessionParams.mcpServers?.[0];
    if (!mcp) {
      send({
        method: "session/update",
        params: {
          sessionId: "acp-session-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: JSON.stringify({ bashDenied, claudeToolsOk, toolResult: null }) },
          },
        },
      });
      send({ id: activePromptId, result: { stopReason: "end_turn", usage: { inputTokens: 40, outputTokens: 15 } } });
      return;
    }
    const child = spawn(mcp.command, mcp.args, { stdio: ["pipe", "pipe", "ignore"] });
    const rl = createInterface({ input: child.stdout });
    rl.on("line", (replyLine) => {
      const reply = JSON.parse(replyLine);
      if (reply.id === 10) {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "custom_lookup", arguments: { key: "alpha" } } }) + "\\n");
      } else if (reply.id === 11) {
        const parsedTool = JSON.parse(reply.result.content[0].text);
        const wrapped = "\`\`\`json\\n" + JSON.stringify({ bashDenied, claudeToolsOk, toolResult: parsedTool }) + "\\n\`\`\`";
        send({
          method: "session/update",
          params: {
            sessionId: "acp-session-1",
            update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Verified via MCP." } },
          },
        });
        send({
          method: "session/update",
          params: {
            sessionId: "acp-session-1",
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: wrapped } },
          },
        });
        send({ id: activePromptId, result: { stopReason: "end_turn", usage: { inputTokens: 50, outputTokens: 20 } } });
        child.stdin.end();
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/list", params: {} }) + "\\n");
  }
});
`,
  );

  const pool = new AcpRuntimePool(path.join(tempDir, "workspace"), (id) =>
    id === "claude-acp"
      ? {
          id: "claude-acp",
          label: "Fixture Claude ACP",
          shortPrefix: "Fixture",
          command: process.execPath,
          args: [fixtureScript],
        }
      : null,
  );
  (pool as any).checkClaudeCliAuth = () => ({ signedIn: true, plan: "test-max" });

  const runtime = new AgentRuntime(() => ({
    ...lowSettings("claude-acp/claude-test"),
    preset: "custom",
  }));
  runtime.acp = pool;
  runtime.includeAcpModels = true;
  runtime.connect = async () => {
    throw new Error("Codex unavailable in ACP-only test");
  };

  try {
    const models = await runtime.models();
    assert.equal(models.length, 1);
    assert.equal(models[0].model, "claude-acp/claude-test");

    // Regression: even if host OLLAMA_API_KEY is present, NODE_TEST_CONTEXT keeps
    // includeOpenAiCompatModels off unless explicitly enabled or requested.
    const prevOllamaKey = process.env.OLLAMA_API_KEY;
    process.env.OLLAMA_API_KEY = "test-isolated-ollama-key";
    try {
      const isolatedModels = await runtime.models();
      assert.equal(isolatedModels.length, 1);
    } finally {
      if (prevOllamaKey === undefined) delete process.env.OLLAMA_API_KEY;
      else process.env.OLLAMA_API_KEY = prevOllamaKey;
    }

    const out = await runtime.run(
      "reflection coach",
      "Return the lookup output.",
      { test: true },
      {
        type: "object",
        properties: {
          bashDenied: { type: "boolean" },
          claudeToolsOk: { type: "boolean" },
          toolResult: {},
        },
      },
      undefined,
      undefined,
      {
        skipEvidenceAudit: true,
        tools: {
          definitions: [
            {
              type: "function",
              name: "custom_lookup",
              description: "Lookup a test key",
              inputSchema: {
                type: "object",
                properties: { key: { type: "string" } },
                required: ["key"],
                additionalProperties: false,
              },
            },
          ],
          handle: async (_name, input: any) => ({
            echoedKey: input.key,
            count: 42,
          }),
        },
      },
    );

    assert.equal(out.model, "claude-acp/claude-test");
    assert.equal(out.value.bashDenied, true);
    assert.equal(out.value.claudeToolsOk, true);
    assert.deepEqual(out.value.toolResult, { echoedKey: "alpha", count: 42 });
  } finally {
    runtime.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("ACP stderr redaction, JSON-RPC error.data preservation, and 1x session/new retry", async () => {
  const redacted = redactAcpDiagnostic(
    "Authorization: Bearer abcdef.12345 sk-secretkey999 api_key=my_secret_val",
  );
  assert.doesNotMatch(redacted, /abcdef\.12345|sk-secretkey999|my_secret_val/);
  const err = formatAcpJsonRpcError(
    { code: -32603, message: "Internal error", data: { token: "sk-1234567890", detail: "spawn hiccup" } },
    "stderr Bearer supersecret999 tail",
  );
  assert.equal(err.code, -32603);
  assert.match(err.message, /\[code -32603\]/);
  assert.match(err.message, /spawn hiccup/);
  assert.doesNotMatch(err.message, /sk-1234567890|supersecret999/);

  const tempDir = mkdtempSync(path.join(tmpdir(), "acp-retry-test-"));
  const fixtureScript = path.join(tempDir, "fake-claude-retry.mjs");
  writeFileSync(
    fixtureScript,
    `
let buffer = "";
let newCount = 0;
function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }
process.stderr.write("boot Bearer hidden_tok_123 ready\\n");
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  while (true) {
    const idx = buffer.indexOf("\\n");
    if (idx < 0) break;
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: true } } },
      });
    } else if (msg.method === "session/new") {
      newCount++;
      // Call 1 = inspectProvider catalog check, Call 2 = startSession first attempt (-32603), Call 3 = retry succeeds!
      if (newCount === 2) {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32603, message: "Internal error", data: { retryable: true } },
        });
      } else {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessionId: "acp-retried-1",
            configOptions: [
              { id: "model", category: "model", options: [{ value: "claude-test", name: "Claude Test" }] },
              { id: "thought_level", category: "thought_level", options: [{ value: "low", name: "Low" }] },
            ],
          },
        });
      }
    } else if (msg.method === "session/set_config_option") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/prompt") {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "acp-retried-1",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify({ ok: true, technicalClaims: [] }) } },
        },
      });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    }
  }
});
`,
  );

  const pool = new AcpRuntimePool(path.join(tempDir, "ws"), (id) =>
    id === "claude-acp"
      ? {
          id: "claude-acp",
          label: "Fixture Retry ACP",
          shortPrefix: "Fixture",
          command: process.execPath,
          args: [fixtureScript],
        }
      : null,
  );
  (pool as any).checkClaudeCliAuth = () => ({ signedIn: true, plan: "max" });
  const runtime = new AgentRuntime(() => ({
    ...lowSettings("claude-acp/claude-test"),
    preset: "custom",
  }));
  runtime.acp = pool;
  runtime.includeAcpModels = true;
  runtime.connect = async () => {
    throw new Error("no codex");
  };

  try {
    const out = await runtime.run(
      "reflection coach",
      "Return ok.",
      { test: true },
      { type: "object", properties: { ok: { type: "boolean" } } },
      undefined,
      undefined,
      { skipEvidenceAudit: true },
    );
    assert.deepEqual(out.value, { ok: true, technicalClaims: [] });
  } finally {
    runtime.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("AcpRuntimePool agy-acp creates cue2code-sandbox agent, negotiates MCP 2025-11-25, sends systemPrompt.append, and rejects searchDomains", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "c2c-agy-acp-e2e-"));
  const workspaceDir = path.join(tempDir, "ws");
  const fixtureScript = path.join(tempDir, "fixture-agy-acp.mjs");
  writeFileSync(
    fixtureScript,
    `
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";

let sessionParams = null;
let activePromptId = null;
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {
          sessionCapabilities: { close: {} },
          _meta: { antigravity: { tier: true, systemPrompt: { append: true } } },
        },
        agentInfo: { name: "Antigravity ACP Server", version: "1.5.25" },
      },
    });
    return;
  }
  if (msg.method === "session/new") {
    sessionParams = msg.params;
    send({
      id: msg.id,
      result: {
        sessionId: "agy-session-1",
        configOptions: [
          { id: "model", category: "model", options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }] },
          { id: "thought_level", category: "thought_level", options: [{ value: "low", name: "Low" }] },
        ],
        _meta: { antigravity: { tier: { name: "Google AI Ultra" } } },
      },
    });
    return;
  }
  if (msg.method === "session/set_config_option" || msg.method === "session/close") {
    send({ id: msg.id, result: {} });
    return;
  }
  if (msg.method === "session/prompt") {
    activePromptId = msg.id;
    const mcp = sessionParams?.mcpServers?.[0];
    if (!mcp) {
      send({
        method: "session/update",
        params: {
          sessionId: "agy-session-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: JSON.stringify({ hasMcp: false }) },
          },
        },
      });
      send({ id: activePromptId, result: { stopReason: "end_turn" } });
      return;
    }
    const child = spawn(mcp.command, mcp.args, { stdio: ["pipe", "pipe", "ignore"] });
    const rl = createInterface({ input: child.stdout });
    let negotiatedProto = "";
    rl.on("line", (replyLine) => {
      const reply = JSON.parse(replyLine);
      if (reply.id === 1) {
        negotiatedProto = reply.result?.protocolVersion ?? "";
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "custom_lookup", arguments: { key: "agy" } } }) + "\\n");
      } else if (reply.id === 2) {
        const parsedTool = JSON.parse(reply.result.content[0].text);
        const appendText = String(sessionParams?._meta?.antigravity?.systemPrompt?.append ?? "");
        const out = {
          hasAppend: appendText.includes("CRITICAL OUTPUT CONTRACT"),
          negotiatedProto,
          toolResult: parsedTool,
        };
        send({
          method: "session/update",
          params: {
            sessionId: "agy-session-1",
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify(out) } },
          },
        });
        send({ id: activePromptId, result: { stopReason: "end_turn" } });
        child.stdin.end();
      }
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } }) + "\\n");
  }
});
`,
  );

  const pool = new AcpRuntimePool(workspaceDir, (id) =>
    id === "agy-acp"
      ? {
          id: "agy-acp",
          label: "Fixture Antigravity ACP",
          shortPrefix: "Antigravity",
          command: process.execPath,
          args: [fixtureScript],
        }
      : null,
  );

  try {
    const statuses = await pool.statuses(["agy-acp"]);
    assert.equal(statuses.length, 1);
    assert.equal(statuses[0]!.signedIn, true);
    assert.equal(statuses[0]!.plan, "Google AI Ultra");

    const sandboxAgentFile = path.join(workspaceDir, ".agents", "agents", "cue2code-sandbox.md");
    assert.equal(existsSync(sandboxAgentFile), true);
    const agentContent = readFileSync(sandboxAgentFile, "utf8");
    assert.match(agentContent, /commandExecutionPolicy:\s*off/);
    assert.match(agentContent, /tools:\s*\[\]/);

    await assert.rejects(
      () =>
        pool.openSession({
          modelId: "agy-acp/gemini-4-hydrogen",
          effort: "low",
          baseInstructions: "Search",
          outputSchema: { type: "object" },
          dynamicTools: [],
          handleTool: async () => ({ ok: true, data: {} }),
          searchDomains: ["docs.oracle.com"],
        }),
      /strict sandbox mode/i,
    );

    const runtime = new AgentRuntime(() => ({
      ...lowSettings("agy-acp/gemini-4-hydrogen"),
      preset: "custom",
    }));
    runtime.acp = pool;
    runtime.includeAcpModels = true;
    runtime.connect = async () => {
      throw new Error("no codex");
    };
    try {
      const out = await runtime.run(
        "reflection coach",
        "Lookup key.",
        { test: true },
        {
          type: "object",
          properties: {
            hasAppend: { type: "boolean" },
            negotiatedProto: { type: "string" },
            toolResult: {},
          },
        },
        undefined,
        undefined,
        {
          skipEvidenceAudit: true,
          tools: {
            definitions: [
              {
                type: "function",
                name: "custom_lookup",
                description: "Lookup a test key",
                inputSchema: {
                  type: "object",
                  properties: { key: { type: "string" } },
                  required: ["key"],
                  additionalProperties: false,
                },
              },
            ],
            handle: async (_name, input: any) => ({
              echoedKey: input.key,
              count: 99,
            }),
          },
        },
      );
      assert.equal(out.model, "agy-acp/gemini-4-hydrogen");
      assert.equal(out.value.hasAppend, true);
      assert.equal(out.value.negotiatedProto, "2025-11-25");
      assert.deepEqual(out.value.toolResult, { echoedKey: "agy", count: 99 });
    } finally {
      runtime.close();
    }
  } finally {
    pool.broker.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("resolveAcpAdapterSpec isolates claude-acp MCP servers and mergeAcpTurnUsage accumulates turns without context-frame clobbering", () => {
  const claudeSpec = resolveAcpAdapterSpec("claude-acp");
  if (claudeSpec) {
    assert.equal(claudeSpec.env?.ENABLE_CLAUDEAI_MCP_SERVERS, "false");
    assert.equal(claudeSpec.env?.ENABLE_TOOL_SEARCH, "false");
  }

  assert.equal(
    mergeAcpTurnUsage(undefined, { sessionUpdate: "usage_update", used: 4069, size: 1048576 }),
    undefined,
  );
  const turn1 = mergeAcpTurnUsage(undefined, {
    inputTokens: 1000,
    outputTokens: 50,
    cachedReadTokens: 200,
    thoughtTokens: 15,
    totalTokens: 1050,
  });
  const turn2 = mergeAcpTurnUsage(turn1, {
    inputTokens: 1200,
    outputTokens: 30,
    cachedReadTokens: 800,
    thoughtTokens: 10,
    totalTokens: 1230,
  });
  assert.deepEqual(turn2, {
    inputTokens: 2200,
    outputTokens: 80,
    cachedReadTokens: 1000,
    thoughtTokens: 25,
    totalTokens: 2280,
  });
});
