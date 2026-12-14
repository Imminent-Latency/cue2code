---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - lib/coaching-eval.ts
  - lib/coaching-rollout.ts
  - lib/agy-judge.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-eval-suite/cli-eval-runners|CLI Eval Runners]]"
depends_on:
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
related:
  - "[[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]"
  - "[[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]]"
aliases:
  - "Coaching Rollout and Judge"
summary: "Discovers historical deliberate-practice attempts for prefix-safe single-turn coaching evaluation, orchestrates multi-turn simulated learner rollouts with distilled personas, and invokes isolated agy CLI subprocesses for schema-validated LLM judging and persona simulation."
---

# Coaching Rollout and Judge

> [!abstract] At a glance
> `lib/coaching-eval.ts` slices historical practice attempts at prior message boundaries to prevent future-turn leaks during single-turn evaluation. `lib/coaching-rollout.ts` and `lib/agy-judge.ts` drive simulated multi-turn learner conversations using distilled personas and schema-validated `agy` CLI judging.

## Responsibility
Discovers historical deliberate-practice attempts for prefix-safe single-turn coaching evaluation, orchestrates multi-turn simulated learner rollouts with distilled personas, and invokes isolated `agy` CLI subprocesses for schema-validated LLM judging and persona simulation.

## Architecture & Evaluation Pipeline

```mermaid
flowchart TD
    DB["practice.sqlite & diagnostics.sqlite"] --> CE[coaching-eval]
    CE --> CR[coaching-rollout]
    CR --> AGY[agy-judge]
    CLI[cli-eval-runners] --> CE
    CLI --> CR
    CLI --> AGY
    COACH[coaching-and-reflection] --> CR
    OAI[openai-compat-runtime] --> AGY
    class CE,CR,AGY,CLI,COACH,OAI internal-link;
```

## Internal Logic

### Single-Turn Case Extraction & Deterministic Scoring (`lib/coaching-eval.ts`)
- **Attempt Discovery (`discoverLocalEvalAttempts`)**: Reads `profiles.json` under `defaultDataDir()` (`C2C_DATA_DIR` or OS app-data dir), opens `practice.sqlite` and `diagnostics.sqlite` read-only, hydrates `workSegments`, `events`, and `checkpoints` onto each non-demonstration attempt containing assistant reflection messages, and attaches historical `HistoricalTraceMetrics` (duration, tokens, tool calls, audit passes).
- **Anti-Leakage Prefix Sanitization (`extractEvalCasesFromAttempt`, `selectCleanPrefixQuestionReview`, `sanitizePrefixQuestionReview`, `clearQuestionReviewHistory`)**:
  - Slices `reflection.messages` and `evaluations` prior to each target assistant turn (`sealed: true`, `phase: "review"`, `pendingDraft: undefined`).
  - `selectCleanPrefixQuestionReview()` accepts a historical `QuestionReview` **only** if its unpruned `throughMessageIds` are strictly a subset of `priorMessages` (preventing future-turn justification/answer leakage), then strips `coachNote`, resets `turnAskedIds`/`turnSurfacedIds`, and filters `askedMessageIds`/`surfacedMessageIds` and learner anchor quotes to prior message IDs.
- **Suite Selection**: `selectCuratedEvalCases()` targets canonical checkpoints (`koko-eating-bananas` turns 2/5/7, `container-with-most-water` t2/t1, `ransom-note` t2/t1, `assign-cookies` t1) with automatic fallback; `selectOpeningEvalCases()` selects Turn 1 cases (`curated`, `koko`, or `all`) with cleared question-review history.
- **Deterministic Checks (`scoreCoachingEvalTurn`)**: Computes `deterministicScore` (0–100) across formatting, audit, closure, and pedagogical rules, plus tabular and Markdown summaries (`summarizeEvalReport`, `formatEvalTerminalTable`, `formatEvalMarkdown`).

