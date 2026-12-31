import { agentTurnPrompt, readAgentError } from "./agent-targets";
import { randomId } from "./id";
import type {
  A2aAgentCardSummary,
  A2aAgentTarget,
  A2aSkillSummary,
  AgentArtifact,
  AgentAuthConfig,
  AgentClientAdapter,
  AgentRunStatus,
  AgentRunTurnRequest,
  AgentRunTurnResult,
  AgentStreamEvent,
} from "./agent-types";

function defaultFetch(
  ...args: Parameters<typeof fetch>
): ReturnType<typeof fetch> {
  return fetch(...args);
}

export function buildAuthHeaders(
  auth?: AgentAuthConfig,
): Record<string, string> {
  const value = credential(auth);
  if (!value) return {};
  return auth?.kind === "header"
    ? { [auth.headerName.trim()]: value }
    : { Authorization: `Bearer ${value}` };
}

function credential(auth?: AgentAuthConfig): string {
  if (auth?.kind === "bearer") return auth.token.trim();
  if (auth?.kind === "header" && auth.headerName.trim()) return auth.value.trim();
  return "";
}

function redactText(text: string, auth?: AgentAuthConfig): string {
  const secret = credential(auth);
  if (!secret || !text) return text;
  return text.replaceAll(secret, "[redacted]");
}

function redactData(value: unknown, secret: string, depth = 0): unknown {
  if (!secret || depth > 32) return value;
  if (typeof value === "string") return value.replaceAll(secret, "[redacted]");
  if (Array.isArray(value)) return value.map((item) => redactData(item, secret, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k.replaceAll(secret, "[redacted]")] = redactData(v, secret, depth + 1);
    }
    return out;
  }
  return value;
}

function errorText(message: string, auth?: AgentAuthConfig): string {
  // Redact before truncating so a token crossing the display limit isn't exposed.
  return redactText(message, auth).slice(0, 300);
}

function redactCard(card: A2aAgentCardSummary, auth?: AgentAuthConfig): A2aAgentCardSummary {
  const secret = credential(auth);
  if (!secret) return card;
  return {
    ...card,
    name: redactText(card.name, auth),
    ...(card.description ? { description: redactText(card.description, auth) } : {}),
    ...(card.version ? { version: redactText(card.version, auth) } : {}),
    skills: card.skills.map((skill) => ({
      id: redactText(skill.id, auth),
      ...(skill.name ? { name: redactText(skill.name, auth) } : {}),
      ...(skill.description ? { description: redactText(skill.description, auth) } : {}),
    })),
    ...(card.raw !== undefined ? { raw: redactData(card.raw, secret) } : {}),
  };
}

function jsonRpcInterface(card: Record<string, unknown>) {
  // v1 advertises the version on each interface. In 0.3 it belongs to the card.
  const interfaces: Array<{
    url?: unknown;
    protocolBinding?: unknown;
    transport?: unknown;
    protocolVersion?: unknown;
  }> = Array.isArray(card.supportedInterfaces)
    ? card.supportedInterfaces
    : [
        { url: card.url, transport: card.preferredTransport ?? "JSONRPC" },
        ...(Array.isArray(card.additionalInterfaces) ? card.additionalInterfaces : []),
      ];
  for (const iface of interfaces) {
    if (typeof iface?.url !== "string" || !iface.url.trim()) continue;
    const binding = iface.protocolBinding ?? iface.transport;
    if (typeof binding !== "string" || binding.toUpperCase() !== "JSONRPC") continue;
    const version = iface.protocolVersion ?? card.protocolVersion;
    const protocolVersion = typeof version === "string" ? version.trim() : "";
    if (protocolVersion && !/^(?:0\.3|1\.0)(?:\.\d+)?$/.test(protocolVersion)) continue;
    return { url: iface.url.trim(), protocolVersion };
  }
  throw new Error("The agent card has no supported JSON-RPC interface (A2A 0.3 or 1.0).");
}

export function a2aRpcChangesOrigin(url: string | URL, rpcUrl: string | URL): boolean {
  const source = url instanceof URL ? url : new URL(url);
  const destination = rpcUrl instanceof URL ? rpcUrl : new URL(rpcUrl);
  return source.origin !== destination.origin;
}

function usesV1(target: A2aAgentTarget): boolean {
  return target.protocolVersion?.startsWith("1.") ?? false;
}

