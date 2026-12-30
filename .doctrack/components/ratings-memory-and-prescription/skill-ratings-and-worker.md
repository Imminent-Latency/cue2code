---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - lib/skill-ratings.ts
  - lib/rating-store.ts
  - lib/rating-profile.ts
  - lib/rating-worker.ts
  - lib/practice-metrics.ts
  - app/api/ratings/route.ts
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]]"
  - "[[components/ratings-memory-and-prescription/progress-and-skill-visuals|Progress and Skill Visuals]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
depends_on:
  - "[[components/ratings-memory-and-prescription/rating-attribution-harness|Rating Attribution Harness]]"
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
related:
  - "[[references/imported/SKILL_RATINGS_DESIGN|Skill Ratings Design]]"
  - "[[references/imported/PRESCRIPTION_AND_ONBOARDING_DESIGN|Prescription and Onboarding Design]]"
aliases:
  - "Skill Ratings and Worker"
summary: "Implements Cue2Code's hierarchical Glicko/Bradley-Terry skill rating engine, FSRS-style concept stability tracker, 5-slot Director intent scheduler, SQLite event ledger, single-flight background rating drain worker, client-safe visualization geometry builders, and /api/ratings endpoint."
---

# Skill Ratings and Worker

> [!abstract] At a glance
> Pure browser-safe `lib/skill-ratings.ts` models 13 hierarchical Glicko domains, 24 FSRS concept stabilities, and the 5-slot Director scheduler, while `RatingStore` and `drainPendingRatingJobs()` replay SQLite ledger events and drain background attribution jobs. `lib/practice-metrics.ts` and `/api/ratings` expose radar, heatmap, trajectory, and insight payloads.

## Responsibility
Implements Cue2Code's hierarchical Glicko/Bradley-Terry skill rating engine, FSRS-style concept stability tracker, 5-slot Director intent scheduler, SQLite event ledger, single-flight background rating drain worker, client-safe visualization geometry builders, and `/api/ratings` endpoint.

## Architecture & Rating Pipeline

```mermaid
flowchart TD
    L[practice_launches] --> R[replayRatingLedger]
    E[skill_rating_events] --> R
    W[rating-worker] -->|claim lease + trace| ATT[rating-attribution-harness]
    ATT -->|attempt-graded| E
    R --> PROF[buildRatingProfile]
    CAT[catalog_problems] --> PROF
    MET[practice-metrics] --> VIS[progress-and-skill-visuals]
    API["/api/ratings"] --> PROF
    API -->|retry-drain| W
    PROF --> VIS
    PLAN[prescription-planner] --> R
    class ATT,VIS,PLAN internal-link;
```

## Internal Logic

### Hierarchical Skill Ratings & Concept Memory (`lib/skill-ratings.ts`)
- **Zero-Node Pure Module**: Explicitly browser-safe (imported by both server stores and client visuals).
- **13-Domain Taxonomy & Resolution**: `DOMAINS` defines 13 domains (`arrays-strings` through `math-bitwise`) with `DOMAIN_LABELS`, `CATALOG_DIFFICULTY_FLOOR` (`800` except `backtracking: 980`), `DOMAIN_MIN_GLOBAL_MU` (`backtracking: 980`), and `EXCLUDED_LIST_SLUGS` (`database`, `shell`, `concurrency`, `interactive`, `design`, `data-stream`). `resolvePrimaryDomain(slug, tagSlugs)` checks `CANONICAL_PROBLEM_OVERRIDES` (11 problems) before ranking tags via the 53-entry `TAG_PRIORITY_TABLE` (deferring `"recursion"` unless no tag rank `<= 46` matches).
- **Difficulty & Timebox Scaling**:
  - `problemBaseDifficulty(difficulty, acRatePct, modifier)`: maps Easy `[800..1080]`, Medium `[980..1400]`, Hard `[1340..1800]` clamped `[800..1850]` plus `modifier` in `[-50, 50]`.
  - `standardMinutes()` maps difficulty bands (`<=950 -> 15m`, `<=1080 -> 20m`, `<=1250 -> 25m`, `<=1400 -> 35m`, else `45m`). `timeAdjustedDifficulty()` applies `clamp(-45, 45, round(-75 * ln(chosen / std)))`. `isManualTimeboxRated()` requires `|chosen - prescribed| <= 5`.
