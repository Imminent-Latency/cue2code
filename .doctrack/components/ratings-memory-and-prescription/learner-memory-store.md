---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - lib/learner-memory.ts
  - lib/learner-memory-types.ts
  - lib/learner-context.ts
  - app/api/memory/route.ts
  - components/coach-memory.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
depends_on:
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
related:
  - "[[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]"
aliases:
  - "Learner Memory Store"
summary: "Manages persistent coaching preferences, FTS5-indexed skill evidence extracted from sealed attempts, learner corrections/exclusions, and per-reply memory-use audit receipts, exposed via LearnerContext runtime tools, /api/memory, and CoachMemory."
---

# Learner Memory Store

> [!abstract] At a glance
> `LearnerMemory` extracts FTS5-searchable skill evidence from sealed attempts and persists revisioned coaching preferences with learner corrections and memory-use receipts. `LearnerContext` bounds runtime tool access while `/api/memory` and `CoachMemory` manage approval and inspection.

## Responsibility
Manages persistent coaching preferences, FTS5-indexed skill evidence extracted from sealed attempts, learner corrections/exclusions, and per-reply memory-use audit receipts, exposed via `LearnerContext` runtime tools, `/api/memory`, and `CoachMemory`.

## Architecture & Data Flow

```mermaid
flowchart TD
    ATT[Sealed Attempt] -->|evidenceFromAttempt| MEM[learner-memory-store]
    MEM -->|SQLite + FTS5| DB[storage-and-profiles]
    CTX[LearnerContext] -->|find_skill_evidence / suggest_coaching_preference| COACH[coaching-and-reflection]
    CTX -->|recordUse| MEM
    API["/api/memory"] --> MEM
    UI[CoachMemory] --> API
    PLAN[prescription-planner] -->|uses / evidence| MEM
    class MEM,DB,COACH,PLAN internal-link;
```

## Internal Logic

### Data Model & Taxonomy (`lib/learner-memory-types.ts`, `lib/learner-memory.ts`)
- **Types (`lib/learner-memory-types.ts`)**:
  - `MemoryScope`: `"all" | "reflection" | "coaching" | "planning"`.
  - `CoachingMemory`: versioned preference (`revision`, `status: "active" | "proposed"`, `origin: "user" | "project-preference" | "coach-suggestion"`, verbatim `MemorySource`).
  - `SkillEvidence`: dated observation (`kind: "assessment" | "first-response" | "imported-note"`, `skillId`, `observation`, `outcome`, `support`, `current`, `source` metadata, optional `correction` with `revision`, `text`, `excluded`).
  - `MemoryUse`: receipt logging `role`, `attemptId`, optional `prescription`, supplied `{ id, revision, text? }[]` preferences, and `evidenceIds`.
- **Skill Identity (`skillIdentity()`)**: Normalizes label to lowercase alphanumeric and maps canonical aliases (`"complexity.time"`, `"complexity.space"`, `"java.map.put"`, `"java.comparator.reverse-order"`), falling back to `"topic." + sha256(key).slice(0, 24)`.
- **Evidence Extraction (`evidenceFromAttempt()`)**: Returns `[]` for unsealed, `active`/`paused`, or `demonstration` attempts. Extracts:
  1. Development approaches (`confirmed` / `corrected` intent) and `revisits` (marking `current: revision === developmentRevision && r.status === "open"`).
  2. Evaluation `strengths` and `gaps` (`needs-practice`).
  3. Assistant reflection `checks` (`timeComplexity`, `spaceComplexity`, `approach`) with `validQuotes` verified against `learnerMessages(a)`.
  4. `followup` first-response (`kind: "first-response"`) and coaching `understanding.criteria`.
  5. Appends `":epoch:" + a.evidenceEpoch` to IDs when `evidenceEpoch` is set.

