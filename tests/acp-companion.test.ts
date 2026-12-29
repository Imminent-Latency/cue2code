import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  ExtensionAcpClient,
  probeExtensionAcpCapability,
  type ChromeExternalPort,
} from "../lib/extension-acp-client";
import {
  JsonLineDecoder,
  NativeDecoder,
  encodeNative,
  isJsonRpc,
} from "../tools/acp-companion-framing.mjs";
import { chooseHostPermissionOption } from "../tools/cue2code-acp-host.mjs";
import {
  probeLocalAcpBridge,
  testLocalAcpCompanion,
} from "../lib/local-acp-bridge";
import {
  CHROME_WEB_STORE_EXTENSION_ID,
  HOST_NAME,
  detectProviders,
  installCompanion,
  readExtensionId,
  uninstallCompanion,
} from "../tools/setup-acp-companion.mjs";

test("acp-companion-framing handles fragmented native frames, limits, and JSON-RPC validation", () => {
  const received: any[] = [];
  const native = new NativeDecoder((msg: any) => received.push(msg), 256);
  const frame1 = encodeNative({ hello: "cue2code 🌍" });
  const frame2 = encodeNative({ seq: 2 });
  const combined = Buffer.concat([frame1, frame2]);
  for (const b of combined) native.push(Buffer.from([b]));
  native.end();
  assert.deepEqual(received, [{ hello: "cue2code 🌍" }, { seq: 2 }]);

  assert.throws(() => encodeNative({ big: "x".repeat(300) }, 128));
  const oversizedHeader = Buffer.alloc(4);
  oversizedHeader.writeUInt32LE(512, 0);
  assert.throws(() => new NativeDecoder(() => {}, 256).push(oversizedHeader));

  const lines: any[] = [];
  const lineDec = new JsonLineDecoder((m: any) => lines.push(m), 128);
  lineDec.push('{"jsonrpc":"2.0","id":1,"result":{}}\n\n');
  lineDec.end();
  assert.equal(lines.length, 1);
  assert.equal(isJsonRpc(lines[0]), true);
  assert.equal(isJsonRpc({ foo: "bar" }), false);
});

