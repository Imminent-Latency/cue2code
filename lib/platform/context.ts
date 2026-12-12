import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { LlmPriority, PlatformContext } from "./types";

const globalPlatformState = globalThis as typeof globalThis & {
  __c2cPlatformContextStorage?: AsyncLocalStorage<{
    value: PlatformContext | undefined;
  }>;
  __c2cDefaultPlatformContext?: PlatformContext | undefined;
  __c2cLlmPriorityStorage?: AsyncLocalStorage<LlmPriority>;
  __c2cLlmInteractionStorage?: AsyncLocalStorage<string>;
  __c2cPracticeSearchStorage?: AsyncLocalStorage<string>;
};

const platformStorage = (globalPlatformState.__c2cPlatformContextStorage ??=
  new AsyncLocalStorage<{ value: PlatformContext | undefined }>());

const llmPriorityStorage = (globalPlatformState.__c2cLlmPriorityStorage ??=
  new AsyncLocalStorage<LlmPriority>());

const llmInteractionStorage = (globalPlatformState.__c2cLlmInteractionStorage ??=
  new AsyncLocalStorage<string>());

const practiceSearchStorage = (globalPlatformState.__c2cPracticeSearchStorage ??=
  new AsyncLocalStorage<string>());

/**
 * Bind a `PlatformContext` to the current async execution tree.
 * Pass `undefined` to explicitly clear an inherited ambient or default context.
 */
export function withPlatformContext<T>(
  context: PlatformContext | undefined,
  fn: () => T,
): T {
  return platformStorage.run({ value: context }, fn);
}

/**
 * Resolve the active `PlatformContext` from AsyncLocalStorage, falling back
 * to the process-wide default registered via `setDefaultPlatformContext`.
 */
export function getPlatformContext(): PlatformContext | undefined {
  const box = platformStorage.getStore();
  if (box !== undefined) return box.value;
  return globalPlatformState.__c2cDefaultPlatformContext;
}

/**
 * Configure a process-wide default `PlatformContext` used when no async-local
 * request context is active.
 */
export function setDefaultPlatformContext(
  context: PlatformContext | undefined,
): void {
  globalPlatformState.__c2cDefaultPlatformContext = context;
}

/**
 * Tag outbound LLM calls inside `fn` as interactive or background so gateway
 * hooks can apply priority-aware concurrency and rate limiting.
 */
export function withLlmPriority<T>(priority: LlmPriority, fn: () => T): T {
  return llmPriorityStorage.run(priority, fn);
}

/** Return the active LLM priority for this async tree (defaults to `"interactive"`). */
export function getLlmPriority(): LlmPriority {
  return llmPriorityStorage.getStore() ?? "interactive";
}

/** Share an interaction ID across a top-level model operation and its nested calls. */
export function withLlmInteraction<T>(fn: () => T): T {
  if (llmInteractionStorage.getStore()) return fn();
  return llmInteractionStorage.run(randomUUID(), fn);
}

export function getLlmInteractionId(): string | undefined {
  return llmInteractionStorage.getStore();
}

/** Scope search attribution to the planner. Background rating work keeps its own context. */
export function withPracticeSearch<T>(searchId: string, fn: () => T): T {
  return practiceSearchStorage.run(searchId, fn);
}

export function getPracticeSearchId(): string | undefined {
  return practiceSearchStorage.getStore();
}
