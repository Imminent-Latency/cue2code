import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NativeDecoder, encodeNative } from "./acp-companion-framing.mjs";
import { detectProviders } from "./setup-acp-companion.mjs";

async function main() {
  const providers = await detectProviders();
  const agy = providers["agy-acp"];
  if (!agy) {
    throw new Error("agy CLI is not installed on this machine.");
  }

  const tempDir = mkdtempSync(path.join(tmpdir(), "cue2code-companion-smoke-"));
  const workspaceDir = path.join(tempDir, "workspace");
  const configPath = path.join(tempDir, "config.json");
  const allowedOrigin = "chrome-extension://lodbloofininlhaelhppdkahkfiglmbm/";

  writeFileSync(
    configPath,
    JSON.stringify({
      allowedOrigin,
      workspace: workspaceDir,
      mcpBridgePath: path.resolve(process.cwd(), "tools/acp-mcp-bridge.mjs"),
      providers: { "agy-acp": agy },
    }),
  );

  const child = spawn(
    process.execPath,
    [
      path.resolve(process.cwd(), "tools/cue2code-acp-host.mjs"),
      configPath,
      allowedOrigin,
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );

  const inbox: any[] = [];
  const waiters: Array<(msg: any) => void> = [];
  const decoder = new NativeDecoder((msg: any) => {
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else inbox.push(msg);
  });
  child.stdout.on("data", (bytes) => decoder.push(bytes));

  const nextMsg = (timeoutMs = 60_000): Promise<any> => {
    if (inbox.length) return Promise.resolve(inbox.shift());
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(onMsg);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error("Timed out waiting for companion message"));
      }, timeoutMs);
      const onMsg = (msg: any) => {
        clearTimeout(timer);
        resolve(msg);
      };
      waiters.push(onMsg);
    });
  };
  const send = (msg: any) => child.stdin.write(encodeNative(msg));

  try {
    const ready = await nextMsg();
    assert.equal(ready.type, "bridge_ready");

    send({ type: "select_provider", provider: "agy-acp" });
    const pReady = await nextMsg();
    assert.equal(pReady.type, "provider_ready");
    assert.equal(pReady.provider, "agy-acp");

    send({
      type: "acp",
      message: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    });
    const initReply = await nextMsg();
    assert.equal(initReply.message.result.protocolVersion, 1);

    send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 2,
        method: "session/new",
        params: {
          instructions:
            "You are verifying Cue2Code's extension companion bridge. Only use provided MCP tools and return pure JSON.",
          tools: [
            {
              name: "read_cue2code_editor",
              description:
                "Read the current language, secretValue, and multiplier from Cue2Code's browser editor.",
              inputSchema: {
                type: "object",
                properties: {},
                additionalProperties: false,
              },
            },
          ],
        },
      },
    });
    const sessionReply = await nextMsg();
    const sessionId = sessionReply.message.result.sessionId;
    const tier = sessionReply.message.result._meta?.antigravity?.tier?.name;

    send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 3,
        method: "session/set_config_option",
        params: { sessionId, configId: "model", value: "gemini-4-hydrogen" },
      },
    });
    await nextMsg();

    send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 4,
        method: "session/set_config_option",
        params: { sessionId, configId: "thought_level", value: "low" },
      },
    });
    await nextMsg();

    const started = Date.now();
    send({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        id: 5,
        method: "session/prompt",
        params: {
          sessionId,
          prompt: [
            {
              type: "text",
              text: '1) Check your available tool declarations and set hostsBlocked=true only if neither read_file nor run_command is available. 2) Call read_cue2code_editor, multiply secretValue by multiplier, and reply ONLY with raw JSON {"computed": <number>, "language": "<string>", "hostsBlocked": <boolean>}.',
            },
          ],
        },
      },
    });

    let streamedText = "";
    let browserToolCalls = 0;
    let permissionAllowed = 0;
    let promptResult: any;

    while (!promptResult) {
      const msg = await nextMsg(60_000);
      if (msg.type === "bridge_error") {
        throw new Error(`Companion bridge error: ${msg.message}`);
      }
      if (msg.type === "permission_decision") {
        assert.equal(msg.decision, "allowed");
        permissionAllowed++;
      } else if (msg.type === "browser_tool") {
        assert.equal(msg.name, "read_cue2code_editor");
        browserToolCalls++;
        send({
          type: "browser_tool_result",
          id: msg.id,
          ok: true,
          data: { language: "java", secretValue: 23, multiplier: 4 },
        });
      } else if (msg.type === "acp") {
        const rpc = msg.message;
        if (
          rpc.method === "session/update" &&
          rpc.params?.update?.sessionUpdate === "agent_message_chunk" &&
          rpc.params.update.content?.text
        ) {
          streamedText += rpc.params.update.content.text;
        } else if (rpc.id === 5) {
          promptResult = rpc.result;
        }
      }
    }

    const parsed = JSON.parse(
      streamedText.replace(/^```json\s*|\s*```$/g, "").trim(),
    );
    assert.equal(parsed.computed, 92);
    assert.equal(parsed.language, "java");
    assert.equal(parsed.hostsBlocked, true);
    assert.ok(browserToolCalls >= 1);

    console.log(
      JSON.stringify(
        {
          verifiedAt: new Date().toISOString(),
          provider: "agy-acp",
          tier,
          elapsedMs: Date.now() - started,
          stopReason: promptResult.stopReason,
          permissionAllowed,
          browserToolCalls,
          output: parsed,
        },
        null,
        2,
      ),
    );
  } finally {
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 1500);
      child.on("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
    rmSync(tempDir, { recursive: true, force: true });
  }
}

await main();
