---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - tools/coaching-model-eval.ts
  - tools/coaching-eval.ts
  - tools/evals/auditor-eval.ts
  - tools/evals/debrief-eval.ts
  - tools/evals/mine-auditor-fixtures.ts
  - tools/evals/question-review-eval.ts
  - tools/evals/rating-eval.ts
  - tools/evals/reference-help-eval.ts
  - tools/acp-smoke.ts
  - tools/acp-workflow-eval.ts
  - tools/agent-smoke.ts
  - tools/java-help-eval.ts
  - tools/memory-eval.ts
  - tools/notebook-benchmark-eval.ts
  - tools/question-review-eval.ts
  - tools/ransom-note-acceptance.ts
  - tools/reflection-calibration-eval.ts
  - tools/reflection-development-eval.ts
  - tools/reflection-eval.ts
  - tools/reflection-fixture.ts
  - tools/reflection-intake-eval.ts
  - tools/replay-focus-eval.ts
  - tools/research-live-eval.ts
  - tools/research-regression-eval.ts
  - tools/solving-chunks-eval.ts
  - tools/stock-retrospective-eval.ts
  - tools/trace-smoke.ts
  - tools/prepare-pages-history.ts
  - tools/validate-pages-history.ts
last_updated: 2026-12-08
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/agent-eval-suite/coaching-rollout-and-judge|Coaching Rollout and Judge]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
related:
  - "[[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]]"
  - "[[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]]"
  - "[[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]]"
  - "[[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]"
aliases:
  - "CLI Eval Runners"
summary: "Provides Cue2Code's isolated CLI evaluation orchestrator (tools/coaching-model-eval.ts), 5 modular Phase 1–5 benchmark runners under tools/evals/, runtime/ACP/trace smoke probes, targeted live..."
---

# CLI Eval Runners

## Responsibility
Provides Cue2Code's isolated CLI evaluation orchestrator (`tools/coaching-model-eval.ts`), 5 modular Phase 1–5 benchmark runners under `tools/evals/`, runtime/ACP/trace smoke probes, targeted live regression harnesses, and offline Pages-history snapshot import/validation scripts.

## Runner Topology & Isolation

```mermaid
flowchart TD
    CLI["tools/coaching-model-eval.ts"] --> MODES{--mode=}
    MODES -->|opening / checkpoint / rollout| CORE[coaching-rollout-and-judge]
    MODES -->|auditor| AUD[tools/evals/auditor-eval.ts]
    MODES -->|question-review| QR[tools/evals/question-review-eval.ts]
    MODES -->|reference-help| REF[tools/evals/reference-help-eval.ts]
    MODES -->|debrief| DEB[tools/evals/debrief-eval.ts]
    MODES -->|rating| RAT[tools/evals/rating-eval.ts]
    MINE[tools/evals/mine-auditor-fixtures.ts] --> AUD
    CLI -->|writes report.json & traces.sqlite| DISK[eval-suite-store-and-hints]
    REG["Live Regression & Smoke Scripts (tools/*.ts)"] --> RUNTIME[agent-runtime-core]
    PAGES["tools/prepare-pages-history.ts & validate-pages-history.ts"] --> SNAP[storage-and-profiles]
    class CORE,DISK,RUNTIME,SNAP internal-link;
```

## Internal Logic