test("chooseHostPermissionOption approves registered Cue2Code MCP tools only and rejects host tools", () => {
  const allowed = new Set(["read_editor_state", "replay_seq"]);
  const options = [
    { optionId: "allow", kind: "allow_once" },
    { optionId: "deny", kind: "reject_once" },
  ];

  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: { title: "Run mcp_cue2code_read_editor_state" },
        options,
      },
      allowed,
    ),
    {
      decision: "allowed",
      tool: "read_editor_state",
      outcome: { outcome: "selected", optionId: "allow" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      { toolCall: { name: "mcp__cue2code__replay_seq" }, options },
      allowed,
    ),
    {
      decision: "allowed",
      tool: "replay_seq",
      outcome: { outcome: "selected", optionId: "allow" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      { toolCall: { name: "Bash" }, options },
      allowed,
    ),
    {
      decision: "denied",
      tool: "Bash",
      outcome: { outcome: "selected", optionId: "deny" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      { toolCall: { name: "mcp_cue2code_unlisted" }, options },
      allowed,
    ),
    {
      decision: "denied",
      tool: "mcp_cue2code_unlisted",
      outcome: { outcome: "selected", optionId: "deny" },
    },
  );
  // agy-acp lazy MCP wrapper (`call_mcp_tool`)
  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool replay_seq",
          rawInput: { ServerName: "cue2code", ToolName: "replay_seq", Arguments: {} },
        },
        options,
      },
      allowed,
    ),
    {
      decision: "allowed",
      tool: "replay_seq",
      outcome: { outcome: "selected", optionId: "allow" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool replay_seq",
          args: { ServerName: "cue2code", ToolName: "replay_seq", Arguments: {} },
        },
        options,
      },
      allowed,
    ),
    {
      decision: "allowed",
      tool: "replay_seq",
      outcome: { outcome: "selected", optionId: "allow" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool replay_seq",
          rawInput: { ServerName: "doctrack_obsidian", ToolName: "replay_seq" },
        },
        options,
      },
      allowed,
    ),
    {
      decision: "denied",
      tool: "call_mcp_tool",
      outcome: { outcome: "selected", optionId: "deny" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: {
          name: "call_mcp_tool",
          title: "MCP Tool unlisted",
          rawInput: { ServerName: "cue2code", ToolName: "unlisted" },
        },
        options,
      },
      allowed,
    ),
    {
      decision: "denied",
      tool: "call_mcp_tool",
      outcome: { outcome: "selected", optionId: "deny" },
    },
  );
  // codex-acp dot-separated title + structured rawInput
  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: {
          title: "mcp.cue2code.replay_seq",
          rawInput: { server: "cue2code", tool: "replay_seq", arguments: {} },
        },
        options,
      },
      allowed,
    ),
    {
      decision: "allowed",
      tool: "replay_seq",
      outcome: { outcome: "selected", optionId: "allow" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: {
          title: "mcp.other.replay_seq",
          rawInput: { server: "other", tool: "replay_seq", arguments: {} },
        },
        options,
      },
      allowed,
    ),
    {
      decision: "denied",
      tool: "mcp.other.replay_seq",
      outcome: { outcome: "selected", optionId: "deny" },
    },
  );
  // claude-acp MCP helpers + spoofed non-MCP Bash call
  assert.deepEqual(
    chooseHostPermissionOption(
      { toolCall: { name: "ToolSearch" }, options },
      allowed,
    ),
    {
      decision: "allowed",
      tool: "ToolSearch",
      outcome: { outcome: "selected", optionId: "allow" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      { toolCall: { name: "ToolSearch" }, options },
      new Set(),
    ),
    {
      decision: "denied",
      tool: "ToolSearch",
      outcome: { outcome: "selected", optionId: "deny" },
    },
  );
  assert.deepEqual(
    chooseHostPermissionOption(
      {
        toolCall: {
          name: "Bash",
          rawInput: { server: "cue2code", tool: "replay_seq" },
        },
        options,
      },
      allowed,
    ),
    {
      decision: "denied",
      tool: "Bash",
      outcome: { outcome: "selected", optionId: "deny" },
    },
  );
});

function spawnNativeHostHarness(configPath: string, originArg: string) {
  const hostScript = path.resolve(
    process.cwd(),
    "tools/cue2code-acp-host.mjs",
  );
  const child = spawn(process.execPath, [hostScript, configPath, originArg], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const inbox: any[] = [];
  const waiters: Array<(msg: any) => void> = [];
  const decoder = new NativeDecoder((msg: any) => {
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else inbox.push(msg);
  });
  child.stdout.on("data", (bytes) => decoder.push(bytes));
  const nextMessage = (timeoutMs = 10_000): Promise<any> => {
    if (inbox.length) return Promise.resolve(inbox.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(onMsg);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error("Timed out waiting for native host message"));
      }, timeoutMs);
      const onMsg = (msg: any) => {
        clearTimeout(timer);
        resolve(msg);
      };
      waiters.push(onMsg);
    });
  };
  const send = (msg: any) => child.stdin.write(encodeNative(msg));
  return { child, nextMessage, send };
}

