---
feature: "[[features/promptbook-reference-help]]"
type: component
files:
  - lib/harnesses/reference-help/index.ts
  - lib/harnesses/reference-help/runner.ts
  - lib/harnesses/reference-help/policy.ts
  - lib/harnesses/reference-help/registry.ts
  - lib/harnesses/reference-help/doc-index.ts
  - lib/harnesses/reference-help/spoiler-guard.ts
  - lib/harnesses/reference-help/types.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/promptbook-reference-help/promptbook-threads-and-service|Promptbook Threads and Service]]"
depends_on:
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
related:
  - "[[components/promptbook-reference-help/java-and-cpp-doc-providers|Java and C++ Doc Providers]]"
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
aliases:
  - "Reference Help Harness"
summary: "Implements the language-agnostic reference-help execution pipeline (answerReferenceHelp): provider registry, system policy generation, parallel local/official documentation prefetching with query-focused snippet extraction, deterministic anti-spoiler input/output guards, and verified URL receipt enforcement."
---

# Reference Help Harness

> [!abstract] At a glance
> `answerReferenceHelp` orchestrates spoiler classification, official doc prefetching, LLM execution, output scanning, and URL receipt verification behind a pluggable language provider registry. High-risk solution requests trigger a zero-cost redirect, and unverified or cross-language citations trigger single-retry regeneration.

## Responsibility
Implements the language-agnostic reference-help execution pipeline (`answerReferenceHelp`): provider registry, system policy generation, parallel local/official documentation prefetching with query-focused snippet extraction, deterministic anti-spoiler input/output guards, and verified URL receipt enforcement.

## Architecture & Turn Pipeline

```mermaid
flowchart TD
    IN[ReferenceHelpInput] --> REG[registry]
    REG --> PRE{classifySpoilerRequest}
    PRE -->|high| REDIR[Polite Redirect]
    PRE -->|none or medium| IDX[doc-index prefetchReferenceDocs]
    IDX --> EXEC[ReferenceTurnExecutor + buildReferencePolicy]
    EXEC --> SCAN{scanAnswerForSpoilers}
    SCAN -->|flagged| RETRY1[Regenerate max 1]
    RETRY1 --> SCAN2{Second Scan}
    SCAN2 -->|flagged| REDIR
    SCAN2 -->|clean| RCPT{verifyReferenceReceipts}
    SCAN -->|clean| RCPT
    RCPT -->|missingVerifiedReceipt| RETRY2[Regenerate max 1]
    RETRY2 --> RCPT2{Receipts Valid?}
    RCPT2 -->|no| ERR[Throw Reference Unverified Error]
    RCPT2 -->|yes| OUT[ReferenceHelpResult + ResearchBundle]
    RCPT -->|valid| OUT
    class REG,IDX,REDIR internal-link;
```

## Internal Logic

### Registry & Provider Contract (`lib/harnesses/reference-help/types.ts`, `registry.ts`, `lib/harnesses/reference-help/index.ts`)
- `ReferenceLanguageProvider` defines the plugin interface for any supported language: `id`, `displayName`, `shortName`, `fence`, `toolName`, `toolDescription`, `toolInputSchema`, `defaultVersion`, `runtimeInfo`, optional `policyNotes`, optional `solutionEntryPatterns`, `isAllowedUrl(url)`, `resolveCandidates(question, editor)`, and `readDoc(args)`.
- `referenceResponseSchema` (`zod`) validates model JSON output: `{ answer: string (1..12000), kind: "reference" | "clarification" | "redirect", topics: string[] (max 5), citedUrls: string[] (max 6), chatTitle: string (max 60) | null }`.
- `registry.ts` maintains an in-memory `Map<string, ReferenceLanguageProvider>` keyed by lowercased `id` (`registerReferenceProvider`, `unregisterReferenceProvider`, `hasReferenceProvider`, `getReferenceProvider`, `listReferenceProviders`), auto-registering `javaReferenceProvider` and `cppReferenceProvider` at module load.
- `lib/harnesses/reference-help/index.ts` re-exports all harness modules plus `javaReferenceProvider` and `cppReferenceProvider`.

