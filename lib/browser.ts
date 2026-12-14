import { openDB } from "idb";
import { preserveHydratedProblem } from "./client-problem-cache";
import { sameEvent } from "./recording";
import { applyPauseEvent } from "./assessment-time";
import type { Attempt, EvidenceEvent, JudgeJob } from "./types";
let dataGeneration: string | undefined;
export async function api(
  url: string,
  body?: unknown,
  options?: { signal?: AbortSignal },
) {
  const r = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(dataGeneration ? { "X-C2C-Data-Generation": dataGeneration } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: options?.signal,
  });
  const data = await r.json();
  const nextGeneration =
    r.headers.get("X-C2C-Data-Generation") ??
    r.headers.get("X-Duo-Data-Generation");
  if (
    dataGeneration &&
    nextGeneration &&
    nextGeneration !== dataGeneration &&
    !data.reloadRequired
  )
    throw new Error(
      "Your library changed. Reload this page to continue with the current data.",
    );
  if (nextGeneration) dataGeneration = nextGeneration;
  if (!r.ok)
    throw new Error(data.error ?? "The local app could not save this request.");
  return data;
}
export function apiKeepalive(url: string, body: unknown): void {
  if (typeof fetch !== "function") return;
  void fetch(url, {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
      ...(dataGeneration ? { "X-C2C-Data-Generation": dataGeneration } : {}),
    },
    body: JSON.stringify(body),
  }).catch(() => {});
}
export const DEV_EXTENSION_ID = "lodbloofininlhaelhppdkahkfiglmbm";
export const extensionId = DEV_EXTENSION_ID;

const VALID_EXTENSION_ID_RE = /^[a-p]{32}$/;
let activeExtensionId: string | null = null;

function readConfiguredExtensionIds(): string {
  try {
    return typeof process !== "undefined"
      ? (process.env.NEXT_PUBLIC_C2C_EXTENSION_ID ?? "")
      : "";
  } catch {
    return "";
  }
}

export function parseExtensionIds(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const part of raw.split(/[\s,]+/)) {
    const trimmed = part.trim();
    if (!trimmed || !VALID_EXTENSION_ID_RE.test(trimmed) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    ids.push(trimmed);
  }
  return ids;
}

export function getCandidateExtensionIds(
  configuredRaw: string = readConfiguredExtensionIds(),
): string[] {
  const configured = parseExtensionIds(configuredRaw);
  const candidates = [...configured];
  if (!candidates.includes(DEV_EXTENSION_ID)) {
    candidates.push(DEV_EXTENSION_ID);
  }
  if (activeExtensionId && candidates.includes(activeExtensionId)) {
    return [
      activeExtensionId,
      ...candidates.filter((id) => id !== activeExtensionId),
    ];
  }
  return candidates;
}

/** The published (store) extension ID this build was configured with, if any. */
export function getStoreExtensionId(
  configuredRaw: string = readConfiguredExtensionIds(),
): string | null {
  return (
    parseExtensionIds(configuredRaw).find((id) => id !== DEV_EXTENSION_ID) ??
    null
  );
}

export function getActiveExtensionId(
  configuredRaw?: string,
): string {
  return activeExtensionId ?? getCandidateExtensionIds(configuredRaw)[0];
}

export function resetActiveExtensionId(): void {
  activeExtensionId = null;
}

export function isMissingExtensionError(message: string): boolean {
  return /Could not establish connection|Receiving end does not exist|Invalid extension id/i.test(
    message,
  );
}

function sendToExtension<T = any>(
  chrome: any,
  targetId: string,
  op: string,
  args: Record<string, unknown>,
  timeoutMs = 45000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () =>
        reject(
          new Error(
            "The browser bridge did not respond. Check Settings → Connections before retrying.",
          ),
        ),
      timeoutMs,
    );
    chrome.runtime.sendMessage(
      targetId,
      { protocol: 1, op, args },
      (response: any) => {
        clearTimeout(timeout);
        // The runtime object goes away when the extension is removed or turned
        // off while a request is open; that is a missing extension, not a crash.
        const lastError = chrome.runtime?.lastError;
        if (lastError || (!chrome.runtime && !response)) {
          reject(
            new Error(
              lastError?.message ??
                "Could not establish connection. Receiving end does not exist.",
            ),
          );
          return;
        }
        try {
          resolve(readBridgeResponse(response));
        } catch (error) {
          reject(error);
        }
      },
    );
  });
}

