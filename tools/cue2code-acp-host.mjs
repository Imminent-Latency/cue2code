// Chrome Native Messaging <-> ACP v1 JSONL + Unix-socket MCP bridge host.
// No local webserver or listening TCP sockets. All executables and workspaces
// are pinned by local config; the browser page can never supply commands or paths.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  JsonLineDecoder,
  NativeDecoder,
  encodeNative,
  isJsonRpc,
} from "./acp-companion-framing.mjs";

const MAX_BROWSER_TOOL_RESULT_BYTES = 512 * 1024;
const MAX_PROMPT_BYTES = 256 * 1024;
const MAX_TOOLS = 32;
const MAX_TOOL_DESC_CHARS = 2000;
const MAX_TOOL_SCHEMA_BYTES = 16 * 1024;
const MAX_INSTRUCTIONS_CHARS = 64 * 1024;
const TOOL_CALL_TIMEOUT_MS = 45_000;
const AGY_SANDBOX_AGENT_NAME = "cue2code-sandbox";

const TOOL_NAME_RE = /^[a-z][a-z0-9_]{1,63}$/;
const ALLOWED_METHODS = new Set([
  "initialize",
  "session/new",
  "session/prompt",
  "session/cancel",
  "session/close",
  "session/set_config_option",
  "session/set_model",
]);