### Unified Benchmark CLI (`tools/coaching-model-eval.ts`)
- **DB, Trace & Settings Isolation**: Sets `process.env.C2C_DATABASE = ":memory:"`, `process.env.C2C_TRACE_DATABASE = path.join(runDir, "traces.sqlite")`, and `process.env.C2C_SETTINGS_FILE = path.join(runDir ?? tmpdir(), ".eval-isolated-settings.json")` **before** dynamically importing `lib/agents` and `lib/agent-traces`, guaranteeing zero writes to live learner profiles and preventing `.local/agent-settings.json` from overriding `--auditor=self`. Sets `agent().includeAcpModels = true`.
- **CLI & Env Configuration**: Parses `--mode=` (`opening | checkpoint | rollout | auditor | question-review | reference-help | debrief | rating`), `--models=` via `parseEvalCandidateSpec()` (supporting `@low|medium|high|minimal|xhigh|max|ultra` and rejecting bare `agy/` or `claude/` candidate prefixes in favor of `agy-acp/` & `claude-acp/`), `--harness=` (`classic | sdk`), `--suite=` (`curated | koko | all`), `--lang=`, `--review-mode=` (`reuse | full`), `--notebook=` (`on | off` override; otherwise defaults to production behavior: `on` for reflection turns and `off` for `--mode=question-review`), `--auditor=` (`self | off | <model>` with deterministic `self` forwarding `{ model, effort }` to `reflect()`), `--simulator=` (default `agy/gemini-4-neon-low`), `--judge=` (default `agy/gemini-4-neon-low`, or `--no-judge`), `--concurrency=` (1–6), `--repeats=` (1–10), `--manifest=` / `--export-manifest=`, `--cases=` / `--export-cases=`, `--list`, `--list-models`, and `--dry-run`. Mirrors defaults from `C2C_EVAL_*` env vars. Note that `lib/agy-judge.ts` (`runAgyStructuredPrompt`) also sandboxes `agy -p` inside each temporary cwd via `ensureAgySandboxAgent()` + `--agent cue2code-sandbox --sandbox`.
- **Execution Paths**:
  - Delegates `auditor`, `question-review`, `reference-help`, `debrief`, and `rating` to `tools/evals/*`.
  - Runs `opening` / `checkpoint` single-turn replays via `reflect()` (Classic) or `agent().runReflectionCoachSdkTurn()` (Stage-C Python SDK) with `scoreCoachingEvalTurn()` + optional `runAgyStructuredJudge()` or `agent().run("evaluator", ...)`.
  - Runs `rollout` via `runCoachingRollout()` with cached/distilled `LearnerPersona` cards (`.local/evals/personas/`) and `sessionJudgePolicy`.
  - Extracts token/tool/audit metrics from `traces.sqlite` across all 8 eval modes via canonical `extractTraceUsageTokens()` + `hasKnownUsage()` (handling Anthropic `cachedReadTokens`/`cachedWriteTokens`, Gemini/Agy `thoughtTokens` without double-counting inclusive caches, and excluding wrapper container rows) and emits `report.json`, `report.md`, and terminal scorecards.

### Phase 1–5 Harness Benchmarks (`tools/evals/*`)
- **`tools/evals/mine-auditor-fixtures.ts` & `tools/evals/auditor-eval.ts`**: Mines 60 golden forensic fixtures (`true-negative-clean`, `true-negative-fp-trap`, `true-positive-hydrator`, `true-positive-semantic`, `moving-goalpost-pass2`) from historical `traces.sqlite` runs into `.local/evals/fixtures/auditor-golden.json`. `runAuditorEval()` evaluates Stage-A `hydrateAndVerifyCandidate()` + Stage-B `compactAuditPayload()` / `postProcessStatefulAudit()` across recall (`>=95%`), FPR (`<=5%`), moving-goalpost (`<=2%`), clean tool rounds (`<=0.5`), and p50/p95 latency gates.
- **`tools/evals/question-review-eval.ts`**: Clears precomputed `questionReview` banks (`stripAttemptForColdQuestionReview()`) on local attempts and measures 3-stage cold-start completion (`>=95%`), `lateReceiptCrash` (`=0`), auto-sanitization notes, 8/8 topic coverage, and `computeMilestoneRecall()` against `buildRecordingIndex()`.
- **`tools/evals/reference-help-eval.ts`**: Evaluates `REFERENCE_HELP_FIXTURES` across Java and C++23 (`clean-api`, `misleading-api`, `adversarial-spoiler`) for URL receipt accuracy (`100%`), cross-language isolation (`100%`), `scanAnswerForSpoilers()` rejection (`>=98%`), zero auditor calls, and `<5s` p95 latency.
- **`tools/evals/debrief-eval.ts`**: Evaluates `DEBRIEF_FIXTURES` (accepted, TLE, wrong-answer, delivered-help, unfinished, correction) for sequence/quote grounding (`100%`), exercise/rubric separation without `hasExerciseRubricLeak()` (`100%`), policy compliance (`>=95%`), zero auditor calls, and `<15s` p95 latency.
- **`tools/evals/rating-eval.ts`**: Evaluates `RATING_FIXTURES` (14 scenarios across manual help, clean optimal, idioms, suboptimal, boundary bugs, late accepts, skipped check-ins, and optimal alternatives) on `runRatingAttribution()` for exact/clamped rubric `1..7` accuracy (`>=85%`), canonical `CONCEPT_CATALOGUE_SLUGS` validity (`100%`), independent complexity verdict accuracy (`>=85%`), zero auditor calls, and `<10s` p95 latency.

