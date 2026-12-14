import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AgentInterruptedError } from "./agent-abort";
import { c2cEnv } from "./env.mjs";
import { getPlatformContext } from "./platform/context";

export type LocalLlmJob = {
  id: string;
  scopeKey: string;
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
};

export type LocalLlmBridgeHeartbeat = {
  seenAt: number;
  extReachable: boolean;
  hasPermission: boolean;
  version?: string;
};

type PendingLocalLlmJob = {
  job: LocalLlmJob;
  resolve: (value: {
    status: number;
    ok: boolean;
    headers: Headers;
    text: string;
  }) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  fullTimeoutMs: number;
  promoted: boolean;
  createdAt: number;
  cleanupAbort?: () => void;
};

const shared = globalThis as typeof globalThis & {
  duoLocalLlmJobs?: Map<string, PendingLocalLlmJob>;
  duoLocalLlmHeartbeats?: Map<string, LocalLlmBridgeHeartbeat>;
};

const jobs = (shared.duoLocalLlmJobs ??= new Map<string, PendingLocalLlmJob>());
const heartbeats = (shared.duoLocalLlmHeartbeats ??= new Map<
  string,
  LocalLlmBridgeHeartbeat
>());

export function localLlmBridgeScopeKey(): string {
  const ctx = getPlatformContext();
  const tenant = ctx?.tenantId || "local";
  const profile = ctx?.practiceProfileId || "default";
  return `${tenant}::${profile}`;
}

export function localLlmDirectBypassEnabled(): boolean {
  return c2cEnv("LOCAL_LLM_DIRECT") === "1";
}

export function recordLocalLlmBridgePoll(
  scopeKey: string,
  status: {
    extReachable: boolean;
    hasPermission: boolean;
    version?: string;
  },
  now = Date.now(),
) {
  for (const [key, hb] of heartbeats) {
    if (now - hb.seenAt > 60_000) heartbeats.delete(key);
  }
  heartbeats.set(scopeKey, {
    seenAt: now,
    extReachable: status.extReachable,
    hasPermission: status.hasPermission,
    ...(status.version ? { version: status.version } : {}),
  });
}

export function getLocalLlmBridgeStatus(
  scopeKey = localLlmBridgeScopeKey(),
  now = Date.now(),
  ttlMs = 8_000,
): { active: boolean; heartbeat?: LocalLlmBridgeHeartbeat } {
  const hb = heartbeats.get(scopeKey);
  if (!hb || now - hb.seenAt > ttlMs) {
    return { active: false };
  }
  return { active: true, heartbeat: hb };
}

export function clearLocalLlmBridgeState() {
  for (const p of jobs.values()) {
    clearTimeout(p.timer);
    p.cleanupAbort?.();
  }
  jobs.clear();
  heartbeats.clear();
}

function rejectPending(id: string, err: Error) {
  const pending = jobs.get(id);
  if (!pending) return;
  jobs.delete(id);
  clearTimeout(pending.timer);
  pending.cleanupAbort?.();
  pending.reject(err);
}

