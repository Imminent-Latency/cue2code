---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - lib/harnesses/rating-attribution/facts.ts
  - lib/harnesses/rating-attribution/index.ts
  - lib/harnesses/rating-attribution/policy.ts
  - lib/harnesses/rating-attribution/runner.ts
  - lib/harnesses/rating-attribution/schema.ts
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]]"
depends_on:
  - "[[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]]"
  - "[[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
related:
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
aliases:
  - "Rating Attribution Harness"
summary: "Zero-tool LLM evaluation harness that grades a sealed timed coding attempt against the 7-row complexity/correctness rubric, clamps the rubric row against verified submission/timebox facts, and translates the result into Track A domain-facet updates and Track B canonical concept outcomes."
---

# Rating Attribution Harness

> [!abstract] At a glance
> `runRatingAttribution` invokes the `evaluator` role with `maxToolRounds: 0` over sealed attempt metrics and code, then deterministically clamps the returned rubric row (`1..7`) against verified judge submissions and timebox deadlines. `buildAttemptGradedPayload` splits Track A domain-facet credit and maps Track B concept applications or lapses.

## Responsibility
Zero-tool LLM evaluation harness that grades a sealed timed coding attempt against the 7-row complexity/correctness rubric, clamps the rubric row against verified submission/timebox facts, and translates the result into Track A domain-facet updates and Track B canonical concept outcomes.

## Architecture & Pipeline

```mermaid
flowchart TD
    W[skill-ratings-and-worker] --> RUN[runRatingAttribution]
    RUN --> FAC[computeVerifiedSubmissionFacts + buildAttributionPayload]
    FAC --> RT[agent-runtime-and-harness]
    RT -->|AttributionOutput JSON| CLAMP[clampRubricRow]
    CLAMP --> BLD[buildAttemptGradedPayload]
    BLD -->|AttemptGradedPayload| W
    class W,RT internal-link;
```

## Internal Logic

### Schema & Policy (`lib/harnesses/rating-attribution/schema.ts`, `lib/harnesses/rating-attribution/policy.ts`, `lib/harnesses/rating-attribution/index.ts`)
- **`attributionOutputSchema` (`lib/harnesses/rating-attribution/schema.ts`)**: Strict Zod schema requiring `rubricRow` (`1..7`), `accepted`, `primaryDomain` (`domainIdSchema.nullable()`), `secondaryDomain`, `usedOptimalAlternative`, `statedComplexity` (`time` & `space` in `"accurate" | "inaccurate" | "unsure"`), and `conceptsApplied` / `conceptsMissed` (max 6 each, restricted to `CONCEPT_SLUG_SCHEMA` built from the 24 `CONCEPT_CATALOGUE` slugs).
- **`RUBRIC_DEFINITIONS` & `attributionPolicy` (`lib/harnesses/rating-attribution/schema.ts`, `lib/harnesses/rating-attribution/policy.ts`)**: Instructs the `evaluator` role to pick the first matching rubric row `1..7`:
  1. Manual outside solution help (`verdict.manualOutsideHelp`).
  2. Accepted before the time limit, optimal core asymptotic complexity, `<= 2` wrong submits.
  3. Accepted before the time limit, optimal core asymptotic complexity, `>= 3` wrong submits or notable unnecessary constant/extra-pass overhead.
  4. Accepted before the time limit, strictly suboptimal core asymptotic complexity (explicitly forbidding downgrades for stdlib idioms or linear input conversion).
  5. Unaccepted at deadline, sound core invariant with isolated boundary/syntax bug.
  6. Unaccepted at deadline, partial/incomplete mechanics.
  7. No viable approach or fundamental invariant contradiction.
- Re-exports all public helpers cleanly via `lib/harnesses/rating-attribution/index.ts`.

