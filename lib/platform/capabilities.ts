import { c2cEnv } from "../env.mjs";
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
  evalSuite: false,
  questionReviewConcurrency: 3,
};

/** Return true when `C2C_ENABLE_EVAL_SUITE` opts in to the optional local eval suite module. */
export function isEvalSuiteEnvEnabled(): boolean {
  const raw = c2cEnv("ENABLE_EVAL_SUITE");
  return raw !== undefined && /^(1|true|yes|on)$/i.test(raw.trim());
}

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
  const evalSuite =
    overrides?.evalSuite !== undefined
      ? Boolean(overrides.evalSuite)
      : isEvalSuiteEnvEnabled();
  return {
    ...DEFAULT_CAPABILITIES,
    ...overrides,
    evalSuite,
    questionReviewConcurrency,
  };
}

/** Return whether the optional eval suite module is enabled in this runtime. */
export function isEvalSuiteEnabled(): boolean {
  return hasCapability("evalSuite");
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
