---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - components/cue-thinking.tsx
  - components/problem-prescription.tsx
  - components/prescription-coach.tsx
last_updated: 2026-12-22
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
depends_on:
  - "[[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]]"
  - "[[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]]"
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Prescription UI and Coach"
summary: "Provides the workspace-level prescription polling/bridge controller (useProblemPrescription), the home recommendation card (ProblemPrescription) with selection-mode spoiler gating and prior-session evidence rendering, and the conversational steering drawer (PrescriptionCoachDrawer) with quick override chips and cooperative stop support."
---

# Prescription UI and Coach

> [!abstract] At a glance
> `useProblemPrescription` runs at workspace scope to poll `/api/prescription` and answer browser catalog requests without resetting across route changes. `ProblemPrescription` renders spoiler-gated recommendation rationale and actions on Today while `PrescriptionCoachDrawer` submits quick overrides and conversational steering.

## Responsibility
Provides the workspace-level prescription polling/bridge controller (`useProblemPrescription`), the home recommendation card (`ProblemPrescription`) with selection-mode spoiler gating and prior-session evidence rendering, and the conversational steering drawer (`PrescriptionCoachDrawer`) with quick override chips and cooperative stop support.

## Architecture & Interaction Flow

```mermaid
flowchart TD
    HOOK[useProblemPrescription] -->|GET/POST /api/prescription| PLAN[prescription-planner]
    HOOK -->|bridge list / problem| BR[leetcode-bridge-and-catalog]
    CARD[ProblemPrescription] --> HOOK
    CARD -->|AiFeedbackPrompt| DIAG[diagnostics-feedback-and-reports]
    CARD --> DRAW[PrescriptionCoachDrawer]
    DRAW -->|action: coach / stop-coach| PLAN
    DRAW -->|quick override chips| HOOK
    class PLAN,BR,DIAG internal-link;
```

## Internal Logic

### Workspace Controller (`useProblemPrescription` in `components/problem-prescription.tsx`)
- Runs at workspace scope (so navigating across app views does not interrupt active catalog tool calls) and resets `status`, `error`, `automatic`, and `handled` when `profileId` changes.
- **Auto-start**: On initial `GET /api/prescription`, if `!data.prescription`, `data.job?.state !== "running"`, `connected`, and `signedIn`, triggers `start()` once per `${profileId}:${revision}:${language}:${isPremium}` key.
- **900ms Polling & Browser Bridge Loop**: While `status.job?.state === "running"`, polls `GET /api/prescription` every `900ms` (`2500ms` on transient errors), deduplicating `job.requests` via `handled` Ref, forwarding `"list" | "problem"` operations to `bridge(request.op, request.args)`, and posting `action: "catalog-result"` (or error strings capped at 2000 chars) back to `/api/prescription`.

### Inline Activity (`CueThinkingActivity` in `components/cue-thinking.tsx`)
- Replaces static loading cards and spinners across `TodayChallengeBlock`, `TodayChatView` (opening and reply thinking states), and `ProblemPrescription` with an inline, shimmering status line, elapsed timer (shown after 1s), live collapsed note/step preview, and expandable `AgentActivity`-style step timeline when `steps` are present.

### Recommendation Card (`ProblemPrescription` in `components/problem-prescription.tsx`)
- **Gate / Continuation Mode**: When `continuation` is supplied (`recommend(history)` blocker), swaps the card into a compact static panel (amber `"Check-in required"` badge when `gateReason === "unsettled-checkin"`, `"Continue your session"` CTA calling `onOpen(continuation.basedOn)`).
- **Spoiler Gate for Pattern Selection**: When `p.intent?.targetFacet === "selection"` and `!p.selectionSpoilerRevealed`, hides the `"Why this problem?"` evidence panel behind a warning box and a `"Reveal why this was chosen (disables Pattern Selection rating)"` button that optimistically unlocks locally and fires `action: "reveal-spoiler"` to `/api/prescription`.
- **Prior-Session Evidence Rendering & Markdown**: Renders `p.reason` and drawer replies with `<CoachText>`, `.activity-meta` tags, and `"Why this problem?"` evidence inside `<details className="prescription-evidence">` once `spoilerUnlocked` is true.
- **Primary Actions**: `"Prepare session"` (`onChoose(p.slug, p.minutes, ...)` carrying `selectionSpoilerRevealed`), `"Choose another"` (`start(true)`), `"Browse problems"` (`onBrowse`), or `"Connect to choose a problem"` / LeetCode login action when not `ready`.

> [!info]- Details: evidence disclosure fields and copy
> - `.activity-meta` displays language, difficulty, suggested minutes, and `"Useful revisit"` only when `p.kind === "revisit"` (omitting `"Next challenge"`).
> - `<details className="prescription-evidence">` displays the Director summary (`slotKind`, `DOMAIN_LABELS[p.intent.targetDomain]`, `"Pattern selection"` vs `"Implementation"`), cited `SkillEvidence` rows (`From past session: {source}` with `attemptId` or `From {source}`, `<CoachText>` observation, disclaimer, optional `Your correction`, URL link or `"View recorded attempt"` via `onOpen(e.attemptId)`), empty fallbacks (`breadth`, `onboarding`, general trajectory), model/effort metadata, and `AiFeedbackPrompt` (`target.kind: "prescription"`).

### Steering Drawer (`PrescriptionCoachDrawer` in `components/prescription-coach.tsx`)
- **Quick Override Chips**: Fires `onQuickOverride(...)` (`start(false, override)`) for `"15 min or less"` (`maxMinutes: 15`), `"Easier win"` (`slotOverride: "easy-reinforcement"`), `"Stretch challenge"` (`slotOverride: "stretch"`), and `"Graphs / DP / BS pool"` (`domainPoolOverride: ["graphs-search", "dynamic-programming", "binary-search"]`), always passing `excludeSlug: currentSlug`.
- **Conversational Steering & Cancellation**: Submits `action: "coach"` with an `AbortController`; supports mid-flight cancellation via `"Stop"` button (`coachAbort.current?.abort()` + `POST /api/prescription { action: "stop-coach" }`) and attaches inline `AiFeedbackPrompt` (`target.kind: "prescription-coach"`) to the latest reply.

## Relationships
- **Depends on**: [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`PrescriptionOverrideInput`), [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`bridge`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`AiFeedbackPrompt`), [[features/coaching-and-reflection|Coaching and Reflection]] (`CoachText`), [[features/editor-and-languages|Editor and Languages]] (`languages`)

The recommendation drawer uses “Adjust with Cue” to open the coaching conversation.