function readBridgeResponse(response: any) {
  if (response?.ok) return response.data;
  const code = response?.errorCode ?? response?.error?.code;
  throw Object.assign(
    new Error(response?.error?.message ?? response?.error ?? "The browser bridge could not complete the request."),
    { code },
  );
}

export function isDesktopFirefox(userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent) {
  return /Firefox\//i.test(userAgent) && !/Android|Mobile|Tablet/i.test(userAgent);
}

function sendToFirefox<T>(op: string, args: Record<string, unknown>, timeoutMs = 45_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    const missing = setTimeout(() => finish(missingBridgeMessagingError()), 1_000);
    const timeout = setTimeout(() => finish(new Error("The browser bridge did not respond. Check Settings → Connections before retrying.")), timeoutMs);
    function finish(error: unknown, data?: T) {
      clearTimeout(missing);
      clearTimeout(timeout);
      port1.close();
      if (error) reject(error);
      else resolve(data as T);
    }
    port1.onmessage = ({ data }) => {
      clearTimeout(missing);
      if (data?.received === true) return;
      try {
        finish(undefined, readBridgeResponse(data));
      } catch (error) {
        finish(error);
      }
    };
    try {
      window.postMessage({ type: "cue2code:bridge-request", request: { protocol: 1, op, args } }, window.location.origin, [port2]);
    } catch (error) {
      port2.close();
      finish(error);
    }
  });
}

function missingBridgeMessagingError() {
  // Desktop Chromium can omit runtime.sendMessage until a matching extension is installed.
  const nav: (Navigator & { userAgentData?: { brands: { brand: string }[] } }) | undefined =
    typeof window === "undefined" ? undefined : window.navigator;
  const ua = nav?.userAgent ?? "";
  const chromium = nav?.userAgentData?.brands?.some(({ brand }) => brand === "Chromium") ||
    /(?:Chrome|Chromium|Dia)\//i.test(ua);
  const mobile = /Android|iPhone|iPad|iPod|(?:CriOS|FxiOS|EdgiOS)\//i.test(ua);
  const knownUnsupported = mobile || (!chromium && /Version\/.*Safari\//i.test(ua));
  if (knownUnsupported) {
    return Object.assign(new Error("Open Cue2Code in Chrome, Edge, or Firefox on desktop to use the bridge."), {
      code: "UNSUPPORTED_BRIDGE_BROWSER",
    });
  }
  return Object.assign(new Error("Cue2Code Bridge was not detected. Install or turn on the extension, then try again."), {
    code: "BRIDGE_NOT_DETECTED",
  });
}

export async function bridge<T = any>(
  op: string,
  args: Record<string, unknown> = {},
  options?: { timeoutMs?: number },
): Promise<T> {
  const timeoutMs = options?.timeoutMs;
  if (typeof window !== "undefined" && typeof window.postMessage === "function" && isDesktopFirefox(window.navigator.userAgent)) {
    return sendToFirefox<T>(op, args, timeoutMs);
  }
  const chrome =
    typeof window !== "undefined" ? (window as any).chrome : undefined;
  if (typeof chrome?.runtime?.sendMessage !== "function") {
    throw missingBridgeMessagingError();
  }
  const candidates = getCandidateExtensionIds();
  let lastError: unknown;
  for (const candidateId of candidates) {
    // An earlier candidate's failure can take the runtime object with it.
    if (typeof chrome.runtime?.sendMessage !== "function") {
      throw missingBridgeMessagingError();
    }
    try {
      const data = await sendToExtension<T>(chrome, candidateId, op, args, timeoutMs);
      activeExtensionId = candidateId;
      return data;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isMissingExtensionError(msg)) {
        lastError = err;
        continue;
      }
      // Extension itself answered (e.g. UNTRUSTED_CALLER or bridge rejection); keep it pinned and surface immediately.
      if (
        (err as { code?: string })?.code ||
        !/did not respond/i.test(msg)
      ) {
        activeExtensionId = candidateId;
      }
      throw err;
    }
  }
  activeExtensionId = null;
  throw lastError instanceof Error
    ? lastError
    : new Error("Could not establish connection. Receiving end does not exist.");
}
const buffer = () =>
  openDB("duoleetcode-recovery", 1, {
    upgrade(db) {
      db.createObjectStore("events", { keyPath: ["attemptId", "seq"] });
    },
  });
