---
type: interface
implementors:
  - components/use-editor-chat.ts
  - components/chat-code-context.tsx
  - lib/editor-context.ts
  - lib/promptbook.ts
  - components/chat/promptbook-panel.tsx
consumers:
  - features/promptbook-reference-help
  - features/editor-and-languages
  - features/coaching-and-reflection
  - features/assessment-and-recording
  - features/advent-of-code-workbench
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/interface
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Interface: Promptbook Editor Context Contract"
summary: "Defines the Monaco cursor/selection capture hook (EditorChatBinding), the snapshot-verified EditorChatContext Zod contract (validateEditorContext), and the Promptbook multi-thread summary and UI panel contract shared between the code editor, Promptbook reference help, and coaching/reflection composers."
---

# Interface: Promptbook Editor Context Contract

> [!abstract] At a glance
> `useEditorChat` binds Monaco cursor and selection snapshots directly to the active buffer version and verifies coordinates against persisted recording replays on the server. `PromptbookPanel` and `PromptbookThreadSummary` reuse this contract across both timed Promptbook chats and coaching threads.

Defines the Monaco cursor/selection capture hook (`EditorChatBinding`), the snapshot-verified `EditorChatContext` Zod contract (`validateEditorContext`), and the Promptbook multi-thread summary and UI panel contract shared between the code editor, Promptbook reference help, and coaching/reflection composers. See [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]].

## Contract

```mermaid
classDiagram
    class EditorContextDraft {
        +file: "Solution.java" | "solution.cpp"
        +cursor: CursorPosition
        +selection?: EditorSelection
    }
    class EditorChatContext {
        +source: "recording" | "coached"
        +seq?: number
    }
    class EditorChatBinding {
        +current?: EditorContextDraft
        +selection?: EditorSelection
        +focusRequest: number
        +onChange(context, contextSource?) void
        +attach(context?) void
        +clear() void
        +requestHelp(context) void
        +context() EditorContextDraft
    }
    class PromptbookThreadSummary {
        +string id
        +number index
        +string label
        +number count
        +number createdAt
        +number updatedAt
        +boolean isDraft
    }
    EditorContextDraft <|-- EditorChatContext
    EditorChatBinding ..> EditorContextDraft : produces
```

```mermaid
sequenceDiagram
    participant ED as monaco-code-editor
    participant HOOK as editor-chat-binding
    participant UI as promptbook-panel-and-composer
    participant API as promptbook-threads-and-service
    ED->>HOOK: onChange(EditorContextDraft, source)
    opt User invokes Ask Promptbook action
        ED->>HOOK: requestHelp(context) -> attach + focusRequest++
    end
    UI->>HOOK: editor.context() on submit
    UI->>API: POST question + EditorChatContext (source, seq)
    API->>API: validateEditorContext(attempt, input, expectedSeq)
    API-->>UI: Persisted JavaHelp / message with editor snapshot
```

### 1. Editor Context Types & Client Binding (`components/use-editor-chat.ts`, `components/chat-code-context.tsx`)

```ts
export type EditorSelection = {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
};

export type EditorContextDraft = {
  file: "Solution.java" | "solution.cpp";
  cursor: { line: number; column: number; lineText: string };
  selection?: EditorSelection;
};

export type EditorChatContext = EditorContextDraft & {
  source: "recording" | "coached";
  seq?: number;
};
```

- **`useEditorChat(source: string, language: LanguageId = "java"): EditorChatBinding`**:
  - Tracks `observed` (`{ source, context }`) and `attached` (`{ source, selection }`).
  - Automatically invalidates `current` and clears `attached` whenever `source` changes so stale line/column contexts from a previous edit cannot be submitted.
  - `requestHelp(context)` runs `onChange(context)`, `attach(context)`, and increments `focusRequest` so chat panels focus their composer.
  - `context()` falls back to `{ line: 1, column: 1, lineText: firstLine }` if Monaco has not emitted a cursor event yet, resolves `file` via `languageConfig(language).filename`, and enforces the `12000`-character limit before sending.
- **Presentation components (`components/chat-code-context.tsx`)**:
  - `ChatCodeContext({ current, selection, onAttach, onRemove })` — Renders live cursor status (`Cursor L{line}:C{column} · line included`), attach/remove selection controls, and a `12,000`-character alert.
  - `SavedCodeContext({ context })` — Renders persisted `EditorChatContext` (`Snapshot ${seq}` or `Coached code`).

### 2. Server Snapshot Verification (`lib/editor-context.ts`)

- **`editorContextSchema` (Zod)**:
  - `file`: `"Solution.java" | "solution.cpp"`
  - `source`: `"recording" | "coached"`
  - `seq`: non-negative integer (optional)
  - `cursor`: `{ line: int > 0, column: int > 0, lineText: string <= 12000 }`
  - `selection?`: `{ startLine: int > 0, startColumn: int > 0, endLine: int > 0, endColumn: int > 0, text: string (1..12000) }`
