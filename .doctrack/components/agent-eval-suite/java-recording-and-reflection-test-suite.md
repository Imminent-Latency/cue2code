---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - tests/java-lsp-wasm.test.ts
  - tests/leetcode-support.test.ts
  - tests/practice-library.test.ts
  - tests/problem-content-policy.test.ts
  - tests/question-review-harness.test.ts
  - tests/recording.test.ts
  - tests/recovery.test.ts
  - tests/reflection-api.test.ts
  - tests/reflection-coach-sdk.test.ts
  - tests/reflection-development.test.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
  - "[[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]]"
aliases:
  - "Java, Recording, and Reflection Test Suite"
summary: "Regression tests covering the TeaVM WasmGC Java LSP, LeetCode support wrapping, practice library migrations, zero-verbatim content stripping, UTF-16 recording replay, crash recovery, and reflection API and Monty SDK turns."
---

# Java, Recording, and Reflection Test Suite

> [!abstract] At a glance
> These ten suites validate the Java browser toolchain, third-party problem content redaction, UTF-16 edit replay, offline recovery, and the three stages of forensic reflection. Together they guarantee deterministic event reconstruction and strict evidence anchoring across reflection and Question Review.

## Responsibility
Provides test coverage across `tests/java-lsp-wasm.test.ts` through `tests/reflection-development.test.ts`, enforcing CheerpJ removal, LeetCode type wrapping, zero-verbatim storage policies, monotonic clock/pause recovery, Question Review indexing, and Monty SDK sandbox isolation.

## Test Coverage Matrix

| Test File | Target Modules | Key Verified Invariants |
|---|---|---|
| `tests/java-lsp-wasm.test.ts` | `@cue2code/java-lsp-wasm` | Zero CheerpJ CDN references, OpenJDK 25 `javac` diagnostics, completions, auto-imports, and hover. |
| `tests/leetcode-support.test.ts` | `lib/leetcode-support`, `lib/store`, `lib/demo` | Java and C++ `ListNode`/`TreeNode`/`Node` extraction, LSP buffer wrapping, and unresolved type flags. |
| `tests/practice-library.test.ts` | `app/api/library/route`, `lib/practice-storage.mjs` | WAL legacy migration into isolated libraries, attempt ordering, and demonstration filtering. |
| `tests/problem-content-policy.test.ts` | `lib/problem-content`, `lib/client-problem-cache`, stores | Zero-verbatim LeetCode/AoC stripping across stores while keeping hashes, revisit starters, and metadata. |
| `tests/question-review-harness.test.ts` | `lib/harnesses/question-review`, `lib/question-review-runner` | Sub-50ms `buildRecordingIndex`, parallel read-only tools, receipt aliasing, and `javaHelp` citation survival. |
| `tests/recording.test.ts` | `lib/recording`, `lib/types` | Atomic UTF-16 multi-cursor edits (emoji/CRLF), undo/paste replay, and 60-minute checkpoint seeking. |
| `tests/recovery.test.ts` | `lib/browser`, `lib/assessment-completion`, `lib/store` | Monotonic timestamps, stale save vs. auto-pause ordering, offline expiration recovery, and final submission flush. |
| `tests/reflection-api.test.ts` | `app/api/agent/route`, `app/api/attempts/[id]/route`, `lib/question-review` | Private pre-intake prep, intake gating before chat, `defer-reflection`, and `coachingDeferred` clearing. |
| `tests/reflection-coach-sdk.test.ts` | `lib/reflection-coach-sdk`, `lib/reflection-notebook` | Monty fence/value conversion, `ReflectionDraftBuilder` locks, prose checks, and rollback on errors. |
| `tests/reflection-development.test.ts` | `components/reflection-development`, `lib/implementation-evidence`, `lib/learner-memory` | Learner vs. assistant evidence distinction, timestamped deletion links, and optional optimization preservation. |

## Relationships
- **Exercises**: [[features/editor-and-languages|Editor and Languages]], [[features/assessment-and-recording|Assessment and Recording]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]]
