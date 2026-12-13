---
feature: promptbook-reference-help
type: feature
doctrack_version: "4.1.0"
files:
  - lib/harnesses/reference-help/index.ts
  - lib/harnesses/reference-help/runner.ts
  - lib/harnesses/reference-help/policy.ts
  - lib/harnesses/reference-help/registry.ts
  - lib/harnesses/reference-help/doc-index.ts
  - lib/harnesses/reference-help/spoiler-guard.ts
  - lib/harnesses/reference-help/types.ts
  - lib/harnesses/reference-help/providers/java.ts
  - lib/harnesses/reference-help/providers/cpp.ts
  - lib/harnesses/reference-help/providers/web-doc-provider.ts
  - lib/harnesses/reference-help/providers/python.ts
  - lib/harnesses/reference-help/providers/javascript.ts
  - lib/harnesses/reference-help/providers/typescript.ts
  - lib/harnesses/reference-help/providers/rust.ts
  - lib/promptbook.ts
  - lib/java-help.ts
  - lib/java-help-service.ts
  - app/api/java-help/route.ts
  - components/chat/index.ts
  - components/chat/promptbook-panel.tsx
  - components/chat/chat-composer.tsx
  - components/chat/composer-sizing.ts
  - components/java-help.tsx
  - components/aoc-help.tsx
  - components/use-editor-chat.ts
  - components/chat-code-context.tsx
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Promptbook Reference Help"
summary: "Provides Promptbook, Cue2Code's spoiler-guarded, multi-thread API and syntax reference assistant across all 6 languages (Java 25, C++23, Python 3.14, JavaScript, TypeScript 7, and Rust)."
---

# Promptbook Reference Help

## Purpose
Provides **Promptbook**, Cue2Code's spoiler-guarded, multi-thread API and syntax reference assistant across **all 6 languages** (**Java 25**, **C++23**, **Python 3.14**, **JavaScript**, **TypeScript 7**, and **Rust**). Operates identically as a recording-anchored assistant during timed LeetCode assessments (`/api/java-help`) and as an untimed reference panel in the Advent of Code workbench (`/api/aoc/help`), binding live Monaco cursor/selection context while enforcing official documentation receipt verification and strict anti-spoiler boundaries.

## Architecture

```mermaid
flowchart TD
    ED[editor-and-languages] --> ECB[editor-chat-binding]
    ECB --> PPC[promptbook-panel-and-composer]
    PPC --> PTS[promptbook-threads-and-service]
    PPC --> AOC[advent-of-code-workbench]
    PTS --> AR[agent-runtime-and-harness]
    AR --> RHH[reference-help-harness]
    RHH --> JCP[java-and-cpp-doc-providers]
    JCP --> ED
    PTS --> WS[workspace-shell-and-routing]
    PPC --> DIAG[diagnostics-feedback-and-reports]
    class ED,ECB,PPC,PTS,AOC,AR,RHH,JCP,WS,DIAG internal-link;
```

## Components
- [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]] — Language-agnostic `answerReferenceHelp()` turn runner, `ReferenceLanguageProvider` registry, `buildReferencePolicy()`, parallel query-focused doc prefetch (`extractFocusedDocSnippet`, `prefetchReferenceDocs`), deterministic input/output anti-spoiler guards (`classifySpoilerRequest`, `scanAnswerForSpoilers`), and URL receipt/cross-language isolation (`verifyReferenceReceipts`).
- [[components/promptbook-reference-help/java-and-cpp-doc-providers|Java and C++ Doc Providers]] — Concrete `javaReferenceProvider` (Java 25 Oracle API + JLS index, `docs.oracle.com` allowlist) and `cppReferenceProvider` (C++23 `cppreference` + `eel.is` draft index), bridging to `readJavaReference` and `readCppReference`.
- [[components/promptbook-reference-help/six-language-doc-providers|Python, JavaScript, TypeScript and Rust Doc Providers]]: `createWebDocProvider` configurations for Python 3.14, JavaScript, TypeScript 7 and Rust, each with its own tool name, URL allowlist and curated doc index.
- [[components/promptbook-reference-help/promptbook-threads-and-service|Promptbook Threads and Service]] — Multi-thread derivation (`derivePromptbookThreads`), undelivered-answer redaction (`publicJavaHelp`), auditor evidence/moment projections (`referenceEvidence`, `javaHelpMoments`), recording-anchored two-phase persistence (`askJavaHelp`, `deliverJavaHelp`, `markPendingJavaHelpStopped`), and the local-only `GET/POST /api/java-help` endpoint.
- [[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]] — Shared `PromptbookPanel` and `ChatComposer` UI primitives, timed `JavaHelpChat` / `JavaHelpLog` (with `localStorage` crash recovery, 2s polling, and automatic delivery confirmation), and untimed `AocHelpChat` (with optimistic pending entries and archived thread clearing).
- [[components/promptbook-reference-help/editor-chat-binding|Editor Chat Binding]] — `useEditorChat()` hook tracking source-matched Monaco cursor/selection state with `CtrlCmd+Shift+H` / context-menu `requestHelp()`, plus `ChatCodeContext` and `SavedCodeContext` rendering live and persisted attachments up to 12,000 characters.

