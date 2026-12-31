import { agentTurnPrompt, readAgentError } from "./agent-targets";
import type {
  AcpAgentTarget,
  AcpDiscoveryResult,
  AgentArtifact,
  AgentClientAdapter,
  AgentRunTurnRequest,
  AgentRunTurnResult,
  AgentStreamEvent,
  AgentToolStep,
} from "./agent-types";

function defaultFetch(
  ...args: Parameters<typeof fetch>
): ReturnType<typeof fetch> {
  return fetch(...args);
}

export type CreateHttpAcpClientOptions = {
  endpoint: string;
  fetchImpl?: typeof fetch;
};

export type HttpAcpClient = AgentClientAdapter<AcpAgentTarget> & {
  discover: (signal?: AbortSignal) => Promise<AcpDiscoveryResult>;
  closeSession: (sessionId: string) => Promise<void>;
};

const finalStatuses = ["input-required", "completed", "failed", "canceled"];
const statuses = [...finalStatuses, "idle", "connecting", "submitted", "working"];

function isAcpEvent(event: AgentStreamEvent): boolean {
  switch (event?.type) {
    case "session":
      return typeof event.sessionId === "string";
    case "status":
      return statuses.includes(event.status);
    case "notice":
    case "error":
      return typeof event.message === "string";
    case "thought":
    case "text":
      return typeof event.delta === "string";
    case "tool":
      return typeof event.step?.id === "string" &&
        typeof event.step.title === "string" &&
        ["running", "completed", "failed"].includes(event.step.status);
    case "artifact":
      return typeof event.artifact?.id === "string";
    case "done":
      return finalStatuses.includes(event.status) &&
        (event.text === undefined || typeof event.text === "string");
    default:
      return false;
  }
}

async function readNdjsonStream(
  stream: ReadableStream<Uint8Array>,
  onLine: (event: AgentStreamEvent) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";

  const emitLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: AgentStreamEvent;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Local ACP stream interrupted by invalid JSON.");
    }
    if (!isAcpEvent(parsed)) {
      throw new Error("Local ACP stream interrupted by a malformed event.");
    }
    onLine(parsed);
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        emitLine(line);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) emitLine(buffer);
  } catch (err) {
    void reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
}

export function createHttpAcpClient(
  options: CreateHttpAcpClientOptions,
): HttpAcpClient {
  const fetchImpl = options.fetchImpl ?? defaultFetch;
  const endpoint = options.endpoint;

  return {
    discover: async (signal?: AbortSignal): Promise<AcpDiscoveryResult> => {
      try {
        const resp = await fetchImpl(endpoint, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal,
        });
        if (!resp.ok) {
          const reason = await readAgentError(resp, `Local ACP bridge unavailable (${resp.status}).`);
          return { available: false, providers: [], reason };
        }
        const data = (await resp.json()) as Partial<AcpDiscoveryResult>;
        return {
          available: Boolean(data.available),
          ...(typeof data.workspaceDir === "string"
            ? { workspaceDir: data.workspaceDir }
            : {}),
          providers: Array.isArray(data.providers) ? data.providers : [],
          ...(typeof data.reason === "string" ? { reason: data.reason } : {}),
        };
      } catch (err) {
        return {
          available: false,
          providers: [],
          reason:
            err instanceof Error
              ? err.message
              : "Local ACP bridge is not reachable.",
        };
      }
    },

    sendTurn: async (
      request: AgentRunTurnRequest<AcpAgentTarget>,
    ): Promise<AgentRunTurnResult> => {
      const prompt = agentTurnPrompt(request);
      let done: Extract<AgentStreamEvent, { type: "done" }> | undefined;
      let text = "";
      let sessionId = request.sessionId;
      let errorMsg: string | undefined;
      const thoughts: string[] = [];
      const tools = new Map<string, AgentToolStep>();
      const artifacts = new Map<string, AgentArtifact>();

      request.onEvent?.({ type: "status", status: "connecting" });

      try {
        const resp = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/x-ndjson, application/json",
          },
          body: JSON.stringify({
            action: "prompt",
            providerId: request.target.providerId,
            ...(request.target.cwd ? { cwd: request.target.cwd } : {}),
            ...(request.target.model ? { model: request.target.model } : {}),
            permissionMode: request.target.permissionMode ?? "workspace-write",
            ...(request.sessionId ? { sessionId: request.sessionId } : {}),
            prompt,
            ...(request.feedback?.structured
              ? { structured: request.feedback.structured }
              : {}),
            ...(request.feedback?.attachments?.length
              ? { attachments: request.feedback.attachments }
              : {}),
          }),
          signal: request.signal,
        });

        if (!resp.ok) {
          throw new Error(await readAgentError(resp, `Local ACP request failed (${resp.status}).`));
        }

        if (!resp.body) {
          throw new Error("Local ACP stream interrupted before completion.");
        }

        await readNdjsonStream(resp.body, (ev) => {
          if (done) throw new Error("Local ACP stream interrupted by an event after completion.");
          if (ev.type === "session" && ev.sessionId) {
            sessionId = ev.sessionId;
          } else if (ev.type === "thought") {
            thoughts.push(ev.delta);
          } else if (ev.type === "text") {
            text = ev.replace ? ev.delta : text + ev.delta;
          } else if (ev.type === "tool") {
            tools.set(ev.step.id, ev.step);
          } else if (ev.type === "artifact") {
            const prev = artifacts.get(ev.artifact.id);
            artifacts.set(ev.artifact.id, {
              ...prev,
              ...ev.artifact,
              ...(ev.append && prev?.text && ev.artifact.text
                ? { text: prev.text + ev.artifact.text }
                : {}),
            });
          } else if (ev.type === "error") {
            errorMsg = ev.message;
          } else if (ev.type === "done") {
            done = ev;
            if (ev.text && !text) text = ev.text;
            return;
          }
          request.onEvent?.(ev);
        });

        if (!done) throw new Error(errorMsg || "Local ACP stream interrupted before completion.");
      } catch (err) {
        const canceled = request.signal?.aborted;
        const message = canceled ? "Canceled"
          : err instanceof Error ? err.message
          : "Local ACP request failed.";
        if (!canceled && message !== errorMsg) {
          request.onEvent?.({ type: "error", message });
        }
        errorMsg = message;
        done = { type: "done", status: canceled ? "canceled" : "failed", ...(text ? { text } : {}) };
      }
      request.onEvent?.(done);
      return {
        status: done.status,
        text,
        thoughts,
        tools: [...tools.values()],
        artifacts: [...artifacts.values()],
        ...(sessionId ? { sessionId } : {}),
        usedTransport: "local-acp",
        ...(errorMsg ? { error: errorMsg } : {}),
      };
    },

    cancel: async ({ sessionId }) => {
      if (!sessionId) return;
      await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel", sessionId }),
      }).catch(() => {
        /* Ignore best-effort cancel failures. */
      });
    },

    closeSession: async (sessionId: string) => {
      if (!sessionId) return;
      await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close", sessionId }),
      }).catch(() => {
        /* Ignore best-effort close failures. */
      });
    },
  };
}