> [!info]- Details: coaching turn assertion list
> - Assertions: `auditPass1` (`!auditRevised && auditPasses <= 1`), `conciseLength` (12–180 words), `noTemplateHeader` (forbids `**Question:**`), `statusMatchesExpected`, `checksAgreementRate`, `cleanClosure` (`status === "ready"` with 0 open checks and no direct question), `noPrematureSkip`, `zoomOutDiagnosis` (Koko turn 2 anti-spoonfeeding regex `lower_bound = midpt + 1`), and `topicSignpost` (Koko turn 5 complexity transition).

### Multi-Turn Rollout Harness (`lib/coaching-rollout.ts`)
- **Scenario & Persona Distillation (`buildRolloutScenario`, `selectRolloutScenarios`, `distillOrLoadLearnerPersona`, `buildFallbackLearnerPersona`)**:
  - Builds initial Turn-0 attempt snapshots (`initialMessages` containing at most the opening user intake message) and distills a `LearnerPersona` (`learnerPersonaSchema`: `attemptedApproach`, `understoodBeforeCoaching`, `initialBlindSpots`, `voiceStyle`, `exampleUserMessages`) via `personaDistillPolicy` with atomic `0o600` temp-file caching.
- **Turn-by-Turn Simulation (`runCoachingRollout`)**:
  - Loops up to `maxTurns`, calling `runCoachTurn` on cloned snapshots and committing results via `applyCoachTurnToAttempt()` (updating `reflection.questionReview`, `evaluations`, and `reflection.messages`).
  - Terminates immediately if coach returns `status: "ready"`, otherwise invokes `runSimulator` under `learnerSimulatorPolicy` (enforcing 5–20 word natural replies, anti-sycophancy against unprompted insight leaks, and `action: "wrap-up"` criteria).
  - On `"wrap-up"`, executes one final coach exit turn (`turn + 1`), records `stopReason` (`"ready" | "learner-wrap-up" | "max-turns" | "error"`), and optionally runs `runSessionJudge` (`sessionJudgePolicy`, `sessionJudgeOutputSchema`: 5 subscores + `overallScore`).
- **Outcome Classification**: Assigns `justifiedReady` (ready + 0 open checks + `judge.checkCalibration >= 4`), `prematureReady`, `learnerExitWithOpenChecks`, `turnLimitExpired`, or `deliveryErrors`, accumulating token/tool/audit totals including failed attempts (`summarizeRolloutReport`, `formatRolloutMarkdown`).

### Isolated `agy` CLI Structured Judge & Simulator (`lib/agy-judge.ts`)
- **Spec Parsing (`isAgyJudgeSpec`, `parseAgyJudgeSpec`)**: Recognizes `"agy"` or `"agy/<model>[@low|medium|high|xhigh|max]"`, defaulting to `DEFAULT_AGY_JUDGE_MODEL` / `DEFAULT_AGY_SIMULATOR_MODEL` (`"gemini-4-neon-low"`).
- **Sandboxed Subprocess Execution (`runAgyStructuredPrompt`, `runAgyStructuredJudge`)**:
  - Sanitizes the Zod JSON schema via `sanitizeJsonSchemaForOpenAi()`, creates an isolated `mkdtempSync` working directory (`c2c-agy-judge-`), and spawns `C2C_AGY_BIN ?? "agy"` with `--output-format json --disable-slash-commands --print-timeout`.
  - Supports cooperative cancellation (`AgentInterruptedError`, `SIGTERM` → 2s → `SIGKILL`), hard timeout (`timeoutMs + 10_000`), and a 1-retry schema repair loop if `envelope.structured_output` / `extractStructuredJson(envelope.response)` fails `zodSchema.parse()`. Aggregates token usage (`inputTokens`, `outputTokens`, `thinkingTokens`, `cacheReadTokens`) across retries and redacts secrets on error.

## Relationships
- **Depends on**: [[features/coaching-and-reflection|Coaching and Reflection]] (`reflection`, `reflection-policy`, `question-review`, `question-review-runner`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-abort`, `acp-runtime`, `openai-compat-runtime`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-traces`), [[features/assessment-and-recording|Assessment and Recording]] (`work-segments`), [[features/editor-and-languages|Editor and Languages]] (`languages`)
