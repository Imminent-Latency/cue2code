---
feature: ratings-memory-and-prescription
type: feature
doctrack_version: "4.1.0"
files:
  - lib/learner-memory.ts
  - lib/learner-memory-types.ts
  - lib/learner-context.ts
  - app/api/memory/route.ts
  - components/coach-memory.tsx
  - lib/skill-ratings.ts
  - lib/rating-store.ts
  - lib/rating-profile.ts
  - lib/rating-worker.ts
  - lib/practice-metrics.ts
  - app/api/ratings/route.ts
  - lib/harnesses/rating-attribution/facts.ts
  - lib/harnesses/rating-attribution/index.ts
  - lib/harnesses/rating-attribution/policy.ts
  - lib/harnesses/rating-attribution/runner.ts
  - lib/harnesses/rating-attribution/schema.ts
  - lib/prescription.ts
  - lib/prescription-types.ts
  - lib/chat-style.ts
  - lib/recommendation.ts
  - app/api/prescription/route.ts
  - lib/harnesses/prescription-steerer/index.ts
  - lib/harnesses/prescription-steerer/policy.ts
  - lib/harnesses/prescription-steerer/runner.ts
  - lib/harnesses/prescription-steerer/schema.ts
  - components/cue-thinking.tsx
  - components/problem-prescription.tsx
  - components/prescription-coach.tsx
  - lib/today-chat-types.ts
  - lib/today-chat-store.ts
  - lib/today-chat.ts
  - app/api/today-chat/route.ts
  - lib/harnesses/today-cue/index.ts
  - lib/harnesses/today-cue/policy.ts
  - lib/harnesses/today-cue/runner.ts
  - lib/harnesses/today-cue/schema.ts
  - components/progress-view.tsx
  - components/skill-profile.tsx
  - components/domain-tridecagon.tsx
  - components/rating-trajectory.tsx
  - components/practice-heatmap.tsx
  - components/session-insights.tsx
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Ratings, Memory, and Prescription"
summary: "Drives Cue2Code's longitudinal learning loop across FTS5 skill evidence, hierarchical 13-domain Glicko ratings, 24-concept FSRS retention tracking, spoiler-safe problem prescription and steering, and Progress visualizations."
---

# Ratings, Memory, and Prescription

> [!abstract] At a glance
> Timed attempts feed into an event-sourced Glicko rating ledger, FSRS concept stability tracking, and FTS5-indexed skill evidence while keeping coach preferences behind consent state. That longitudinal profile drives spoiler-free problem prescriptions, conversational steering, and Progress charts.

## Purpose
Drives Cue2Code's longitudinal learning loop: extracts and indexes dated skill evidence and revisioned coaching preferences in SQLite (`LearnerMemory`), attributes completed timed attempts to a 13-domain hierarchical Glicko/Bradley-Terry rating ledger and 24-concept FSRS retention tracker (`skill-ratings`, `rating-attribution-harness`, `rating-worker`), plans and steers personalized next-problem prescriptions without selection spoilers (`prescription-planner`, `prescription-steerer`), and visualizes rating trajectories, domain radars, heatmaps, and session insights (`progress-and-skill-visuals`).

## Architecture

```mermaid
flowchart TD
    MEM[learner-memory-store] -->|preferences + FTS5 evidence| PLAN[prescription-planner]
    MEM -->|LearnerContext tools| COACH[coaching-and-reflection]
    WORK[skill-ratings-and-worker] -->|claim lease| ATTR[rating-attribution-harness]
    ATTR -->|attempt-graded| WORK
    WORK -->|replayState + catalog| PLAN
    PLAN <-->|coach overrides| STEER[prescription-steerer]
    PLAN <-->|900ms poll + bridge| PUI[prescription-ui-and-coach]
    WORK -->|buildRatingProfile + metrics| VIS[progress-and-skill-visuals]
    PUI --> CAT[leetcode-bridge-and-catalog]
    MEM & WORK --> ST[storage-and-profiles]
    ATTR & PLAN & STEER --> RT[agent-runtime-and-harness]
    PUI --> SH[workspace-shell-and-routing]
    WORK --> DIAG[diagnostics-feedback-and-reports]
    class MEM,WORK,ATTR,PLAN,STEER,PUI,VIS,COACH,CAT,ST,RT,SH,DIAG internal-link;
```

### Components
- [[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]] — `LearnerMemory` SQLite + FTS5 store, `evidenceFromAttempt()` extraction, `LearnerContext` bounded tools (`find_skill_evidence`, `suggest_coaching_preference`), `/api/memory`, and `CoachMemory` UI.
- [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] — Browser-safe `lib/skill-ratings.ts` (13 domains, 53-tag priority resolver, Glicko/IRT updates, 7-row rubric, 24-concept stability, 5-slot Director scheduler, ledger replay), `RatingStore`, `buildRatingProfile()`, single-flight `drainPendingRatingJobs()`, `lib/practice-metrics.ts`, and `/api/ratings`.
- [[components/ratings-memory-and-prescription/rating-attribution-harness|Rating Attribution Harness]] — Zero-tool `runRatingAttribution()` grading attempts via `evaluator`, deterministic `computeVerifiedSubmissionFacts()` / `clampRubricRow()`, and `buildAttemptGradedPayload()`.
- [[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]] — `startPrescription()` / `generatePrescription()` async workflow with spoiler-free live `steps[]` + `startedAt`, 24h context-keyed `savedPrescription()` cache, browser catalog RPC bridge, `recommend()` session gate, `coachPrescription()`, and `/api/prescription`.
- [[components/ratings-memory-and-prescription/prescription-steerer|Prescription Steerer]] — Zero-tool `steerPrescription()` harness translating learner requests into Director overrides & provisional preferences with strict nullable schema normalization and single-pass anti-spoiler rewrite; paired with `today-cue` (`lib/harnesses/today-cue/`, `lib/today-chat-store.ts`, `lib/today-chat.ts`, `app/api/today-chat/route.ts`) for Cue's idempotent opening greeting/plan turn (`action: "open"`, `openTodayChat()`) and conversational turns emitting typed UI blocks and consent-gated preference proposals persisted per day in SQLite (`today_chat_messages`).
- [[components/ratings-memory-and-prescription/prescription-ui-and-coach|Prescription UI and Coach]] — Workspace-level `useProblemPrescription()` polling/bridge hook, inline `CueThinkingActivity` progress disclosure, `ProblemPrescription` card with selection spoiler gate and prior-session evidence links, and `PrescriptionCoachDrawer`.
- [[components/ratings-memory-and-prescription/progress-and-skill-visuals|Progress and Skill Visuals]] — `ProgressView`, `TodayRatingCard`, `ProgressSkillSummary` / `ProgressSkillProfile`, `DomainTridecagonChart`, `RatingTrajectoryCard`, `RecallAttentionSection`, `PracticeHeatmap`, and `SessionInsightsGrid`.

