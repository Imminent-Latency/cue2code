import { randomUUID } from "node:crypto";
import type { AgentRuntime } from "./agent-runtime";
import { traced, traces } from "./agent-traces";
import { normalizeSafeError } from "./secret-redaction";
import type { AttemptStore } from "./store";
import type { Attempt } from "./types";
import { submitVerdictWaitMs } from "./assessment-completion";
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

export type RatingDrainResult = {
  completedJobIds: string[];
  failedJobIds: string[];
  /**
   * Work is left that nothing is scheduled to pick up: another server holds the
   * lock, or the second look could not be queued. A host should deliver the job again.
   */
  incomplete?: true;
};

/** `pass` ends when grading does. `result` also waits until the second look is queued. */
const activeDrains = new WeakMap<
  AttemptStore,
  { pass: Promise<RatingDrainResult>; result: Promise<RatingDrainResult> }
>();
const secondLooks = new WeakSet<AttemptStore>();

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
    /** Run another pass after the active one, which may already have skipped a job that is ready now. */
    afterCurrent?: boolean;
  } = {},
): Promise<RatingDrainResult> {
  if (!opts.bypassSingleFlight) {
    const existing = activeDrains.get(db);
    if (existing) {
      if (!opts.afterCurrent) return existing.result;
      await existing.pass.catch(() => {});
      // A pass that starts from here on sees the current jobs, so joining it is enough.
      return drainPendingRatingJobs(db, { ...opts, afterCurrent: false });
    }
  }

  let secondLookAt = Infinity;
  const pass = withLlmPriority("background", async (): Promise<RatingDrainResult> => {
    const coord = getPlatformContext()?.runCoordinator;
    const leaseMs = opts.leaseMs ?? 30_000;
    const lockKey = `rating-drain:${db.db.location ?? ":default:"}`;
    const lock = coord ? await coord.acquireLock(lockKey, leaseMs) : undefined;
    if (coord && !lock) {
      return { completedJobIds: [], failedJobIds: [], incomplete: true };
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
      // A grade is permanent, so leave the job pending until the last submission is judged.
      const pending = await db.get(row.attemptId).catch(() => undefined);
      const waitMs = pending ? submitVerdictWaitMs(pending, nowBase) : 0;
      if (waitMs > 0) {
        secondLookAt = Math.min(secondLookAt, nowBase + waitMs);
        continue;
      }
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

  const result = pass
    .finally(() => {
      if (activeDrains.get(db)?.pass === pass) activeDrains.delete(db);
    })
    .then(async (graded): Promise<RatingDrainResult> => {
      if (secondLookAt === Infinity) return graded;
      // The verdict may never arrive, and then nothing else would start another pass.
      // Queue it only now: a host may run it inline, and it needs this pass to be over.
      // Wait until it is queued: a host drops this job once the drain reports success.
      // Grading the other jobs took time, so count only what is left of the wait.
      const delayMs = Math.max(0, secondLookAt - (opts.now ?? Date.now()));
      try {
        await scheduleRatingDrain(db, delayMs);
        return graded;
      } catch {
        return { ...graded, incomplete: true };
      }
    });
  if (!opts.bypassSingleFlight) activeDrains.set(db, { pass, result });
  return result;
}

export function kickoffBackgroundRatingDrain(db: AttemptStore) {
  void scheduleRatingDrain(db).catch(() => {});
}

/** Resolves once a host has queued the pass, and rejects when it could not. */
export async function scheduleRatingDrain(
  db: AttemptStore,
  delayMs = 0,
): Promise<void> {
  const dispatcher = getPlatformContext()?.jobDispatcher;
  if (dispatcher) {
    await dispatcher.dispatch(
      "rating-drain",
      { location: db.db.location ?? ":default:" },
      async () => {
        await drainPendingRatingJobs(db, { afterCurrent: true });
      },
      delayMs > 0 ? { delayMs } : undefined,
    );
    return;
  }
  if (process.env.NODE_TEST_CONTEXT) return;
  if (delayMs > 0) {
    // One timer is enough: its pass schedules the next one if an attempt is still waiting.
    if (secondLooks.has(db)) return;
    secondLooks.add(db);
    setTimeout(() => {
      secondLooks.delete(db);
      void drainPendingRatingJobs(db, { afterCurrent: true }).catch(() => {});
    }, delayMs).unref();
    return;
  }
  void drainPendingRatingJobs(db, { afterCurrent: true }).catch(() => {});
}