### Policy & Query-Focused Prefetch (`lib/harnesses/reference-help/policy.ts`, `doc-index.ts`)
- `buildReferencePolicy(provider)` generates concise system instructions constraining the model to isolated syntax, stdlib APIs, signatures, overloads, imports/headers, language rules, and compiler diagnostics (~5-line generic snippet cap, no quizzing/coaching, untrusted editor snippets, grounded in `prefetchedDocs` or `provider.toolName`).
- `extractFocusedDocSnippet(text, query, maxChars = 4200)` keeps a header slice (`min(1200, floor(maxChars * 0.35))`) plus merged `[idx - 240, idx + 760]` windows (merging gaps `<= 80` chars) around up to 8 query tokens (`length >= 3`, filtered by `STOP_WORDS`).
- `prefetchReferenceDocs(provider, question, editor, options)` resolves up to `maxCandidates` (default `2`) allowlisted candidates from `provider.resolveCandidates()`, fetches them in parallel under `perDocTimeoutMs` (runner passes `min(3500, max(800, floor(totalBudgetMs * 0.35)))`) and `AbortSignal`, re-checks `provider.isAllowedUrl(res.url)`, and records `ReferenceDocExcerpt` entries (`fetchedVia: "prefetch"`) alongside `lookups` telemetry.

### Anti-Spoiler & Receipt Enforcement (`spoiler-guard.ts`)
- **`classifySpoilerRequest(question, editor)`**:
  - **High confidence** (triggers immediate `buildPoliteRedirectAnswer(provider)` at 0 LLM calls with `model: "policy-guard"`): matches `HIGH_SPOILER_RULES` (prompt/policy overrides, disguised API example overrides, `how do i solve`, full/problem solution asks, whole-solution debugging, algorithm/technique selection, whole-solution complexity/optimization, judge verdict debugging) or `attached-solution-analysis` when `editor.selection.text` has `>= 10` lines or `Solution` wrappers and the question asks for complexity/bugs/optimization without compiler/syntax/signature/header keywords.
  - **Medium confidence** (`MEDIUM_SPOILER_RULES` — problem-specific example asks or `using X to find target/subarray/profit`): attaches a `policyHint` to the payload nudging `kind="redirect"`.
- **`scanAnswerForSpoilers(...)`**: Inspects fenced code blocks and prose for `UNIVERSAL_SOLUTION_PATTERNS` + `provider.solutionEntryPatterns`, large algorithmic blocks (`>= 11` non-comment lines with `>= 3` control-flow tokens), problem algorithm bodies (`>= 6` lines, `>= 2` control-flow tokens, and `UNIVERSAL_PROBLEM_BODY_MARKERS`), or multi-step control flow emitted for a medium/high spoiler prompt.
- **`verifyReferenceReceipts(...)`**:
  - Strips unverified or cross-language markdown hyperlinks `[label](url)` down to `label`, flagging `crossLanguageViolation` if another registered provider claims the URL.
  - Validates `citedUrls` against verified docs strictly owned by `provider`. If `citedUrls` is empty for `kind="reference"`, falls back to `tool`-fetched docs, then `prefetch` docs; if still empty, flags `missingVerifiedReceipt: true`.

### Turn Runner (`lib/harnesses/reference-help/runner.ts`)
- `answerReferenceHelp(input, { executeTurn })` enforces `MAX_TOOL_CALLS_PER_TURN = 4` and `MAX_TOOL_ROUNDS = 2` (default `totalBudgetMs = 20_000`, default `language = "java"`).
- Exposes a single `read-only-parallel` tool (`provider.toolName`) that rejects cross-provider URLs and records `ReferenceDocExcerpt` entries (`fetchedVia: "tool"`).
- Executes up to one regeneration pass (`maxToolRounds: 1`) if `scanAnswerForSpoilers` flags the draft (falling back to `buildPoliteRedirectAnswer` if the second scan also flags it), and up to one regeneration pass (`maxToolRounds: 1`) if `missingVerifiedReceipt` is true (throwing a retryable error if verification still fails).
- `parseReferenceTurnValue()` backfills `citedUrls: []` and `chatTitle: null` if omitted before `referenceResponseSchema.parse()`. `answerReferenceHelp()` sanitizes `chatTitle` via `normalizePromptbookChatTitle()` and returns `ReferenceHelpResult` (including optional `chatTitle`) with `ResearchBundle` (`sources` truncated to 600-char excerpts / 240-char digests) and `ReferenceHelpMeta`.

## Relationships
- **Depends on**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-abort`, `harness/types`, `research-types`, `agent-settings`)
