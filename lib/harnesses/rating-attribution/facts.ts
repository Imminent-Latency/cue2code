import { z } from "zod";
import { acceptedSubmission } from "../../assessment-completion";
import { solvingTime, timeLimitMs } from "../../assessment-time";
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
  type PracticeLaunchRow,
  type RubricRow,
} from "../../skill-ratings";
import type { Attempt } from "../../types";
import {
  CONCEPT_SPEC_BY_SLUG,
  RUBRIC_DEFINITIONS,
  type AttributionOutput,
} from "./schema";

export function computeVerifiedSubmissionFacts(attempt: Attempt) {
  const submits = attempt.jobs.filter((j) => j.kind === "submit");
  const latestSubmit = submits.at(-1);
  const verifiedAccepted = acceptedSubmission(attempt.jobs);
  const latestSourceMismatch = Boolean(
    latestSubmit?.sourceVerification &&
      (!latestSubmit.sourceVerification.matches ||
        !latestSubmit.sourceVerification.questionMatches),
  );
  // LeetCode's FAILURE state means its judge broke. The bridge still saves a message as the verdict.
  const judgeBroke = (job: Attempt["jobs"][number]) =>
    job.result?.state === "FAILURE" || job.summary?.verdict === "FAILURE";
  const hasVerdict = (job: Attempt["jobs"][number]) =>
    Boolean(job.summary?.verdict) && !judgeBroke(job);
  const failedWithoutVerdict = (job: Attempt["jobs"][number]) =>
    !hasVerdict(job) &&
    (job.state === "unknown" ||
      Boolean(job.error) ||
      judgeBroke(job) ||
      // Grading waits for submissions, so one still unjudged here never got a verdict.
      (job.kind === "submit" && ["sending", "judging"].includes(job.state)));
  // A judged submission is evidence, so a later failed one cannot erase it.
  const noJudgeEvidence =
    !verifiedAccepted &&
    ((!attempt.jobs.some(hasVerdict) &&
      attempt.jobs.some(failedWithoutVerdict)) ||
      (!submits.some(hasVerdict) && submits.some(failedWithoutVerdict)));
  const wrongSubmits = submits.filter(
    (j) =>
      j.state === "complete" &&
      hasVerdict(j) &&
      j.summary?.verdict !== "Accepted",
  ).length;
  const acceptedEvent = verifiedAccepted
    ? attempt.events.find((e) => e.jobId === verifiedAccepted.id)
    : undefined;
  const acceptedTimestamp = acceptedEvent?.at ?? verifiedAccepted?.createdAt;
  const acceptedAtMs =
    acceptedTimestamp !== undefined
      ? solvingTime(attempt, acceptedTimestamp)
      : null;
  const limitMs = timeLimitMs(attempt);
  const acceptedInTimebox = Boolean(
    verifiedAccepted && acceptedAtMs !== null && acceptedAtMs <= limitMs,
  );
  const acceptedInOvertime = Boolean(
    acceptedInTimebox &&
      acceptedAtMs !== null &&
      acceptedAtMs > attempt.budgetMs,
  );
  const manualOutsideHelp = attempt.events.some(
    (e) => e.type === "assistance" && !e.assistanceId,
  );
  return {
    verifiedAccepted,
    latestSubmit,
    latestSourceMismatch,
    noJudgeEvidence,
    accepted: Boolean(verifiedAccepted),
    acceptedInTimebox,
    acceptedInOvertime,
    acceptedAtMs,
    wrongSubmits,
    manualOutsideHelp,
  };
}

export type VerifiedSubmissionFacts = ReturnType<
  typeof computeVerifiedSubmissionFacts
>;

export function clampRubricRow(
  suggestedRow: RubricRow,
  facts: VerifiedSubmissionFacts,
): RubricRow {
  if (facts.manualOutsideHelp) return 1;
  if (!facts.acceptedInTimebox) {
    return suggestedRow <= 4 ? 5 : suggestedRow;
  }
  if (suggestedRow >= 5) return facts.wrongSubmits >= 3 ? 3 : 2;
  if (suggestedRow === 2 && facts.wrongSubmits >= 3) return 3;
  return suggestedRow;
}

export function isDeterministicRatingError(
  err: unknown,
  message: string,
): boolean {
  if (err instanceof z.ZodError) return true;
  return /Missing launch record|Unrecognized key|Invalid input|Expected /i.test(
    message,
  );
}

export function buildAttributionPayload(
  attempt: Attempt,
  launch: PracticeLaunchRow,
  facts = computeVerifiedSubmissionFacts(attempt),
) {
  const acceptedTimestamp =
    (facts.verifiedAccepted
      ? attempt.events.find((e) => e.jobId === facts.verifiedAccepted!.id)?.at
      : undefined) ?? facts.verifiedAccepted?.createdAt;
  const activeSolvingMs = solvingTime(
    attempt,
    attempt.endedAt ?? acceptedTimestamp ?? attempt.deadline,
  );
  return {
    facts,
    payload: {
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
        limitMs: timeLimitMs(attempt),
        activeSolvingMs,
        acceptedAtMs: facts.acceptedAtMs,
        acceptedInTimebox: facts.acceptedInTimebox,
        acceptedInOvertime: facts.acceptedInOvertime,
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
    },
  };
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
    attempt.reflection?.checkInSkippedAt !== undefined ||
    !attempt.reflection?.intake
      ? ({ time: "unsure", space: "unsure" } as const)
      : attribution.statedComplexity;

  if (facts.latestSourceMismatch || facts.noJudgeEvidence) {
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
      {
        domain: resolvedPrimary,
        facet: "implementation",
        weight: 0.7,
        difficulty: effDiff,
        score: implScore,
      },
      {
        domain: attribution.secondaryDomain,
        facet: "implementation",
        weight: 0.3,
        difficulty: effDiff,
        score: implScore,
      },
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

  const conceptOutcomes: NonNullable<AttemptGradedPayload["conceptOutcomes"]> =
    [];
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
    facts.acceptedInTimebox &&
    !facts.manualOutsideHelp &&
    (row === 2 || row === 3);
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
        outcome:
          ex && (ex.state === "coached" || ex.state === "applied")
            ? "lapsed"
            : "probed-uncoached",
      });
    }
  }

  const nearMiss =
    (attempt.overtimeMs ?? 0) <= 0 &&
    !accepted &&
    attempt.endedAt !== undefined &&
    attempt.endedAt >= attempt.deadline &&
    row === 5;

  return {
    updates,
    familiarity,
    primaryDomain: resolvedPrimary,
    ...(nearMiss ? { nearMiss: true as const } : {}),
    statedComplexity,
    conceptOutcomes,
  };
}