- **`validateEditorContext(attempt, input, expectedSeq?): EditorChatContext | undefined`**:
  - Validates coordinates against the **persisted** snapshot (never transient client text) using 1-based UTF-16 Monaco coordinates with exclusive end positions (`source.slice(start, end) === s.text`).
  - `sameEditorContext(a, b)` performs structural equality via `JSON.stringify`.

### 3. Promptbook Threads & Panel Contract (`lib/promptbook.ts`, `components/chat/promptbook-panel.tsx`)

- **Constants & helpers**:
  - `PROMPTBOOK_NAME = "Promptbook"`, `DEFAULT_PROMPTBOOK_THREAD_ID = "default"`
  - `normalizePromptbookThreadId(threadId?)` — Trims whitespace; falls back to `"default"`.
  - `derivePromptbookThreads(entries, draftThreadIds = []): PromptbookThreadSummary[]` — Groups `JavaHelp`-like records by normalized `threadId`, orders populated threads ascending by earliest `askedAt`, resolves title from the latest sanitized `chatTitle` (`normalizePromptbookChatTitle`) or `autoTitleFromQuestion(firstQuestion)`, appends unseen `draftThreadIds` as `"New chat"` (`isDraft: true`), and guarantees at least one default draft thread.
  - `promptbookThreadLabel(thread)` — Formats `"New chat"` for drafts or `"${label} (${count})"` for populated threads.
- **`PromptbookPanel` props**:
  - Thread & language state: `language: LanguageId`, `threads: PromptbookThreadSummary[]`, `activeThreadId`, `onSelectThread`, `onNewChat`, `newChatDisabled`, `threadSwitchDisabled`.
  - Composer & binding: `editor: EditorChatBinding`, `draft`, `onDraftChange`, `onAsk`, `onStop`, `working`, `stopping`, `inputDisabled`, `submitDisabled`, `textareaRef?` (`maxLength={5000}` passed to `ChatComposer`).
  - Layout & slots: `embedded?`, `onClose`, `barActions?`, `note?`, `hasVisibleMessages`, `messages`, `afterMessages?`, `scrollKey?`, `error?`, `placeholder?`.

## Implementors
- [[components/promptbook-reference-help/editor-chat-binding|Editor Chat Binding]] (`components/use-editor-chat.ts`, `components/chat-code-context.tsx`) — Implements `useEditorChat()`, `ChatCodeContext`, and `SavedCodeContext`.
- [[components/promptbook-reference-help/promptbook-threads-and-service|Promptbook Threads and Service]] (`lib/editor-context.ts`, `lib/promptbook.ts`) — Implements `editorContextSchema`, `validateEditorContext()`, and `derivePromptbookThreads()`.
- [[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]] (`components/chat/promptbook-panel.tsx`) — Implements `PromptbookPanel` wired to `EditorChatBinding` and `ChatComposer`.

## Consumers
- [[features/editor-and-languages|Editor and Languages]] — [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]] emits `EditorContextDraft` and invokes `requestHelp`; [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Runnables]] supplies expected `filename`.
- [[features/promptbook-reference-help|Promptbook Reference Help]] — Anchors `JavaHelp` requests/responses to recording `requestSeq`/`responseSeq` and `EditorChatContext`.
- [[features/coaching-and-reflection|Coaching and Reflection]] — Reuses `useEditorChat`, `ChatCodeContext`, `SavedCodeContext`, and `validateEditorContext` for reflection and coached-workspace chat messages.
- [[features/assessment-and-recording|Assessment and Recording]] — Stores validated `EditorChatContext` on `JavaHelp`, `ReflectionMessage`, and `CoachingMessage`.
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — Hosts embedded `PromptbookPanel` with AoC editor bindings.

## Validation rules
1. **Language filename match**: `context.file` must equal `languageConfig(attempt.language).filename` (`"Solution.java"` or `"solution.cpp"`).
2. **Snapshot anchoring (`validateEditorContext`)**:
   - When `source === "recording"`: `context.seq` is required, must be `0` or match an existing `attempt.events` entry, must equal `expectedSeq` when supplied, and text is reconstructed via `replay(attempt, context.seq)`.
   - When `source === "coached"`: `expectedSeq` and `context.seq` must both be `undefined`, and `attempt.followup?.coachedCode` must already exist.
3. **Exact coordinate & text integrity**:
   - `cursor.line` and `cursor.column` must fall within `lines[line - 1].length + 1` (allowing column `1` on an empty line), and `lines[cursor.line - 1]` must equal `cursor.lineText`.
   - When `selection` is present, UTF-16 byte/code-unit offsets computed across `\r\n|\r|\n` line endings must satisfy `end > start` and `source.slice(start, end) === selection.text`.
4. **Size caps**: `cursor.lineText` and `selection.text` are capped at `12,000` characters on both client (`useEditorChat`, `ChatCodeContext`) and server (`editorContextSchema`); Promptbook draft input in `PromptbookPanel` is capped at `5,000` characters.
