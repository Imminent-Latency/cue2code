---
feature: "[[features/coaching-and-reflection]]"
type: component
files:
  - lib/reflection-intake.ts
  - lib/reflection-development.ts
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]"
  - "[[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]]"
  - "[[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]]"
  - "[[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]]"
depends_on:
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
aliases:
  - "Reflection Intake and Development"
summary: "Defines the pre-reflection learner check-in intake schemas (lib/reflection-intake.ts) and the longitudinal approach-evolution, optimization, and revisit tracking model..."
---

# Reflection Intake and Development

## Responsibility
Defines the pre-reflection learner check-in intake schemas (`lib/reflection-intake.ts`) and the longitudinal approach-evolution, optimization, and revisit tracking model (`lib/reflection-development.ts`) carried across reflection turns and into debrief/focused learning.

## Architecture & Trajectory Model

```mermaid
stateDiagram-v2
    [*] --> IntakePending : needsReflectionIntake
    IntakePending --> IncompleteIntake : isIncompleteAttempt=true (intendedImplementation required)
    IntakePending --> CompleteIntake : isIncompleteAttempt=false (intendedImplementation optional)
    IncompleteIntake --> DevelopmentTracking : saveReflectionIntake
    CompleteIntake --> DevelopmentTracking : saveReflectionIntake
    state DevelopmentTracking {
        [*] --> NotDiscussed
        NotDiscussed --> Offered : optimization offered + open revisit
        Offered --> Exploring : learner explores
        Offered --> Deferred : closeLearning / optimizationDeferredAt
        Exploring --> Explained : coach teaches improvement
        Explained --> Demonstrated : learnerEvidence cites approach
    }
```

## Internal Logic

### Pre-Reflection Intake (`lib/reflection-intake.ts`)
- **`reflectionIntakeSchema`**: Strict schema requiring `id` (UUID), `familiarity` (`"new" | "revisit" | "solved"`), optional `intendedImplementation` (1–5000 chars), `timeComplexity` (1–5000 chars), and `spaceComplexity` (1–5000 chars).
- **`reflectionIntakeSchemaForAttempt(attempt)`**: Inspects `isIncompleteAttempt(attempt)` (from `lib/assessment-completion.ts`). When the attempt ended without an Accepted submission, `incompleteReflectionIntakeSchema` makes `intendedImplementation` required so the opening coach turn has explicit learner intent before diagnosing broken code.
- **`intakeMessage(intake)`**: Formats answers into the persisted `kind: "intake"` user message (`familiarityLabels`: `"New to me"`, `"Seen before"`, `"Solved before"`).
- **`needsReflectionIntake(a)`**: Returns `true` only when `!a.reflection?.intake && !a.reflection?.messages.length` (preserving legacy conversations started before the intake form).

### Longitudinal Development Trajectory (`lib/reflection-development.ts`)
- **`reflectionDevelopmentSchema` & `reflectionDevelopmentOutputSchema`**:
  - `approaches` (max 6): Each entry has stable `id`, `label`, `origin` (`"recorded" | "learner-proposed" | "coach-introduced"`), `observation`, `focus`, `assistanceIds`, `learnerEvidence`, and `intent` (`status`: `"unknown" | "hypothesis" | "confirmed" | "corrected"`, `statement`, `evidence`). In `reflectionDevelopmentOutputSchema`, `"recorded"` approaches require a non-null `focus`, `"learner-proposed"` approaches require `learnerEvidence.length >= 1`, and `"confirmed" | "corrected"` intents require `intent.evidence.length >= 1`.
  - `baselineApproachId` & `activeApproachId`: Separate the approach being assessed by the three baseline checks from whichever approach (e.g., an optional optimization) is currently under discussion.
  - `baselineCorrection`: Citations (max 4) required *only* when new learner evidence contradicts a previously `"ready"` baseline.
  - `optimization`: `{ status: "not-discussed" | "offered" | "exploring" | "deferred" | "explained" | "demonstrated", approachId }`.
  - `revisits` (max 6): Future practice targets (`kind`: `"correctness" | "implementation" | "independent-recall" | "optimization"`, `status`: `"open" | "resolved" | "dismissed"`, `evidence[]`, `learnerEvidence[]`).
- **`latestDevelopment(a)`**: Returns the latest `development` snapshot from `a.evaluations`.
- **`developmentPolicy`**: Appended to `reflectionPolicyFor()`. Enforces separation of technical `observation` from `intent`, forbids treating coach-introduced ideas as independent learner mastery, keeps `"offered"` optimizations non-blocking with a saved open revisit target, preserves deferred state via `optimizationDeferredAt`, prevents micro-pruning TLE loops, and requires explicit evidence to resolve or dismiss open revisits across turns.

## Relationships
- **Part of**: [[features/coaching-and-reflection|Coaching and Reflection]]
- **Used by**: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]], [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]], [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]], [[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]]
- **Depends on**: [[features/assessment-and-recording|Assessment and Recording]] (`assessment-completion`), [[features/storage-and-profiles|Storage and Profiles]] (`types`)