function normalizeSkills(rawSkills: unknown): A2aSkillSummary[] {
  if (!Array.isArray(rawSkills)) return [];
  const out: A2aSkillSummary[] = [];
  for (const item of rawSkills) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id =
      typeof rec.id === "string" && rec.id.trim()
        ? rec.id.trim()
        : typeof rec.name === "string" && rec.name.trim()
          ? rec.name.trim()
          : "";
    if (!id) continue;
    out.push({
      id,
      ...(typeof rec.name === "string" && rec.name.trim()
        ? { name: rec.name.trim() }
        : {}),
      ...(typeof rec.description === "string" && rec.description.trim()
        ? { description: rec.description.trim() }
        : {}),
    });
  }
  return out;
}

export function parseA2aAgentCard(
  raw: unknown,
  baseUrl: string,
): A2aAgentCardSummary {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid A2A agent card: expected a JSON object.");
  }
  const card = raw as Record<string, unknown>;
  const name =
    typeof card.name === "string" && card.name.trim()
      ? card.name.trim()
      : "A2A Agent";
  const description =
    typeof card.description === "string" && card.description.trim()
      ? card.description.trim()
      : undefined;
  const version =
    typeof card.version === "string" && card.version.trim()
      ? card.version.trim()
      : undefined;
  const capabilities =
    card.capabilities && typeof card.capabilities === "object"
      ? (card.capabilities as Record<string, unknown>)
      : undefined;
  const streaming = Boolean(capabilities?.streaming);

  const { url, protocolVersion } = jsonRpcInterface(card);
  const rpcUrl = new URL(url, baseUrl).href;

  return {
    name,
    ...(description ? { description } : {}),
    ...(version ? { version } : {}),
    rpcUrl,
    ...(protocolVersion ? { protocolVersion } : {}),
    streaming,
    skills: normalizeSkills(card.skills),
    raw,
  };
}

export type DiscoverA2aOptions = {
  auth?: AgentAuthConfig;
  transportMode?: "auto" | "direct" | "proxy";
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

export async function discoverA2aAgentCard(
  baseUrl: string,
  options: DiscoverA2aOptions = {},
): Promise<{ card: A2aAgentCardSummary; usedTransport: "direct" | "proxy" }> {
  const trimmed = baseUrl.trim();
  if (!trimmed) throw new Error("Enter an A2A agent URL.");
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const mode = options.transportMode ?? "auto";
  const { auth, signal } = options;

  try {
    const base = new URL(trimmed);
    const checkOrigin = (card: A2aAgentCardSummary) => {
      if (credential(auth) && a2aRpcChangesOrigin(base, new URL(card.rpcUrl, base))) {
        throw new Error(
          `The card lists a different origin. Enter ${card.rpcUrl} as the agent URL to use credentials there.`,
        );
      }
      return card;
    };

    let lastError: unknown;
    if (mode !== "proxy") {
      const candidates = /\.json$/i.test(base.pathname)
        ? [trimmed]
        : ["agent-card.json", "agent.json"].map((file) => {
            const url = new URL(base);
            url.pathname = `${base.pathname.replace(/\/+$/, "")}/.well-known/${file}`;
            return url.href;
          });
      for (const candidate of candidates) {
        let raw: unknown;
        try {
          const response = await fetchImpl(candidate, {
            method: "GET",
            redirect: "error",
            headers: { Accept: "application/json", ...buildAuthHeaders(auth) },
            signal,
          });
          if (!response.ok) {
            void response.body?.cancel().catch(() => {});
            throw new Error(`Could not fetch agent card at ${candidate} (${response.status}).`);
          }
          raw = await response.json();
        } catch (err) {
          if (signal?.aborted) throw err;
          lastError = err;
          continue;
        }
        // Once a card is found, don't bypass its security or binding checks by retrying.
        const card = redactCard(checkOrigin(parseA2aAgentCard(raw, trimmed)), auth);
        return { card, usedTransport: "direct" };
      }
    }

    if (mode === "direct" || !options.proxyUrl) {
      if (mode === "proxy") throw new Error("A2A proxy URL is not configured.");
      throw lastError;
    }
    const response = await fetchImpl(options.proxyUrl, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "discover", url: trimmed, auth }),
      signal,
    });
    if (!response.ok) {
      throw new Error(await readAgentError(response, `Discovery failed (${response.status})`));
    }
    const data = await response.json();
    const card = typeof data?.card?.rpcUrl === "string" && typeof data.card.name === "string"
      ? data.card as A2aAgentCardSummary
      : parseA2aAgentCard(data?.card ?? data, trimmed);
    return { card: redactCard(checkOrigin(card), auth), usedTransport: "proxy" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not discover A2A agent card.";
    throw new Error(errorText(message, auth));
  }
}