export function requestLocalLlmViaBridge(
  req: {
    url: string;
    method: "GET" | "POST";
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
    signal?: AbortSignal;
  },
  opts?: { noBridgeTimeoutMs?: number; scopeKey?: string },
): Promise<{ status: number; ok: boolean; headers: Headers; text: string }> {
  if (req.signal?.aborted) {
    return Promise.reject(new AgentInterruptedError("Stopped by user.", true));
  }

  const scopeKey = opts?.scopeKey ?? localLlmBridgeScopeKey();
  const bridgeStatus = getLocalLlmBridgeStatus(scopeKey);
  if (bridgeStatus.active && bridgeStatus.heartbeat) {
    if (!bridgeStatus.heartbeat.extReachable) {
      return Promise.reject(
        Object.assign(
          new Error(
            "Local Ollama requires the Cue2Code Bridge browser extension. Install Cue2Code Bridge in Extension setup.",
          ),
          { code: "BRIDGE_NOT_DETECTED" },
        ),
      );
    }
    if (!bridgeStatus.heartbeat.hasPermission) {
      return Promise.reject(
        Object.assign(
          new Error(
            "Grant Local Ollama access in Cue2Code Bridge (Extension setup → Site access) before using localhost endpoints.",
          ),
          { code: "LOCAL_LLM_PERMISSION_MISSING" },
        ),
      );
    }
  }

  const id = randomUUID();
  const createdAt = Date.now();
  const fullTimeoutMs = Math.max(1_000, Math.round(req.timeoutMs));
  const noBridgeTimeoutMs = opts?.noBridgeTimeoutMs ?? 3_000;
  const promoted = bridgeStatus.active;
  const initialTimeout = promoted
    ? fullTimeoutMs
    : Math.min(fullTimeoutMs, noBridgeTimeoutMs);

  return new Promise((resolve, reject) => {
    const onTimeout = () => {
      const curr = jobs.get(id);
      const msg = curr?.promoted
        ? "Local Ollama request via Cue2Code Bridge timed out."
        : "Local Ollama requires an open Cue2Code browser tab with Cue2Code Bridge enabled. Open Extension setup and allow Local Ollama access.";
      rejectPending(id, new Error(msg));
    };

    const timer = setTimeout(onTimeout, initialTimeout);
    timer.unref?.();

    let cleanupAbort: (() => void) | undefined;
    if (req.signal) {
      const onAbort = () => {
        rejectPending(id, new AgentInterruptedError("Stopped by user.", true));
      };
      req.signal.addEventListener("abort", onAbort, { once: true });
      cleanupAbort = () => req.signal?.removeEventListener("abort", onAbort);
    }

    jobs.set(id, {
      job: {
        id,
        scopeKey,
        url: req.url,
        method: req.method,
        headers: req.headers,
        ...(req.body !== undefined ? { body: req.body } : {}),
        timeoutMs: fullTimeoutMs,
      },
      resolve,
      reject,
      timer,
      fullTimeoutMs,
      promoted,
      createdAt,
      cleanupAbort,
    });
  });
}

export function pendingLocalLlmJobs(
  scopeKey = localLlmBridgeScopeKey(),
): LocalLlmJob[] {
  const now = Date.now();
  const out: LocalLlmJob[] = [];
  for (const [id, p] of jobs) {
    if (p.job.scopeKey !== scopeKey) continue;
    if (!p.promoted) {
      clearTimeout(p.timer);
      p.promoted = true;
      const remaining = Math.max(100, p.fullTimeoutMs - (now - p.createdAt));
      p.timer = setTimeout(() => {
        rejectPending(
          id,
          new Error("Local Ollama request via Cue2Code Bridge timed out."),
        );
      }, remaining);
      p.timer.unref?.();
    }
    out.push(p.job);
  }
  return out;
}

export const localLlmReplySchema = z.object({
  id: z.string().uuid(),
  result: z
    .object({
      status: z.number().int().min(100).max(599),
      ok: z.boolean(),
      text: z.string().max(4_000_000),
      retryAfter: z.string().max(120).nullable().optional(),
    })
    .optional(),
  error: z.string().max(2000).optional(),
  errorCode: z.string().max(100).optional(),
});

export function completeLocalLlmJob(
  scopeKey: string,
  input: z.infer<typeof localLlmReplySchema>,
) {
  const pending = jobs.get(input.id);
  if (!pending || pending.job.scopeKey !== scopeKey) {
    throw new Error("Local AI request is no longer active.");
  }
  jobs.delete(input.id);
  clearTimeout(pending.timer);
  pending.cleanupAbort?.();

  if (input.error || !input.result) {
    const err = Object.assign(
      new Error(input.error ?? "Local AI request via extension failed."),
      input.errorCode ? { code: input.errorCode } : {},
    );
    pending.reject(err);
    return;
  }

  const headers = new Headers();
  if (input.result.retryAfter) {
    headers.set("retry-after", input.result.retryAfter);
  }
  pending.resolve({
    status: input.result.status,
    ok: input.result.ok,
    headers,
    text: input.result.text,
  });
}