### Deterministic Fact Verification & Payload Construction (`facts.ts`)
- **`computeVerifiedSubmissionFacts(attempt)`**: Computes `verifiedAccepted` via `acceptedSubmission(attempt.jobs)`, checks `latestSubmit.sourceVerification` for `latestSourceMismatch`, counts completed non-Accepted `wrongSubmits`, computes `acceptedAtMs` via `solvingTime()` and `acceptedInTimebox` (`<= timeLimitMs(attempt)`), sets `acceptedInOvertime` for a solve after the target, and detects `manualOutsideHelp` (`event.type === "assistance" && !e.assistanceId`).
- **`clampRubricRow(suggestedRow, facts)`**:
  - Forces Row `1` if `facts.manualOutsideHelp` is true.
  - Forces `>= 5` (`<= 4 ? 5 : suggestedRow`) when `!facts.acceptedInTimebox`.
  - When `facts.acceptedInTimebox` is true: overrides `>= 5` to `3` (`wrongSubmits >= 3`) or `2`, and upgrades `2` with `wrongSubmits >= 3` to `3`.
- **`buildAttributionPayload(attempt, launch, facts)`**: Packages problem metadata, launch `prescribed`/`rated`/`provisionalDomain`/`intent`, verified verdict/timing metrics, `RUBRIC_DEFINITIONS`, `CONCEPT_CATALOGUE` `{ slug, domain, label }`, `intake`, `checkInSkipped`, and `attempt.source.slice(0, 12000)`.
- **`buildAttemptGradedPayload()`**:
  - Sets `nearMiss: true` for a Row 5 attempt that ran out of time and had no overtime. `applyAttemptGraded` then never lowers the rating for it.
  - `facts.noJudgeEvidence` is true when nothing was accepted, a judge job failed without a verdict, and there is no other verdict to use: none on any job, or none on a submission. LeetCode's `FAILURE` state counts as no verdict, and so does a submission that is still being judged when the wait ends.
  - If `facts.latestSourceMismatch` or `facts.noJudgeEvidence`, returns empty `updates: []` and `conceptOutcomes: []` while preserving `familiarity` (`new | revisit | solved`), `primaryDomain`, and `statedComplexity`.
  - Computes effective difficulty `effDiff = timeAdjustedDifficulty(rawDiff, stdMin, chosenMin)`.
  - Splits implementation credit `0.7 / 0.3` across `(primaryDomain, secondaryDomain)` when a distinct secondary domain is present, otherwise `1.0` on `resolvedPrimary`.
  - **Selection Facet Rules**: Skips selection updates when `!intent`, `targetFacet !== "selection"`, `selectionSpoilerRevealed`, or `steeredDomainExplicit`. If `row === 4` and `targetDomain !== resolvedPrimary`, consults `evaluateMissedTargetSelection()` and penalizes selection (`score: 0.2`) only when appropriate; otherwise records `selScore` unless `usedOptimalAlternative` is true.
  - **Concept Outcomes (Track B)**: Evaluates `intent.targetConceptSlug` via `conceptOutcomeFromRubric()`, credits `conceptsApplied` as `"applied"` only when `acceptedInTimebox && !manualOutsideHelp && (row === 2 || row === 3)`, and maps `conceptsMissed` to `"lapsed"` (if already `coached`/`applied`) or `"probed-uncoached"`.
- **`isDeterministicRatingError()`**: Marks `ZodError` and schema/missing-launch errors as non-retryable in the rating drain worker.

### Runner Execution (`lib/harnesses/rating-attribution/runner.ts`)
- **`runRatingAttribution()`**: Resolves the `evaluator` model choice (`resolveAgentChoice(readAgentSettings(), "evaluator", baselineAgentModel())`), builds facts/payload, and invokes `runtime.run("evaluator", ...)` with `disableResearch: true`, `skipEvidenceAudit: true`, `maxToolRounds: 0`, `traceKind: "rating-attribution"`, and Zod `validateOutput`. Clamps the rubric row and returns `{ attribution, clampedRubricRow, gradedPayload, facts, model, effort, traceId }`.

## Relationships
- **Used by**: [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`rating-worker`)
- **Depends on**: [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`skill-ratings`), [[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]] (`prescription-types`), [[features/assessment-and-recording|Assessment and Recording]] (`assessment-completion`, `assessment-time`), [[features/editor-and-languages|Editor and Languages]] (`languages`)