export async function parseSseStream(
  stream: ReadableStream<Uint8Array>,
  onData: (data: string) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let line = "";
  let afterCr = false;
  const data: string[] = [];

  const finishLine = () => {
    if (line === "" && data.length > 0) {
      const payload = data.join("\n").trim();
      data.length = 0;
      if (payload !== "[DONE]") onData(payload);
    } else if (line === "data" || line.startsWith("data:")) {
      data.push(line.slice(5).replace(/^ /, ""));
    }
    line = "";
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      let start = 0;
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];
        // A CR ends the line immediately. A following LF, even in the next chunk, is part of it.
        if (ch === "\n" || ch === "\r") {
          if (ch !== "\n" || !afterCr) {
            line += chunk.slice(start, i);
            finishLine();
          }
          start = i + 1;
        }
        afterCr = ch === "\r";
      }
      line += chunk.slice(start);
    }
    line += decoder.decode();
    if (data.length || line) throw new Error("A2A stream interrupted during an event.");
  } catch (err) {
    void reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
}

function splitDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!m) return null;
  return { mimeType: m[1]!, base64: m[2]! };
}

export function buildA2aFeedbackMessage(
  request: AgentRunTurnRequest<A2aAgentTarget>,
  generateId: () => string = randomId,
): Record<string, unknown> {
  const v1 = usesV1(request.target);
  const text = agentTurnPrompt(request);
  const parts: Array<Record<string, unknown>> = [v1 ? { text } : { kind: "text", text }];
  const data = request.feedback?.structured;
  if (data) parts.push(v1 ? { data, mediaType: "application/json" } : { kind: "data", data });

  for (const att of request.feedback?.attachments ?? []) {
    if (att.kind !== "image") continue;
    const split = splitDataUrl(att.dataUrl);
    if (!split) continue;
    const name = att.name ?? "page-screenshot.png";
    const mimeType = att.mimeType || split.mimeType;
    parts.push(v1
      ? { filename: name, mediaType: mimeType, raw: split.base64 }
      : { kind: "file", file: { name, mimeType, bytes: split.base64 } });
  }

  return {
    messageId: generateId(),
    ...(v1 ? { role: "ROLE_USER" } : { kind: "message", role: "user" }),
    parts,
    ...(request.contextId ? { contextId: request.contextId } : {}),
    ...(request.taskId ? { taskId: request.taskId } : {}),
  };
}

export function normalizeA2aState(raw?: string): AgentRunStatus {
  if (!raw) return "working";
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^task_state_/, "")
    .replace(/_/g, "-");
  switch (cleaned) {
    case "submitted":
      return "submitted";
    case "working":
      return "working";
    case "auth-required":
    case "input-required":
      return "input-required";
    case "completed":
    case "done":
      return "completed";
    case "failed":
    case "rejected":
    case "error":
      return "failed";
    case "canceled":
    case "cancelled":
      return "canceled";
    default:
      return "failed";
  }
}

function extractPartsContent(parts: unknown): {
  text: string;
  data: unknown[];
  files: Array<{ name?: string; mimeType?: string; uri?: string }>;
} {
  if (!Array.isArray(parts)) {
    return { text: "", data: [], files: [] };
  }
  const textParts: string[] = [];
  const data: unknown[] = [];
  const files: Array<{ name?: string; mimeType?: string; uri?: string }> = [];

  for (const rawPart of parts) {
    const part = rawPart as Record<string, unknown>;
    if (!part || typeof part !== "object") throw new Error("Invalid A2A message part.");
    if (typeof part.text === "string") {
      textParts.push(part.text);
    } else if ("data" in part) {
      data.push(part.data);
    } else if (
      (part.file && typeof part.file === "object") ||
      typeof part.url === "string" || typeof part.raw === "string"
    ) {
      const file = (part.file ?? part) as Record<string, unknown>;
      const name = file.filename ?? file.name;
      const mimeType = file.mediaType ?? file.mimeType;
      const uri = file.url ?? file.uri;
      files.push({
        ...(typeof name === "string" ? { name } : {}),
        ...(typeof mimeType === "string" ? { mimeType } : {}),
        ...(typeof uri === "string" ? { uri } : {}),
      });
    } else {
      throw new Error("Invalid A2A message part.");
    }
  }

  return { text: textParts.join(""), data, files };
}

