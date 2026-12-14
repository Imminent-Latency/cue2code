---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - tests/supporting-harnesses.test.ts
  - tests/test-cases.test.ts
  - tests/timeline-markers.test.ts
  - tests/ui-polish.test.ts
  - tests/workbench-layout.test.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
aliases:
  - "Harnesses, Timeline, and UI Test Suite"
summary: "Regression tests verifying Phase-5 supporting harnesses, LeetCode test-case grouping and failure reuse, DAW timeline projection and review-flag isolation, UI polish assertions, and workbench dock layout transitions."
---

# Harnesses, Timeline, and UI Test Suite

> [!abstract] At a glance
> These five test suites verify supporting AI harnesses, judge test-case management, interactive DAW timeline projections, visual polish guards, and modular workbench docking state. Together they enforce schema strictness, boundary isolation, and responsive dock transitions across Cue2Code's workspace UI.

## Responsibility
Provides unit and UI regression coverage across `tests/supporting-harnesses.test.ts`, `tests/test-cases.test.ts`, `tests/timeline-markers.test.ts`, `tests/ui-polish.test.ts`, and `tests/workbench-layout.test.ts`.

## Test Coverage Matrix

| Test File | Target Modules | Key Verified Invariants |
|---|---|---|
| `tests/supporting-harnesses.test.ts` | `lib/agents`, `lib/harnesses/focused-coach`, `lib/harnesses/prescription-steerer`, `lib/harnesses/rating-attribution` | `lib/agents.ts` slimming under 400 lines, strict steerer schemas, and deterministic rating attribution clamping. |
| `tests/test-cases.test.ts` | `components/test-workbench`, `lib/test-cases`, `lib/types` | Method-parameter grouping, safe reuse of exposed failing inputs, deduplication, and verdict labels. |
| `tests/timeline-markers.test.ts` | `lib/timeline-markers`, `lib/review-flags`, `tools/reflection-fixture` | Attempt-isolated `ReviewFlags`, window/flag projection mapping, scrub clamping, and loop-span math. |
| `tests/ui-polish.test.ts` | Playwright/DOM visual audit fixtures | Distinguishes filtered UI comparison baselines from missing or mismatched screenshot evidence. |
| `tests/workbench-layout.test.ts` | `lib/workbench-layout` | Preset gating, default dock collapsed states, rail pane toggles, and cross-zone dock moves. |

## Relationships
- **Exercises**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/assessment-and-recording|Assessment and Recording]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]