- **Hierarchical Glicko / Bradley-Terry Update (`applyAttemptGraded()`)**:
  - Latent domain skill is `theta = globalMu + offset` (separate `implOffset`/`implSigma` and `selOffset`/`selSigma` per domain; initial prior `globalMu = 1000`, `globalSigma = 220`, domain `offset = 0`, `sigma = 110`).
  - `SCALE = 320`, `Q = ln(10) / 320`, `SIGMA_PROBLEM = 55`, `gFactor(sigma) = 1 / sqrt(1 + 3 * Q^2 * sigma^2 / pi^2)`, `expectedScore(theta, diff) = 1 / (1 + 10^(-gFactor(55) * (theta - diff) / 320))`.
  - **Idle Drift & Display Conservative Bound (`driftedSigma`, `displayRating`)**: Uncertainty drifts after `GRACE_IDLE_DAYS = 21` via `sqrt(sigma^2 + 7^2 * (idle - 21))` (capped at `150` for domains, `220` for global). `display = latent - 0.85 * max(0, currSigma - freshSigma)`. `rusty` triggers at `idle >= 45` (`RUST_IDLE_DAYS`).
  - **Information Splitting**: Global `mu`/`sigma` (floor `20`) updates from implementation facets weighted by `alpha0 = sigma0^2 / (sigma0^2 + repDomVar)`. Each domain facet updates its offset and sigma (floors `45` impl, `55` sel) via `alphaD = dSigma^2 / (sigma0^2 + dSigma^2)`. Positive surprises (`score > E`) are damped by familiarity (`new: 1.0`, `revisit: 0.65`, `solved: 0.25`).
  - **Calibration & Miss Breaker**: Reveals rating (`isRatingRevealed`) once `prescribedGradedCount >= 4`. Tracks `consecutiveMisses` (`compositeImplScore <= 0.4`), `recentStruggles`, `missStreakConsumedByBreaker`, and `complexityCalibration` (`time` / `space` `accurate | inaccurate | unsure` counts).
  - **Near misses and ungraded attempts**: With `nearMiss`, an implementation score below the expected score changes neither the rating nor its sigma. The attempt still counts for scheduling, so the next problem is chosen as after any miss. `replayRatingLedger()` skips an attempt with empty `updates`: it does not count toward calibration, appear in the trajectory or move `lastPrescribedDifficulty`.
  - **Pending verdicts**: `drainPendingRatingJobs()` leaves a job pending, without using a retry, while `submitVerdictWaitMs()` is above 0. That lasts at most `SUBMIT_VERDICT_WAIT_MS` (2 minutes) after the attempt ends, and the drain schedules a second look for that moment. A host gets it as `dispatch(..., { delayMs })`, and the local app uses one timer. The second look is queued after the pass has ended and released its lock, because a host may run it inline. The drain waits until it is queued. It returns `incomplete: true` when queueing fails or when it cannot get the coordinator lock, so a host can deliver the job again. Saving a verdict on a sealed attempt starts another drain, which runs after any active one (`afterCurrent`) because that one may already have skipped the job. Choosing the next problem also drains.