export type A2aAccumulatorState = {
  status: AgentRunStatus;
  text: string;
  lastMessageText: string;
  artifacts: Map<string, AgentArtifact>;
  contextId?: string;
  taskId?: string;
  emittedSessionKey?: string;
};

function emitSessionIfChanged(
  state: A2aAccumulatorState,
  onEvent: ((ev: AgentStreamEvent) => void) | undefined,
) {
  const key = `${state.contextId ?? ""}|${state.taskId ?? ""}`;
  if (key === "|" || key === state.emittedSessionKey) return;
  state.emittedSessionKey = key;
  onEvent?.({
    type: "session",
    ...(state.contextId ? { contextId: state.contextId } : {}),
    ...(state.taskId ? { taskId: state.taskId } : {}),
  });
}

function appendMessage(
  text: string,
  state: A2aAccumulatorState,
  onEvent?: (ev: AgentStreamEvent) => void,
) {
  if (!text || text === state.lastMessageText) return;
  const delta = state.text ? `\n\n${text}` : text;
  state.text += delta;
  state.lastMessageText = text;
  onEvent?.({ type: "text", delta });
}

function applyArtifact(
  rawArtifact: Record<string, unknown>,
  append: boolean,
  state: A2aAccumulatorState,
  onEvent: ((ev: AgentStreamEvent) => void) | undefined,
  auth?: AgentAuthConfig,
) {
  const secret = credential(auth);
  const rawId =
    typeof rawArtifact.artifactId === "string" && rawArtifact.artifactId
      ? rawArtifact.artifactId
      : typeof rawArtifact.id === "string" && rawArtifact.id
        ? rawArtifact.id
        : typeof rawArtifact.name === "string" && rawArtifact.name
          ? rawArtifact.name
          : `artifact-${state.artifacts.size + 1}`;
  const id = redactText(rawId, auth);
  const extracted = extractPartsContent(rawArtifact.parts);
  const existing = state.artifacts.get(id);
  const chunkText = redactText(extracted.text, auth);
  const nextText =
    append && existing?.text
      ? redactText(existing.text + extracted.text, auth)
      : chunkText || existing?.text;
  const canAppend = Boolean(
    append && existing?.text && extracted.text && nextText === existing.text + chunkText,
  );
  const nextData =
    extracted.data.length === 1
      ? redactData(extracted.data[0], secret)
      : extracted.data.length > 1
        ? redactData(extracted.data, secret)
        : existing?.data;
  const firstFile = extracted.files[0];

  const artifact: AgentArtifact = {
    id,
    ...(typeof rawArtifact.name === "string"
      ? { name: redactText(rawArtifact.name, auth) }
      : existing?.name
        ? { name: existing.name }
        : firstFile?.name
          ? { name: redactText(firstFile.name, auth) }
          : {}),
    ...(firstFile?.mimeType
      ? { mimeType: redactText(firstFile.mimeType, auth) }
      : existing?.mimeType
        ? { mimeType: existing.mimeType }
        : {}),
    ...(nextText ? { text: nextText } : {}),
    ...(nextData !== undefined ? { data: nextData } : {}),
    ...(firstFile?.uri
      ? { uri: redactText(firstFile.uri, auth) }
      : existing?.uri
        ? { uri: existing.uri }
        : {}),
  };

  state.artifacts.set(id, artifact);
  onEvent?.({
    type: "artifact",
    artifact: canAppend ? { ...artifact, text: chunkText } : artifact,
    ...(canAppend ? { append: true } : {}),
  });
}

type RpcPayload = {
  kind?: string;
  id?: string;
  taskId?: string;
  contextId?: string;
  parts?: unknown[];
  status?: { state?: string; message?: { parts?: unknown[] } };
  history?: Array<{ role?: string; parts?: unknown[] }>;
  artifacts?: Array<Record<string, unknown>>;
  artifact?: Record<string, unknown>;
  append?: boolean;
  task?: RpcPayload;
  message?: RpcPayload;
  statusUpdate?: RpcPayload;
  artifactUpdate?: RpcPayload;
};

