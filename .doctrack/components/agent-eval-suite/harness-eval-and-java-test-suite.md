---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - tests/debrief-synthesizer.test.ts
  - tests/demo-judge.test.ts
  - tests/env.test.ts
  - tests/eval-benchmarks.test.ts
  - tests/eval-harness-faithfulness.test.ts
  - tests/eval-suite-store.test.ts
  - tests/evidence-auditor.test.ts
  - tests/harness-dispatcher.test.ts
  - tests/java-completions.test.ts
  - tests/java-imports.test.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Harness, Eval, and Java Test Suite"
summary: "Regression tests for debrief synthesis, browser demo judging, C2C_* environment normalization, eval benchmarks and stores, Stage A/B evidence auditing, tool dispatching, and Java completions and quick-fix imports."
---

# Harness, Eval, and Java Test Suite

> [!abstract] At a glance
> These ten suites cover Cue2Code's unified harness dispatcher, Evidence Auditor repair loop, debrief synthesis, eval gating and usage parsing, environment key migrations, and Java editor LSP completion/import rules. Every harness invariant is verified deterministically against fixtures without live network calls.

## Responsibility
Provides regression coverage across `tests/debrief-synthesizer.test.ts` through `tests/java-imports.test.ts`, enforcing strict Zod schemas, eval security/path guards, Stage-A hydration checks, parallel/serial tool barriers, and Java auto-import transforms.

## Test Coverage Matrix

| Test File | Target Modules | Key Verified Invariants |
|---|---|---|
| `tests/debrief-synthesizer.test.ts` | `lib/harnesses/debrief-synthesizer`, `lib/harnesses/reflection-turn`, `lib/reflection-service` | Phase-4 schema separation, pending debrief fallback, sequence bounds, and verbatim quote validation. |
| `tests/demo-judge.test.ts` | `lib/demo-judge`, `lib/browser-runtimes/runner`, `lib/types` | Bridge-free demo custom example runs and bundled suite submission grading. |
| `tests/env.test.ts` | `lib/env.mjs`, `lib/browser-data`, `lib/snapshot-types` | `C2C_*` env precedence with silent legacy fallback and `duo-*` to `c2c-*` key migration. |
| `tests/eval-benchmarks.test.ts` | `lib/eval-benchmarks`, `lib/eval-model-hints`, `lib/platform` | Opt-in `C2C_ENABLE_EVAL_SUITE` capability gating, zero local-path leaks, and published snapshot fallbacks. |
| `tests/eval-harness-faithfulness.test.ts` | `lib/coaching-eval`, `lib/eval-model-hints`, `lib/agent-traces` | Token extraction across Anthropic/Agy/Codex, `parseEvalCandidateSpec` ACP rules, and `@effort` hint mapping. |
| `tests/eval-suite-store.test.ts` | `lib/eval-suite-store`, `app/api/evals/*`, `lib/platform` | Run discovery, path traversal rejection, McNemar stats, and SDK trace parsing. |
| `tests/evidence-auditor.test.ts` | `lib/harnesses/evidence-auditor`, `lib/agent-evidence`, `lib/reflection-notebook` | Stage-A `EvidenceHydrator` checks, R1/Pass-2 anti-moving-goalpost rules, and `runAuditorTraceMath`. |
| `tests/harness-dispatcher.test.ts` | `lib/harness/dispatcher`, `lib/harness/receipts`, `lib/harness/round-guard` | Parallel read-only execution order, stateful-serial barriers, 40 KB output truncation, and `ReceiptLedger`. |
| `tests/java-completions.test.ts` | `lib/java-completions`, `lib/recording` | Deferred Java auto-imports preserving formatting, package paths, and missing stdlib member lookup. |
| `tests/java-imports.test.ts` | `lib/java-imports` | Qualified import insertion, `compiler.err` quick fixes, `java.lang` filtering, and multi-file URI matching. |

## Relationships
- **Exercises**: [[features/agent-eval-suite|Agent Eval Suite]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/editor-and-languages|Editor and Languages]]