export class Recorder {
  attempt: Attempt;
  events: EvidenceEvent[];
  version: number;
  seq: number;
  originTime: number;
  wallTime = Date.now();
  lastTime = 0;
  saved = Promise.resolve();
  syncing?: Promise<void>;
  constructor(
    a: Attempt,
    serverTime: number,
    private onStatus: (s: string) => void,
  ) {
    this.attempt = a;
    this.events = [...a.events];
    this.seq = a.lastSeq;
    this.version = a.version;
    this.originTime = serverTime;
  }
  now() {
    // performance.now() can stop during OS sleep on some browsers. Evidence
    // must share the server's wall-clock basis; solving time is derived later.
    this.lastTime = Math.max(
      this.lastTime,
      this.originTime + Date.now() - this.wallTime,
    );
    return this.lastTime;
  }
  acceptAttempt(attempt: Attempt) {
    const problem = preserveHydratedProblem(
      attempt.problem,
      this.attempt?.problem,
    );
    this.attempt = {
      ...attempt,
      ...(problem !== attempt.problem ? { problem } : {}),
      pauses: [...attempt.pauses],
    };
    for (const e of this.events)
      if (e.seq > attempt.lastSeq) applyPauseEvent(this.attempt, e);
    return this.attempt;
  }
  async recover() {
    const db = await buffer();
    const rows = await db.getAll("events");
    for (const row of rows
      .filter((r) => r.attemptId === this.attempt.id)
      .sort((a, b) => a.seq - b.seq)) {
      const { attemptId, ...e } = row;
      if (e.seq <= this.attempt.lastSeq) {
        if (
          !sameEvent(
            this.attempt.events.find((server) => server.seq === e.seq),
            e as EvidenceEvent,
          )
        )
          throw new Error(
            "The browser recovery buffer conflicts with another saved edit. Keep this tab open; no recovery data has been discarded.",
          );
        await db.delete("events", [attemptId, e.seq]);
        continue;
      }
      if (e.seq > this.seq) {
        this.events.push(e as EvidenceEvent);
        this.seq = e.seq;
        if (e.version) this.version = e.version;
      }
    }
    this.acceptAttempt(this.attempt);
    await this.flush();
  }
  record(data: Omit<EvidenceEvent, "seq" | "at">) {
    const at =
      this.attempt.phase === "paused"
        ? this.now()
        : Math.min(this.now(), this.attempt.deadline);
    const e: EvidenceEvent = {
      ...data,
      seq: ++this.seq,
      at: Math.max(at, this.events.at(-1)?.at ?? this.attempt.createdAt),
    };
    if (e.type === "edit") e.version = ++this.version;
    this.events.push(e);
    this.attempt = { ...this.attempt, pauses: [...this.attempt.pauses] };
    applyPauseEvent(this.attempt, e);
    this.onStatus("Saving locally…");
    this.saved = this.saved
      .then(async () => {
        const db = await buffer();
        await db.put("events", { ...e, attemptId: this.attempt.id });
      })
      .catch((e) => {
        this.onStatus("Recovery storage unavailable — keep this page open");
        throw e;
      });
    return e;
  }
  async flush(): Promise<void> {
    if (this.syncing) {
      await this.syncing;
      return this.flush();
    }
    this.syncing = (async () => {
      await this.saved;
      const pending = this.events.filter((e) => e.seq > this.attempt.lastSeq);
      for (let i = 0; i < pending.length; i += 1000) {
        const batch = pending.slice(i, i + 1000);
        const { attempt } = await api("/api/attempts/" + this.attempt.id, {
          action: "events",
          events: batch,
        });
        this.acceptAttempt(attempt);
        const db = await buffer();
        const tx = db.transaction("events", "readwrite");
        for (const e of batch) await tx.store.delete([attempt.id, e.seq]);
        await tx.done;
      }
      this.onStatus("All changes saved");
    })();
    try {
      await this.syncing;
    } catch (e) {
      this.onStatus("Saved in this browser · retrying connection");
      throw e;
    } finally {
      this.syncing = undefined;
    }
  }
}
export function mergeJob(local: JudgeJob, remote: any): JudgeJob {
  return {
    ...local,
    state: remote.state,
    remoteId: remote.remoteId ?? undefined,
    result: remote.result ?? undefined,
    summary: remote.summary ?? undefined,
    url: remote.url ?? undefined,
    sourceSha256: remote.sourceSha256,
    sourceVerification: remote.sourceVerification ?? undefined,
    error: remote.error ?? undefined,
  };
}
