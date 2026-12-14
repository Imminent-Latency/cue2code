---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - tests/aoc-store.test.ts
  - tests/api.test.ts
  - tests/background-preprocessing.test.ts
  - tests/coach-text.test.ts
  - tests/coaching-eval.test.ts
  - tests/coaching-rollout.test.ts
  - tests/companion.test.ts
  - tests/cpp-lsp.test.ts
  - tests/cpp-research.test.ts
  - tests/db-adapter.test.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
aliases:
  - "Storage, Coaching, and C++ Test Suite"
summary: "Regression tests covering SQLite adapters, AoC/attempt store isolation, background preprocessing, CoachText Markdown sanitization, coaching eval scoring and rollouts, companion IPC security, and C++ LSP/research."
---

# Storage, Coaching, and C++ Test Suite

> [!abstract] At a glance
> These ten test modules verify persistence isolation, background reflection preparation, coaching evaluation/rollout logic, and C++ LSP and reference verification. They also validate WebSocket/companion origin hardening and SQLite WAL adapter scoping.

## Responsibility
Provides test coverage across `tests/aoc-store.test.ts` through `tests/db-adapter.test.ts`, enforcing store boundaries, background chunk debouncing, coaching evaluation scoring, companion framing security, and C++23 clangd/cppreference behavior.

## Test Coverage Matrix

| Test File | Target Modules | Key Verified Invariants |
|---|---|---|
| `tests/aoc-store.test.ts` | `lib/aoc-store`, `lib/problem-content`, `lib/store` | Calendar persistence without clobbering user files, `AttemptStore` isolation, star sanitization, and deduped snapshots. |
| `tests/api.test.ts` | `app/api/attempts/[id]/route`, `app/api/state/route`, `lib/store` | First-response/judge immutability across phases, foreign-origin rejection, skip state transitions, and continuations. |
| `tests/background-preprocessing.test.ts` | `lib/solving-chunks`, `lib/question-review-runner`, `lib/agent-traces` | De-duplicated stage usage accounting, `preIntakeReview` normalization, undo/paste debouncing, and symbol isolation. |
| `tests/coach-text.test.ts` | `components/coach-text` | Safe Markdown/table rendering without executing model HTML, legacy wording separation, and unverified link suppression. |
| `tests/coaching-eval.test.ts` | `lib/coaching-eval`, `lib/reflection`, `lib/types` | Read-only SQLite eval discovery, sliced pre-turn checkpoints, `scoreCoachingEvalTurn` rules, and citation pruning. |
| `tests/coaching-rollout.test.ts` | `lib/coaching-rollout`, `lib/question-review`, `lib/reflection` | Turn-0 snapshot construction, `LearnerPersona` cache `0600` handling, multi-turn convergence, and max-turn caps. |
| `tests/companion.test.ts` | `@cue2code/companion`, `@cue2code/agents`, `tools/cue2code-acp-host.mjs` | Origin allowlists, constant-time token validation, symlink checks, and fragmented WebSocket frame decoding. |
| `tests/cpp-lsp.test.ts` | `app/api/cpp/lsp/route`, `lib/cpp`, `lib/cpp-lsp`, `lib/cpp-snippets` | Commented LeetCode struct extraction, C++23 diagnostics/line offsets/hover, and foreign-origin API rejection. |
| `tests/cpp-research.test.ts` | `lib/cpp-reference`, `lib/cpp-research`, `components/research-sources` | Strict `cppreference`/`eel.is` URL allowlists, primary-first locks, receipt checks, and clickable citations. |
| `tests/db-adapter.test.ts` | `lib/db`, `lib/store`, `lib/agent-traces`, `lib/review-flags` | `NodeSqliteAdapter` WAL mode/`0o600` permissions and `withStorageProvider` concurrent async scope isolation. |

## Relationships
- **Exercises**: [[features/storage-and-profiles|Storage and Profiles]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/editor-and-languages|Editor and Languages]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
