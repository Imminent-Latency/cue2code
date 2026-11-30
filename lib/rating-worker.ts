import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { agent, type AgentRuntime } from "./agents";
import { acceptedSubmission } from "./assessment-completion";
import { solvingTime } from "./assessment-time";
import { traced, traces } from "./agent-traces";
import { readAgentSettings, baselineAgentModel } from "./agent-settings-store";
import { resolveAgentChoice } from "./agent-settings";
import { attemptLanguage } from "./languages";
import type { AttemptStore } from "./store";
import type { Attempt } from "./types";
import {
  CONCEPT_CATALOGUE,
  conceptOutcomeFromRubric,
  evaluateMissedTargetSelection,
  problemBaseDifficulty,
  resolvePrimaryDomain,
  scoresForRubricRow,
  standardMinutes,
  tagToSlug,
  timeAdjustedDifficulty,
  type AttemptGradedPayload,
  type ConceptRecord,
  type DomainFacetUpdate,
  type DomainId,
  type PracticeLaunchRow,
  type RubricRow,
} from "./skill-ratings";
import { domainIdSchema } from "./prescription-types";

const complexityVerdictSchema = z.enum(["accurate", "inaccurate", "unsure"]);

export const CONCEPT_CATALOGUE_SLUGS = CONCEPT_CATALOGUE.map(
  (c) => c.slug,
) as [string, ...string[]];
const CONCEPT_SPEC_BY_SLUG = new Map(
  CONCEPT_CATALOGUE.map((c) => [c.slug, c]),
);
const CONCEPT_SLUG_SCHEMA = z.enum(CONCEPT_CATALOGUE_SLUGS);

export const RUBRIC_DEFINITIONS = {
  "1": "Manual outside solution help used during active solving (event.type === 'assistance' without assistanceId).",
  "2": "Accepted within budgetMs timebox, optimal core algorithmic asymptotic complexity, <= 2 wrong submits.",
  "3": "Accepted within budgetMs timebox, optimal core algorithmic asymptotic complexity, >= 3 wrong submits or notable unnecessary constant/extra-pass overhead.",
  "4": "Accepted within budgetMs timebox, strictly suboptimal core algorithmic asymptotic complexity (a worse asymptotic time/space algorithmic class than optimal, NOT routine standard-library idioms or linear input-copy overhead in an optimal algorithm).",
  "5": "Unaccepted at deadline, sound core invariant with isolated boundary/syntax bug.",
  "6": "Unaccepted at deadline, partial/incomplete mechanics.",
  "7": "No viable approach or fundamental invariant contradiction.",
} as const;

export const attributionOutputSchema = z
  .object({
    rubricRow: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
      z.literal(7),
    ]),
    accepted: z.boolean(),
    primaryDomain: domainIdSchema.nullable(),
    secondaryDomain: domainIdSchema.nullable(),
    usedOptimalAlternative: z.boolean(),
    statedComplexity: z
      .object({
        time: complexityVerdictSchema,
        space: complexityVerdictSchema,
      })
      .strict(),
    conceptsApplied: z.array(CONCEPT_SLUG_SCHEMA).max(6),
    conceptsMissed: z.array(CONCEPT_SLUG_SCHEMA).max(6),
  })
  .strict();

export type AttributionOutput = z.infer<typeof attributionOutputSchema>;