- **7-Row Rubric & 24-Concept Stability (`scoresForRubricRow`, `updateConceptRecord`, `CONCEPT_CATALOGUE`)**:
  - `RubricRow` `1..7` maps submission/coaching outcomes to `(implScore, selScore)` pairs (e.g., Row 1 uncoached accepted `(0.35, 0.3)` vs unaccepted `(0.15, 0.15)`; Row 2 clean `(1.0, 1.0)`; Row 3 minor `(0.8, 0.9)`; Row 4 coached `(0.65, 0.5)`; Row 5 optimal missed `(0.4, 0.75)`; Row 6 partial `(0.15, 0.35)`; Row 7 `(0, 0)`).
  - `retrievability(dt, S) = 1 / (1 + dt / (9 * S))`. `updateConceptRecord()` transitions `unseen -> probed -> coached (S=4) -> applied (S=12/14, growing up to 730d)` and handles `lapsed` resets (`min(S, 10, max(2, 0.25*S))`).
- **Director Scheduler, Disguise & Shortlisting**:
  - `selectNextIntent()`: Runs `selectOnboardingIntent` (`ONBOARDING_SEED_PROBLEMS` 48 seeds across `STARTING_TIER_BANDS`) while `prescribedCount < 4`, then 5-slot `selectDirectorIntent`.
  - `selectDirectorIntent` cycles Growth (slot 0), Concept-Probe / Breadth (slot 1, `MAX_FRAGILE_CONCEPTS = 4`), Consolidation (slots 2/3 when `R <= 0.88` or `rusty`), and Easy Reinforcement / circuit breaker (slot 4), honoring cooldowns.

> [!info]- Details: onboarding tier bands and Director slot math
> - `STARTING_TIER_BANDS`: `foundations [820,920]`, `interview-prep [940,1040]`, `experienced [1100,1220]`. Growth ranks `LCB = offset - 0.6*sigma` honoring `focusDomains`; Easy Reinforcement triggers at slot 4 or 2-miss streak; domain cooldown enforces `d !== prevDomain` and `< 2` in last 6.
  - `selectCandidatesFromCache()` and `selectShortlistWithInspectionEscapeHatch()` filter out `excluded`, non-premium paid, solved (unless `allowCoachedRevisit`), `signatureForced` (`SIGNATURE_FORCED_SLUGS`), and title-leaking problems (`REVEALING_TITLE_PATTERNS` / `isTitleDisguisedForTarget`) on `selection` facets, escalating through `primary -> batch-2 -> widened (±60) -> rotated`.
  - `adjustPrescriptionIntent()` applies one-off overrides (`domainOverride`, `domainPoolOverride`, `slotOverride`, `maxMinutes`, `excludeSlug`); `selectSkipOutcome()` rotates domain after 3 slot skips; `resolveLaunchPrescription()` enforces 24h fresh / 48h expiry contracts; `nextAssessmentGate()` / `isCheckInSettled()` enforce single active attempt and check-in settlement before starting new sessions.
- **Deterministic Replay (`replayRatingLedger`, `mergeRatingSnapshots`)**: Replays sorted `launches` + `events` (`attempt-graded`, `compensating-recompute`, `reflection-rescue` capping `implScore` at `0.65`, `concept-event`), zeroing `selection` weight when `selectionSpoilerRevealed` or `steeredDomainExplicit` is set, and sorting concept transitions deterministically.

### SQLite Store & Profile Builder (`lib/rating-store.ts`, `lib/rating-profile.ts`)
- **`RatingStore` (`lib/rating-store.ts`)**: Operates asynchronously over `AttemptStore`'s `SqlDatabase` (`lib/db/`), creating `practice_launches`, `rating_jobs`, `skill_rating_events` (partial unique index on `attemptId WHERE kind = 'attempt-graded'`), and `catalog_problems`; stores `director_preferences`, `onboarding_state`, `practice_language`, and `catalog_sync_state` in `library_meta`. Supports async `copyCatalogFrom()`, `exportSnapshot()`, and `replaceSnapshot()` with merge support.
- **`buildRatingProfile()` (`lib/rating-profile.ts`)**: Asynchronously replays ledger with trajectory callbacks, joins attempt titles/verdicts from `db.history()`, computes 13 domain display ratings, 24 concept retrievabilities, `nextAssessmentGate(history)`, deferred reflections, job counts, and `getCatalogSyncStatus()`.

