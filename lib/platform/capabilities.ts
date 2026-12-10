import { httpError } from "../http";
import { getPlatformContext } from "./context";
import type { PlatformCapability, RuntimeCapabilities } from "./types";

const DEFAULT_CAPABILITIES: RuntimeCapabilities = {
  localLsp: true,
  localRunners: true,
  localCliAgents: true,
  localProfiles: true,
  localSnapshots: true,
  aocWorkspaces: true,
  backgroundWarmups: true,
  questionReviewConcurrency: 3,
};

/** Return effective runtime capabilities with local defaults applied. */
export function getCapabilities(): RuntimeCapabilities {
  const overrides = getPlatformContext()?.capabilities;
  const rawConcurrency =
    overrides?.questionReviewConcurrency ??
    DEFAULT_CAPABILITIES.questionReviewConcurrency;
  const questionReviewConcurrency =
    Number.isFinite(rawConcurrency) && rawConcurrency >= 1
      ? Math.floor(rawConcurrency)
      : 1;
  return {
    ...DEFAULT_CAPABILITIES,
    ...overrides,
    questionReviewConcurrency,
  };
}

/** Check whether a boolean runtime capability is enabled. */
export function hasCapability(capability: PlatformCapability): boolean {
  return Boolean(getCapabilities()[capability]);
}

/**
 * Enforce that `capability` is enabled; otherwise throw a typed HTTP 501 error
 * suitable for `failure(err)` in API route handlers.
 */
export function assertCapability(
  capability: PlatformCapability,
  message?: string,
): void {
  if (!hasCapability(capability)) {
    throw httpError(
      message ?? `Capability '${capability}' is disabled in this runtime.`,
      501,
    );
  }
}
