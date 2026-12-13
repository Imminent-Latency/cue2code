---
feature: "[[features/promptbook-reference-help]]"
type: component
files:
  - components/chat/index.ts
  - components/chat/promptbook-panel.tsx
  - components/chat/chat-composer.tsx
  - components/chat/composer-sizing.ts
  - components/java-help.tsx
  - components/aoc-help.tsx
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/promptbook-reference-help/promptbook-threads-and-service|Promptbook Threads and Service]]"
  - "[[components/promptbook-reference-help/editor-chat-binding|Editor Chat Binding]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
implements:
  - "[[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]"
aliases:
  - "Promptbook Panel and Composer"
summary: "Implements Cue2Code's Promptbook chat UI across both timed LeetCode assessments (JavaHelpChat, JavaHelpLog) and the untimed Advent of Code workbench (AocHelpChat), built atop the shared..."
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
    class AOC,DIAG internal-link;
```

## Internal Logic

### Shared Shell & Composer (`components/chat/index.ts`, `promptbook-panel.tsx`, `chat-composer.tsx`, `composer-sizing.ts`)
- **`components/chat/index.ts`**: Barrel re-exporting `ChatComposer` and `PromptbookPanel`.
- **`PromptbookPanel`**:
  - Renders optional standalone header (`BookMarked` icon, `PROMPTBOOK_NAME`, close button when `!embedded`) and `.promptbook-bar` showing a full-width Mantine `Select` (`promptbookThreadLabel`; the active label is repeated in `title`, dropdown matches `"target"` width at `bottom-start`, `maxDropdownHeight` 320) that always displays the active chat's auto-generated title (`label (count)`) or `"New chat"` and embeds a `+ New chat` action item at the top of the list when no draft thread exists yet (so it stays visible when many threads scroll; each truncated option carries its label as `title`), plus optional caller-supplied `barActions`.
  - Inside `.java-help-chat`, each `.java-help-exchange` is a wrapping flex row so `"Inspect agent run"` and the activity toggle share one meta line (an expanded activity takes the full width); the first exchange has no top padding and the last exchange omits the bottom divider (`:first-of-type` / `:last-of-type`, because the scroll anchor `<div>` always follows the `<article>` exchanges). Learner questions render inside a right-aligned tinted chat bubble (`.promptbook-user-row` / `.promptbook-user-bubble`, `--radius-md` corners with a small bottom-right tail) whose attached `SavedCodeContext` is a divided footer line rather than a bordered card, while Promptbook replies render unboxed across the pane without `"You · ..."` or `"Promptbook"` speaker headers; reply code blocks use `--space-3` padding in the pane. The `Chat N` meta tag and the redirect pill are 12px.
  - Auto-scrolls the message container via `scrollIntoView({ block: "nearest" })` whenever `scrollKey` updates, shows language-aware empty-state examples (`cfg.examplePrompt`), renders `error` (`role="alert"`), and delegates input to `ChatComposer` (`maxLength: 5000`, `submitLabel: "Ask"`).
- **`ChatComposer` & `computeComposerHeight()` (`composer-sizing.ts`)**:
  - Shared form component used by Promptbook and coaching/reflection panels.
  - Embeds `<ChatCodeContext>` when `editor` is provided, handles `Enter` (without `Shift` or IME `isComposing`) to submit, and swaps the primary submit button for a `"Stop"` / `"Stopping…"` `Button` when `working || stopping` (unless a custom `actionSlot` is passed).
  - Auto-expands the `<textarea>` smoothly on input/context/resize via `useLayoutEffect` and a width/container-guarded `ResizeObserver`, delegating bounds math to `computeComposerHeight()`: grows cleanly from `minRows` (`rows ?? 2`), caps height at half (`0.5`) of the enclosing chat window (`.reflection-conversation` or `.java-help-chat`, falling back to `window.innerHeight` / `320px`) while subtracting composer chrome and reserving at least `max(120px, 35%)` for the message list under high browser zoom (never shrinking below `minHeight`), switches `overflowY` between `"hidden"` and `"auto"`, and keeps bottom-pinned message scrollers anchored while expanding.

### Timed Assessment Client (`components/java-help.tsx`)
- **`JavaHelpLog`**:
  - Renders `JavaHelp` exchanges with `data-report-region="reference-help"` / `attemptId` / `messageId` / `traceId` attributes for diagnostic report capture, calling `useAiFeedbackLookup().ensureAttempt(attemptId)`.
  - Wraps each learner question and historical `SavedCodeContext` in `.promptbook-user-row` / `.promptbook-user-bubble` (optionally preceded by a `.promptbook-meta-tag` `Chat N` label when `showThreadTags` is true across multiple threads) and omits speaker headers, showing a `.promptbook-redirect-note` pill (`"Coaching deferred"`) only on `kind === "redirect"` answers.
  - Uses `CoachText` + `ResearchSources` (falling back to plain `h.sources` links when `h.research` is absent), `AgentActivity`, `AiFeedbackPrompt` (`kind: "reference-help"`), and optional `"Jump to this lookup"` button (used in post-attempt review/timeline views where `onJump` is passed).
- **`JavaHelpChat`**:
  - **Thread Selection**: Initializes `activeThreadId` to the most recently updated thread derived from `initial` (resetting on `attemptId` change), and pins the active view to any `pending`, `ready` (undelivered), or `localRequest` entry's thread while disabling thread switching (`busyThreadSwitch`).
  - **Local Crash Recovery**: Persists `localRequest` (`{ id, threadId, question, seq, editor }`) under `localStorage` key `c2c-java-help-${attemptId}`, exposing `"Retry saved question"` and `"Ask a different question"` actions if a turn was interrupted before completion.
  - **Polling & Two-Phase Delivery**: While `open`, polls `GET /api/java-help?id=${attemptId}` every `2000ms`. When an entry reaches `state === "ready"` without `deliveredAt`, `showReply()` fires automatically (if `open && !disabled`) or via `"Open reply"`, recording a `"response"` assistance event via `onRecord(h.id, "response", ...)` before calling `POST /api/java-help` (`action: "deliver"`).
  - **Ask & Stop**: On `ask()`, records a `"request"` assistance event via `onRecord`, attaches `{ ...editor.context(), source: "recording", seq }`, calls `POST /api/java-help` (`action: "ask"`), and clears the composer and editor context on success. On `stop()`, aborts the `AbortController`, calls `POST /api/java-help` (`action: "stop"`), and restores `prevQuestion` into the draft input.

### Advent of Code Client (`components/aoc-help.tsx`)
- **`AocHelpChat`**:
  - Untimed AoC Promptbook panel targeting `/api/aoc/help` (`GET`, `POST` actions `"ask"`, `"stop"`), resetting active thread to latest on `day` change and relying on thread switching / `+ New chat` inside the dropdown rather than a `Clear` header button.
  - Optimistically appends a `pending` `AocHelpEntry` with `{ ...editor.context(), source: "coached" }` and optional AoC metadata (`part`, `activeFile`, `entryPath`, `sessionId`) before `POST /api/aoc/help`.
  - Passes `working={working || hasPending}` to `<PromptbookPanel>` so reloads while a lookup is pending still expose the **Stop** button (`POST /api/aoc/help` `{ action: "stop", day }`), and polls `GET /api/aoc/help?day=${day}` every `2000ms` whenever `pending && !working` until the entry settles. Both `GET /api/aoc/help` and `GET /api/aoc/day/[day]` reconcile orphaned `state: "pending"` entries (`!hasActiveRun(aocHelpRunKey(day))`) to `state: "failed"` (`"Lookup interrupted before it finished."`) via `markPendingHelpStopped`.
  - Panel note reads `"Untimed · no coaching record or ratings."` (one line in a 300px dock; the language is named in the composer placeholder).
  - Renders each exchange without speaker headers using the shared `.promptbook-user-row` / `.promptbook-user-bubble` user bubble, showing a `.promptbook-redirect-note` badge (`"Reference boundary"`) only on `kind === "redirect"` answers, and renders `AiFeedbackPrompt` with `kind: "aoc-reference-help"`, `day`, `messageId`, and `language`.

## Relationships
- **Part of**: [[features/promptbook-reference-help|Promptbook Reference Help]]
- **Uses**: [[components/promptbook-reference-help/promptbook-threads-and-service|Promptbook Threads and Service]], [[components/promptbook-reference-help/editor-chat-binding|Editor Chat Binding]]
- **Depends on**: [[features/advent-of-code-workbench|Advent of Code Workbench]] (`/api/aoc/help`, `AocHelpEntry`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`AgentActivity`, `AiFeedbackPrompt`, `data-report-*`), [[features/editor-and-languages|Editor and Languages]] (`languageConfig`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`ResearchSources`)
- **Interfaces**: [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]
