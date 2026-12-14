---
feature: "[[features/promptbook-reference-help]]"
type: component
files:
  - components/use-editor-chat.ts
  - components/chat-code-context.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]]"
implements:
  - "[[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]"
related:
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Editor Chat Binding"
summary: "Binds live Monaco cursor position and explicit code selections (useEditorChat) to Promptbook and coaching chat composers (ChatCodeContext), and renders persisted snapshot/coached code attachments (SavedCodeContext) inside message logs while enforcing source-staleness invalidation and the 12,000-character attachment ceiling."
---

# Editor Chat Binding

> [!abstract] At a glance
> `useEditorChat` tracks cursor coordinates and explicit code selections keyed to the exact editor buffer string so stale attachments drop automatically after edits. `ChatCodeContext` and `SavedCodeContext` enforce the 12,000-character limit live and render persisted code snapshots in message logs.

## Responsibility
Binds live Monaco cursor position and explicit code selections (`useEditorChat`) to Promptbook and coaching chat composers (`ChatCodeContext`), and renders persisted snapshot/coached code attachments (`SavedCodeContext`) inside message logs while enforcing source-staleness invalidation and the 12,000-character attachment ceiling.

## Context Lifecycle

```mermaid
flowchart LR
    ED[monaco-code-editor] -->|cursor / selection| HOOK[useEditorChat]
    ED -->|"CtrlCmd+Shift+H / Menu"| REQ[requestHelp]
    REQ --> HOOK
    HOOK --> CCC[ChatCodeContext]
    HOOK -->|context snapshot| SVC[promptbook-threads-and-service]
    SVC -->|EditorChatContext| SCC[SavedCodeContext]
    class ED,SVC internal-link;
```

## Internal Logic

### `useEditorChat(source, language = "java")` (`components/use-editor-chat.ts`)
- **Staleness-Safe State**: Stores `observed: { source, context: EditorContextDraft }` and `attached: { source, selection: EditorSelection }` keyed to the exact `source` string. Derived `current` and `selection` become `undefined` whenever `source` changes, and an `useEffect` explicitly clears `attached` if `attached.source !== source`.
- **Structural Equality Deduplication**: `onChange(context, contextSource = source)` uses `sameContext` / `sameSelection` (comparing `file`, `cursor.line/column/lineText`, and selection bounds + `text`) to avoid redundant React re-renders on identical editor updates.
- **Explicit Attachment & Help Trigger**:
  - `attach(context = current)` promotes `context.selection` into `attached` only if a selection exists; `clear()` resets `attached` to `undefined`.
  - `requestHelp(context)` updates `observed`, attaches any selection, and increments `focusRequest` (used by `JavaHelpChat` and `AocHelpChat` to focus the Promptbook textarea).
- **`context(): EditorContextDraft`**: Returns `{ file: languageConfig(language).filename, cursor, selection }`, falling back to `{ line: 1, column: 1, lineText: source.split(/\r\n|\r|\n/, 1)[0] }` if `current` is absent. Throws `"Select fewer lines (up to 12,000 characters) before sending."` if `selection.text.length > 12000` or `cursor.lineText.length > 12000`.
- Exports `EditorChatBinding = ReturnType<typeof useEditorChat>`.

### `ChatCodeContext` & `SavedCodeContext` (`components/chat-code-context.tsx`)
- **`ChatCodeContext`**: Displays live cursor status (`Cursor L{line}:C{column} · line included` or `"Click in the editor to add context"`), toggles `"Attach line(s)..."` (`onAttach`) vs. `"Remove selection"` (`onRemove`), previews up to 12,000 chars of `selection.text` inside `<details>`, and shows a `role="alert"` error if `selection.text.length > 12000`.
- **`SavedCodeContext`**: Renders a collapsed `<details className="chat-code-context saved">` block for persisted `EditorChatContext` messages, labeling `file`, `L{line}:C{column}`, `Line(s) ...` or `Cursor line`, and provenance (`"Coached code"` vs. `"Snapshot ${context.seq}"`), with `selection?.text ?? cursor.lineText` inside `<code>`.

## Relationships
- **Fed by**: [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]] (`CodeEditor`)
- **Validated by**: [[features/editor-and-languages|Editor and Languages]] (`lib/editor-context.ts` `validateEditorContext`)
