---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - components/problem-prescription.tsx
  - components/prescription-coach.tsx
last_updated: 2026-12-12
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
summary: "Provides the workspace-level prescription polling/bridge controller (useProblemPrescription), the home recommendation card (ProblemPrescription) with selection-mode spoiler gating and prior-session..."
---

# Prescription UI and Coach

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

### Recommendation Card (`ProblemPrescription` in `components/problem-prescription.tsx`)
- **Gate / Continuation Mode**: When `continuation` is supplied (`recommend(history)` blocker), swaps the card into a compact static panel (amber `"Check-in required"` badge when `gateReason === "unsettled-checkin"`, `"Continue your session"` CTA calling `onOpen(continuation.basedOn)`).
- **Spoiler Gate for Pattern Selection**: When `p.intent?.targetFacet === "selection"` and `!p.selectionSpoilerRevealed`, hides the `"Why this problem?"` evidence panel behind a warning box and a `"Reveal why this was chosen (disables Pattern Selection rating)"` button that optimistically unlocks locally and fires `action: "reveal-spoiler"` to `/api/prescription`.
- **Prior-Session Evidence Rendering & Markdown**: Renders `p.reason` and `PrescriptionCoachDrawer` replies via `<CoachText>` Markdown; `.activity-meta` shows language/difficulty and suggested minutes, plus `"Useful revisit"` only when `p.kind === "revisit"` (omitting default `"Next challenge"` copy); inside `<details className="prescription-evidence">` (only when `spoilerUnlocked` is true), renders a concise Director summary (`slotKind` label, `DOMAIN_LABELS[p.intent.targetDomain]`, and `"Pattern selection"` vs `"Implementation"`), each cited `SkillEvidence` item with `From past session: {source}` (when `attemptId` is set) or `From {source}`, `<CoachText>` observation, support disclaimer, optional `Your correction`, external URL link or `"View recorded attempt"` button (`onOpen(e.attemptId)`), slot-aware empty-evidence fallback copy (`breadth`, `onboarding`, or general trajectory), plus model/effort metadata and inline `AiFeedbackPrompt` (`target.kind: "prescription"`).
- **Primary Actions**: `"Prepare session"` (`onChoose(p.slug, p.minutes, ...)` carrying `selectionSpoilerRevealed`), `"Choose another"` (`start(true)`), `"Browse problems"` (`onBrowse`), or `"Connect to choose a problem"` / LeetCode login action when not `ready`.

### Steering Drawer (`PrescriptionCoachDrawer` in `components/prescription-coach.tsx`)
- **Quick Override Chips**: Fires `onQuickOverride(...)` (`start(false, override)`) for `"15 min or less"` (`maxMinutes: 15`), `"Easier win"` (`slotOverride: "easy-reinforcement"`), `"Stretch challenge"` (`slotOverride: "stretch"`), and `"Graphs / DP / BS pool"` (`domainPoolOverride: ["graphs-search", "dynamic-programming", "binary-search"]`), always passing `excludeSlug: currentSlug`.
- **Conversational Steering & Cancellation**: Submits `action: "coach"` with an `AbortController`; supports mid-flight cancellation via `"Stop"` button (`coachAbort.current?.abort()` + `POST /api/prescription { action: "stop-coach" }`) and attaches inline `AiFeedbackPrompt` (`target.kind: "prescription-coach"`) to the latest reply.

## Relationships
- **Part of**: [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Depends on**: [[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]], [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`PrescriptionOverrideInput`), [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`bridge`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`AiFeedbackPrompt`), [[features/coaching-and-reflection|Coaching and Reflection]] (`CoachText`), [[features/editor-and-languages|Editor and Languages]] (`languages`)

The recommendation drawer uses “Adjust with Cue” to open the coaching conversation.
