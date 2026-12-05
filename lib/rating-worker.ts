import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AgentRuntime } from "./agent-runtime";
import { traced, traces } from "./agent-traces";
import type { AttemptStore } from "./store";
import type { Attempt } from "./types";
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
  const state = db.ratings.replayState();
  const res = await runRatingAttribution({
    attempt,
    launch,
    concepts: state.concepts,
    runtime: opts?.runtime,
  });
  return res.gradedPayload;
}

const activeDrains = new WeakMap<
  DatabaseSync,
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
    const existing = activeDrains.get(db.db);
    if (existing) return existing;
  }

  const run = (async () => {
    const traceStore = traces();
    const gradeFn = opts.gradeFn ?? gradeAttemptWithAgent;
    const maxAttempts = opts.maxJobAttempts ?? 3;
    const nowBase = opts.now ?? Date.now();
    const leaseMs = opts.leaseMs ?? 30_000;
    const baseBackoffMs =
      opts.retryBackoffMs ?? (process.env.NODE_TEST_CONTEXT ? 0 : 15_000);
    const ownerId = `drain-${randomUUID()}`;

    const candidateRows = db.db
      .prepare(
        `SELECT j.attemptId, j.status, j.attempts, l.launchSeq, l.day
         FROM rating_jobs j
         JOIN practice_launches l ON l.attemptId = j.attemptId
         WHERE j.status = 'pending'
            OR (j.status = 'running' AND (j.claimExpiresAt IS NULL OR j.claimExpiresAt <= ?))
            OR (j.status = 'failed' AND (j.attempts < ? OR ? = 1))
         ORDER BY l.launchSeq ASC`,
      )
      .all(nowBase, maxAttempts, opts.forceRetryFailed ? 1 : 0) as Array<{
      attemptId: string;
      status: string;
      attempts: number;
      launchSeq: number;
      day: number;
    }>;

    const completedJobIds: string[] = [];
    const failedJobIds: string[] = [];

    for (const row of candidateRows) {
      const claimRes = db.db
        .prepare(
          `UPDATE rating_jobs
           SET status = 'running', attempts = attempts + 1, claimOwnerId = ?, claimExpiresAt = ?, updatedAt = ?
           WHERE attemptId = ?
             AND (
               status = 'pending'
               OR (status = 'running' AND (claimExpiresAt IS NULL OR claimExpiresAt <= ?))
               OR (status = 'failed' AND (attempts < ? OR ? = 1))
             )`,
        )
        .run(
          ownerId,
          nowBase + leaseMs,
          nowBase,
          row.attemptId,
          nowBase,
          maxAttempts,
          opts.forceRetryFailed ? 1 : 0,
        );
      if (claimRes.changes === 0) continue;

      const jobState = db.db
        .prepare("SELECT attempts, claimOwnerId FROM rating_jobs WHERE attemptId = ?")
        .get(row.attemptId) as { attempts: number; claimOwnerId: string | null } | undefined;
      if (!jobState || jobState.claimOwnerId !== ownerId) continue;

      let attempts = jobState.attempts;
      let done = false;
      while (!done) {
        try {
          const attempt = db.get(row.attemptId);
          const launch = db.ratings.getLaunch(row.attemptId);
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

          const ownerCheck = db.db
            .prepare("SELECT claimOwnerId FROM rating_jobs WHERE attemptId = ?")
            .get(row.attemptId) as { claimOwnerId: string | null } | undefined;
          if (ownerCheck?.claimOwnerId !== ownerId) break;

          db.transaction(() => {
            db.db
              .prepare(
                `INSERT OR IGNORE INTO skill_rating_events(id, attemptId, launchSeq, kind, idempotencyKey, occurredDay, createdAt, payloadJson)
                 VALUES (?, ?, ?, 'attempt-graded', ?, ?, ?, ?)`,
              )
              .run(
                `ev:${row.attemptId}`,
                row.attemptId,
                row.launchSeq,
                `graded:${row.attemptId}`,
                row.day,
                nowBase + attempts,
                JSON.stringify(payload),
              );
            db.db
              .prepare(
                `UPDATE rating_jobs
                 SET status = 'complete', lastError = NULL, claimOwnerId = NULL, claimExpiresAt = NULL, updatedAt = ?
                 WHERE attemptId = ? AND claimOwnerId = ?`,
              )
              .run(nowBase + attempts, row.attemptId, ownerId);
          });
          completedJobIds.push(row.attemptId);
          done = true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const alreadyGraded = db.db
            .prepare("SELECT 1 FROM skill_rating_events WHERE attemptId = ? AND kind = 'attempt-graded'")
            .get(row.attemptId);
          if (alreadyGraded) {
            db.db
              .prepare(
                `UPDATE rating_jobs
                 SET status = 'complete', lastError = NULL, claimOwnerId = NULL, claimExpiresAt = NULL, updatedAt = ?
                 WHERE attemptId = ?`,
              )
              .run(nowBase + attempts, row.attemptId);
            completedJobIds.push(row.attemptId);
            done = true;
            break;
          }
          if (attempts >= maxAttempts || isDeterministicRatingError(err, msg)) {
            db.db
              .prepare(
                `UPDATE rating_jobs
                 SET status = 'failed', lastError = ?, claimOwnerId = NULL, claimExpiresAt = NULL, updatedAt = ?
                 WHERE attemptId = ? AND claimOwnerId = ?`,
              )
              .run(msg.slice(0, 500), nowBase + attempts, row.attemptId, ownerId);
            failedJobIds.push(row.attemptId);
            break;
          }
          const delayMs =
            baseBackoffMs > 0
              ? baseBackoffMs * Math.pow(2, Math.max(0, attempts - 1))
              : 0;
          attempts += 1;
          const retryNow = opts.now !== undefined ? nowBase + attempts : Date.now();
          db.db
            .prepare(
              `UPDATE rating_jobs
               SET attempts = ?, lastError = ?, claimExpiresAt = ?, updatedAt = ?
               WHERE attemptId = ? AND claimOwnerId = ?`,
            )
            .run(
              attempts,
              msg.slice(0, 500),
              retryNow + leaseMs + delayMs,
              retryNow,
              row.attemptId,
              ownerId,
            );
          if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
          }
        }
      }
    }

    return { completedJobIds, failedJobIds };
  })();

  if (!opts.bypassSingleFlight) {
    activeDrains.set(db.db, run);
  }
  try {
    return await run;
  } finally {
    if (!opts.bypassSingleFlight && activeDrains.get(db.db) === run) {
      activeDrains.delete(db.db);
    }
  }
}

export function kickoffBackgroundRatingDrain(db: AttemptStore) {
  if (process.env.NODE_TEST_CONTEXT) return;
  void drainPendingRatingJobs(db).catch(() => {});
}