const attributionPolicy = `Evaluate one completed timed coding assessment purely to attribute skill ratings (Track A) and concept mastery (Track B).
Return strictly JSON matching the schema:
- rubricRow (1..7 precedence, first match wins; use rubricDefinitions and timing in the payload as ground truth):
  1 = manual outside solution help during active solving (verdict.manualOutsideHelp === true)
  2 = accepted in timebox (timing.acceptedInTimebox === true), optimal core algorithmic asymptotic complexity, <= 2 wrong submits
  3 = accepted in timebox (timing.acceptedInTimebox === true), optimal core algorithmic asymptotic complexity, >= 3 wrong submits or notable unnecessary overhead
  4 = accepted in timebox ONLY when core algorithmic asymptotic complexity is strictly suboptimal (e.g., O(n^2) when O(n) is optimal, or O(n log n) sort when O(n) hash/linear is optimal). Do NOT downgrade an asymptotically optimal algorithm to row 4 merely for standard-library idioms or routine linear-sized input conversion overhead that does not change the core asymptotic complexity class.
  5 = unaccepted at deadline, sound core invariant with isolated boundary/syntax bug
  6 = unaccepted at deadline, partial/incomplete mechanics
  7 = no viable approach or fundamental invariant contradiction
- primaryDomain / secondaryDomain: canonical domain id, or null if not applicable.
- usedOptimalAlternative: true ONLY if launch.intent?.targetFacet === 'selection' and learner skipped the targeted Selection technique yet solved cleanly via an equally optimal alternative asymptotic class.
- statedComplexity: judge learner's stated timeComplexity and spaceComplexity from intake independently as "accurate", "inaccurate", or "unsure" (use "unsure" if checkInSkipped === true or blank/"not sure").
- conceptsApplied / conceptsMissed: list ONLY canonical Track B slugs present in allowedConceptSlugs (e.g. "hash-map-set"), NEVER raw LeetCode problem tags such as "hash-table" or "counting". Use [] if no canonical concept slug clearly applies.`;

export function computeVerifiedSubmissionFacts(attempt: Attempt) {
  const submits = attempt.jobs.filter((j) => j.kind === "submit");
  const latestSubmit = submits.at(-1);
  const verifiedAccepted = acceptedSubmission(attempt.jobs);
  const latestSourceMismatch = Boolean(
    latestSubmit?.sourceVerification &&
      (!latestSubmit.sourceVerification.matches ||
        !latestSubmit.sourceVerification.questionMatches),
  );
  const wrongSubmits = submits.filter(
    (j) =>
      j.state === "complete" &&
      j.summary?.verdict &&
      j.summary.verdict !== "Accepted",
  ).length;
  const acceptedEvent = verifiedAccepted
    ? attempt.events.find((e) => e.jobId === verifiedAccepted.id)
    : undefined;
  const acceptedTimestamp = acceptedEvent?.at ?? verifiedAccepted?.createdAt;
  const acceptedAtMs =
    acceptedTimestamp !== undefined
      ? solvingTime(attempt, acceptedTimestamp)
      : null;
  const acceptedInTimebox = Boolean(
    verifiedAccepted &&
      acceptedAtMs !== null &&
      acceptedAtMs <= attempt.budgetMs,
  );
  const manualOutsideHelp = attempt.events.some(
    (e) => e.type === "assistance" && !e.assistanceId,
  );
  return {
    verifiedAccepted,
    latestSubmit,
    latestSourceMismatch,
    accepted: Boolean(verifiedAccepted),
    acceptedInTimebox,
    acceptedAtMs,
    wrongSubmits,
    manualOutsideHelp,
  };
}

function clampRubricRow(
  suggestedRow: RubricRow,
  facts: ReturnType<typeof computeVerifiedSubmissionFacts>,
): RubricRow {
  if (facts.manualOutsideHelp) return 1;
  if (!facts.acceptedInTimebox) {
    return suggestedRow <= 4 ? 5 : suggestedRow;
  }
  if (suggestedRow >= 5) return facts.wrongSubmits >= 3 ? 3 : 2;
  if (suggestedRow === 2 && facts.wrongSubmits >= 3) return 3;
  return suggestedRow;
}

export function isDeterministicRatingError(err: unknown, message: string): boolean {
  if (err instanceof z.ZodError) return true;
  return /Missing launch record|Unrecognized key|Invalid input|Expected /i.test(
    message,
  );
}