export function processA2aPayload(
  rawResult: unknown,
  state: A2aAccumulatorState,
  onEvent?: (ev: AgentStreamEvent) => void,
  auth?: AgentAuthConfig,
): void {
  const result = rawResult as RpcPayload;
  if (!result || typeof result !== "object") throw new Error("Invalid A2A result.");

  // v1 wraps each event. v0.3 uses a flat kind, and GetTask returns the task itself.
  const payload = result.task ?? result.statusUpdate ?? result.artifactUpdate ?? result.message ?? result;
  const kind = result.task ? "task"
    : result.statusUpdate ? "status-update"
    : result.artifactUpdate ? "artifact-update"
    : result.message ? "message"
    : result.kind ?? (result.status && result.id ? "task" : "message");
  const taskId = kind === "task" ? payload.id : payload.taskId;
  if (typeof taskId === "string" && taskId) state.taskId = taskId;
  if (typeof payload.contextId === "string" && payload.contextId) state.contextId = payload.contextId;
  emitSessionIfChanged(state, onEvent);

  if (kind === "message" && Array.isArray(payload.parts) && payload.parts.length) {
    appendMessage(redactText(extractPartsContent(payload.parts).text, auth), state, onEvent);
    state.status = "completed";
    return;
  }
  if (kind === "artifact-update" && Array.isArray(payload.artifact?.parts)) {
    applyArtifact(payload.artifact, Boolean(payload.append), state, onEvent, auth);
    return;
  }
  const status = payload.status;
  if ((kind !== "task" && kind !== "status-update") ||
      typeof status?.state !== "string" || !status.state.trim()) {
    throw new Error("Invalid A2A task or message.");
  }

  state.status = normalizeA2aState(status.state);
  const failed = state.status === "failed";
  const text = extractPartsContent(status.message?.parts).text;
  const message = failed ? errorText(text, auth) : redactText(text, auth);
  onEvent?.({ type: "status", status: state.status, ...(message ? { message } : {}) });
  appendMessage(message, state, onEvent);

  if (kind !== "task") return;
  for (const artifact of payload.artifacts ?? []) {
    applyArtifact(artifact, false, state, onEvent, auth);
  }
  if (!message && Array.isArray(payload.history) && (!state.text || state.status === "completed")) {
    const last = payload.history.findLast((m) => m.role === "agent" || m.role === "ROLE_AGENT");
    if (last) {
      const historyText = extractPartsContent(last.parts).text;
      appendMessage(failed ? errorText(historyText, auth) : redactText(historyText, auth), state, onEvent);
    }
  }
}

export type CreateA2aClientOptions = {
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
  generateId?: () => string;
};

const methods = {
  legacy: { stream: "message/stream", send: "message/send", get: "tasks/get", cancel: "tasks/cancel" },
  v1: { stream: "SendStreamingMessage", send: "SendMessage", get: "GetTask", cancel: "CancelTask" },
};

class A2aMethodNotSupportedError extends Error {}

function waitForPoll(delay: number, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", abort);
    resolve();
  }, delay);
  function abort() {
    clearTimeout(timer);
    reject(signal?.reason);
  }
  signal?.addEventListener("abort", abort, { once: true });
  return promise;
}

