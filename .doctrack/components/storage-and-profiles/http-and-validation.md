---
feature: "[[features/storage-and-profiles]]"
type: component
files:
  - lib/http.ts
  - lib/validation.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]]"
  - "[[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
depends_on:
  - "[[components/storage-and-profiles/profile-registry|Profile Registry]]"
aliases:
  - "HTTP and Validation"
summary: "Enforces local-only request origin, content-type, recovery-journal, and multi-tab generation guards (lib/http.ts), plus core Zod schemas for recording events, LeetCode problems, and judge jobs (lib/validation.ts)."
---

# HTTP and Validation

> [!abstract] At a glance
> `localRequest(req)` locks API handlers to loopback `127.0.0.1` / `localhost` traffic, blocks traffic while recovery journals exist, and rejects stale tabs via `X-C2C-Data-Generation`. `lib/validation.ts` supplies shared Zod schemas for recording events, problem payloads, and judge jobs.

## Responsibility
Enforces local-only request origin, content-type, recovery-journal, and multi-tab generation guards (`lib/http.ts`), plus core Zod schemas for recording events, LeetCode problems, and judge jobs (`lib/validation.ts`).

## Request Guard Pipeline (`lib/http.ts`)

```mermaid
flowchart TD
    REQ[Incoming Request] --> HOST{Host is 127.0.0.1 or localhost on C2C_PORT?}
    HOST -- No --> ERR1[Throw local-only error]
    HOST -- Yes --> ORIG{Origin absent or matches http://host?}
    ORIG -- No --> ERR2[Throw cross-origin error]
    ORIG -- Yes --> CT{GET or JSON Content-Type?}
    CT -- No --> ERR3[Throw JSON required error]
    CT -- Yes --> JRN{operationJournal exists?}
    JRN -- Yes --> ERR4[Throw recovery required error]
    JRN -- No --> GEN{Mutating + mismatched X-C2C-Data-Generation?}
    GEN -- Yes --> ERR5[Throw reload required error]
    GEN -- No --> OK[Proceed to Route Handler]
```

## Internal Logic

### Local HTTP Boundary & Response Helpers (`lib/http.ts`)
- **`localRequest(req: Request)`**:
  - Verifies `host` matches `127.0.0.1:${port}` or `localhost:${port}` (`C2C_PORT || "4318"`).
  - Rejects cross-origin `origin` headers (`origin !== http://${host}`).
  - Requires `content-type` starting with `application/json` on all non-`GET` requests.
  - Blocks all API traffic if `operationJournal()` (`.pending-operation.json`) exists on disk, instructing the user to restart so `tools/recover-data.ts` can complete rollback/recovery.
  - On non-`GET` requests that carry `x-c2c-data-generation`, checks equality with `dataGeneration()` to prevent stale tabs from writing after a snapshot restore/reset or profile data mutation.
- **`json(data, status = 200)`**: Emits `Response.json` with `Cache-Control: no-store` and the current `X-C2C-Data-Generation` header.
- **`httpError(message, status = 400)` & `failure(error)`**: Creates status-annotated `Error`s and serializes errors (status `400..599`, defaulting to `400`) via `json({ error }, status)`.

### Shared Domain Zod Schemas (`lib/validation.ts`)
- **`eventSchema`**: Validates `EvidenceEvent` (`seq` positive int, finite `at`, `type` in `edit | focus | pause-activity | pause | resume | run | submit | assistance | finish | recover`, up to 500 `edits` with `text` capped at 200,000 chars, optional `version`, `origin`, `detail`, `jobId`, UUID `assistanceId`, `assistanceStage`).
- **`problemSchema`**: Validates `Problem` metadata (`questionId`, `questionFrontendId`, `title`, `titleSlug` matching `/^[a-z0-9-]+$/`, `difficulty`, `content` <= 200,000 chars, `javaStarter` <= 200,000 chars, optional/nullable `cppStarter`, `exampleInputs.raw` <= 100,000 chars, optional `metadata.params` up to 100 items, `topicTags` up to 50 items, `acRate` 0–100, `locked`, and `supportCode` for `java`/`cpp` <= 20,000 chars).
- **`jobSchema`**: Validates `JudgeJob` (`id` UUID, `kind: "run" | "submit"`, `state`, optional `remoteId`, `source` <= 200,000 chars, `sourceSha256`, `input` <= 100,000 chars, `seq`, `createdAt`, `result`, `summary.verdict`, `url` restricted to `https://leetcode.com/`, `sourceVerification`, and `error`).

## Relationships
- **Depends on**: [[components/storage-and-profiles/profile-registry|Profile Registry]] (`dataGeneration`, `operationJournal`)
- **Used by**: [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]], [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]], and all Next.js App Router API endpoints across [[features/assessment-and-recording|Assessment and Recording]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], and [[features/advent-of-code-workbench|Advent of Code Workbench]]

With local snapshots disabled, JSON responses use the bound practice profile ID as the data generation, or `initial` when the runtime omits the ID. This keeps the response independent of the filesystem registry.
