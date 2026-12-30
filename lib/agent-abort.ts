import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { getPlatformContext } from "./platform/context";

export class AgentInterruptedError extends Error {
  readonly interrupted = true;
  readonly traceStatus = "interrupted" as const;

  constructor(
    message = "Stopped by user.",
    readonly userInitiated = true,
  ) {
    super(message);
    this.name = "AgentInterruptedError";
  }
}

export function isAgentInterruptedError(
  err: unknown,
): err is AgentInterruptedError {
  return (
    err instanceof AgentInterruptedError ||
    (typeof err === "object" &&
      err !== null &&
      (err as { interrupted?: unknown }).interrupted === true)
  );
}

const globalAbort = globalThis as typeof globalThis & {
  duoAbortScope?: AsyncLocalStorage<AbortSignal>;
  duoActiveAgentRuns?: Map<string, ActiveRunEntry>;
};

const abortScope = (globalAbort.duoAbortScope ??=
  new AsyncLocalStorage<AbortSignal>());

type ActiveRunEntry = {
  runId: string;
  controller: AbortController;
  settled: Promise<void>;
  resolveSettled: () => void;
};

const activeRuns = (globalAbort.duoActiveAgentRuns ??= new Map<
  string,
  ActiveRunEntry
>());

export function withAbortSignal<T>(
  signal: AbortSignal | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!signal) return fn();
  return abortScope.run(signal, fn);
}

export function currentAbortSignal(): AbortSignal | undefined {
  return abortScope.getStore();
}

export function throwIfAborted(signal?: AbortSignal): void {
  const activeSignal = signal ?? currentAbortSignal();
  if (activeSignal?.aborted) {
    throw new AgentInterruptedError("Stopped by user.", true);
  }
}

export function agentRunKey(attemptId: string) {
  return `agent:${attemptId}`;
}

export function javaHelpRunKey(attemptId: string) {
  return `java-help:${attemptId}`;
}

export function aocHelpRunKey(day: number) {
  return `aoc-help:${day}`;
}

export function systemsCheckHelpRunKey(mission: number) {
  return `sc-help:${mission}`;
}

export function hasActiveRun(key: string): boolean {
  return activeRuns.has(key);
}

export const PRESCRIPTION_COACH_RUN_KEY = "prescription:coach";
export const TODAY_CHAT_RUN_KEY = "today:chat";

export function registerActiveRun(key: string): {
  runId: string;
  controller: AbortController;
  release: () => void;
} {
  const runId = randomUUID();
  const controller = new AbortController();
  let resolveSettled!: () => void;
  const settled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });
  const coordAbort = getPlatformContext()?.runCoordinator?.registerAbort(key);
  const onCoordAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(new AgentInterruptedError("Stopped by user.", true));
    }
  };
  if (coordAbort) {
    if (coordAbort.signal.aborted) {
      onCoordAbort();
    } else {
      coordAbort.signal.addEventListener("abort", onCoordAbort, { once: true });
    }
  }
  activeRuns.set(key, { runId, controller, settled, resolveSettled });
  let released = false;
  return {
    runId,
    controller,
    release: () => {
      if (released) return;
      released = true;
      if (coordAbort) {
        coordAbort.signal.removeEventListener("abort", onCoordAbort);
        void coordAbort.release().catch(() => {});
      }
      if (activeRuns.get(key)?.runId === runId) {
        activeRuns.delete(key);
      }
      resolveSettled();
    },
  };
}

export function cancelActiveRun(key: string): boolean {
  const entry = activeRuns.get(key);
  const coord = getPlatformContext()?.runCoordinator;
  if (coord) {
    void coord.requestAbort(key).catch(() => {});
  }
  if (!entry) return false;
  if (!entry.controller.signal.aborted) {
    entry.controller.abort(new AgentInterruptedError("Stopped by user.", true));
  }
  return true;
}

export async function cancelAndWait(
  key: string,
  timeoutMs = 5000,
): Promise<boolean> {
  const entry = activeRuns.get(key);
  const coord = getPlatformContext()?.runCoordinator;
  const remoteRequested = coord
    ? await coord.requestAbort(key).catch(() => false)
    : false;
  if (!entry) return remoteRequested;
  if (!entry.controller.signal.aborted) {
    entry.controller.abort(new AgentInterruptedError("Stopped by user.", true));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      entry.settled,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  return true;
}

export async function isRunAborted(
  key: string,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted || currentAbortSignal()?.aborted) return true;
  const coord = getPlatformContext()?.runCoordinator;
  if (!coord) return false;
  return coord.isAbortRequested(key).catch(() => false);
}
