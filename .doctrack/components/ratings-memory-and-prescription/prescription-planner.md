---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - lib/prescription.ts
  - lib/prescription-types.ts
  - lib/recommendation.ts
  - app/api/prescription/route.ts
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/ratings-memory-and-prescription/prescription-ui-and-coach|Prescription UI and Coach]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
depends_on:
  - "[[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]]"
  - "[[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]]"
  - "[[components/ratings-memory-and-prescription/prescription-steerer|Prescription Steerer]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
related:
  - "[[references/imported/PRESCRIPTION_AND_ONBOARDING_DESIGN|Prescription and Onboarding Design]]"
aliases:
  - "Prescription Planner"
summary: "Orchestrates personalized next-problem selection (startPrescription, generatePrescription), 24h context-keyed prescription caching (savedPrescription), browser-bridged LeetCode problem inspection..."
---

# Prescription Planner

## Responsibility
Orchestrates personalized next-problem selection (`startPrescription`, `generatePrescription`), 24h context-keyed prescription caching (`savedPrescription`), browser-bridged LeetCode problem inspection and custom type stubbing, session gating (`recommend`), conversational steering dispatch (`coachPrescription`), and `/api/prescription`.

## Architecture & Selection Flow

```mermaid
flowchart TD
    UI[prescription-ui-and-coach] -->|GET/POST /api/prescription| API["/api/prescription"]
    API -->|start| START[startPrescription]
    START -->|gate check| REC[recommend]
    START -->|drain| WORK[skill-ratings-and-worker]
    START -->|intent + shortlist| PLAN[planner agent + tools]
    PLAN -->|inspect_problem| BR[Browser Catalog Bridge]
    BR -->|catalog-result| API
    PLAN -->|verified Prescription| MEM[learner-memory-store]
    API -->|coach| STEER[prescription-steerer]
    STEER -->|override| START
    class UI,WORK,MEM,STEER internal-link;
```

## Internal Logic

### Contracts & Schemas (`lib/prescription-types.ts`)
- **`domainIdSchema` & `prescriptionIntentSchema`**: Zod schemas mirroring the 13 `DOMAINS` and `PrescriptionIntent` (`slotIndex`, `slotKind`, `targetDomain`, `targetFacet`, `targetConceptSlug`, `targetDifficultyBand`, `preferEasy`, `clockGoal`, `allowCoachedRevisit`, `defaultTimeboxBand`, `steeredDomainExplicit`, `overrideWarning`).
- **`prescriptionSchema`**: Validated recommendation DTO containing `id`, `traceId`, `language`, `title`, `slug`, `difficulty`, `difficultyScore`, `difficultyModifier`, `standardMinutes`, `intent`, `disguiseVerified`, `selectionSpoilerRevealed`, `overrideWarning`, `strategy`, `reason`, `minutes` (`10..45`), `kind` (`"new-challenge" | "revisit"`), `evidence[]`, `model`, `effort`, `createdAt`, `contextKey`, `skippedSlugs`, and optional `supportCode: { java?, cpp? }`.
- **`CatalogRequest` & `PrescriptionStatus`**: Defines the pending browser RPC queue (`op: "list" | "problem"`, `requests[]`) polled by the UI.

### Session Gate (`lib/recommendation.ts`)
- **`recommend(history)`**: Wraps `nextAssessmentGate(history)` from `skill-ratings.ts`. Returns `null` when allowed, or a `"continue"` blocker card (`"Resume your assessment"`, `"Finish your quick check-in"`, or `"Finish your learning loop"`) pointing to `blockingAttemptId` and `slug`.

### Context-Keyed Caching & Inspection Bridge (`lib/prescription.ts`)
- **`savedPrescription()` & `listSavedPrescriptionsById()`**:
  - Reads recent `memory_uses` rows containing `$.prescription` (latest 12 for active cache; latest 40 for launch lookup).
  - Inspects only the newest prescription matching `language` so consumed or stale recommendations never fall back to earlier skipped entries.
  - Invalidates if age `>= 86_400_000ms` (24h), `prescription.id` appears in the non-demonstration IDs returned by `practicePrescriptionUsage()`, `latestAttemptCreatedAt > p.createdAt`, `p.intent.slotIndex !== currentSlotIndex`, or `p.contextKey !== prescriptionContextKeyForIntent(...)` (computed via `computePrescriptionContextKey()` `v: 11` over language, premium status, intent fields, director preferences, planning preference revisions, and `skippedSlugs`).
- **`revealPrescriptionSpoiler()`**: Patches `selectionSpoilerRevealed = true` in `memory_uses` when the user asks to reveal a selection-domain target early.
- **Async Job Registry (`duoPrescriptions` WeakMap on `globalThis`)**:
  - `startPrescription()` blocks if `recommend(db.history())` returns a gate blocker; returns any existing running job for `language` or valid `savedPrescription` (unless `another` or `override` is set).
  - Accumulates up to 12 `skippedSlugs` across `"Try another"` or `override.excludeSlug` clicks.
  - Runs `generatePrescription()` inside `traced({ role: "problem prescription", kind: "workflow" })`, checking `dataGeneration()` to fail cleanly if the profile/library changes mid-flight.
