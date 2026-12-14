---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - tests/acp-runtime.test.ts
  - tests/agent-activity.test.ts
  - tests/agent-interrupt.test.ts
  - tests/agent-settings.test.ts
  - tests/agent-workflow-graph.test.ts
  - tests/agy-judge.test.ts
  - tests/ai-feedback.test.ts
  - tests/aoc-api.test.ts
  - tests/aoc-project.test.ts
  - tests/aoc-runner.test.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
aliases:
  - "Runtime and AoC Test Suite"
summary: "Automated regression tests verifying ACP streaming runtime, agent activity privacy and cancellation, AI settings isolation, workflow graph traces, Agy judge calls, human feedback endpoints, and Advent of Code APIs and runners."
---

# Runtime and AoC Test Suite

> [!abstract] At a glance
> These ten test files exercise Cue2Code's agent runtime protocols, cooperative abort handling, trace/feedback storage, and Advent of Code project and runner APIs. Together they lock down protocol framing, privacy filtering, and localhost origin boundaries across server routes and workers.

## Responsibility
Provides unit and HTTP route integration test coverage across `tests/acp-runtime.test.ts` through `tests/aoc-runner.test.ts`, validating ACP runtimes, interrupt propagation, settings normalization, workflow trace aggregation, `agy` judge isolation, `/api/feedback`, and `/api/aoc/*` endpoints.

## Test Coverage Matrix

| Test File | Target Modules | Key Verified Invariants |
|---|---|---|
| `tests/acp-runtime.test.ts` | `lib/acp-runtime`, `lib/agent-settings`, `lib/agents` | Fragmented UTF-8 JSONL decoding, partial tool merge/cancellation, `extractStructuredJson`, and MCP permission allowlists. |
| `tests/agent-activity.test.ts` | `app/api/agent/activity/route`, `lib/agent-activity`, `lib/agent-traces` | Tool pairing, public reasoning summary filtering, pre-delivery Java detail redaction, and `run_notebook` previews. |
| `tests/agent-interrupt.test.ts` | `app/api/agent/route`, `app/api/java-help/route`, `lib/agent-abort` | Codex `turn/interrupt`, ACP `session/cancel` via `AbortSignal`, user-stop retry suppression, and draft preservation. |
| `tests/agent-settings.test.ts` | `app/api/agent/settings/route`, `lib/agent-settings-store` | `Low` vs. per-feature custom isolation, reload persistence, fixed per-turn settings, and cross-origin rejection. |
| `tests/agent-workflow-graph.test.ts` | `app/api/diagnostics/route`, `components/workflow-trace-visuals`, `lib/agent-workflow-graph` | `buildWorkflowGraph` layout, `buildWorkflowWaterfall` bars/milestones, and `TraceStore` root workflow filtering. |
| `tests/agy-judge.test.ts` | `lib/agy-judge`, `lib/coaching-eval`, `lib/agent-abort` | `parseAgyJudgeSpec` effort parsing, isolated cwd `agy` invocation, and single repair-prompt retry on invalid JSON. |
| `tests/ai-feedback.test.ts` | `app/api/feedback/route`, `lib/ai-feedback`, `lib/agent-traces` | `AiFeedbackStore` sentiment/rationale upserts with trace capture and `/api/feedback` filtered JSONL export. |
| `tests/aoc-api.test.ts` | `app/api/aoc/*`, `lib/aoc-project`, `lib/aoc-store` | `localRequest` guards, per-day project directory CRUD, unsaved pause flushes, and thread-scoped help clear. |
| `tests/aoc-project.test.ts` | `lib/aoc-project`, `lib/aoc-runner`, `lib/cpp-lsp` | Path normalization, `parseShellArgs`, `buildFileTree`, `inferJavaMainClass`, and `selectCppCompileSources`. |
| `tests/aoc-runner.test.ts` | `lib/aoc-runner` | Local Java 25 and C++23 part1/part2 compilation, `main(String[])` fallback, stdout capture, and path stripping. |

## Relationships
- **Exercises**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