test("cue2code-acp-host enforces origin, agy-acp sandbox, MCP Unix socket roundtrip, BYOK claude-acp, and clean shutdown", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "cue2code-host-e2e-"));
  const workspaceDir = path.join(tempDir, "workspace");
  const pidFile = path.join(tempDir, "agent.pid");
  const fixtureAgent = path.join(tempDir, "fixture-acp-agent.mjs");

  writeFileSync(
    fixtureAgent,
    `
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
let sessionParams = null;
let promptId = null;
let pendingBashId = null;
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");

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
          _meta: { antigravity: { systemPrompt: { append: true } } },
        },
        agentInfo: { name: "fixture-agent", version: "1.0.0" },
      },
    });
  } else if (msg.method === "session/new") {
    sessionParams = msg.params;
    send({
      id: msg.id,
      result: {
        sessionId: "sess-host-1",
        configOptions: [
          { id: "model", category: "model", options: [{ value: "gemini-4-hydrogen", name: "Hydrogen" }] },
          { id: "thought_level", category: "thought_level", options: [{ value: "low", name: "Low" }] },
        ],
      },
    });
  } else if (msg.method === "session/set_config_option" || msg.method === "session/close") {
    send({ id: msg.id, result: {} });
  } else if (msg.method === "session/prompt") {
    promptId = msg.id;
    pendingBashId = "perm-bash-1";
    send({
      id: pendingBashId,
      method: "session/request_permission",
      params: {
        sessionId: "sess-host-1",
        toolCall: { name: "Bash" },
        options: [
          { optionId: "allow", kind: "allow_once" },
          { optionId: "deny", kind: "reject_once" },
        ],
      },
    });
  } else if (msg.id === pendingBashId && msg.result) {
    const bashDenied = msg.result.outcome?.optionId === "deny";
    const mcp = sessionParams?.mcpServers?.[0];
    const mcpChild = spawn(mcp.command, mcp.args, { stdio: ["pipe", "pipe", "ignore"] });
    const rl = createInterface({ input: mcpChild.stdout });
    rl.on("line", (replyLine) => {
      const reply = JSON.parse(replyLine);
      if (reply.id === 1) {
        mcpChild.stdin.write(JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "read_editor_state", arguments: { cursorLine: 12 } },
        }) + "\\n");
      } else if (reply.id === 2) {
        const payload = JSON.parse(reply.result.content[0].text);
          send({
          method: "session/update",
          params: {
            sessionId: "sess-host-1",
            update: {
              sessionUpdate: "agent_message_chunk",
              content: {
                type: "text",
                text: JSON.stringify({
                  bashDenied,
                  appendPresent: Boolean(sessionParams?._meta?.antigravity?.systemPrompt?.append),
                  apiKeyEnvPresent: Boolean(process.env.ANTHROPIC_API_KEY),
                  oauthStripped: !process.env.CLAUDE_CODE_OAUTH_TOKEN,
                  strictMcpConfig: sessionParams?._meta?.claudeCode?.options?.strictMcpConfig,
                  persistSession: sessionParams?._meta?.claudeCode?.options?.persistSession,
                  editor: payload,
                }),
              },
            },
          },
        });
        send({ id: promptId, result: { stopReason: "end_turn" } });
        mcpChild.stdin.end();
      }
    });
    mcpChild.stdin.write(JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25" },
    }) + "\\n");
  }
});
`,
  );

  const configPath = path.join(tempDir, "config.json");
  const allowedOrigin = "chrome-extension://lodbloofininlhaelhppdkahkfiglmbm/";
  writeFileSync(
    configPath,
    JSON.stringify({
      allowedOrigin,
      workspace: workspaceDir,
      mcpBridgePath: path.resolve(process.cwd(), "tools/acp-mcp-bridge.mjs"),
      providers: {
        "agy-acp": {
          id: "agy-acp",
          label: "Fixture Antigravity ACP",
          authMode: "local-cli",
          command: process.execPath,
          args: [fixtureAgent],
          env: {},
        },
        "claude-acp": {
          id: "claude-acp",
          label: "Fixture Claude ACP",
          authMode: "byok-api-key",
          command: process.execPath,
          args: [fixtureAgent],
          env: { CLAUDE_CODE_OAUTH_TOKEN: "should-be-stripped" },
        },
      },
    }),
  );

  try {
    // 1. Wrong origin must exit non-zero immediately.
    const badExit = await new Promise<number | null>((resolve) => {
      const bad = spawn(
        process.execPath,
        [
          path.resolve(process.cwd(), "tools/cue2code-acp-host.mjs"),
          configPath,
          "chrome-extension://wrongid/",
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      bad.on("exit", (code) => resolve(code));
    });
    assert.notEqual(badExit, 0);

    // 2. Full agy-acp flow: bridge_ready -> select_provider -> sandbox file -> MCP tool -> permission denial -> clean exit.
    const host1 = spawnNativeHostHarness(configPath, allowedOrigin);
    const ready = await host1.nextMessage();
    assert.equal(ready.type, "bridge_ready");
    assert.equal(ready.providers.length, 2);
    assert.equal("command" in ready.providers[0], false);

    host1.send({ type: "select_provider", provider: "agy-acp" });
    const pReady = await host1.nextMessage();
    assert.equal(pReady.type, "provider_ready");
    assert.equal(pReady.provider, "agy-acp");
    const sandboxAgent = path.join(
      workspaceDir,
      ".agents",
      "agents",
      "cue2code-sandbox.md",
    );
    assert.equal(existsSync(sandboxAgent), true);
    assert.match(readFileSync(sandboxAgent, "utf8"), /commandExecutionPolicy:\s*off/);

    host1.send({
      type: "acp",
      message: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    });
    const initReply = await host1.nextMessage();
    assert.equal(initReply.message.id, 1);

    // Disallowed non-ACP method rejected.
    host1.send({
      type: "acp",
      message: { jsonrpc: "2.0", id: 2, method: "turn/start", params: {} },
    });
    const disallowed = await host1.nextMessage();
    assert.equal(disallowed.message.error.code, -32601);

    // Invalid tool name rejected.
    host1.send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 3,
        method: "session/new",
        params: { tools: [{ name: "Bad Tool!", description: "no" }] },
      },
    });
    const invalidTool = await host1.nextMessage();
    assert.match(invalidTool.message.error.message, /Invalid tool name/i);

    host1.send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 4,
        method: "session/new",
        params: {
          instructions: "Use read_editor_state.",
          tools: [
            {
              name: "read_editor_state",
              description: "Read current Cue2Code editor state",
              inputSchema: {
                type: "object",
                properties: { cursorLine: { type: "number" } },
                additionalProperties: false,
              },
            },
          ],
        },
      },
    });
    const sessReply = await host1.nextMessage();
    assert.equal(sessReply.message.result.sessionId, "sess-host-1");

    host1.send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 5,
        method: "session/prompt",
        params: {
          sessionId: "sess-host-1",
          prompt: [{ type: "text", text: "Check editor state." }],
        },
      },
    });

    const seenPerm = await host1.nextMessage();
    assert.equal(seenPerm.type, "permission_decision");
    assert.equal(seenPerm.decision, "denied");
    assert.equal(seenPerm.tool, "Bash");

    const toolReq = await host1.nextMessage();
    assert.equal(toolReq.type, "browser_tool");
    assert.equal(toolReq.name, "read_editor_state");
    assert.deepEqual(toolReq.arguments, { cursorLine: 12 });

    host1.send({
      type: "browser_tool_result",
      id: toolReq.id,
      ok: true,
      data: { language: "java", lineCount: 42 },
    });

    const updateMsg = await host1.nextMessage();
    const resultMsg = await host1.nextMessage();
    assert.equal(resultMsg.message.id, 5);
    assert.equal(resultMsg.message.result.stopReason, "end_turn");

    const parsedText = JSON.parse(
      updateMsg.message.params.update.content.text,
    );
    assert.equal(parsedText.bashDenied, true);
    assert.equal(parsedText.appendPresent, true);
    assert.deepEqual(parsedText.editor, { language: "java", lineCount: 42 });

    const spawnedPid = Number(readFileSync(pidFile, "utf8"));
    host1.child.stdin.end();
    await new Promise<void>((resolve) => host1.child.on("exit", () => resolve()));
    await new Promise((r) => setTimeout(r, 150));
    assert.throws(() => process.kill(spawnedPid, 0));

    // 3. claude-acp BYOK fails closed without API key, succeeds when ephemeral apiKey supplied.
    const hostMissingKey = spawnNativeHostHarness(configPath, allowedOrigin);
    await hostMissingKey.nextMessage(); // bridge_ready
    hostMissingKey.send({ type: "select_provider", provider: "claude-acp" });
    const errMsg = await hostMissingKey.nextMessage();
    assert.equal(errMsg.type, "bridge_error");
    assert.match(errMsg.message, /ANTHROPIC_API_KEY/i);
    await new Promise<void>((resolve) =>
      hostMissingKey.child.on("exit", () => resolve()),
    );

    const hostWithKey = spawnNativeHostHarness(configPath, allowedOrigin);
    await hostWithKey.nextMessage(); // bridge_ready
    hostWithKey.send({
      type: "select_provider",
      provider: "claude-acp",
      apiKey: "sk-ant-ephemeral-test",
    });
    const claudeReady = await hostWithKey.nextMessage();
    assert.equal(claudeReady.type, "provider_ready");
    assert.equal(claudeReady.authMode, "byok-api-key");
    hostWithKey.send({
      type: "acp",
      message: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    });
    await hostWithKey.nextMessage();
    hostWithKey.send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 2,
        method: "session/new",
        params: {
          tools: [{ name: "read_editor_state", description: "read" }],
        },
      },
    });
    await hostWithKey.nextMessage();
    hostWithKey.send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 3,
        method: "session/prompt",
        params: {
          sessionId: "sess-host-1",
          prompt: [{ type: "text", text: "Check env" }],
        },
      },
    });
    await hostWithKey.nextMessage(); // permission_decision (denied Bash)
    const call2 = await hostWithKey.nextMessage();
    hostWithKey.send({
      type: "browser_tool_result",
      id: call2.id,
      ok: true,
      data: { ok: true },
    });
    const upd2 = await hostWithKey.nextMessage();
    await hostWithKey.nextMessage(); // prompt result
    const out2 = JSON.parse(upd2.message.params.update.content.text);
    assert.equal(out2.apiKeyEnvPresent, true);
    assert.equal(out2.oauthStripped, true);
    assert.equal(out2.strictMcpConfig, true);
    assert.equal(out2.persistSession, false);
    hostWithKey.child.stdin.end();
    await new Promise<void>((resolve) =>
      hostWithKey.child.on("exit", () => resolve()),
    );

    const detected = await detectProviders();
    if (detected["claude-acp"]) {
      assert.equal(
        detected["claude-acp"].env?.ENABLE_CLAUDEAI_MCP_SERVERS,
        "false",
      );
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("setup-acp-companion installs and uninstalls Native Messaging manifest in an isolated profile directory", async () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), "cue2code-setup-test-"));
  const profileDir = path.join(tempDir, "ChromeProfile");
  const runtimeDir = path.join(tempDir, "runtime");
  const fakeBin = path.join(tempDir, "agy");
  writeFileSync(fakeBin, "#!/bin/sh\nexit 0\n");
  chmodSync(fakeBin, 0o700);

  try {
    const extId = await readExtensionId();
    assert.equal(extId, "lodbloofininlhaelhppdkahkfiglmbm");

    const installed = await installCompanion({
      profileDir,
      runtimeDir,
      providersOverride: {
        "agy-acp": {
          id: "agy-acp",
          label: "Antigravity (Gemini · ACP)",
          authMode: "local-cli",
          command: fakeBin,
          args: ["acp"],
          env: {},
        },
      },
    });
    assert.equal(installed.extensionId, extId);
    assert.equal(existsSync(installed.nativeManifestPath), true);
    assert.equal(existsSync(installed.configPath), true);
    assert.equal(existsSync(installed.launcherPath), true);

    const manifestJson = JSON.parse(
      readFileSync(installed.nativeManifestPath, "utf8"),
    );
    assert.equal(manifestJson.name, HOST_NAME);
    assert.equal(manifestJson.type, "stdio");
    assert.deepEqual(manifestJson.allowed_origins, [
      `chrome-extension://${extId}/`,
      `chrome-extension://${CHROME_WEB_STORE_EXTENSION_ID}/`,
    ]);

    const extraId = "a".repeat(32);
    const updated = await installCompanion({
      profileDir,
      runtimeDir,
      force: true,
      extraExtensionIds: [CHROME_WEB_STORE_EXTENSION_ID, extraId],
      providersOverride: {
        "agy-acp": {
          id: "agy-acp",
          label: "Antigravity (Gemini · ACP)",
          authMode: "local-cli",
          command: fakeBin,
          args: ["acp"],
          env: {},
        },
      },
    });
    const updatedManifest = JSON.parse(
      readFileSync(updated.nativeManifestPath, "utf8"),
    );
    assert.deepEqual(updatedManifest.allowed_origins, [
      `chrome-extension://${extId}/`,
      `chrome-extension://${CHROME_WEB_STORE_EXTENSION_ID}/`,
      `chrome-extension://${extraId}/`,
    ]);

    await assert.rejects(
      () =>
        installCompanion({
          profileDir,
          runtimeDir,
          providersOverride: {
            "agy-acp": {
              id: "agy-acp",
              label: "Antigravity (Gemini · ACP)",
              authMode: "local-cli",
              command: fakeBin,
              args: ["acp"],
              env: {},
            },
          },
        }),
      /already exists/i,
    );

    const removed = await uninstallCompanion({ profileDir });
    assert.equal(removed.removed, true);
    assert.equal(existsSync(installed.nativeManifestPath), false);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("ExtensionAcpClient and probeExtensionAcpCapability negotiate provider, tools, prompts, and cancellation over mock port", async () => {
  const capOk = await probeExtensionAcpCapability(async () => ({
    version: "0.2.0",
    acpRelay: true,
    nativeMessagingPermission: true,
  }));
  assert.equal(capOk.supported, true);

  const capOld = await probeExtensionAcpCapability(async () => ({
    version: "0.1.10",
  }));
  assert.equal(capOld.supported, false);

  const msgHandlers: Array<(m: any) => void> = [];
  const discHandlers: Array<() => void> = [];
  const emittedEvents: any[] = [];
  let cancelledSession: string | null = null;

  const mockPort: ChromeExternalPort = {
    onMessage: { addListener: (fn) => msgHandlers.push(fn) },
    onDisconnect: { addListener: (fn) => discHandlers.push(fn) },
    disconnect() {
      for (const fn of discHandlers) fn();
    },
    postMessage(msg) {
      queueMicrotask(() => {
        if (msg.type === "select_provider") {
          for (const fn of msgHandlers) {
            fn({
              type: "provider_ready",
              provider: msg.provider,
              label: "Antigravity (Gemini · ACP)",
              authMode: "local-cli",
            });
          }
        } else if (msg.type === "acp" && msg.message?.method === "initialize") {
          for (const fn of msgHandlers) {
            fn({
              type: "acp",
              message: {
                jsonrpc: "2.0",
                id: msg.message.id,
                result: { protocolVersion: 1, agentCapabilities: {} },
              },
            });
          }
        } else if (msg.type === "acp" && msg.message?.method === "session/new") {
          for (const fn of msgHandlers) {
            fn({
              type: "acp",
              message: {
                jsonrpc: "2.0",
                id: msg.message.id,
                result: {
                  sessionId: "ext-sess-1",
                  models: { availableModels: [{ modelId: "gemini-4-hydrogen" }] },
                  configOptions: [],
                  _meta: { antigravity: { tier: { name: "Google AI Ultra" } } },
                },
              },
            });
          }
        } else if (
          msg.type === "acp" &&
          msg.message?.method === "session/prompt"
        ) {
          for (const fn of msgHandlers) {
            fn({
              type: "browser_tool",
              id: "bt-1",
              name: "read_editor",
              arguments: { line: 3 },
            });
          }
        } else if (msg.type === "browser_tool_result") {
          for (const fn of msgHandlers) {
            fn({
              type: "acp",
              message: {
                jsonrpc: "2.0",
                method: "session/update",
                params: {
                  sessionId: "ext-sess-1",
                  update: {
                    sessionUpdate: "agent_message_chunk",
                    content: {
                      type: "text",
                      text: `result:${msg.data.value}`,
                    },
                  },
                },
              },
            });
            fn({
              type: "acp",
              message: {
                jsonrpc: "2.0",
                id: 3,
                result: { stopReason: "end_turn" },
              },
            });
          }
        } else if (
          msg.type === "acp" &&
          msg.message?.method === "session/cancel"
        ) {
          cancelledSession = msg.message.params?.sessionId;
        }
      });
    },
  };

  const client = new ExtensionAcpClient({
    onEvent: (ev) => emittedEvents.push(ev),
    onTool: async (_name, args) => ({ value: Number(args.line) * 10 }),
    connectPort: () => mockPort,
  });

  const connPromise = client.connect();
  queueMicrotask(() => {
    for (const fn of msgHandlers) {
      fn({
        type: "bridge_ready",
        providers: [
          {
            id: "agy-acp",
            label: "Antigravity (Gemini · ACP)",
            authMode: "local-cli",
          },
        ],
      });
    }
  });
  const providers = await connPromise;
  assert.equal(providers[0]!.id, "agy-acp");

  await client.selectProvider("agy-acp");
  const session = await client.newSession({
    instructions: "Help learner",
    tools: [{ name: "read_editor", description: "Read code" }],
  });
  assert.equal(session.sessionId, "ext-sess-1");
  assert.equal((session.tier as any)?.name, "Google AI Ultra");

  const result = await client.prompt("ext-sess-1", "Check line 3");
  assert.equal(result.text, "result:30");
  assert.equal(result.toolCalls, 1);
  assert.equal(result.stopReason, "end_turn");

  client.cancel("ext-sess-1");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(cancelledSession, "ext-sess-1");

  client.disconnect();
  assert.ok(emittedEvents.some((e) => e.kind === "disconnected"));
});

test("probeLocalAcpBridge classifies browser/permission states and testLocalAcpCompanion formats results", async () => {
  const firefox = await probeLocalAcpBridge(async () => ({
    version: "0.5.3",
    transport: "firefox-extension",
    acpRelay: false,
    nativeMessagingPermission: false,
  }));
  assert.equal(firefox.kind, "unsupported-browser");
  assert.equal(firefox.bridgeReachable, true);

  const outdated = await probeLocalAcpBridge(async () => ({
    version: "0.1.5",
    acpRelay: true,
    nativeMessagingPermission: false,
  }));
  assert.equal(outdated.kind, "extension-outdated");

  const missingPerm = await probeLocalAcpBridge(async () => ({
    version: "0.5.3",
    acpRelay: true,
    nativeMessagingPermission: false,
  }));
  assert.equal(missingPerm.kind, "permissions-missing");

  const ready = await probeLocalAcpBridge(async () => ({
    version: "0.5.3",
    acpRelay: true,
    nativeMessagingPermission: true,
  }));
  assert.equal(ready.kind, "ready");
  assert.equal(ready.hasPermission, true);

  let disconnected = 0;
  const connected = await testLocalAcpCompanion({
    createClient: () => ({
      async connect() {
        return [
          {
            id: "agy-acp",
            label: "Antigravity (Gemini · ACP)",
            authMode: "local-cli",
          },
        ];
      },
      disconnect() {
        disconnected++;
      },
    }),
  });
  assert.equal(connected.status, "connected");
  assert.match(connected.message, /Antigravity \(Gemini · ACP\)/);
  assert.equal(disconnected, 1);

  const notFound = await testLocalAcpCompanion({
    createClient: () => ({
      async connect() {
        throw new Error("Specified native messaging host not found.");
      },
      disconnect() {},
    }),
  });
  assert.equal(notFound.status, "error");
  assert.match(notFound.message, /setup-acp-companion\.mjs --force/);
});