export function buildAttemptGradedPayload(args: {
  attempt: Attempt;
  launch: PracticeLaunchRow;
  attribution: AttributionOutput;
  concepts: Map<string, ConceptRecord>;
  domainHasKnownConcept?: boolean;
}): AttemptGradedPayload {
  const { attempt, launch, attribution } = args;
  const tagSlugs = (attempt.problem.topicTags ?? []).map(tagToSlug);
  const resolvedPrimary =
    attribution.primaryDomain ??
    launch.provisionalDomain ??
    resolvePrimaryDomain(attempt.problem.titleSlug, tagSlugs);

  const facts = computeVerifiedSubmissionFacts(attempt);
  const familiarity: "new" | "revisit" | "solved" =
    attempt.exposure === "solved"
      ? "solved"
      : attempt.exposure === "revisit"
        ? "revisit"
        : "new";

  const statedComplexity =
    attempt.reflection?.checkInSkippedAt !== undefined || !attempt.reflection?.intake
      ? ({ time: "unsure", space: "unsure" } as const)
      : attribution.statedComplexity;

  if (facts.latestSourceMismatch) {
    return {
      updates: [],
      familiarity,
      primaryDomain: resolvedPrimary,
      statedComplexity,
      conceptOutcomes: [],
    };
  }

  const row: RubricRow = clampRubricRow(attribution.rubricRow, facts);
  const accepted = facts.accepted;

  const rawDiff =
    launch.difficultyScore ??
    problemBaseDifficulty(
      attempt.problem.difficulty === "Easy" ||
        attempt.problem.difficulty === "Medium" ||
        attempt.problem.difficulty === "Hard"
        ? attempt.problem.difficulty
        : "Medium",
      attempt.problem.acRate ?? 55,
      launch.difficultyModifier ?? 0,
    );
  const stdMin = launch.standardMinutes ?? standardMinutes(rawDiff);
  const chosenMin = Math.max(10, Math.round(attempt.budgetMs / 60_000));
  const effDiff = timeAdjustedDifficulty(rawDiff, stdMin, chosenMin);

  const { implScore, selScore } = scoresForRubricRow(row, accepted);
  const updates: DomainFacetUpdate[] = [];

  if (
    attribution.secondaryDomain &&
    attribution.secondaryDomain !== resolvedPrimary
  ) {
    updates.push(
      { domain: resolvedPrimary, facet: "implementation", weight: 0.7, difficulty: effDiff, score: implScore },
      { domain: attribution.secondaryDomain, facet: "implementation", weight: 0.3, difficulty: effDiff, score: implScore },
    );
  } else {
    updates.push({
      domain: resolvedPrimary,
      facet: "implementation",
      weight: 1.0,
      difficulty: effDiff,
      score: implScore,
    });
  }

  const intent = launch.intent;
  const selectionDisabled =
    !intent ||
    intent.targetFacet !== "selection" ||
    Boolean(launch.selectionSpoilerRevealed) ||
    Boolean(intent.steeredDomainExplicit);

  if (!selectionDisabled && intent) {
    const targetDomain = intent.targetDomain;
    const targetSlug = intent.targetConceptSlug;
    const rec = targetSlug ? args.concepts.get(targetSlug) : undefined;
    if (row === 4 && targetDomain !== resolvedPrimary) {
      const check = evaluateMissedTargetSelection({
        usedOptimalComplexity: attribution.usedOptimalAlternative,
        targetConceptRecord: rec,
        domainHasKnownConcept: args.domainHasKnownConcept,
        hasTargetConcept: Boolean(targetSlug),
      });
      if (check.penalizeSelection) {
        updates.push({
          domain: targetDomain,
          facet: "selection",
          weight: 1.0,
          difficulty: effDiff,
          score: 0.2,
        });
      }
    } else if (!attribution.usedOptimalAlternative) {
      updates.push({
        domain: targetDomain,
        facet: "selection",
        weight: 1.0,
        difficulty: effDiff,
        score: selScore,
      });
    }
  }

  const conceptOutcomes: NonNullable<AttemptGradedPayload["conceptOutcomes"]> = [];
  const seenSlugs = new Set<string>();
  const targetSlug = intent?.targetConceptSlug;
  if (targetSlug) {
    seenSlugs.add(targetSlug);
    const out = conceptOutcomeFromRubric({
      rubricRow: row,
      usedOptimalAlternative: attribution.usedOptimalAlternative,
      existing: args.concepts.get(targetSlug),
    });
    if (out !== "none") {
      conceptOutcomes.push({
        slug: targetSlug,
        domain: intent.targetDomain,
        outcome: out,
      });
    }
  }
  const canCreditAppliedConcepts =
    facts.acceptedInTimebox && !facts.manualOutsideHelp && (row === 2 || row === 3);
  for (const s of attribution.conceptsApplied) {
    const spec = CONCEPT_SPEC_BY_SLUG.get(s);
    if (spec && canCreditAppliedConcepts && !seenSlugs.has(s)) {
      seenSlugs.add(s);
      conceptOutcomes.push({ slug: s, domain: spec.domain, outcome: "applied" });
    }
  }
  for (const s of attribution.conceptsMissed) {
    const spec = CONCEPT_SPEC_BY_SLUG.get(s);
    if (spec && !seenSlugs.has(s)) {
      seenSlugs.add(s);
      const ex = args.concepts.get(s);
      conceptOutcomes.push({
        slug: s,
        domain: ex?.domain ?? spec.domain,
        outcome: ex && (ex.state === "coached" || ex.state === "applied") ? "lapsed" : "probed-uncoached",
      });
    }
  }

  return {
    updates,
    familiarity,
    primaryDomain: resolvedPrimary,
    statedComplexity,
    conceptOutcomes,
  };
}