- **Shortlisting, Tools & Verification (`generatePrescription()`)**:
  1. Drains pending rating jobs (`drainPendingRatingJobs(db)`) unless `skipDrain`.
  2. Replays rating state (`db.ratings.replayState()`), reads `catalog_problems` (falling back to `seedCatalogRows(solvedSlugs)` when empty), and builds `coachedRevisitSlugs(todayDay, 5)`.
  3. Computes `activeIntent` and `shortlist` (limit 15) via `adjustPrescriptionIntent()` (on `override`), `selectSkipOutcome()` (on `another`, rotating domain at `skipCountForSlot >= 3`), or `selectNextIntent()`, escalating through `selectShortlistWithInspectionEscapeHatch()` if empty.
  4. Seeds up to 18 `SkillEvidence` records via `selectInitialEvidence()` (`currentOnly` `"revisit"` items first, then recent records deduplicated by `skillId` while keeping up to 4 distinct `(attemptId, approachId)` `"Implementation decisions"` entries), and passes `directorContext` from `buildDirectorContext()` (`targetDomainLabel`, `targetDomainAttempts`, `targetDomainLastDay`, `prescribedCount`, `globalRating`, `slotRationale`). Under `prescriptionPolicyFor()`, `reason` is concise (1–2 short plain, natural sentences focusing on session focus, pacing, or breadth) and strictly spoiler-free across both `implementation` and `selection` (forbidding algorithms, Big-O, target domains/tags, specific statement input shapes/edge-case values, stiff filler phrases like `"no new machinery"`, and internal jargon like Pacing Director / shortlist / starter), leaving `evidenceIds: []` when exploring an untried `breadth` domain or when no supplied evidence genuinely applies without spoiling.
  5. Exposes 3 bounded tools to `planner`: `find_skill_evidence` (max 6 calls, limit 12), `request_more_candidates` (marks `rejectedSlugs` and fetches replacement batches / escape-hatch rotations), and `inspect_problem` (max 6 calls; issues a 55s-timeout `requestCatalog(job, "problem", { slug })` fulfilled by the browser via `answerCatalogRequest()`, validates `validateInspectedStarter()`, and runs `analyzeLeetCodeSupport()` for `definedTypes`/`unresolvedTypes`).
  6. Validates output with `validatePlannerResult()`, verifies `recommend()`, `dataGeneration()`, and `contextKey` have not drifted, runs `detectPrescriptionReasonLeaks()` (replacing spoiled reasons via `fallbackPrescriptionReason()`, dropping forced unrelated `evidenceIds` when `breadth` or non-`onboarding` with `targetDomainAttempts === 0`, and tracing `prescription.reason_sanitized`), checks `didCoachLeakSelectionTarget([finalReason], targetDomain)` for `selectionSpoilerRevealed`, merges deterministic + model `supportCode`, and persists via `db.memory.recordUse({ role: "planner", ..., prescription })`.
- **`coachPrescription()`**: Resolves current intent/prescription, invokes `steerPrescription()`, proposes any `freeTextPreference`, validates any `proposedPreference`, and triggers `startPrescription(..., { override })` when an override is produced.

### HTTP Route (`app/api/prescription/route.ts`)
- Local-only (`localRequest`) and rejects `POST` in `sandboxMode()` (and payloads `> 400KB`).
- `GET`: Resolves language (`?language=` or `resolveProfileLanguage`) and `isPremium`, returning `prescriptionStatus()`.
- `POST` discriminated actions: `start`, `catalog-result` (feeds `answerCatalogRequest()`), `coach` (wrapped in `registerActiveRun(PRESCRIPTION_COACH_RUN_KEY)` + `withAbortSignal()`), `stop-coach` (`cancelAndWait(..., 5000)`), and `reveal-spoiler`.

## Relationships
- **Part of**: [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]
- **Used by**: [[components/ratings-memory-and-prescription/prescription-ui-and-coach|Prescription UI and Coach]], [[features/assessment-and-recording|Assessment and Recording]] (`resolveLaunchPrescription` on attempt start)
- **Depends on**: [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]], [[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]], [[components/ratings-memory-and-prescription/prescription-steerer|Prescription Steerer]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`leetcode-support`, `validation`), [[features/storage-and-profiles|Storage and Profiles]]
- **References**: [[references/imported/PRESCRIPTION_AND_ONBOARDING_DESIGN|Prescription and Onboarding Design]]

When a host implements `PracticeSessionUsage`, the prescription job ID also identifies its search. A reroll links to the previous recommendation, generation emits a ready or failed outcome, and a saved assessment carries its chosen recommendation ID to the host. The planner's model calls inherit the search ID while pre-search rating work remains attributed to its own assessments.
