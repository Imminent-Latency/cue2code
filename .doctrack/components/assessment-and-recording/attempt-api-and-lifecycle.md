---
feature: "[[features/assessment-and-recording]]"
type: component
files:
  - app/api/attempts/[id]/route.ts
  - components/assessment-menu.tsx
  - lib/revisit-clock.ts
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
depends_on:
  - "[[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]]"
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[components/storage-and-profiles/http-and-validation|HTTP and Validation]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
implements:
  - "[[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]"
aliases:
  - "Attempt API and Lifecycle"
summary: "Exposes the authenticated local-only GET/POST HTTP endpoint for mutating and reading Attempt state (app/api/attempts/[id]/route.ts), enforcing replay integrity, judge snapshot verification, and phase-gated redaction, and renders the secondary assessment action menu (components/assessment-menu.tsx)."
---

# Attempt API and Lifecycle

> [!abstract] At a glance
> `/api/attempts/[id]` mediates all client-server attempt mutations behind localhost checks, replay integrity validation, and phase-scoped redaction. Paired with `AssessmentMenu`, it coordinates live recording flushes, background review triggers, annotations, follow-ups, and timed revisits.

## Responsibility
Exposes the authenticated local-only `GET`/`POST` HTTP endpoint for mutating and reading `Attempt` state (`app/api/attempts/[id]/route.ts`)—enforcing replay integrity, judge snapshot verification, and phase-gated redaction—and renders the secondary assessment action menu (`components/assessment-menu.tsx`).

## Architecture & Request Flow

```mermaid
flowchart TD
    UI[assessment-menu] --> API[attempt-api-and-lifecycle]
    WS[workspace-controller] --> API
    API --> REC[event-recorder-and-clock]
    API --> STORE[sqlite-attempt-store]
    API --> HTTP[http-and-validation]
    API --> COACH[coaching-and-reflection]
    API --> AGENT[agent-runtime-and-harness]
    class UI,API,WS,REC,STORE,HTTP,COACH,AGENT internal-link;
```

## Internal Logic

### HTTP Endpoint & Redaction (`app/api/attempts/[id]/route.ts`, `runtime = "nodejs"`)
- **`localRequest(req)` Guard**: Both `GET` and `POST` run `localRequest(req)` (before and after `await req.json()` on `POST`) via [[components/storage-and-profiles/http-and-validation|HTTP and Validation]] to enforce localhost/same-origin/JSON/data-generation checks.
- **`publicAttempt(a)` Projection**: Sanitizes `Attempt` payloads returned to the client:
  - Strips `solvingChunks` (`undefined`) while `phase` is `"active"` or `"paused"`.
  - Redacts Java help internals via `publicJavaHelp(a)` (`lib/java-help.ts`).
  - Redacts `reflection.analysis`, `reflection.questionReview`, and `reflection.preparedReviewAt` while computing `analysisReady = Boolean(a.reflection?.analysis || a.reflection?.preparedReviewAt || !bg.preIntakeReview)` (using `resolveBackgroundSettings(readAgentSettings())`) whenever `a.reflection` exists or `a.phase === "review" && !bg.preIntakeReview`.
  - Strips `exercise.rubric` (`undefined`) from every `Evaluation` in `evaluations`.
