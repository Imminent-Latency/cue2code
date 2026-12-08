---
feature: promptbook-reference-help
type: component
files:
  - components/chat/index.ts
  - components/chat/promptbook-panel.tsx
  - components/chat/chat-composer.tsx
  - components/java-help.tsx
  - components/aoc-help.tsx
last_updated: 2026-12-07
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# Promptbook Panel and Composer

## Responsibility
Implements Cue2Code's Promptbook chat UI across both timed LeetCode assessments (`JavaHelpChat`, `JavaHelpLog`) and the untimed Advent of Code workbench (`AocHelpChat`), built atop the shared `PromptbookPanel` shell and `ChatComposer` form with thread switching, optimistic/crash-resilient submission, two-step recording delivery, inline AI feedback, and live agent activity telemetry.

## Component Composition

```mermaid
flowchart TD
    JHC[JavaHelpChat] --> PP[PromptbookPanel]
    JHC --> JHL[JavaHelpLog]
    AHC[AocHelpChat] --> PP
    PP --> CC[ChatComposer]
    CC --> CCC[ChatCodeContext]
    JHL --> SCC[SavedCodeContext]
    JHC --> API1["/api/java-help"]
    AHC --> API2["/api/aoc/help"]
    AHC --> AOC[advent-of-code-workbench]
    JHC --> DIAG[diagnostics-feedback-and-reports]
    class PP,CC,CCC,SCC,AOC,DIAG internal-link;
```

## Internal Logic

### Shared Shell & Composer (`components/chat/index.ts`, `promptbook-panel.tsx`, `chat-composer.tsx`)
- **`components/chat/index.ts`**: Barrel re-exporting `ChatComposer` and `PromptbookPanel`.
- **`PromptbookPanel`**:
  - Renders optional standalone header (`BookMarked` icon, `PROMPTBOOK_NAME`, close button when `!embedded`) and `.promptbook-bar` showing either a Mantine `Select` (`promptbookThreadLabel`; the active label is repeated in `title`, and the dropdown is 300px wide, `bottom-start`, so thread labels stay readable in the narrow rail) when `threads.length > 1` or `{cfg.profileLabel} · API & syntax`, plus a `"New chat"` button and caller-supplied `barActions`.
  - Inside `.java-help-chat`, each `.java-help-exchange` is a wrapping flex row so `"Inspect agent run"` and the activity toggle share one meta line (an expanded activity takes the full width); the first exchange has no top padding.
  - Auto-scrolls the message container via `scrollIntoView({ block: "nearest" })` whenever `scrollKey` updates, shows language-aware empty-state examples (`cfg.examplePrompt`), renders `error` (`role="alert"`), and delegates input to `ChatComposer` (`maxLength: 5000`, `submitLabel: "Ask"`).
- **`ChatComposer`**:
  - Shared form component used by Promptbook and coaching/reflection panels.
  - Embeds `<ChatCodeContext>` when `editor` is provided, handles `Enter` (without `Shift` or IME `isComposing`) to submit, and swaps the primary submit button for a `"Stop"` / `"Stopping…"` `Button` when `working || stopping` (unless a custom `actionSlot` is passed).

### Timed Assessment Client (`components/java-help.tsx`)
- **`JavaHelpLog`**:
  - Renders `JavaHelp` exchanges with `data-report-region="reference-help"` / `attemptId` / `messageId` / `traceId` attributes for diagnostic report capture, calling `useAiFeedbackLookup().ensureAttempt(attemptId)`.
  - Uses `SavedCodeContext` for historical code attachments, `CoachText` + `ResearchSources` (falling back to plain `h.sources` links when `h.research` is absent), `AgentActivity`, `AiFeedbackPrompt` (`kind: "reference-help"`), and optional `"Jump to this lookup"` button (used in post-attempt review/timeline views where `onJump` is passed).
- **`JavaHelpChat`**:
  - **Thread Selection**: Initializes `activeThreadId` to the most recently updated thread derived from `initial` (resetting on `attemptId` change), and pins the active view to any `pending`, `ready` (undelivered), or `localRequest` entry's thread while disabling thread switching (`busyThreadSwitch`).
  - **Local Crash Recovery**: Persists `localRequest` (`{ id, threadId, question, seq, editor }`) under `localStorage` key `duo-java-help-${attemptId}`, exposing `"Retry saved question"` and `"Ask a different question"` actions if a turn was interrupted before completion.
  - **Polling & Two-Phase Delivery**: While `open`, polls `GET /api/java-help?id=${attemptId}` every `2000ms`. When an entry reaches `state === "ready"` without `deliveredAt`, `showReply()` fires automatically (if `open && !disabled`) or via `"Open reply"`, recording a `"response"` assistance event via `onRecord(h.id, "response", ...)` before calling `POST /api/java-help` (`action: "deliver"`).
  - **Ask & Stop**: On `ask()`, records a `"request"` assistance event via `onRecord`, attaches `{ ...editor.context(), source: "recording", seq }`, calls `POST /api/java-help` (`action: "ask"`), and clears the composer and editor context on success. On `stop()`, aborts the `AbortController`, calls `POST /api/java-help` (`action: "stop"`), and restores `prevQuestion` into the draft input.

### Advent of Code Client (`components/aoc-help.tsx`)
- **`AocHelpChat`**:
  - Untimed AoC Promptbook panel targeting `/api/aoc/help` (`GET`, `POST` actions `"ask"`, `"stop"`, `"clear"`), resetting active thread to latest on `day` change.
  - Optimistically appends a `pending` `AocHelpEntry` with `{ ...editor.context(), source: "coached" }` and optional AoC metadata (`part`, `activeFile`, `entryPath`, `sessionId`) before `POST /api/aoc/help`.
  - Panel note reads `"Untimed AoC workspace · no coaching record or ratings."` (the language label lives in the bar).
  - Adds a `"Clear"` button in `barActions` (`action: "clear"`, archiving rather than permanently deleting server history) and renders `AiFeedbackPrompt` with `kind: "aoc-reference-help"`, `day`, `messageId`, and `language`.

## Relationships
- **Part of**: [[features/promptbook-reference-help|Promptbook Reference Help]]
- **Uses**: [[components/promptbook-reference-help/promptbook-threads-and-service|Promptbook Threads and Service]], [[components/promptbook-reference-help/editor-chat-binding|Editor Chat Binding]]
- **Depends on**: [[features/advent-of-code-workbench|Advent of Code Workbench]] (`/api/aoc/help`, `AocHelpEntry`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`AgentActivity`, `AiFeedbackPrompt`, `data-report-*`), [[features/editor-and-languages|Editor and Languages]] (`languageConfig`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`ResearchSources`)
- **Interfaces**: [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]
