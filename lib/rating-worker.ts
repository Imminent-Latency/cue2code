import { randomUUID } from "node:crypto";
import type { AgentRuntime } from "./agent-runtime";
import { traced, traces } from "./agent-traces";
import { normalizeSafeError } from "./secret-redaction";
import type { AttemptStore } from "./store";
import type { Attempt } from "./types";
import { getPlatformContext, withLlmPriority } from "./platform";
import type { AttemptGradedPayload, PracticeLaunchRow } from "./skill-ratings";
import {
  attributionOutputSchema,
  buildAttemptGradedPayload,
  computeVerifiedSubmissionFacts,
  CONCEPT_CATALOGUE_SLUGS,
  isDeterministicRatingError,
  RUBRIC_DEFINITIONS,
  runRatingAttribution,
  type AttributionOutput,
} from "./harnesses/rating-attribution";

export {
  attributionOutputSchema,
  buildAttemptGradedPayload,
  computeVerifiedSubmissionFacts,
  CONCEPT_CATALOGUE_SLUGS,
  isDeterministicRatingError,
  RUBRIC_DEFINITIONS,
  type AttributionOutput,
};

export async function gradeAttemptWithAgent(
  db: AttemptStore,
  attempt: Attempt,
  launch: PracticeLaunchRow,
  opts?: { runtime?: AgentRuntime },
): Promise<AttemptGradedPayload> {
  const state = await db.ratings.replayState();
  const res = await runRatingAttribution({
    attempt,
    launch,
    concepts: state.concepts,
    runtime: opts?.runtime,
  });
  return res.gradedPayload;
}

const activeDrains = new WeakMap<
  AttemptStore,
  Promise<{ completedJobIds: string[]; failedJobIds: string[] }>
>();

export type RatingGrader = (
  db: AttemptStore,
  attempt: Attempt,
  launch: PracticeLaunchRow,
) => Promise<AttemptGradedPayload>;

export async function drainPendingRatingJobs(
  db: AttemptStore,
  opts: {
    gradeFn?: RatingGrader;
    maxJobAttempts?: number;
    forceRetryFailed?: boolean;
    now?: number;
    leaseMs?: number;
    retryBackoffMs?: number;
    bypassSingleFlight?: boolean;
  } = {},
): Promise<{ completedJobIds: string[]; failedJobIds: string[] }> {
  if (!opts.bypassSingleFlight) {
    const existing = activeDrains.get(db);
    if (existing) return existing;
  }

  const run = withLlmPriority("background", async () => {
    const coord = getPlatformContext()?.runCoordinator;
    const leaseMs = opts.leaseMs ?? 30_000;
    const lockKey = `rating-drain:${db.db.location ?? ":default:"}`;
    const lock = coord ? await coord.acquireLock(lockKey, leaseMs) : undefined;
    if (coord && !lock) {
      return { completedJobIds: [], failedJobIds: [] };
    }
    try {
    const traceStore = await traces();
    const gradeFn = opts.gradeFn ?? gradeAttemptWithAgent;
    const maxAttempts = opts.maxJobAttempts ?? 3;
    const nowBase = opts.now ?? Date.now();
    const baseBackoffMs =
      opts.retryBackoffMs ?? (process.env.NODE_TEST_CONTEXT ? 0 : 15_000);
    const ownerId = `drain-${randomUUID()}`;

    const candidateRows = await db.ratings.listCandidateRatingJobs(
      nowBase,
      maxAttempts,
      Boolean(opts.forceRetryFailed),
    );

    const completedJobIds: string[] = [];
    const failedJobIds: string[] = [];

    for (const row of candidateRows) {
      const claim = await db.ratings.claimRatingJob({
        attemptId: row.attemptId,
        ownerId,
        leaseExpiresAt: nowBase + leaseMs,
        now: nowBase,
        maxAttempts,
        forceRetryFailed: Boolean(opts.forceRetryFailed),
      });
      if (!claim.claimed) continue;

      let attempts = claim.attempts;
      let done = false;
      while (!done) {
        try {
          const attempt = await db.get(row.attemptId);
          const launch = await db.ratings.getLaunch(row.attemptId);
          if (!launch) throw new Error("Missing launch record for rating job.");
          const payload = await traced(
            {
              role: "rating attribution",
              kind: "workflow",
              attemptId: attempt.id,
              mode:
                attempt.demonstration || db.memory.sandbox
                  ? "test"
                  : "practice",
            },
            () => gradeFn(db, attempt, launch),
            traceStore,
          );

          if ((await db.ratings.getRatingJobClaimOwner(row.attemptId)) !== ownerId) break;

          await db.transaction(async () => {
            await db.ratings.completeRatingJobWithEvent({
              attemptId: row.attemptId,
              launchSeq: row.launchSeq,
              day: row.day,
              ownerId,
              now: nowBase + attempts,
              payload,
            });
          });
          completedJobIds.push(row.attemptId);
          done = true;
        } catch (err) {
          const msg = normalizeSafeError(err, {
            fallback: "Rating attribution failed",
            maxLength: 500,
          }).message;
          if (await db.ratings.hasGradedEvent(row.attemptId)) {
            await db.ratings.markRatingJobComplete(row.attemptId, nowBase + attempts);
            completedJobIds.push(row.attemptId);
            done = true;
            break;
          }
          if (attempts >= maxAttempts || isDeterministicRatingError(err, msg)) {
            await db.ratings.markRatingJobFailed(
              row.attemptId,
              ownerId,
              msg.slice(0, 500),
              nowBase + attempts,
            );
            failedJobIds.push(row.attemptId);
            break;
          }
          const delayMs =
            baseBackoffMs > 0
              ? baseBackoffMs * Math.pow(2, Math.max(0, attempts - 1))
              : 0;
          attempts += 1;
          const retryNow = opts.now !== undefined ? nowBase + attempts : Date.now();
          await db.ratings.scheduleRatingJobRetry({
            attemptId: row.attemptId,
            ownerId,
            attempts,
            error: msg.slice(0, 500),
            claimExpiresAt: retryNow + leaseMs + delayMs,
            now: retryNow,
          });
          if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
      }
    }

    return { completedJobIds, failedJobIds };
    } finally {
      await lock?.release().catch(() => {});
    }
  });

  if (!opts.bypassSingleFlight) {
    activeDrains.set(db, run);
  }
  try {
    return await run;
  } finally {
    if (!opts.bypassSingleFlight && activeDrains.get(db) === run) {
      activeDrains.delete(db);
    }
  }
}

export function kickoffBackgroundRatingDrain(db: AttemptStore) {
  const dispatcher = getPlatformContext()?.jobDispatcher;
  if (dispatcher) {
    void dispatcher
      .dispatch(
        "rating-drain",
        { location: db.db.location ?? ":default:" },
        async () => {
          await drainPendingRatingJobs(db);
        },
      )
      .catch(() => {});
    return;
  }
  if (process.env.NODE_TEST_CONTEXT) return;
  void drainPendingRatingJobs(db).catch(() => {});
}
