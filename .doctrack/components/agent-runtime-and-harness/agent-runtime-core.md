---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/agent-runtime.ts
  - lib/agents.ts
  - lib/agent-formatting.ts
  - lib/agent-evidence.ts
  - lib/research-types.ts
  - components/research-sources.tsx
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]]"
  - "[[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]]"
  - "[[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]"
  - "[[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]]"
  - "[[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
related:
  - "[[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]]"
  - "[[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]"
  - "[[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]"
aliases:
  - "Agent Runtime Core"
summary: "Provides the singleton AgentRuntime multi-provider orchestrator (Codex app-server, ACP, and OpenAI-compatible HTTP runtimes), the legacy-compatible lib/agents.ts facade over extracted harnesses,..."
---

# Agent Runtime Core

## Responsibility
Provides the singleton `AgentRuntime` multi-provider orchestrator (Codex `app-server`, ACP, and OpenAI-compatible HTTP runtimes), the legacy-compatible `lib/agents.ts` facade over extracted harnesses, the `AgentEvidence` receipt/snapshot ledger, shared Markdown formatting policy, and `ResearchBundle` citation types and UI renderer.

## Architecture & Provider Routing

```mermaid
flowchart TD
    FACADE[lib-agents] --> RT[agent-runtime-core]
    RT --> SET[agent-settings-and-routing]
    RT --> ACP[acp-provider-pool]
    RT --> OAI[openai-compat-runtime]
    RT --> AUD[evidence-auditor-harness]
    RT --> ABT[agent-symbols-and-abort]
    RT --> UI[research-sources]
    class RT,ACP,OAI,AUD,ABT,SET internal-link;
```

## Internal Logic

### `AgentRuntime` & Singleton Lifecycle (`lib/agent-runtime.ts`)
- **HMR-Safe Singleton (`agent()`)**: Stores `AgentRuntime` on `globalThis.duoAgent` and refreshes `Object.setPrototypeOf(runtime, AgentRuntime.prototype)` on Next.js HMR reloads so active child processes and running turns survive code reloads. `close()` clears caches, rejects pending RPCs, kills the Codex child process, closes `AcpRuntimePool`, clears `OpenAiCompatRuntime` caches, and calls `closeNotebookPools()`.
- **Codex Transport (`codexModelProvider`, `codexAppServerArgs`, `connect`)**: Spawns `process.env.C2C_CODEX_BIN ?? "codex"` in `.local/agent-workspace` with `app-server --listen stdio://`, disabling built-in shell/apps/multi-agent/skill-search/image tools and unrestricted web search. Unless `C2C_CODEX_TRANSPORT === "websocket"`, `codexModelProvider()` selects `"openai_http"` (`https://chatgpt.com/backend-api/codex`, `wire_api="responses"`, `supports_websockets=false`) to avoid WebSocket hangs. Sends `initialize` (`experimentalApi: true`) + `initialized` notification over newline-delimited JSON-RPC.
- **Status & Model Catalog (`status`, `models`, `login`)**: Aggregates Codex (`account/read`, `model/list`, cached 30s/60s), `AcpRuntimePool` (`claude-acp` when `includeAcpModels` is true), and `OpenAiCompatRuntime`. `login()` clears Codex caches and starts `account/login/start` (`type: "chatgpt"`).
- **Turn Execution & Tool Dispatch (`run`, `runInternal`)**:
  - Wraps execution in `traced()` (`agent-traces`), recording `request`, `thread.configuration`, `turn.input`, `turn.started`, `message.delta`, `message.completed`, `tool.started`/`tool.completed`/`tool.abandoned`, `usage.updated`, `reasoning.summary.*` (never raw reasoning or `rawResponse`), `turn.completed`, `model.fallback`, `turn.idle_stall`, `turn.timeout`, `turn.interrupted`, and `result`.
  - Routes `configuredChoice.model` via `isAcpModelId()` → `AcpRuntimePool.openSession()`, `isOpenAiCompatModelId()` → `OpenAiCompatRuntime.openSession()`, or Codex `thread/start` (`approvalPolicy: "never"`, `sandbox: "read-only"`, `ephemeral: true`) + `turn/start`.
  - **Scoped Tool Handling**: Dispatches `item/tool/call` (Codex) or `handleAcpTool` (ACP/OpenAI-compat) across `options.tools` (`effectiveTools`, including `createAuditorTools` when `options.audit`), `options.extraTools`, `LearnerContext` (`learnerTools` via `learnerOptions()`), `JavaResearch` / `CppResearch` (`researchTools` / `cppResearchTools`; `search_java_reference`/`search_cpp_reference` omitted for OpenAI-compat models), `read_java_reference`/`read_cpp_reference` (capped at 4 calls per turn), and `read_evidence` (`AgentEvidence.read(seq)`). Restores AsyncLocalStorage `traceScope` on incoming `item/tool/call` notifications.
  - **Output Schema & Instructions**: When `researchActive` is true, appends `technicalClaims` (`technicalClaimsSchema`) as a required property on `outputSchema` and injects `activeResearchPolicy`, optional `learnerContextPolicy`, and `agentFormattingPolicy`.
  - **Deadline, Idle-Stall & Rate-Limit Fallback (Codex path)**: Defaults `turnTimeoutMs = 180000`, `idleStallMs = 45000`, `midStreamIdleStallMs = 40000`, `activeStreamGraceMs = 30000`, `finalAuditAllowanceMs = 30000`, `rateLimitCooldownMs = 180000`. Builds an `attemptPlan` of `[choice, choice, solFallback]` (skipping straight to `resolveSolFallbackChoice` if the model is in `rateLimitCooldownMs` or remaining headroom `<= fallbackMinHeadroom`). On `IdleStallError` or `RateLimitFallbackError` (`429` or capacity errors via `isCodexRateLimitNotification`), disposes the stalled thread, preserves `verifiedSources` and `totalResearchCallsUsed`, and retries or falls back to `baselineAgentModel()` / `gpt-6.2-sol` / `gpt-6.1-sol`. Active streaming (`lastDeltaAt <= 5000ms`) grants one `activeStreamGraceMs` deadline extension.
  - **Audit & Repair Integration**: Strips `askedQuestionIds`, `surfacedQuestionIds`, and `coachingSelectionNote` via `stripInternalAuditFields()`, then runs `runEvidenceAuditRepairLoop()`. Supports `resumeFrom` checkpoints and `onAuditFailed` persistence callbacks.
  - **Stage-C SDK Pilot Runner (`runReflectionCoachSdkTurn`)**: Eval-only entry point invoking `runReflectionCoachSdk()` over `OpenAiCompatRuntime` with `resolveAuditorChoice()` and `searchTechnical()` bound.