export function createA2aClient(
  options: CreateA2aClientOptions = {},
): AgentClientAdapter<A2aAgentTarget> {
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const generateId = options.generateId ?? randomId;

  const postRpc = async (
    target: A2aAgentTarget,
    operation: keyof typeof methods.v1,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ response: Response; usedTransport: "direct" | "proxy" }> => {
    const rpcUrl = target.rpcUrl || target.url;
    const mode = target.transportMode ?? "auto";
    const v1 = usesV1(target);
    const stream = operation === "stream";
    const rpcBody = {
      jsonrpc: "2.0",
      id: generateId(),
      method: (v1 ? methods.v1 : methods.legacy)[operation],
      params,
    };
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (v1) headers["A2A-Version"] = "1.0";

    const viaProxy = async () => {
      if (!options.proxyUrl) {
        throw new Error("A2A proxy URL is not configured.");
      }
      const response = await fetchImpl(options.proxyUrl, {
        method: "POST",
        redirect: "error",
        headers,
        body: JSON.stringify({
          action: "rpc",
          url: rpcUrl,
          ...(target.auth ? { auth: target.auth } : {}),
          body: rpcBody,
          stream,
        }),
        signal,
      });
      return { response, usedTransport: "proxy" as const };
    };

    if (mode === "proxy") {
      return viaProxy();
    }

    try {
      const response = await fetchImpl(rpcUrl, {
        method: "POST",
        redirect: "error",
        headers: {
          ...headers,
          Accept: stream ? "text/event-stream, application/json" : "application/json",
          ...buildAuthHeaders(target.auth),
        },
        body: JSON.stringify(rpcBody),
        signal,
      });
      if (response.type === "opaque" && mode === "auto" && options.proxyUrl) {
        return viaProxy();
      }
      return { response, usedTransport: "direct" };
    } catch (err) {
      if (signal?.aborted) throw err;
      if (mode === "auto" && options.proxyUrl) {
        return viaProxy();
      }
      throw err;
    }
  };

  return {
    sendTurn: async (request): Promise<AgentRunTurnResult> => {
      const { target, signal, onEvent } = request;
      const state: A2aAccumulatorState = {
        status: "connecting",
        text: "",
        lastMessageText: "",
        artifacts: new Map(),
        contextId: request.contextId,
        taskId: request.taskId,
      };
      let usedTransport: "direct" | "proxy" = "direct";
      let error: string | undefined;
      onEvent?.({ type: "status", status: "connecting" });

      const execute = async (
        operation: "stream" | "send" | "get",
        params: Record<string, unknown>,
      ) => {
        signal?.throwIfAborted();
        const rpc = await postRpc(target, operation, params, signal);
        usedTransport = rpc.usedTransport;
        const { response } = rpc;
        if (!response.ok) {
          if (operation === "stream" && response.status === 405) {
            void response.body?.cancel().catch(() => {});
            throw new A2aMethodNotSupportedError();
          }
          throw new Error(await readAgentError(response, `A2A request failed (${response.status})`));
        }

        let received = false;
        const consume = (frame: {
          jsonrpc?: string;
          error?: { code?: number; message?: string };
          result?: RpcPayload;
        }) => {
          if (!frame || (frame.jsonrpc !== undefined && frame.jsonrpc !== "2.0") ||
              (frame.result !== undefined && frame.error !== undefined)) {
            throw new Error("Invalid A2A JSON-RPC response.");
          }
          if (frame.error) {
            if (!received && operation === "stream" && frame.error.code === -32601) {
              throw new A2aMethodNotSupportedError();
            }
            const message = frame.error.message;
            throw new Error(typeof message === "string" && message ? message : "A2A RPC error.");
          }
          if (operation === "get") {
            const task = frame.result?.task ?? frame.result;
            if (!task?.status || task.id !== params.id) {
              throw new Error("Invalid A2A task response.");
            }
          }
          processA2aPayload(frame.result, state, onEvent, target.auth);
          received = true;
        };

        if (response.headers.get("content-type")?.includes("text/event-stream")) {
          if (!response.body) throw new Error("Empty A2A stream.");
          await parseSseStream(response.body, (data) => {
            let frame;
            try {
              frame = JSON.parse(data);
            } catch {
              throw new Error("Invalid JSON in A2A stream.");
            }
            consume(frame);
          });
          if (!received || state.status === "connecting") {
            throw new Error("A2A stream interrupted before a task or message arrived.");
          }
        } else {
          consume(await response.json());
          if (state.status === "connecting") throw new Error("Missing A2A task or message.");
        }
        signal?.throwIfAborted();
      };

      try {
        const params = { message: buildA2aFeedbackMessage(request, generateId) };
        try {
          await execute(target.streaming !== false ? "stream" : "send", params);
        } catch (err) {
          if (!(err instanceof A2aMethodNotSupportedError)) throw err;
          await execute("send", params);
        }
        let delay = 250;
        while (state.status === "submitted" || state.status === "working") {
          if (!state.taskId) throw new Error("Cannot check the unfinished A2A task without a task ID.");
          await waitForPoll(delay, signal);
          await execute("get", { id: state.taskId });
          delay = Math.min(delay * 2, 4000);
        }
      } catch (err) {
        state.status = signal?.aborted ? "canceled" : "failed";
        error = signal?.aborted
          ? "Canceled"
          : errorText(err instanceof Error ? err.message : "A2A request failed.", target.auth);
        if (!signal?.aborted) onEvent?.({ type: "error", message: error });
      }
      onEvent?.({ type: "done", status: state.status, ...(state.text ? { text: state.text } : {}) });
      return {
        status: state.status,
        text: state.text,
        thoughts: [],
        tools: [],
        artifacts: [...state.artifacts.values()],
        ...(state.contextId ? { contextId: state.contextId } : {}),
        ...(state.status === "input-required" && state.taskId ? { taskId: state.taskId } : {}),
        usedTransport,
        ...(error ? { error } : {}),
      };
    },

    cancel: async ({ target, taskId }) => {
      if (!taskId) return;
      try {
        const { response } = await postRpc(target, "cancel", { id: taskId });
        await response.body?.cancel();
      } catch {
        /* Ignore best-effort cancel errors. */
      }
    },
  };
}
