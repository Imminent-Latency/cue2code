import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import {
  JsonLineDecoder,
  formatJsonRpcError,
  isJsonRpc,
  redactDiagnostic,
} from "./framing.mjs";

const MAX_STDERR_BYTES = 4096;
const IDLE_TTL_MS = 15 * 60 * 1000;
const AGENT_EXIT_WAIT_MS = 1_000;
const PROMPT_IDLE_MS = 15 * 60 * 1000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

const READ_ONLY_KIND_RE = /^(read|search|glob|grep|list|fetch|view|think)$/i;
const MUTATING_RE =
  /\b(edit|write|patch|create|delete|remove|move|rename|execute|exec|bash|shell|terminal|command|run_command)\b/i;

function isExecutable(filePath) {
  try {
    accessSync(
      filePath,
      process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK,
    );
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function expandTilde(rawPath) {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed) return "";
  if (trimmed === "~") return homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function findBinaryOutsideNodeModules(bin, envOverride, searchPath) {
  if (envOverride && String(envOverride).trim()) {
    const resolved = path.resolve(expandTilde(envOverride));
    if (isExecutable(resolved)) return resolved;
  }
  const effectivePath = searchPath || process.env.PATH || "";
  const exts =
    process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const rawDir of effectivePath.split(path.delimiter)) {
    const dir = rawDir.trim();
    if (!dir) continue;
    if (dir.split(path.sep).includes("node_modules")) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, `${bin}${ext}`);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

function findNodeAdapterEntry(relativePath, searchRoots = []) {
  for (const root of searchRoots) {
    if (!root) continue;
    const candidate = path.resolve(root, relativePath);
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function isInsideRoot(targetReal, rootReal) {
  const rel = path.relative(rootReal, targetReal);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function hasGitRoot(dir) {
  let cur = dir;
  for (let depth = 0; depth < 12; depth++) {
    if (existsSync(path.join(cur, ".git"))) return true;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return false;
}

export function validateWorkspaceDir(requestedCwd, config = {}) {
  const expanded = expandTilde(requestedCwd || "");
  if (!expanded) {
    return { ok: false, error: "Workspace directory is required." };
  }
  const candidate = path.resolve(expanded);
  if (!existsSync(candidate)) {
    return { ok: false, error: "Directory does not exist." };
  }
  let stat;
  try {
    stat = statSync(candidate);
  } catch {
    return { ok: false, error: "Could not access directory." };
  }
  if (!stat.isDirectory()) {
    return { ok: false, error: "Path is not a directory." };
  }

  let realCandidate;
  try {
    realCandidate = realpathSync(candidate);
  } catch {
    return { ok: false, error: "Could not resolve directory path." };
  }

  const rawRoots = Array.isArray(config.allowedWorkspaceRoots)
    ? config.allowedWorkspaceRoots
    : [homedir(), tmpdir()];

  const realRoots = [];
  for (const r of rawRoots) {
    try {
      const expandedRoot = expandTilde(r);
      // A blank or relative entry would approve wherever the host happens to run.
      if (path.isAbsolute(expandedRoot) && existsSync(expandedRoot)) {
        realRoots.push(realpathSync(expandedRoot));
      }
    } catch {
      /* Ignore unreadable allowlist root. */
    }
  }

  if (realRoots.length === 0) {
    return {
      ok: false,
      error:
        "None of the approved folders can be used. Install the host again with --allow-root.",
    };
  }
  if (!realRoots.some((rootReal) => isInsideRoot(realCandidate, rootReal))) {
    return {
      ok: false,
      error: "Workspace must stay inside an allowed root directory.",
    };
  }

  return {
    ok: true,
    resolvedCwd: realCandidate,
    name: path.basename(realCandidate) || realCandidate,
    isGitRepo: hasGitRoot(realCandidate),
  };
}

export function resolveAcpSpec(providerId, config = {}) {
  const preconfigured = config.providers?.[providerId];
  if (
    preconfigured &&
    typeof preconfigured.command === "string" &&
    existsSync(preconfigured.command)
  ) {
    return {
      id: providerId,
      label: preconfigured.label || providerId,
      command: preconfigured.command,
      args: Array.isArray(preconfigured.args) ? preconfigured.args : [],
      env:
        preconfigured.env && typeof preconfigured.env === "object"
          ? preconfigured.env
          : {},
    };
  }

  const searchPath = config.envPath || process.env.PATH || "";
  const searchRoots = Array.isArray(config.adapterSearchRoots)
    ? config.adapterSearchRoots
    : [process.cwd()];
  const nodeExec = config.nodePath || process.execPath;

  if (providerId === "omp-acp") {
    const ompBin = findBinaryOutsideNodeModules(
      "omp",
      process.env.OMP_BIN,
      searchPath,
    );
    if (!ompBin) return null;
    return {
      id: "omp-acp",
      label: "omp (ACP · Local)",
      command: ompBin,
      args: ["acp"],
      env: {},
    };
  }

  if (providerId === "claude-acp") {
    const entry = findNodeAdapterEntry(
      "node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js",
      searchRoots,
    );
    if (!entry) return null;
    const claudeBin = findBinaryOutsideNodeModules(
      "claude",
      process.env.CLAUDE_BIN,
      searchPath,
    );
    return {
      id: "claude-acp",
      label: "Claude (ACP · Local)",
      command: nodeExec,
      args: [entry],
      env: {
        CLAUDE_AGENT_ACP_PROTOCOL: "v1",
        CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "false",
        ...(claudeBin ? { CLAUDE_CODE_EXECUTABLE: claudeBin } : {}),
      },
    };
  }

  if (providerId === "agy-acp") {
    const agyBin = findBinaryOutsideNodeModules(
      "agy",
      process.env.AGY_BIN,
      searchPath,
    );
    if (!agyBin) return null;
    return {
      id: "agy-acp",
      label: "Antigravity (ACP · Local)",
      command: agyBin,
      args: ["acp", "--process-per-session", "--disable-telemetry"],
      env: {},
    };
  }

  if (providerId === "codex-acp") {
    const entry = findNodeAdapterEntry(
      "node_modules/@agentclientprotocol/codex-acp/dist/index.js",
      searchRoots,
    );
    const codexBin = findBinaryOutsideNodeModules(
      "codex",
      process.env.CODEX_BIN,
      searchPath,
    );
    if (!entry || !codexBin) return null;
    return {
      id: "codex-acp",
      label: "Codex (ACP · Local)",
      command: nodeExec,
      args: [entry],
      env: { CODEX_PATH: codexBin },
    };
  }

  return null;
}

const OMP_READ_ONLY_TOOLS = "read,grep,glob";
const OMP_READ_ONLY_VALUE_FLAGS = {
  "--approval-mode": true,
  "--tools": true,
  "--extension": true,
  "-e": true,
  "--hook": true,
  "--trusted-extension": true,
};
const OMP_READ_ONLY_PREFIX_FLAGS = [
  "--approval-mode=",
  "--tools=",
  "--extension=",
  "--hook=",
  "--trusted-extension=",
];

export function buildAcpSpawnArgs(providerId, baseArgs, permissionMode) {
  const args = Array.isArray(baseArgs) ? [...baseArgs] : [];
  if (providerId === "omp-acp" && permissionMode === "read-only") {
    const filtered = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (
        arg === "--yolo" ||
        arg === "--auto-approve" ||
        arg === "--no-tools"
      ) {
        continue;
      }
      if (typeof arg === "string" && OMP_READ_ONLY_VALUE_FLAGS[arg]) {
        i += 1;
        continue;
      }
      if (
        typeof arg === "string" &&
        OMP_READ_ONLY_PREFIX_FLAGS.some((prefix) => arg.startsWith(prefix))
      ) {
        continue;
      }
      filtered.push(arg);
    }
    filtered.push(
      "--approval-mode",
      "always-ask",
      "--no-tools",
      "--tools",
      OMP_READ_ONLY_TOOLS,
    );
    return filtered;
  }
  return args;
}

export function listAcpProviders(config = {}) {
  const defs = [
    {
      id: "omp-acp",
      label: "omp",
      missingDetail: "omp CLI was not found on PATH (or set OMP_BIN).",
    },
    {
      id: "claude-acp",
      label: "Claude",
      missingDetail: "@agentclientprotocol/claude-agent-acp is not installed.",
    },
    {
      id: "agy-acp",
      label: "Antigravity",
      missingDetail: "agy CLI was not found on PATH (or set AGY_BIN).",
    },
    {
      id: "codex-acp",
      label: "Codex",
      missingDetail:
        "codex CLI or @agentclientprotocol/codex-acp is not available.",
    },
  ];
  return defs.map((def) => {
    const spec = resolveAcpSpec(def.id, config);
    return {
      id: def.id,
      label: def.label,
      installed: Boolean(spec),
      detail: spec ? "Ready for local workspace session" : def.missingDetail,
    };
  });
}

export function chooseAcpPermission(params, permissionMode) {
  const options = Array.isArray(params?.options) ? params.options : [];
  const allowOpt =
    options.find((o) => o.kind === "allow_once" && o.optionId) ??
    options.find((o) => o.kind === "allow_always" && o.optionId) ??
    options.find(
      (o) =>
        typeof o.kind === "string" && o.kind.startsWith("allow") && o.optionId,
    );
  const rejectOpt =
    options.find((o) => o.kind === "reject_once" && o.optionId) ??
    options.find((o) => o.kind === "reject_always" && o.optionId) ??
    options.find(
      (o) =>
        typeof o.kind === "string" && o.kind.startsWith("reject") && o.optionId,
    );

  if (permissionMode === "workspace-write") {
    if (allowOpt?.optionId) {
      return { outcome: "selected", optionId: allowOpt.optionId };
    }
    return { outcome: "cancelled" };
  }

  const toolCall = params?.toolCall ?? {};
  const kind = String(toolCall.kind ?? "").trim();
  const label = [toolCall.title, toolCall.name]
    .filter((v) => typeof v === "string")
    .join(" ");

  const isMutating =
    MUTATING_RE.test(kind) ||
    MUTATING_RE.test(label) ||
    (!READ_ONLY_KIND_RE.test(kind) &&
      !/\b(read|search|find|grep|glob|list|view|inspect|fetch)\b/i.test(label));

  if (!isMutating && allowOpt?.optionId) {
    return { outcome: "selected", optionId: allowOpt.optionId };
  }
  if (rejectOpt?.optionId) {
    return { outcome: "selected", optionId: rejectOpt.optionId };
  }
  return { outcome: "cancelled" };
}

function mapToolStatus(raw) {
  const v = String(raw ?? "").toLowerCase();
  if (v === "completed" || v === "succeeded" || v === "done") return "completed";
  if (v === "failed" || v === "error" || v === "cancelled" || v === "canceled") {
    return "failed";
  }
  return "running";
}

function extractTextFromUpdateContent(content) {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => extractTextFromUpdateContent(item))
      .filter(Boolean)
      .join("");
  }
  if (typeof content === "object") {
    if (typeof content.text === "string") return content.text;
    if (content.content) return extractTextFromUpdateContent(content.content);
  }
  return "";
}

function splitDataUrl(dataUrl) {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(String(dataUrl ?? "").trim());
  if (!m) return null;
  return { mimeType: m[1], base64: m[2] };
}

function signalAgent(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") child.kill(signal);
    else process.kill(-child.pid, signal);
  } catch (err) {
    if (err.code !== "ESRCH") throw err;
  }
}

function readOnlyError(label) {
  return new Error(`${label} cannot enforce read-only access. Switch to Write to continue.`);
}

const CLAUDE_READ_ONLY_META = {
  claudeCode: {
    options: {
      tools: ["Read", "Glob", "Grep"],
      strictMcpConfig: true,
      allowDangerouslySkipPermissions: false,
    },
  },
};

export class AcpSessionManager {
  sessions = new Map();
  activeTurns = new Map();

  constructor(options = {}) {
    this.config = options.config ?? {};
    this.specResolver =
      options.specResolver ?? ((id) => resolveAcpSpec(id, this.config));
    this.cancelGraceMs = options.cancelGraceMs ?? 5_000;
    this.promptIdleMs = options.promptIdleMs ?? PROMPT_IDLE_MS;
    this.sweepTimer = setInterval(() => this.sweepIdle(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  sweepIdle() {
    const cutoff = Date.now() - IDLE_TTL_MS;
    for (const [id, session] of this.sessions.entries()) {
      if (!session.turn && session.lastUsedAt < cutoff) {
        this.closeSession(id);
      }
    }
  }

  write(session, payload) {
    if (!session.closed && session.child.stdin.writable) {
      session.child.stdin.write(JSON.stringify(payload) + "\n");
    }
  }

  request(session, method, params, timeoutMs, onUpdate) {
    if (session.closed || !session.child.stdin.writable) {
      const err = new Error(`${session.label} is not connected.`);
      this.failSession(session, err);
      return Promise.reject(err);
    }
    const id = ++session.seq;
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(() => {
      if (onUpdate) {
        this.stopTurn(session.turn, new Error(`${session.label} stopped responding.`));
      } else {
        this.failSession(session, new Error(`${session.label} ${method} timed out.`));
      }
    }, timeoutMs);
    // Each process serves one turn at a time, with sequential setup and prompt RPCs.
    session.pending = { id, resolve, reject, timer, onUpdate };
    this.write(session, { jsonrpc: "2.0", id, method, params });
    return promise;
  }

  failSession(session, err) {
    if (session.closed) return;
    session.closed = true;
    session.child.stdout.destroy();
    if (session.pending) {
      clearTimeout(session.pending.timer);
      session.pending.reject(err);
      session.pending = null;
    }
    const { child } = session;
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      signalAgent(child, "SIGTERM");
      session.killTimer = setTimeout(() => signalAgent(child, "SIGKILL"), AGENT_EXIT_WAIT_MS);
    }
  }

  async ensureSession({
    sessionId,
    providerId,
    cwd,
    permissionMode,
    model,
    turn,
  }) {
    if (sessionId) {
      const existing = this.sessions.get(sessionId);
      if (existing && !existing.closed && existing.turn) {
        throw new Error("This session is already working on a prompt.");
      }
      if (
        existing &&
        !existing.closed &&
        existing.providerId === providerId &&
        existing.cwd === cwd &&
        existing.permissionMode === permissionMode
      ) {
        existing.turn = turn;
        turn.session = existing;
        return existing;
      }
      if (existing) {
        this.closeSession(sessionId);
        // The agent writes its session to disk while exiting, and resuming reads that.
        await existing.exited;
      }
    }

    if (turn.cancelled || this.disposed) throw new Error("Session closed.");
    const spec = this.specResolver(providerId);
    if (!spec) {
      throw new Error(`Local ACP provider "${providerId}" is not available.`);
    }

    const readOnly = permissionMode === "read-only";
    if (readOnly && !["omp-acp", "claude-acp", "codex-acp"].includes(providerId)) {
      throw readOnlyError(spec.label);
    }

    const id = randomUUID();
    const env = {
      ...process.env,
      ...(this.config.envPath ? { PATH: this.config.envPath } : {}),
      ...(spec.env || {}),
    };
    const spawnArgs = buildAcpSpawnArgs(providerId, spec.args, permissionMode);
    const child = spawn(spec.command, spawnArgs, {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
    });

    const { promise: exited, resolve: markExited } = Promise.withResolvers();
    const session = {
      id,
      providerId,
      label: spec.label,
      cwd,
      permissionMode,
      child,
      acpSessionId: "",
      promptCapabilities: {},
      seq: 0,
      pending: null,
      stderrTail: "",
      lastUsedAt: Date.now(),
      turn,
      exited,
      closed: false,
    };
    this.sessions.set(id, session);
    turn.session = session;

    child.stderr.on("data", (chunk) => {
      const next = session.stderrTail + chunk.toString("utf8");
      session.stderrTail =
        next.length > MAX_STDERR_BYTES ? next.slice(-MAX_STDERR_BYTES) : next;
    });
    const finish = (err) => {
      this.failSession(session, err);
      clearTimeout(session.killTimer);
      // A worker may ignore SIGTERM even if its parent has already exited.
      if (process.platform !== "win32") signalAgent(child, "SIGKILL");
      this.sessions.delete(session.id);
      markExited();
    };
    child.on("error", (err) => {
      if (!child.pid) finish(new Error(`Could not start ${spec.label}: ${err.message}`));
      else this.failSession(session, err);
    });
    child.once("exit", (code) => {
      finish(new Error(`${spec.label} exited${code !== null ? ` (code ${code})` : ""}.`));
    });
    child.stdin.on("error", (err) => this.failSession(session, err));
    child.stdout.on("error", (err) => this.failSession(session, err));

    const decoder = new JsonLineDecoder((msg) => {
      if (session.closed || !isJsonRpc(msg)) return;
      const { pending, turn } = session;
      // Only session/prompt owns updates. session/load replays the old transcript.
      const live = pending?.onUpdate && !turn.cancelled && !turn.timeout &&
        (!msg.params?.sessionId || msg.params.sessionId === session.acpSessionId);
      if (msg.method && msg.id !== undefined) {
        if (msg.method === "session/request_permission") {
          if (live) pending.timer.refresh();
          const outcome = live
            ? chooseAcpPermission(msg.params ?? {}, session.permissionMode)
            : { outcome: "cancelled" };
          this.write(session, {
            jsonrpc: "2.0",
            id: msg.id,
            result: { outcome },
          });
          return;
        }
        this.write(session, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: "Client capability not available" },
        });
        return;
      }
      if (msg.method === "session/update") {
        if (live) {
          pending.timer.refresh();
          pending.onUpdate(msg.params ?? {});
        }
        return;
      }
      if (!msg.method && pending && msg.id === pending.id) {
        clearTimeout(pending.timer);
        session.pending = null;
        if (msg.error) {
          pending.reject(formatJsonRpcError(msg.error, session.stderrTail));
        } else {
          pending.resolve(msg.result);
        }
      }
    });

    child.stdout.on("data", (chunk) => {
      try {
        decoder.push(chunk);
      } catch (err) {
        this.failSession(
          session,
          err instanceof Error ? err : new Error("Malformed ACP stream."),
        );
      }
    });

    child.stdout.once("end", () => {
      try {
        decoder.end();
        this.failSession(session, new Error(`${spec.label} closed its output.`));
      } catch (err) {
        this.failSession(session, err);
      }
    });

    try {
      const init = await this.request(
        session,
        "initialize",
        {
          protocolVersion: 1,
          clientInfo: { name: "interactive-agentic-ux-tools", version: "0.1.0" },
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
        },
        20_000,
      );
      if (init?.protocolVersion !== 1 || !init?.agentCapabilities) {
        throw new Error(`Incompatible ACP handshake from ${spec.label}.`);
      }
      const promptCaps = init.agentCapabilities.promptCapabilities;
      if (promptCaps && typeof promptCaps === "object") {
        session.promptCapabilities = {
          image: Boolean(promptCaps.image),
        };
      }

      const options = {
        cwd,
        mcpServers: [],
        ...(readOnly && providerId === "claude-acp" ? { _meta: CLAUDE_READ_ONLY_META } : {}),
      };
      const resumed = sessionId
        ? await this.resumeSession(session, init.agentCapabilities, sessionId, options)
        : null;
      const created = resumed ?? await this.request(session, "session/new", options, 30_000)
        .catch((err) => {
          // Invalid parameters here can mean the adapter rejected our tool restrictions.
          if (options._meta && err.code === -32602) throw readOnlyError(spec.label);
          throw err;
        });
      const acpSessionId = resumed ? sessionId : created?.sessionId;
      if (typeof acpSessionId !== "string" || !acpSessionId) {
        throw new Error(`${spec.label} did not return a sessionId.`);
      }
      session.acpSessionId = acpSessionId;
      // The agent's own id stays valid after this process and the host are gone.
      if (this.sessions.has(acpSessionId)) {
        throw new Error("This session is already open.");
      }
      this.sessions.delete(session.id);
      session.id = acpSessionId;
      this.sessions.set(acpSessionId, session);

      if (model?.trim()) {
        const hasModelConfigOption =
          Array.isArray(created?.configOptions) &&
          created.configOptions.some(
            (opt) => opt && typeof opt === "object" && opt.id === "model",
          );
        if (hasModelConfigOption) {
          await this.request(
            session,
            "session/set_config_option",
            {
              sessionId: acpSessionId,
              configId: "model",
              value: model.trim(),
            },
            15_000,
          ).catch(() => {
            /* Ignore adapters that reject the requested model option. */
          });
        } else {
          await this.request(
            session,
            "session/set_model",
            { sessionId: acpSessionId, modelId: model.trim() },
            15_000,
          ).catch(() => {
            /* Ignore adapters that do not support session/set_model. */
          });
        }
      }
      if (readOnly && providerId !== "omp-acp") {
        const modeId = providerId === "codex-acp" ? "read-only" : "default";
        try {
          await this.request(session, "session/set_mode", { sessionId: acpSessionId, modeId }, 15_000);
        } catch {
          throw readOnlyError(spec.label);
        }
      }
      if (session.closed) throw new Error("Session closed.");
      return session;
    } catch (err) {
      this.failSession(session, err);
      throw err;
    }
  }

  /** Reopens a session the agent saved. Null when it cannot, so a new one is started. */
  async resumeSession(session, capabilities, sessionId, options) {
    const method = capabilities.sessionCapabilities?.resume
      ? "session/resume"
      : capabilities.loadSession
        ? "session/load"
        : null;
    if (!method) return null;
    try {
      const result = await this.request(
        session,
        method,
        { sessionId, ...options },
        30_000,
      );
      return result ?? {};
    } catch (err) {
      if (session.closed) throw err;
      return null;
    }
  }

  async runPromptTurn(input) {
    const check = validateWorkspaceDir(input.cwd, this.config);
    if (!check.ok || !check.resolvedCwd) {
      input.onEvent({
        type: "error",
        message: check.error || "Invalid workspace directory.",
      });
      input.onEvent({ type: "done", status: "failed" });
      return;
    }

    const requestId =
      typeof input.requestId === "string" && input.requestId
        ? input.requestId
        : randomUUID();
    const turn = { session: null, cancelled: false, timeout: null };
    this.activeTurns.set(requestId, turn);
    let text = "";
    let status = "canceled";
    let failure;

    try {
      input.onEvent({ type: "status", status: "connecting" });
      if (turn.cancelled) return;
      const session = await this.ensureSession({
        sessionId: input.sessionId,
        providerId: input.providerId,
        cwd: check.resolvedCwd,
        permissionMode: input.permissionMode ?? "workspace-write",
        model: input.model,
        turn,
      });
      if (turn.cancelled) return;

      input.onEvent({ type: "session", sessionId: session.id });
      if (turn.cancelled) return;
      input.onEvent({ type: "status", status: "working" });
      if (turn.cancelled) return;

      const promptBlocks = [{ type: "text", text: input.prompt }];
      const images = (input.attachments ?? []).filter((att) => att?.kind === "image");
      if (images.length > 0 && !session.promptCapabilities.image) {
        input.onEvent({
          type: "notice",
          message: "This agent doesn't accept pictures, so only the text was sent.",
        });
        promptBlocks.push({
          type: "text",
          text: "Note: the pictures mentioned above could not be attached.",
        });
      } else {
        for (const att of images) {
          const split = splitDataUrl(att.dataUrl);
          if (!split) continue;
          promptBlocks.push({
            type: "image",
            mimeType: att.mimeType || split.mimeType,
            data: split.base64,
          });
        }
      }

      const toolState = new Map();
      const onUpdate = (params) => {
        const update = params?.update ?? params;
        if (!update || typeof update !== "object") return;
        const kind = String(update.sessionUpdate ?? update.type ?? "");

        if (kind === "agent_thought_chunk") {
          const delta = extractTextFromUpdateContent(update.content ?? update.text);
          if (delta) input.onEvent({ type: "thought", delta });
          return;
        }
        if (kind === "agent_message_chunk") {
          const delta = extractTextFromUpdateContent(update.content ?? update.text);
          if (delta) {
            text += delta;
            input.onEvent({ type: "text", delta });
          }
          return;
        }
        if (kind === "tool_call" || kind === "tool_call_update") {
          const toolId = String(
            update.toolCallId ?? update.id ?? `tool-${toolState.size + 1}`,
          );
          const prev = toolState.get(toolId);
          const rawTitle =
            typeof update.title === "string" && update.title.trim()
              ? update.title.trim()
              : typeof update.name === "string" && update.name.trim()
                ? update.name.trim()
                : (prev?.title ?? "Tool call");
          const detail =
            typeof update.rawInput === "string"
              ? update.rawInput.slice(0, 160)
              : update.rawInput && typeof update.rawInput === "object"
                ? JSON.stringify(update.rawInput).slice(0, 160)
                : prev?.detail;
          const step = {
            id: toolId,
            title: rawTitle,
            ...(typeof update.kind === "string"
              ? { kind: update.kind }
              : prev?.kind
                ? { kind: prev.kind }
                : {}),
            status: mapToolStatus(update.status ?? prev?.status),
            ...(detail ? { detail } : {}),
          };
          toolState.set(toolId, step);
          input.onEvent({ type: "tool", step });
          return;
        }
        if (kind === "plan" && Array.isArray(update.entries)) {
          const activeEntry = update.entries.find(
            (e) => e?.status === "in_progress" || e?.status === "pending",
          );
          const msg =
            typeof activeEntry?.content === "string"
              ? activeEntry.content.slice(0, 160)
              : undefined;
          input.onEvent({
            type: "status",
            status: "working",
            ...(msg ? { message: msg } : {}),
          });
        }
      };

      if (turn.cancelled) return;
      const result = await this.request(
        session,
        "session/prompt",
        { sessionId: session.acpSessionId, prompt: promptBlocks },
        this.promptIdleMs,
        onUpdate,
      );
      if (turn.timeout) throw turn.timeout;
      if (turn.cancelled) return;
      switch (result?.stopReason) {
        case "cancelled":
        case "canceled":
          return;
        case "refusal":
          throw new Error("The agent declined this request.");
        case "max_tokens":
          throw new Error("The agent reached its output token limit before finishing.");
        case "max_turn_requests":
          throw new Error("The agent reached its request limit for this turn.");
        case "end_turn":
          status = "completed";
          break;
        default:
          throw new Error("The agent stopped without confirming it finished.");
      }
    } catch (err) {
      if (turn.timeout) this.failSession(turn.session, turn.timeout);
      if (!turn.cancelled) {
        status = "failed";
        failure = turn.timeout ?? err;
      }
    } finally {
      const { session } = turn;
      if (session) {
        if (session.closed) await session.exited;
        session.turn = null;
        session.lastUsedAt = Date.now();
      }
      this.activeTurns.delete(requestId);
      if (failure) {
        const message = redactDiagnostic(failure instanceof Error ? failure.message : "Local ACP turn failed.");
        input.onEvent({ type: "error", message });
      }
      input.onEvent({ type: "done", status, ...(text ? { text } : {}) });
    }
  }

  stopTurn(turn, timeout = null) {
    if (turn.cancelled || turn.timeout) return;
    turn.timeout = timeout;
    turn.cancelled = !timeout;
    const { session } = turn;
    if (!session || session.closed) return;
    if (!session.pending?.onUpdate) {
      this.closeSession(session.id);
      return;
    }
    this.write(session, {
      jsonrpc: "2.0",
      method: "session/cancel",
      params: { sessionId: session.acpSessionId },
    });
    clearTimeout(session.pending.timer);
    session.pending.timer = setTimeout(() => {
      this.failSession(session, timeout ?? new Error("Session cancelled."));
    }, this.cancelGraceMs);
  }

  cancelTurn(targetReqId, sessionId) {
    const turn = this.activeTurns.get(targetReqId) ?? this.sessions.get(sessionId)?.turn;
    if (!turn) return false;
    this.stopTurn(turn);
    return true;
  }

  closeSession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    this.failSession(session, new Error("Session closed."));
    return true;
  }

  async dispose() {
    this.disposed = true;
    clearInterval(this.sweepTimer);
    const exits = [];
    for (const session of this.sessions.values()) {
      this.closeSession(session.id);
      exits.push(session.exited);
    }
    await Promise.all(exits);
  }
}