```base
filters:
  and:
    - file.inFolder("components")
    - file.hasLink(this.file)
views:
  - type: table
    name: Components
    order:
      - file.name
      - summary
      - status
      - last_updated
```

## Key Files
- `lib/harnesses/reference-help/index.ts`, `lib/harnesses/reference-help/runner.ts`, `lib/harnesses/reference-help/policy.ts`, `lib/harnesses/reference-help/registry.ts`, `lib/harnesses/reference-help/doc-index.ts`, `lib/harnesses/reference-help/spoiler-guard.ts`, `lib/harnesses/reference-help/types.ts` — Core language-agnostic reference harness, prefetch indexer, anti-spoiler rules, and URL receipt verifier
- `lib/harnesses/reference-help/providers/{java,cpp,python,javascript,typescript,rust}.ts` & `web-doc-provider.ts` — Curated official documentation providers for Java 25 (`docs.oracle.com`), C++23 (`en.cppreference.com` / `eel.is`), Python 3.14 (`docs.python.org`), JavaScript (`developer.mozilla.org`), TypeScript (`typescriptlang.org`), and Rust (`doc.rust-lang.org`).
- `lib/promptbook.ts`, `lib/java-help.ts`, `lib/java-help-service.ts`, `app/api/java-help/route.ts` — Thread derivation, evidence projections, recording-anchored persistence, and `/api/java-help` route
- `components/chat/index.ts`, `components/chat/promptbook-panel.tsx`, `components/chat/chat-composer.tsx`, `components/chat/composer-sizing.ts`, `components/java-help.tsx`, `components/aoc-help.tsx` — Promptbook UI panels, auto-expanding composer, timed assessment log, and AoC client
- `components/use-editor-chat.ts`, `components/chat-code-context.tsx` — Editor cursor/selection binding and attachment UI

## Dependencies
- **Internal**: [[features/editor-and-languages|Editor and Languages]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Concepts**: [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]], [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]
- **Interfaces**: [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]], [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
- **External**: `zod`, `@mantine/core`, `lucide-react`

## API Surface & Guarantees
- **Zero-Cost Spoiler Fast-Path & Single-Retry Guard**: High-confidence spoiler prompts (`classifySpoilerRequest`) redirect immediately (`model: "policy-guard"`, 0 LLM calls); flagged model outputs get at most 1 strict regeneration before falling back to `buildPoliteRedirectAnswer()`.
- **Verified Official Documentation Grounding**: `kind="reference"` replies require at least one strictly provider-owned verified doc URL (`docs.oracle.com` for Java, `en.cppreference.com` / `eel.is/c++draft/` for C++); unverified or cross-language markdown links are stripped and `MAX_TOOL_CALLS_PER_TURN = 4` / `MAX_TOOL_ROUNDS = 2` bound lookups.
- **Recording-Anchored Delivery Isolation**: Timed attempts validate editor snapshots at `requestSeq` (`validateEditorContext`), redact undelivered `answer`/`sources`/`research` via `publicJavaHelp()`, and require a post-generation `"response"` assistance event before `deliverJavaHelp()` marks `deliveredAt`.
- **Thread Isolation**: Both timed (`askJavaHelp`) and AoC Promptbook chats isolate LLM conversation history per normalized `threadId` (`"default"` fallback), disabling thread switching while a reply is pending or undelivered.

## Notes
- `JavaHelpLog` and `AocHelpChat` attach `data-report-region="reference-help"` / `"aoc-reference-help"` and `data-report-trace-id` attributes consumed by [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]].
- `ChatComposer` is also reusable outside Promptbook (styled by default with `reflection-composer`).