### Background Drain Worker & API (`lib/rating-worker.ts`, `app/api/ratings/route.ts`)
- **`drainPendingRatingJobs()`**: Uses an `activeDrains` `WeakMap<AttemptStore, Promise>` (with `SqlDatabase` / lease coordination) for per-store single-flight protection (`bypassSingleFlight` optional). Claims `pending`, expired `running` (`claimExpiresAt <= now`), or retryable `failed` (`attempts < maxJobAttempts || forceRetryFailed`) jobs ordered by `launchSeq ASC` with a `30_000ms` lease (`claimOwnerId`).
- Runs `gradeFn` (default `gradeAttemptWithAgent` -> `runRatingAttribution`) inside `traced({ role: "rating attribution", kind: "workflow" })`, verifies lease ownership before atomically inserting `attempt-graded` (`idempotencyKey = "graded:" + attemptId`) and marking `rating_jobs` `complete`. Fails immediately on `isDeterministicRatingError()`, otherwise backs off `15_000 * 2^(attempts-1)` ms (`0` under `NODE_TEST_CONTEXT`). `kickoffBackgroundRatingDrain()` fires non-blocking drains in production.
- **`app/api/ratings/route.ts`**: Local-only `GET` returning `await buildRatingProfile(await database())`, with session titles attached to failed rating jobs when available, and `POST` handling `set-onboarding` (updates profile language, preferences, onboarding state), `set-preferences`, and `retry-drain` (`forceRetryFailed: true`).

### Client Metrics & SVG Geometry (`lib/practice-metrics.ts`)
- **`computeTridecagonScale()` & `buildTridecagonGeometry()`**: Computes 13-spoke radar rings (`auto` around `globalMu` or `full` `[600, >=1800]`), global-rating reference polygon, and implementation/selection vertex polygons.
- **`buildPracticeHeatmap()`**: Aggregates non-demo attempts + `continuationDates` into a 53-week Sunday–Saturday local-date grid with `level 0..4`, month labels, `currentStreak`, and `longestStreak`.
- **`buildTrajectoryChartGeometry()`**: Maps `RatingTrajectoryPoint[]` to SVG `linePath`, `±1σ` `bandPath`, and `1000` baseline.
- **`buildRecallQueue()`**: Ranks active concepts into `Lapsed (0) -> Needs coaching (1) -> Ready to apply (2) -> Fading recall (R < 0.85, 3) -> Fresh (4)` and appends `rustyDomains`. The attention count includes the first four ranks and rusty domains. Every counted concept has warning tone and is included in `attentionItems`, with fresh concepts filling the list up to six.
- **`buildPracticeInsights()`**: Computes pacing from the first attempt of each chain (time to accepted, active time, target, overtime, stopped-early and timeout counts, Easy/Medium/Hard breakdown and the IDs behind the timeout count) and counts redos separately. Store history has no events, so the accepted time comes from the judge job's `createdAt`. Also computes independence (`referenceFreeCount`, `avgLookups`, `cleanCompileCount`, `firstSubmitAcceptedCount`, `avgRunsPerAttempt`), and reflection alignment across `approach`, `timeComplexity`, `spaceComplexity` into 4 quadrants (`solid`, `codeAheadOfConcept`, `conceptClarifiedAfterStruggle`, `stillBuilding`).

## Relationships
- **Depends on**: [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`catalog-sync`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-traces`), [[features/storage-and-profiles|Storage and Profiles]] (`store`, `profiles`), [[features/assessment-and-recording|Assessment and Recording]] (`assessment-time`), [[features/editor-and-languages|Editor and Languages]] (`languages`)

The rating store persists the canonical language ID for all six practice languages and includes it in rating snapshots. The local settings mirror applies only when local profiles are available.
