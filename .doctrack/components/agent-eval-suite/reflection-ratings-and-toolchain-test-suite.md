---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - tests/reflection-normalize.test.ts
  - tests/reflection-notebook.test.ts
  - tests/reflection-ux.test.ts
  - tests/revisit-clock.test.ts
  - tests/runnable-lines.test.ts
  - tests/rustc-wasm.test.ts
  - tests/sidebar-session.test.ts
  - tests/skill-ratings-integration.test.ts
  - tests/snapshots.test.ts
  - tests/spelling.test.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
aliases:
  - "Reflection, Ratings, and Toolchain Test Suite"
summary: "Regression suites verifying reflection normalization and sandbox notebooks, revisit clocks, runnable gutter targets, rustc-wasm bundle/diagnostics parsing, sidebar session derivation, skill-rating integration, snapshots, and comment spellchecking."
---

# Reflection, Ratings, and Toolchain Test Suite

> [!abstract] At a glance
> These ten suites cover reflection output normalization, sandboxed notebook execution, skill-rating SQLite workflows, snapshot restore boundaries, and Rust/Java editor tooling. Together they ensure schema hardening, rating gate isolation, and language diagnostics remain deterministic across releases.

## Responsibility
Provides unit and integration coverage across `tests/reflection-normalize.test.ts` through `tests/spelling.test.ts`, verifying LLM JSON normalization, notebook rollback, close-learning flows, revisit clocks, runnable detection, `rustc-wasm` conformance, sidebar state, ratings integration, snapshots, and spellchecking.

## Test Coverage Matrix

| Test File | Target Modules | Key Verified Invariants |
|---|---|---|
| `tests/reflection-normalize.test.ts` | `lib/reflection`, `lib/agent-evidence`, `lib/java-reference` | LLM JSON repair without relaxing fabricated-quote checks or Stage-B UUID recovery. |
| `tests/reflection-notebook.test.ts` | `lib/reflection-notebook`, `lib/agent-evidence`, `lib/agent-abort` | `unifiedDiff`, notebook fork/restore, receipt capture, and timeout rollback isolation. |
| `tests/reflection-ux.test.ts` | `lib/coaching`, `lib/question-review-policy`, `lib/reflection-policy` | `openReflectionChecks`, manual vs. sufficient `closeLearning` closure, and partial-evidence labels. |
| `tests/revisit-clock.test.ts` | `lib/revisit-clock`, `app/api/attempts/[id]/route`, `lib/store` | `computeRevisitPlan` 5m/10m bonus rules and `start-revisit` unrated seed creation. |
| `tests/runnable-lines.test.ts` | `lib/runnable-lines` | IntelliJ-style class/method gutters, Java 25 compact/instance `main`, and annotation alignment. |
| `tests/rustc-wasm.test.ts` | `@cue2code/rustc-wasm`, `toolchains/rustc-wasm/tests/conformance.mjs` | `parseArtifactsLock`, `parseRiwb1Bundle` sysroot parsing, USTAR tar extraction, and rustc diagnostics. |
| `tests/sidebar-session.test.ts` | `lib/sidebar-session`, `lib/reflection-service`, `lib/store` | Active/paused ongoing attempt selection and immediate card hiding on `complete` or deferral. |
| `tests/skill-ratings-integration.test.ts` | `app/api/ratings/route`, `lib/rating-worker`, `lib/prescription` | SQLite schema v4, fail-closed `rated` flag, `+-5m` launch cap/409 conflicts, and rating grading. |
| `tests/snapshots.test.ts` | `lib/snapshots`, `app/api/data/route`, `lib/data-environment` | Full vs. selective snapshot reset/restore, conflict previews, and duplicate prevention. |
| `tests/spelling.test.ts` | `lib/spelling` | Exact comment prose offsets excluding strings, URLs, Javadoc refs, and Rust lifetimes. |

## Relationships
- **Exercises**: [[features/coaching-and-reflection|Coaching and Reflection]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/editor-and-languages|Editor and Languages]], [[features/storage-and-profiles|Storage and Profiles]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