export async function gradeAttemptWithAgent(
  db: AttemptStore,
  attempt: Attempt,
  launch: PracticeLaunchRow,
  opts?: { runtime?: AgentRuntime },
): Promise<AttemptGradedPayload> {
  const state = db.ratings.replayState();
  const choice = resolveAgentChoice(
    readAgentSettings(),
    "evaluator",
    baselineAgentModel(),
  );
  const facts = computeVerifiedSubmissionFacts(attempt);
  const acceptedTimestamp =
    (facts.verifiedAccepted
      ? attempt.events.find((e) => e.jobId === facts.verifiedAccepted!.id)?.at
      : undefined) ?? facts.verifiedAccepted?.createdAt;
  const activeSolvingMs = solvingTime(
    attempt,
    attempt.endedAt ?? acceptedTimestamp ?? attempt.deadline,
  );
  const payload = {
    problem: {
      title: attempt.problem.title,
      slug: attempt.problem.titleSlug,
      difficulty: attempt.problem.difficulty,
      tags: attempt.problem.topicTags,
    },
    launch: {
      prescribed: launch.prescribed,
      rated: launch.rated,
      provisionalDomain: launch.provisionalDomain,
      intent: launch.intent,
    },
    verdict: {
      accepted: facts.accepted,
      wrongSubmits: facts.wrongSubmits,
      manualOutsideHelp: facts.manualOutsideHelp,
      sourceVerified: Boolean(facts.verifiedAccepted),
      sourceMismatch: facts.latestSourceMismatch,
    },
    timing: {
      budgetMs: attempt.budgetMs,
      budgetMinutes: Math.round(attempt.budgetMs / 60_000),
      activeSolvingMs,
      acceptedAtMs: facts.acceptedAtMs,
      acceptedInTimebox: facts.acceptedInTimebox,
    },
    rubricDefinitions: RUBRIC_DEFINITIONS,
    allowedConceptSlugs: CONCEPT_CATALOGUE.map((c) => ({
      slug: c.slug,
      domain: c.domain,
      label: c.label,
    })),
    intake: attempt.reflection?.intake,
    checkInSkipped: attempt.reflection?.checkInSkippedAt !== undefined,
    source: attempt.source.slice(0, 12000),
  };
  const runtime = opts?.runtime ?? agent();
  const res = await runtime.run(
    "evaluator",
    attributionPolicy,
    payload,
    z.toJSONSchema(attributionOutputSchema),
    attempt,
    choice,
    {
      language: attemptLanguage(attempt),
      traceKind: "rating-attribution",
      disableResearch: true,
      skipEvidenceAudit: true,
      validateOutput: (v) => {
        attributionOutputSchema.parse(v);
      },
    },
  );
  const parsed = attributionOutputSchema.parse(res.value);
  return buildAttemptGradedPayload({
    attempt,
    launch,
    attribution: parsed,
    concepts: state.concepts,
    domainHasKnownConcept:
      launch.intent
        ? [...state.concepts.values()].some(
            (c) =>
              c.domain === launch.intent!.targetDomain &&
              (c.state === "coached" || c.state === "applied"),
          )
        : false,
  });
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