- **Technical Web Search (`searchTechnical`)**: Runs a domain-restricted `searchDomains(tier)` / `cppSearchDomains(tier)` Codex web-search turn with `researchSearchSchema`, requires `result.searched === true`, filters URLs via `allowedSearchResult` / `allowedCppSearchResult`, and caches up to 200 queries for 30 minutes.

### Legacy-Compatible Facade (`lib/agents.ts`)
Re-exports `agent`, `AgentRuntime`, `codexAppServerArgs`, `codexModelProvider`, `stripInternalAuditFields`, and harness functions (`coach`, `reflect`, `prepareQuestionReview`, `makeReviewStageRunner`, `analyzeAttemptSolvingChunk`, `runBackgroundSolvingCheck`, `scheduleBackgroundSolvingCheck`, `buildReflectionConversationGuide`, `canReuseFollowUpQuestionReview`, `isMetaReflectionMessage`, `sanitizeQuestionTrackingIds`). Exposes `evaluate()` (wrapping `synthesizeDebrief` with `skipEvidenceAudit: true`, `disableResearch: true`, `maxToolRounds: 2`) and `answerJavaReference()` (wrapping `answerReferenceHelp` with `RuntimeToolContext`).

### Evidence Ledger & Audit Schema (`lib/agent-evidence.ts`)
- **`AgentEvidence`**: Per-run receipt and snapshot ledger (default `maxSnapshots = 256`).
  - `capture(tool, input, result)` hashes the payload (`sha256`, 20 hex chars) into a receipt ID.
  - `read(seq)` caches `{ attemptId, recordedThrough, event (with elapsedMs & duringPause), pause, before, after, annotations, assistance? }` via `replay()`, `pauseAt()`, `pauseMetadata()`, `solvingTime()`, and `referenceEvidence()`, returning `{ receiptId, ...result }`.
  - `hydrateSequences(seqs)` pre-hydrates explicit sequences; `supplyMissing(issues)` auto-hydrates sequences requested by `missing-evidence` / `recording` audit issues; `bundle()` exports all captured receipts.
- **Audit Schemas & Helpers**: `auditIssueSchema` (`kind`, `domain`, `message`, `sequences`), `evidenceAuditSchema` (`ok === (issues.length === 0)`, max 4 issues), `normalizeEvidenceAuditOutput()` (parses JSON string wrappers, deduplicates/coerces integer sequences, infers `ok`), `evidenceAuditPolicy`, and `evidenceAuditError()`.

### Formatting, Research Types & UI (`lib/agent-formatting.ts`, `lib/research-types.ts`, `components/research-sources.tsx`)
- **`agentFormattingPolicy`**: Enforces CommonMark/GFM output (`java` fenced code, `text` fenced diagrams, `O(n²)` notation) and forbids Mermaid/LaTeX/HTML/SVG in learner-facing prose.
- **`lib/research-types.ts`**: Defines `ResearchSource`, `TechnicalClaim`, `JavaSymbolEvidence` / `SymbolEvidence`, `ResearchRuntime`, and `ResearchBundle`.
- **`ResearchSources` (`components/research-sources.tsx`)**: Client component rendering claims, excerpts, and "Other references consulted", filtering links through `citationUrl()` (HTTPS-only, allowlisted Java/C++/StackOverflow/GitHub openjdk/llvm/gcc hosts) plus an `"Inspect agent run"` link via `traceRouteHref(research.traceId)`.

## Relationships
- **Part of**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]]
- **Depends on**: [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]], [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]], [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]], [[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-traces`), [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] (`learner-context`, `learner-memory`)
- **Used by**: [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Concepts & Decisions**: [[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]], [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]