### Standalone Smoke, Regression & Migration Scripts (tools/*.ts)
- **Runtime, ACP & Trace Smoke Checks**:
  - `tools/agent-smoke.ts` (`npm run agent:smoke`): Minimal `AgentRuntime.status()` + structured `run()` connection check.
  - `tools/acp-smoke.ts` (`npm run acp:smoke`): Verifies `AcpRuntimePool` (`claude-acp`), custom tool calling, and in-memory `TraceStore` logging.
  - `tools/acp-workflow-eval.ts` (`npm run acp:workflow`): End-to-end live check of role-paired Low-effort ACP teams (`claude-low` and `gemini-low`, filterable via `--team=...`, with `C2C_SETTINGS_FILE` isolated) testing `coach`, `reflect`, and `answerJavaReference`, requiring `C2C_DATABASE=:memory:`.
  - `tools/trace-smoke.ts`: Verifies `traced()` + `traces()` event/family capture using a synthetic `read_diagnostic_fixture` tool.
- **Coaching, Reflection & Research Live Regressions**:
  - `tools/reflection-fixture.ts`: Shared synthetic `"Contains Duplicate"` attempt factory (`starter`, `sorting`, `hashing`, `reflectionFixture()`).
  - `tools/coaching-eval.ts`: Opt-in live check of `coach()` + `validateUnderstanding()` (sound reasoning vs. misconception vs. bare agreement vs. coached application).
  - `tools/reflection-eval.ts`, `tools/reflection-calibration-eval.ts`, `tools/reflection-development-eval.ts`, `tools/reflection-intake-eval.ts`, `tools/replay-focus-eval.ts`: Targeted multi-turn, `--effort`/`--model` calibration, `stock-development.json` development tracking, `"preparation"` intake analysis, and `coachReplayState` range/pause focus checks.
  - `tools/question-review-eval.ts`, `tools/memory-eval.ts`, `tools/java-help-eval.ts`, `tools/research-live-eval.ts`, `tools/research-regression-eval.ts`: Targeted checks for `QuestionReview` updates, `LearnerContext` memory preference extraction, `answerJavaReference()` spoiler redirects, and `searchTechnical()` official docs / overload / aliasing precision.
  - `tools/notebook-benchmark-eval.ts`, `tools/solving-chunks-eval.ts`, `tools/stock-retrospective-eval.ts`, `tools/ransom-note-acceptance.ts`: Heavyweight isolated benchmarks against captured recordings (Stock 1,185-event session and Ransom Note `160326da`), enforcing `C2C_DATABASE=:memory:` and isolated `C2C_TRACE_DATABASE` paths.
- **Offline Pages History Import Tools**:
  - `tools/prepare-pages-history.ts` and `tools/validate-pages-history.ts`: Offline converters and integrity validators transforming "imports/pages-history-2026-11-10/sources/page_*.json" into sealed `history.snapshot.json` / `normalized-history.json` (18 sessions, 49 drill items) and verifying round-trip import into `AttemptStore` + `replaceLibrary()`.

## Relationships
- **Part of**: [[features/agent-eval-suite|Agent Eval Suite]]
- **Depends on**: [[components/agent-eval-suite/coaching-rollout-and-judge|Coaching Rollout and Judge]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], [[features/storage-and-profiles|Storage and Profiles]]
- **Produces data for**: [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]]
- **Decisions & References**: [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]], [[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]], [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]