## Key Files
- `lib/learner-memory.ts`, `lib/learner-memory-types.ts`, `lib/learner-context.ts`, `app/api/memory/route.ts`, `components/coach-memory.tsx` — Preferences, FTS5 skill evidence, corrections, memory-use receipts, and Coach Memory UI.
- `lib/skill-ratings.ts`, `lib/rating-store.ts`, `lib/rating-profile.ts`, `lib/rating-worker.ts`, `lib/practice-metrics.ts`, `app/api/ratings/route.ts` — Hierarchical skill ratings, concept retention, Director scheduler, event-sourced SQLite ledger, background drain worker, metrics geometry, and Ratings API.
- `lib/harnesses/rating-attribution/facts.ts`, `lib/harnesses/rating-attribution/index.ts`, `lib/harnesses/rating-attribution/policy.ts`, `lib/harnesses/rating-attribution/runner.ts`, `lib/harnesses/rating-attribution/schema.ts` — Zero-tool rating attribution harness and rubric clamping.
- `lib/prescription.ts`, `lib/prescription-types.ts`, `lib/chat-style.ts`, `lib/recommendation.ts`, `app/api/prescription/route.ts` — Prescription planner, spoiler-free job step telemetry, shared `NO_UNPROMPTED_EMOJIS_RULE` chat style constant, context-keyed cache, browser inspection bridge, session gating, and Prescription API.
- `lib/harnesses/prescription-steerer/index.ts`, `lib/harnesses/prescription-steerer/policy.ts`, `lib/harnesses/prescription-steerer/runner.ts`, `lib/harnesses/prescription-steerer/schema.ts` — Conversational prescription steering harness with anti-spoiler rewrite.
- `components/cue-thinking.tsx`, `components/problem-prescription.tsx`, `components/prescription-coach.tsx` — Inline Cue thinking/activity disclosure, home prescription card, spoiler gate, and steering drawer.
- `components/progress-view.tsx`, `components/skill-profile.tsx`, `components/domain-tridecagon.tsx`, `components/rating-trajectory.tsx`, `components/practice-heatmap.tsx`, `components/session-insights.tsx` — Progress tabs, 13-domain radar, trajectory chart, recall queue, heatmap, and session insights.

## Dependencies
- **Internal**: [[features/storage-and-profiles|Storage and Profiles]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Concepts**: [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]
- **References**: [[references/imported/SKILL_RATINGS_DESIGN|Skill Ratings Design]], [[references/imported/PRESCRIPTION_AND_ONBOARDING_DESIGN|Prescription and Onboarding Design]]
- **External**: `node:sqlite`, `zod`, `@mantine/core`, `lucide-react`

## API Surface & Guarantees
- **Event-Sourced Deterministic Ratings**: All rating state (`globalMu`, `globalSigma`, per-domain `impl`/`sel` offsets and sigmas, 24 `ConceptRecord`s, `complexityCalibration`) is deterministically replayed from `practice_launches` and `skill_rating_events` (`replayRatingLedger`), allowing idempotent `attempt-graded` writes, `compensating-recompute` exclusions, and `reflection-rescue` updates without mutating historical facts.
- **Anti-Spoiler & Fairness Invariants**: Selection-facet prescriptions hide `targetDomain` behind `selectionSpoilerRevealed` until explicitly unlocked or solved; `didCoachLeakSelectionTarget()` triggers an automatic rewrite in `prescription-steerer` or disables selection rating weight during replay; `clampRubricRow()` enforces verified submission, timebox, and outside-help bounds.
- **Consent-First Memory & Sandbox Isolation**: Coach-suggested preferences enter as `status: "proposed"` (never active until approved by the learner), evidence corrections append non-destructive annotations, and `sandboxMode()` blocks preference seeding, rating job enqueueing, and `POST /api/prescription`.

## Notes
- In `lib/prescription.ts`, `coachPrescription()` passes `{ text, scope: "planning", status: "proposed", ... }` to `db.memory.add()`, which validates against `preferenceInput.strict()`; `LearnerMemory.propose()` is the canonical method for creating `"proposed"` suggestions from saved learner quotes.
- `lib/skill-ratings.ts` and `lib/practice-metrics.ts` intentionally avoid Node built-in imports so React client components and server stores share exact domain, geometry, and rubric definitions.
- `buildPracticeHeatmap()` and `buildPracticeInsights()` use `lib/revisit-chain.ts` (`groupAttemptChains`, `resolveAttemptChainRootId`) to collapse linked revisit rounds into single practice sessions. Pacing uses only the first round, so a fast redo never changes the original time.