- **`GET /api/attempts/[id]`**: Returns `{ attempt: publicAttempt(store(id).get(id)), serverTime: Date.now() }` so the client `Recorder` can align its clock origin.
- **`POST /api/attempts/[id]` Action Dispatch**:
  - **`"events"`**: Parses `{ events: z.array(eventSchema).max(2000) }`, appends via `store(id).append(id, body.events)`, and triggers `scheduleBackgroundSolvingCheck(store(id), id)`.
  - **`"defer-reflection"`**: Cancels active agent/debrief work (`cancelActiveRun`, `cancelBackgroundDebrief`, `agent().interruptAttemptBackground`), then calls `deferReflection(store(id), id)` to set `a.reflection.coachingDeferred = true` once check-in is settled.
  - **`"complete"`**: Cancels active agent/debrief work (`cancelActiveRun(agentRunKey(id))`, `cancelBackgroundDebrief(id)`, `agent().interruptAttemptBackground(id)`), then transitions to `"complete"` with optional `reason` (`"sufficient" | "skipped" | "manual"`).
  - **`"pause" | "resume" | "finish" | "seal" | "learn" | "reflect"`**: Interrupts background agent tasks on `"finish"`/`"seal"`, runs `store(id).transition(id, action)`, and triggers `scheduleBackgroundSolvingCheck` on `"pause"`.
  - **`"job"`**: Parses `jobSchema`. For new jobs, requires `a.phase === "active"` and verifies `job.seq <= a.lastSeq && job.source === replay(a, job.seq)`. For existing jobs, forbids changing `source`, `seq`, `kind`, or `input`. Computes SHA-256 of `job.source` (rejecting mismatched `job.sourceSha256`), merges `{ ...existing, ...job, sourceSha256: sha }`, saves through `db.update()`, and schedules background solving check.
  - **`"record-continuation"`**: Validates `{ id: uuid, date, minutes?: 1..1440, note?: 1..1000 }` and calls `store(id).recordContinuation(id, report)`.
  - **`"reflection-intake"`**: Parses `mode` (`"continue" | "defer" | "skip-coaching"`, default `"continue"`) and delegates to `saveReflectionIntake(store(id), id, raw.answers, undefined, mode)`.
  - **`"skip-checkin"`**: Parses `familiarity` (`"new" | "revisit" | "solved"`) and delegates to `skipReflectionCheckIn(store(id), id, familiarity)`.
  - **`"exposure"`**: Parses `exposure` (`"new" | "revisit" | "solved"`) and calls `store(id).setExposure(id, exposure)`.
  - **`"annotate"`**: Requires `phase` in `["review", "learn", "complete"]` and `note.seq <= a.lastSeq`. Captures `interpretation` from `a.evaluations.at(-1)?.moments` or `candidateMoments(a.events, a)`, stamps `evaluationRevision`, `id: randomUUID()`, and `createdAt`, and saves.
  - **`"answer"`**: Requires `phase === "learn"` with a non-empty `exercise.prompt` evaluation (`findLastIndex`) and no existing `a.followup`; persists immutable first `Followup` answer (`1..20000` chars).
  - **`"coached-code"`**: Requires `a.followup?.feedback` and updates `a.followup.coachedCode` (`max(200000)` chars).
  - **`"start-revisit"`**: Requires sealed `phase` in `["review", "learn", "complete"]`, validates `nextAssessmentGate`, cancels active runs on `id`, completes the parent (`"complete"` with `sealed: true`), and opens an unrated `Attempt`.

> [!info]- Details: Revisit clock calculation and seed fields
> - `computeRevisitPlan(parent)` (`lib/revisit-clock.ts`) keeps remaining active time when `>= 5m` remains, otherwise grants a `10m` bonus clock capped to budget with a `5m` floor, seeding the revisit with `revisitOf`, `rated: false`, `prescribed: false`, `exposure: "revisit"`, and code from `parent.source`.
> - `startFrom: "starter"` is a redo. It opens the first attempt's `initialSource` with that attempt's full target (`computeRedoPlan`, `clockSource: "full"`) and omits `direction` and `priorComplexity`, which could give away the approach. `resolveAttemptChainRootId` finds the first attempt, including in older chains without `rootAttemptId`. If that attempt is gone, the route refuses before it closes the parent.

### Secondary Assessment Menu (`components/assessment-menu.tsx`)
- **`AssessmentMenu`** (`"use client"`): Mantine `Menu` (`width={320}`, `position="bottom-end"`, `offset={8}`) triggered by an `ActionIcon` (`className="submit-options"`, `ChevronDown`).
- Exposes two actions during an assessment:
  - **Finish & review** (`onFinish`, disabled via `disabled`): Ends the attempt early and transitions into review.
  - **Record outside help** (`onAssistance`, disabled via `assistanceDisabled`): Opens the assistance logging flow so external help is recorded in the evidence stream.

## Key Exports
- `app/api/attempts/[id]/route.ts`: `runtime`, `GET`, `POST`
- `components/assessment-menu.tsx`: default export `AssessmentMenu`