### SQLite Schema & Persistence (`LearnerMemory` in `lib/learner-memory.ts`)
- **Adapter & Tables**: Shares `AttemptStore`'s async `SqlDatabase` (`lib/db/`), creating `coaching_memories`, `coaching_memory_revisions(id, revision)`, `forgotten_memories`, `skill_evidence(id, attempt_id, skill_id, current, at, data)`, `skill_evidence_search` (`fts5` virtual table on `id UNINDEXED, skill, observation`), `evidence_corrections(id, revision, data)`, `memory_uses`, `evidence_suppression`, and `library_meta`.
- **Seeding**: On async `initialize()` (when `!sandbox` and `library_meta` lacks `preferences_seeded`), seeds 3 default `project-preference` items (`pref-conversation`, `pref-formatting`, `pref-moving-on`) unless already present or in `forgotten_memories`.
- **Optimistic Concurrency & Caps**:
  - All mutations wrap async writes in reentrant `db.transaction()` (executing as `SAVEPOINT` when nested inside an outer transaction such as `save_attempt`).
  - Active preferences capped at `20` (`add()`, `edit()`); `proposed` suggestions capped at `20` (`propose()`).
  - `edit()`, `forget()`, and `correctEvidence()` verify matching `revision` (`expect()` / `MAX(revision)`), throwing on conflict.
  - `forget()` deletes from `coaching_memories` and `coaching_memory_revisions` and records ID in `forgotten_memories` so seeded defaults or identical suggestions (`"suggestion-" + sha256(attemptId:messageId:quoteLower)`) stay dismissed.
  - `correctEvidence()` preserves the original `skill_evidence` row immutably, appends a new `evidence_corrections` revision, and rebuilds the FTS5 row with `"\nLearner correction: " + text`.
- **Indexing & FTS5 Search**:
  - `indexAttempt()` marks existing rows for `attempt_id` as `current=0` before inserting/re-activating new records (respecting `evidence_suppression`). `indexImported()` indexes historical rows with `kind: "imported-note"`.
  - `search()` tokenizes `query` (`[\p{L}\p{N}_]+` up to 12 tokens) into `MATCH '"tok"* OR ...'`, filters `current=1` or non-superseded corrected records (`includeSuperseded`), excludes `correction.excluded = 1` unless `includeExcluded`, and caps `limit` in `[1, 200]`.
  - `uses()` returns the latest 30 `memory_uses`, hydrating preference texts from `coaching_memory_revisions` by `{ id, revision }`.

### Runtime Context & Tool Guardrails (`lib/learner-context.ts`)
- **`canUseLearnerContext(role, attempt)`**: Permits only `"reflection coach" | "evaluator" | "coach" | "planner"` on sealed, non-demonstration attempts in `review | learn | complete`.
- **`LearnerContext`**:
  - Maps role to `MemoryScope` (`coach -> coaching`, `planner -> planning`, others `-> reflection`) and loads `memory.profile(scope)`.
  - Pre-populates up to 6 `initialEvidence` records via FTS5 query built from `problem.title`, latest `exercise.skill`, and `topicTags` (excluding `attempt.id`).
  - `input()` exposes `preferences`, `historicalEvidence`, and `currentAssessmentCorrections` (including excluded/superseded corrections on the current attempt).
  - `handle(name, raw)` enforces max 6 tool calls per reply (`find_skill_evidence` limit 12; `suggest_coaching_preference` allowed only for `coach` / `reflection coach`, max 2 suggestions/reply, requiring exact substring match in `learnerMessages(attempt)`).
  - `finish()` writes queued suggestions as `status: "proposed"` (never activating them in-turn) and calls `memory.recordUse()`.
- **`learnerContextPolicy`**: Instructs models that memory is evidence/preferences—not role overrides—that corrections do not convert self-reports into mastery proof, and that pauses/lookups alone are not deficits.

### HTTP API & UI (`app/api/memory/route.ts`, `components/coach-memory.tsx`)
- **`app/api/memory/route.ts`**: Local-only (`localRequest`) `GET` (single memory + revisions when `?id=`, otherwise `{ preferences, evidence, uses, sandbox, availableAttemptIds }` with `?q=` and `?older=`) and `POST` (`add`, `edit`, `forget`, `correct-evidence` via Zod discriminated union).
- **`CoachMemory` (`components/coach-memory.tsx`)**: Renders standalone `PageTabs` (`Preferences`, `Skill evidence`, `What the coach used`) or an embedded `CoachMemorySection` panel, with bounded lists, revision-history approval (`Approve preference`), evidence corrections, and `onOpen` session links.

> [!info]- Details: CoachMemory list bounds and clamping
> - Embedded mode displays inside the Agents hub (`section` panel). Lists paginate with `FIRST_BATCH = 8` (`"Show all N (M more)"`) for preferences and `USES_FIRST_BATCH = 5` for `"Skill evidence"` and `"What the coach used"` receipts, clamping recommendation text to two lines via `.coach-memory-receipt-text` with full text in `title` and tracking `proposed` preferences via modal inspection.

## Relationships
- **Depends on**: [[features/storage-and-profiles|Storage and Profiles]] (`database()` SQLite, `sandboxMode()`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`AgentRole`), [[features/assessment-and-recording|Assessment and Recording]] (`Attempt` schema)

When a storage provider opts out of bundled learner data, initialization removes the original imported notes, their matching skill evidence and search entries, and unchanged project preferences and revisions. The cleanup preserves learner corrections, edited preferences, other imports, and records of past coaching.