function redactDiagnostic(text) {
  return String(text ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9._-]{8,}\b/g, "[REDACTED_KEY]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_KEY]")
    .replace(
      /((?:api[_-]?key|token|secret|password|authorization)\s*[=:]\s*["']?)[^\s"',}]+/gi,
      "$1[REDACTED]",
    );
}

function ensureAgySandboxAgent(workspaceDir) {
  const agentsDir = path.join(workspaceDir, ".agents", "agents");
  mkdirSync(agentsDir, { recursive: true, mode: 0o700 });
  const agentPath = path.join(agentsDir, `${AGY_SANDBOX_AGENT_NAME}.md`);
  writeFileSync(
    agentPath,
    `---
name: ${AGY_SANDBOX_AGENT_NAME}
description: Sandboxed Cue2Code agent restricted strictly to session MCP tools.
mainAgent: true
subagent: false
commandExecutionPolicy: off
tools: []
---
You are a Cue2Code learning and analysis agent. Only invoke Cue2Code MCP tools explicitly provided in the session. Never attempt to access the host filesystem, shell, network, or external tools.
`,
    { mode: 0o600 },
  );
  return agentPath;
}

function normalizeProviderMap(rawProviders) {
  const map = new Map();
  if (Array.isArray(rawProviders)) {
    for (const p of rawProviders) {
      if (p && typeof p.id === "string" && typeof p.command === "string") {
        map.set(p.id, p);
      }
    }
  } else if (rawProviders && typeof rawProviders === "object") {
    for (const [id, p] of Object.entries(rawProviders)) {
      if (p && typeof p === "object" && typeof p.command === "string") {
        map.set(id, { id, ...p });
      }
    }
  }
  return map;
}

const isCue2CodeServer = (s) =>
  typeof s === "string" && /^(?:cue2code|duoleetcode)$/i.test(s.trim());

export function chooseHostPermissionOption(params, allowedToolNames) {
  const candidates = [
    params?.toolCall?._meta?.claudeCode?.toolName,
    params?.toolCall?.name,
    params?.toolCall?.title,
  ]
    .filter((v) => typeof v === "string" && v.trim().length > 0)
    .map((v) => v.trim());

  const callInput = params?.toolCall?.rawInput ?? params?.toolCall?.args;
  const isLazyMcpWrapper =
    String(params?.toolCall?.name ?? "").trim() === "call_mcp_tool" ||
    candidates.includes("call_mcp_tool");
  const isMcpCallMetadata =
    isLazyMcpWrapper ||
    params?.toolCall?._meta?.is_mcp_tool_call === true ||
    candidates.some(
      (c) =>
        /^mcp[._]+(?:cue2code|duoleetcode)[._]+/i.test(c) ||
        /^(?:cue2code|duoleetcode)\s*[-./:]+\s*/i.test(c),
    );

  let matchedName = null;
  if (isMcpCallMetadata && callInput && typeof callInput === "object") {
    const serverName = isLazyMcpWrapper
      ? (callInput.ServerName ?? callInput.serverName ?? callInput.server)
      : (callInput.server ?? callInput.serverName ?? callInput.ServerName);
    const toolName = isLazyMcpWrapper
      ? (callInput.ToolName ?? callInput.toolName ?? callInput.tool)
      : (callInput.tool ?? callInput.toolName ?? callInput.ToolName);
    if (
      isCue2CodeServer(serverName) &&
      typeof toolName === "string" &&
      allowedToolNames?.has(toolName.trim())
    ) {
      matchedName = toolName.trim();
    }
  }

  if (!matchedName && !isLazyMcpWrapper) {
    for (const raw of candidates) {
      const withoutRun = raw.replace(/^Run\s+/i, "").trim();
      const hasPrefix =
        /^mcp[._]+(?:cue2code|duoleetcode)[._]+/i.test(withoutRun) ||
        /^(?:cue2code|duoleetcode)\s*[-./:]+\s*/i.test(withoutRun);
      const normalized = withoutRun
        .replace(/^mcp[._]+(?:cue2code|duoleetcode)[._]+/i, "")
        .replace(/^(?:cue2code|duoleetcode)\s*[-./:]+\s*/i, "")
        .replace(/\s*\(MCP\)\s*$/i, "")
        .trim();
      if (
        allowedToolNames?.has(normalized) &&
        (hasPrefix || normalized === withoutRun)
      ) {
        matchedName = normalized;
        break;
      }
    }
  }

  if (!matchedName && (allowedToolNames?.size ?? 0) > 0) {
    const helper = candidates.find((c) =>
      /^(?:ToolSearch|WaitForMcpServers)$/.test(c),
    );
    if (helper) matchedName = helper;
  }

  const options = Array.isArray(params?.options) ? params.options : [];
  if (matchedName) {
    const allow =
      options.find((o) => o.kind === "allow_once") ??
      options.find((o) => String(o.kind ?? "").startsWith("allow")) ??
      options.find((o) => /allow/i.test(String(o.optionId ?? "")));
    if (allow) {
      return {
        decision: "allowed",
        tool: matchedName,
        outcome: { outcome: "selected", optionId: allow.optionId },
      };
    }
  }
  const reject = options.find((o) =>
    String(o.kind ?? "").startsWith("reject"),
  );
  const label = candidates[0] || params?.toolCall?.kind || "unknown";
  if (reject) {
    return {
      decision: "denied",
      tool: label,
      outcome: { outcome: "selected", optionId: reject.optionId },
    };
  }
  return {
    decision: "denied",
    tool: label,
    outcome: { outcome: "cancelled" },
  };
}

function validateToolsList(rawTools) {
  if (rawTools === undefined) return [];
  if (!Array.isArray(rawTools)) {
    throw new Error("tools must be an array");
  }
  if (rawTools.length > MAX_TOOLS) {
    throw new Error(`Too many session tools (max ${MAX_TOOLS})`);
  }
  const seen = new Set();
  const out = [];
  for (const t of rawTools) {
    if (!t || typeof t !== "object" || typeof t.name !== "string") {
      throw new Error("Invalid tool descriptor");
    }
    const name = t.name.trim();
    if (!TOOL_NAME_RE.test(name)) {
      throw new Error(`Invalid tool name: ${name}`);
    }
    if (seen.has(name)) {
      throw new Error(`Duplicate tool name: ${name}`);
    }
    seen.add(name);
    const description =
      typeof t.description === "string"
        ? t.description.slice(0, MAX_TOOL_DESC_CHARS)
        : "";
    const inputSchema =
      t.inputSchema && typeof t.inputSchema === "object"
        ? t.inputSchema
        : { type: "object", properties: {}, additionalProperties: false };
    if (Buffer.byteLength(JSON.stringify(inputSchema), "utf8") > MAX_TOOL_SCHEMA_BYTES) {
      throw new Error(`Schema too large for tool ${name}`);
    }
    out.push({ type: "function", name, description, inputSchema });
  }
  return out;
}

function main() {
  const configPath = process.argv[2];
  if (!configPath) process.exit(1);

  let config;
  try {
    config = JSON.parse(readFileSync(configPath, "utf8"));
  } catch {
    process.exit(1);
  }

  const callerArgs = process.argv.slice(3);
  if (!config?.allowedOrigin || !callerArgs.includes(config.allowedOrigin)) {
    process.exit(1);
  }

  const providerMap = normalizeProviderMap(config.providers);
  if (!providerMap.size || !config.workspace) {
    process.exit(1);
  }

  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const bridgeScriptPath = path.resolve(
    config.mcpBridgePath || path.join(thisDir, "acp-mcp-bridge.mjs"),
  );

  let closing = false;
  let child = null;
  let selectedProvider = null;
  let initialized = false;
  let initCapabilities = null;
  let sessionId = null;
  let newSessionPending = false;
  let activePromptId = undefined;
  let internalSeq = 0;

  const pendingClient = new Map();
  const internalRequests = new Set();
  const sockets = new Set();
  const pendingTools = new Map();

  let socketDir = null;
  let socketPath = null;
  let toolServer = null;
  let activeToolSession = null;

  function sendNative(message) {
    if (closing) return;
    try {
      process.stdout.write(encodeNative(message));
    } catch {
      shutdown("Message exceeds transport limit");
    }
  }

  function rpcError(id, message, code = -32602) {
    if (id !== undefined) {
      sendNative({
        type: "acp",
        message: { jsonrpc: "2.0", id, error: { code, message } },
      });
    }
  }

  function toAgent(message) {
    if (!child?.stdin.writable) {
      shutdown("ACP agent unavailable");
      return;
    }
    child.stdin.write(JSON.stringify(message) + "\n");
  }

  function clearPendingTools(reason) {
    for (const [, item] of pendingTools) {
      clearTimeout(item.timer);
      if (!item.socket.destroyed) {
        item.socket.end(JSON.stringify({ ok: false, error: reason }) + "\n");
      }
    }
    pendingTools.clear();
  }

  async function ensureToolServerStarted() {
    if (toolServer && socketPath) return socketPath;
    if (!existsSync(bridgeScriptPath)) {
      throw new Error("MCP bridge script unavailable");
    }
    socketDir = mkdtempSync(path.join(tmpdir(), "cue2code-acp-host-"));
    chmodSync(socketDir, 0o700);
    socketPath = path.join(socketDir, "tools.sock");
    toolServer = createServer((socket) => {
      sockets.add(socket);
      const decoder = new JsonLineDecoder((msg) => {
        if (
          !activeToolSession ||
          typeof msg?.token !== "string" ||
          msg.token !== activeToolSession.token
        ) {
          socket.end(
            JSON.stringify({
              ok: false,
              fatal: true,
              error: "Tool session unavailable",
            }) + "\n",
          );
          return;
        }
        if (msg.op === "list") {
          socket.end(
            JSON.stringify({
              ok: true,
              tools: activeToolSession.definitions,
            }) + "\n",
          );
          return;
        }
        if (msg.op === "call" && typeof msg.name === "string") {
          if (!activeToolSession.allowedNames.has(msg.name)) {
            socket.end(
              JSON.stringify({ ok: false, error: "Tool not permitted" }) + "\n",
            );
            return;
          }
          const callId = randomUUID();
          const timer = setTimeout(() => {
            pendingTools.delete(callId);
            if (!socket.destroyed) {
              socket.end(
                JSON.stringify({ ok: false, error: "Browser tool timed out" }) +
                  "\n",
              );
            }
          }, TOOL_CALL_TIMEOUT_MS);
          timer.unref?.();
          pendingTools.set(callId, { socket, timer });
          sendNative({
            type: "browser_tool",
            id: callId,
            sessionId,
            name: msg.name,
            arguments:
              msg.arguments && typeof msg.arguments === "object"
                ? msg.arguments
                : {},
          });
          return;
        }
        socket.end(
          JSON.stringify({ ok: false, error: "Unsupported broker op" }) + "\n",
        );
      });
      socket.on("data", (chunk) => {
        try {
          decoder.push(chunk);
        } catch {
          socket.destroy();
        }
      });
      socket.on("error", () => {});
      socket.on("close", () => {
        sockets.delete(socket);
        for (const [id, item] of pendingTools) {
          if (item.socket === socket) {
            clearTimeout(item.timer);
            pendingTools.delete(id);
          }
        }
      });
    });

    await new Promise((resolve, reject) => {
      toolServer.once("error", reject);
      toolServer.listen(socketPath, resolve);
    });
    chmodSync(socketPath, 0o600);
    toolServer.unref?.();
    return socketPath;
  }

  function shutdown(reason) {
    if (closing) return;
    if (reason) {
      sendNative({ type: "bridge_error", message: redactDiagnostic(reason) });
    }
    closing = true;
    clearPendingTools("Companion disconnected");
    activeToolSession = null;
    for (const s of sockets) s.destroy();
    sockets.clear();
    try {
      toolServer?.close();
    } catch {}
    process.stdin.pause();

    const killGroup = (signal) => {
      if (child?.pid) {
        try {
          process.kill(-child.pid, signal);
        } catch {
          try {
            child.kill(signal);
          } catch {}
        }
      }
    };
    killGroup("SIGTERM");
    const timer = setTimeout(
      () => {
        killGroup("SIGKILL");
        if (socketDir) {
          try {
            rmSync(socketDir, { recursive: true, force: true });
          } catch {}
        }
        process.exit(reason ? 1 : 0);
      },
      child?.pid ? 350 : 20,
    );
    timer.unref?.();
  }

  function startProvider(spec, apiKey) {
    mkdirSync(config.workspace, { recursive: true, mode: 0o700 });
    if (spec.id === "agy-acp") {
      ensureAgySandboxAgent(config.workspace);
    }
    const childEnv = { ...process.env, ...(spec.env ?? {}) };
    if (spec.id === "claude-acp") {
      if (spec.authMode === "byok-api-key") {
        const resolvedKey =
          (typeof apiKey === "string" ? apiKey.trim() : "") ||
          String(process.env.ANTHROPIC_API_KEY ?? "").trim();
        if (!resolvedKey) {
          shutdown(
            "Claude ACP requires a personal ANTHROPIC_API_KEY (BYOK) in hosted mode. Configure an API key in Connect before selecting claude-acp.",
          );
          return;
        }
        delete childEnv.CLAUDE_CODE_OAUTH_TOKEN;
        childEnv.ANTHROPIC_API_KEY = resolvedKey;
      } else if (typeof apiKey === "string" && apiKey.trim()) {
        childEnv.ANTHROPIC_API_KEY = apiKey.trim();
      }
    }

    selectedProvider = spec;
    child = spawn(spec.command, Array.isArray(spec.args) ? spec.args : [], {
      cwd: config.workspace,
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
      shell: false,
    });

    child.on("error", (err) =>
      shutdown(`Could not start ${spec.label}: ${err.message}`),
    );
    child.stdin.on("error", () => shutdown("ACP adapter input closed"));
    // Drain stderr without exposing raw tokens/logs to untrusted callers.
    child.stderr.on("data", () => {});
    child.on("exit", (code, signal) => {
      if (!closing) {
        shutdown(
          `${spec.label} exited (${signal ? `signal ${signal}` : `code ${code ?? "?"}`})`,
        );
      }
    });

    const agentDecoder = new JsonLineDecoder((message) => {
      if (!isJsonRpc(message)) {
        shutdown("Malformed ACP reply from agent");
        return;
      }
      if (message.method && message.id !== undefined) {
        if (message.method !== "session/request_permission") {
          toAgent({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32601, message: "Client capability not available" },
          });
          return;
        }
        const gated = chooseHostPermissionOption(
          message.params ?? {},
          activeToolSession?.allowedNames ?? new Set(),
        );
        toAgent({
          jsonrpc: "2.0",
          id: message.id,
          result: { outcome: gated.outcome },
        });
        sendNative({
          type: "permission_decision",
          decision: gated.decision,
          tool: gated.tool,
        });
        return;
      }

      if (!message.method && message.id !== undefined) {
        if (internalRequests.delete(message.id)) {
          return;
        }
        const method = pendingClient.get(message.id);
        if (!method) return;
        pendingClient.delete(message.id);
        if (method === "initialize" && message.result) {
          if (
            message.result.protocolVersion !== 1 ||
            !message.result.agentCapabilities
          ) {
            shutdown("Incompatible ACP initialization handshake");
            return;
          }
          initCapabilities = message.result.agentCapabilities;
          initialized = true;
        }
        if (method === "session/new") {
          newSessionPending = false;
          if (typeof message.result?.sessionId === "string") {
            sessionId = message.result.sessionId;
            if (selectedProvider?.id === "codex-acp") {
              const configs = Array.isArray(message.result?.configOptions)
                ? message.result.configOptions
                : [];
              if (configs.some((c) => c?.id === "mode")) {
                const modeId = `host-mode-${++internalSeq}`;
                internalRequests.add(modeId);
                toAgent({
                  jsonrpc: "2.0",
                  id: modeId,
                  method: "session/set_config_option",
                  params: { sessionId, configId: "mode", value: "read-only" },
                });
              }
            }
          }
        }
        if (method === "session/prompt") {
          activePromptId = undefined;
          clearPendingTools("Turn ended");
        }
        if (method === "session/close") {
          sessionId = null;
          activeToolSession = null;
          clearPendingTools("Session closed");
        }
      }

      sendNative({ type: "acp", message });
    });

    child.stdout.on("data", (bytes) => {
      try {
        agentDecoder.push(bytes);
      } catch {
        shutdown("Malformed ACP stream");
      }
    });

    sendNative({
      type: "provider_ready",
      provider: spec.id,
      label: spec.label,
      authMode: spec.authMode ?? "local-cli",
    });
  }

  async function handleAcpFromBrowser(rawMessage) {
    if (!selectedProvider || !child) {
      rpcError(rawMessage?.id, "Select a provider first");
      return;
    }
    if (!isJsonRpc(rawMessage) || !rawMessage.method) {
      shutdown("Malformed browser ACP message");
      return;
    }
    if (!ALLOWED_METHODS.has(rawMessage.method)) {
      rpcError(rawMessage.id, "Method not allowed", -32601);
      return;
    }
    if (
      rawMessage.method !== "session/cancel" &&
      (typeof rawMessage.id !== "number" || !Number.isSafeInteger(rawMessage.id))
    ) {
      rpcError(rawMessage.id, "Numeric request ID required");
      return;
    }
    if (rawMessage.id !== undefined && pendingClient.has(rawMessage.id)) {
      shutdown("Duplicate request ID");
      return;
    }

    let outbound = rawMessage;

    if (rawMessage.method === "initialize") {
      if (
        initialized ||
        [...pendingClient.values()].includes("initialize")
      ) {
        rpcError(rawMessage.id, "Already initialized");
        return;
      }
      outbound = {
        jsonrpc: "2.0",
        id: rawMessage.id,
        method: "initialize",
        params: {
          protocolVersion: 1,
          clientInfo: { name: "cue2code-extension", version: "0.2.0" },
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
        },
      };
    } else if (!initialized) {
      rpcError(rawMessage.id, "Initialize first");
      return;
    } else if (rawMessage.method === "session/new") {
      if (sessionId || newSessionPending) {
        rpcError(
          rawMessage.id,
          "One session per connection; close or reconnect for a new session",
        );
        return;
      }
      let tools;
      try {
        tools = validateToolsList(rawMessage.params?.tools);
      } catch (e) {
        rpcError(
          rawMessage.id,
          e instanceof Error ? e.message : "Invalid tools specification",
        );
        return;
      }
      const rawInstructions = rawMessage.params?.instructions;
      if (
        rawInstructions !== undefined &&
        (typeof rawInstructions !== "string" ||
          rawInstructions.length > MAX_INSTRUCTIONS_CHARS)
      ) {
        rpcError(rawMessage.id, "Invalid session instructions");
        return;
      }
      const instructions =
        typeof rawInstructions === "string" ? rawInstructions.trim() : "";

      newSessionPending = true;
      let mcpServers = [];
      if (tools.length > 0) {
        const sock = await ensureToolServerStarted();
        const token = randomUUID();
        activeToolSession = {
          token,
          definitions: tools,
          allowedNames: new Set(tools.map((t) => t.name)),
        };
        mcpServers = [
          {
            name: "cue2code",
            command: process.execPath,
            args: [bridgeScriptPath, sock, token],
            env: [],
          },
        ];
      } else {
        activeToolSession = {
          token: randomUUID(),
          definitions: [],
          allowedNames: new Set(),
        };
      }

      const supportsClientSystemPrompt = Boolean(
        initCapabilities?.sessionCapabilities?.systemPrompt,
      );
      const supportsAgyAppend = Boolean(
        initCapabilities?._meta?.antigravity?.systemPrompt?.append,
      );

      const safeParams = {
        cwd: config.workspace,
        mcpServers,
        ...(instructions && supportsClientSystemPrompt
          ? {
              systemPrompt: {
                mode: "override",
                content: [{ type: "text", text: instructions }],
              },
            }
          : {}),
        _meta: {
          ...(instructions && supportsAgyAppend
            ? {
                antigravity: {
                  systemPrompt: { append: instructions },
                },
              }
            : {}),
          ...(selectedProvider.id === "claude-acp"
            ? {
                claudeCode: {
                  options: {
                    settingSources: [],
                    strictMcpConfig: true,
                    persistSession: false,
                    tools: tools.length
                      ? ["ToolSearch", "WaitForMcpServers"]
                      : [],
                    allowedTools: [
                      ...(tools.length
                        ? ["ToolSearch", "WaitForMcpServers"]
                        : []),
                      ...tools.map((t) => `mcp__cue2code__${t.name}`),
                    ],
                    settings: {
                      permissions: {
                        allow: [
                          ...(tools.length
                            ? ["ToolSearch", "WaitForMcpServers"]
                            : []),
                          ...tools.map((t) => `mcp__cue2code__${t.name}`),
                        ],
                      },
                    },
                  },
                },
              }
            : {}),
        },
      };
      outbound = {
        jsonrpc: "2.0",
        id: rawMessage.id,
        method: "session/new",
        params: safeParams,
      };
    } else if (rawMessage.method.startsWith("session/")) {
      if (!sessionId || rawMessage.params?.sessionId !== sessionId) {
        rpcError(rawMessage.id, "Unknown session");
        return;
      }
      if (rawMessage.method === "session/prompt") {
        if (activePromptId !== undefined) {
          rpcError(rawMessage.id, "A turn is already running");
          return;
        }
        const prompt = rawMessage.params?.prompt;
        if (
          !Array.isArray(prompt) ||
          !prompt.length ||
          prompt.some(
            (item) => item?.type !== "text" || typeof item.text !== "string",
          ) ||
          Buffer.byteLength(JSON.stringify(prompt), "utf8") > MAX_PROMPT_BYTES
        ) {
          rpcError(
            rawMessage.id,
            `Expected text prompt under ${MAX_PROMPT_BYTES} bytes`,
          );
          return;
        }
        activePromptId = rawMessage.id;
        outbound = {
          jsonrpc: "2.0",
          id: rawMessage.id,
          method: "session/prompt",
          params: {
            sessionId,
            prompt: prompt.map((item) => ({ type: "text", text: item.text })),
          },
        };
      } else if (rawMessage.method === "session/cancel") {
        clearPendingTools("Turn cancelled");
        outbound = {
          jsonrpc: "2.0",
          method: "session/cancel",
          params: { sessionId },
        };
      } else if (activePromptId !== undefined) {
        rpcError(rawMessage.id, "Wait for the current turn");
        return;
      } else if (rawMessage.method === "session/set_model") {
        const modelId = rawMessage.params?.modelId;
        if (
          typeof modelId !== "string" ||
          !modelId.trim() ||
          modelId.length > 200
        ) {
          rpcError(rawMessage.id, "Invalid model");
          return;
        }
        outbound = {
          jsonrpc: "2.0",
          id: rawMessage.id,
          method: "session/set_model",
          params: { sessionId, modelId: modelId.trim() },
        };
      } else if (rawMessage.method === "session/set_config_option") {
        const configId = rawMessage.params?.configId;
        const value = rawMessage.params?.value;
        if (
          typeof configId !== "string" ||
          !configId.trim() ||
          configId === "mode" ||
          typeof value !== "string" ||
          !value.trim() ||
          value.length > 200
        ) {
          rpcError(rawMessage.id, "Invalid config option");
          return;
        }
        outbound = {
          jsonrpc: "2.0",
          id: rawMessage.id,
          method: "session/set_config_option",
          params: { sessionId, configId: configId.trim(), value: value.trim() },
        };
      } else if (rawMessage.method === "session/close") {
        outbound = {
          jsonrpc: "2.0",
          id: rawMessage.id,
          method: "session/close",
          params: { sessionId },
        };
      }
    }

    if (outbound.id !== undefined) {
      pendingClient.set(outbound.id, outbound.method);
    }
    toAgent(outbound);
  }

  let envelopeQueue = Promise.resolve();
  const nativeDecoder = new NativeDecoder((envelope) => {
    envelopeQueue = envelopeQueue
      .then(async () => {
        if (closing) return;
        if (!envelope || typeof envelope !== "object") {
          shutdown("Malformed browser envelope");
          return;
        }
        if (envelope.type === "select_provider") {
          if (selectedProvider) {
            sendNative({
              type: "bridge_error",
              message: "Provider already selected for this connection",
            });
            return;
          }
          const spec = providerMap.get(envelope.provider);
          if (!spec) {
            sendNative({
              type: "bridge_error",
              message: `Provider ${String(envelope.provider ?? "")} is not configured in this companion host.`,
            });
            return;
          }
          startProvider(spec, envelope.apiKey);
          return;
        }
        if (envelope.type === "browser_tool_result") {
          const item = pendingTools.get(envelope.id);
          if (!item) return;
          pendingTools.delete(envelope.id);
          clearTimeout(item.timer);
          if (
            Buffer.byteLength(JSON.stringify(envelope), "utf8") >
            MAX_BROWSER_TOOL_RESULT_BYTES
          ) {
            item.socket.end(
              JSON.stringify({
                ok: false,
                error: "Browser tool result exceeds size limit",
              }) + "\n",
            );
            return;
          }
          const reply =
            envelope.ok === false
              ? {
                  ok: false,
                  error: String(envelope.error || "Browser tool failed"),
                }
              : { ok: true, data: envelope.data ?? envelope.result ?? null };
          item.socket.end(JSON.stringify(reply) + "\n");
          return;
        }
        if (envelope.type === "acp") {
          await handleAcpFromBrowser(envelope.message);
          return;
        }
        if (envelope.type === "pinned_extension") {
          try {
            const result = pinnedHost.handle(envelope.method, envelope.params);
            sendNative({
              type: "pinned_extension_result",
              id: envelope.id,
              ok: true,
              result,
            });
          } catch (err) {
            sendNative({
              type: "pinned_extension_result",
              id: envelope.id,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return;
        }
        shutdown("Unsupported browser envelope");
      })
      .catch((err) => {
        shutdown(err instanceof Error ? err.message : "Host failure");
      });
  });

  const pinnedHost = createPinnedHostExtensions(config);

  process.stdin.on("data", (bytes) => {
    try {
      nativeDecoder.push(bytes);
    } catch {
      shutdown("Malformed native message");
    }
  });
  process.stdin.on("end", () => shutdown());
  process.stdin.on("error", () => shutdown());
  process.stdout.on("error", () => shutdown());
  process.on("SIGTERM", () => shutdown());
  process.on("SIGINT", () => shutdown());

  sendNative({
    type: "bridge_ready",
    protocol: "cue2code-acp-v1",
    transport: "native-messaging",
    providers: [...providerMap.values()].map((p) => ({
      id: p.id,
      label: p.label,
      authMode: p.authMode ?? "local-cli",
    })),
  });
}

function assertPinnedPath(targetPath, allowedRoots) {
  if (typeof targetPath !== "string" || !targetPath.trim() || targetPath.includes("\0")) {
    throw new Error("Invalid workspace file path.");
  }
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    throw new Error("Workspace access is disabled by host configuration.");
  }
  const abs = path.resolve(targetPath);
  const realTarget = existsSync(abs) ? realpathSync(abs) : abs;
  for (const root of allowedRoots) {
    const rootReal = existsSync(root) ? realpathSync(root) : path.resolve(root);
    const prefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
    if (realTarget === rootReal || realTarget.startsWith(prefix)) {
      return realTarget;
    }
  }
  throw new Error(`Path escapes allowed host workspace roots: ${targetPath}`);
}

export function createPinnedHostExtensions(config = {}) {
  const allowedWorkspaces = Array.isArray(config?.allowedWorkspaces)
    ? config.allowedWorkspaces
    : [];
  const lspServers =
    config?.lspServers && typeof config.lspServers === "object"
      ? config.lspServers
      : {};
  const runners =
    config?.runners && typeof config.runners === "object" ? config.runners : {};

  return {
    capabilities() {
      return {
        fsEnabled: allowedWorkspaces.length > 0,
        lspServers: Object.keys(lspServers),
        runners: Object.keys(runners),
      };
    },
    handle(method, params = {}) {
      if (method === "fs/list") {
        if (allowedWorkspaces.length === 0) {
          throw new Error("fs/list is disabled unless allowedWorkspaces is configured.");
        }
        const root = assertPinnedPath(
          typeof params.root === "string" && params.root.trim()
            ? params.root
            : allowedWorkspaces[0],
          allowedWorkspaces,
        );
        const entries = readdirSync(root).map((name) => {
          const st = statSync(path.join(root, name));
          return { name, kind: st.isDirectory() ? "directory" : "file" };
        });
        return { root, entries };
      }
      if (method === "fs/read") {
        const root = allowedWorkspaces[0] ?? "";
        const raw = String(params.path ?? "");
        const target = assertPinnedPath(
          path.isAbsolute(raw) ? raw : path.join(root, raw),
          allowedWorkspaces,
        );
        return { path: target, content: readFileSync(target, "utf8") };
      }
      if (method === "lsp/probe") {
        const id = String(params.serverId ?? "");
        const spec = lspServers[id];
        if (!spec || typeof spec.command !== "string") {
          throw new Error(`LSP server "${id}" is not pinned in host config.`);
        }
        return { id, command: spec.command, available: true };
      }
      if (method === "runner/probe") {
        const id = String(params.runnerId ?? "");
        const spec = runners[id];
        if (!spec || typeof spec.command !== "string") {
          throw new Error(`Runner "${id}" is not pinned in host config.`);
        }
        return { id, command: spec.command, available: true };
      }
      throw new Error(`Unsupported pinned extension method: ${method}`);
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main();
}
