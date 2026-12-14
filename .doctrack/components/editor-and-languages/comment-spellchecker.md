---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - components/editor-spelling.ts
  - lib/spelling.ts
  - lib/spelling-client.ts
  - lib/spelling-worker.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
depends_on:
  - "[[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]]"
aliases:
  - "Comment Spellchecker"
summary: "Provides non-intrusive, background Web Worker spellchecking exclusively for prose inside Java and C++ code comments, surfacing Info-level Monaco markers and Quick Fix replacement/ignore actions without flagging code identifiers or literals."
---

# Comment Spellchecker

> [!abstract] At a glance
> Checks spelling only inside code comments (`//`, `/* */`, Python `#`) using an `nspell` Web Worker so identifiers and string literals stay unflagged. Open this note when tuning comment tokenization (`commentWords`), `codingVocabulary`, or Monaco spelling quick fixes (`installSpelling`).

## Responsibility
Provides non-intrusive, background Web Worker spellchecking exclusively for prose inside Java and C++ code comments, surfacing Info-level Monaco markers and Quick Fix replacement/ignore actions without flagging code identifiers or literals.

## Architecture & Key Symbols

### `components/editor-spelling.ts`
- **`installSpelling(editor, monaco, language = "java")`**:
  - Instantiates a `SpellingClient` and session-scoped `ignored` `Set<string>`.
  - **Debounced Checking (`650ms`)**: Skips read-only models (`EditorOption.readOnly`), clears `"spelling"` markers before queueing, validates `model.getVersionId()` after async worker completion, and emits `monaco.MarkerSeverity.Info` markers (`source: "Spelling"`, `code: "spelling"`) capped by worker results.
  - **Quick Fixes & Session Ignore**:
    - Registers command `duo.spelling.ignore.${editor.getId()}` to add `word.toLowerCase()` to `ignored` and re-run checks.
    - Registers a `CodeActionProvider` on `languageConfig(language).monacoLanguage` for markers with `code === "spelling"`, querying `{ method: "suggest", word }` and returning `"Change to “<suggestion>”"` edits plus `"Ignore “<word>” for this editor session"`.
  - Returns `{ dispose() }` cleaning up the worker, command, provider, and `"spelling"` markers.

### `lib/spelling.ts`
- **`SpellingWord`**: `{ word: string; offset: number; length: number }` (UTF-16 offsets).
- **`commentWords(source, language)`**:
  - Scans literals (Python triple quotes, JS/TS template strings, Rust raw strings and closed char literals without misparsing `'a`/`'static` lifetimes, Java `"""..."""`, C++ `R"delim(...)delim"`, `"..."`, `'...'`) and comments (`//...`, `/*...*/`, Python `#...`), blanking non-newline chars so UTF-16 offsets remain invariant.
  - Collects all code identifiers (`/[A-Za-z_$][\w$]*/g`) outside comments/literals so variable/class names mentioned in comments are never flagged.
  - Strips fenced/inline markdown code, Javadoc `{@code|@link|@literal ...}`, URLs, emails, HTML tags, and `@tags` from comment text.
  - Extracts candidate words (`3–40` chars, excluding digits/`_`/`$`, camelCase `[a-z][A-Z]`, ALLCAPS `^[A-Z]+$`, and code `identifiers`).
- **`codingVocabulary`**: Curated list of CS/Java/C++23 terms (`leetcode`, `javacs`, `clangd`, `libcxx`, `hashmap`, `memoization`, `nullptr`, `constexpr`, `mdspan`, `println`, etc.).

### `lib/spelling-client.ts` & `lib/spelling-worker.ts`
- **`SpellingClient`** (`lib/spelling-client.ts`): Lazily spawns `new Worker("/spell/worker.js")`, correlates messages by numeric `id`, enforces a `15000ms` timeout (calling `dispose()` on timeout/error), and rejects pending calls on termination.
- **Worker (`lib/spelling-worker.ts`)**: Caches a singleton `Promise<nspell>` loaded from `/spell/index.aff` and `/spell/index.dic`, registers `codingVocabulary`, normalizes `’` to `'`, and serves `"suggest"` (`slice(0, 5)`) and `"check"` (`commentWords(source)` filtered by `!spell.correct(...)` and `!ignored.includes(...)`, capped at `200` items).

## Internal Logic

```mermaid
sequenceDiagram
    participant Mon as monaco-code-editor
    participant Sp as editor-spelling
    participant Cli as SpellingClient
    participant W as /spell/worker.js
    Mon->>Sp: installSpelling(editor, monaco, lang)
    Sp->>Cli: request(check, source, ignored)
    Cli->>W: postMessage({ id, method: "check" })
    W->>W: commentWords + nspell + codingVocabulary
    W-->>Cli: SpellingWord[] (max 200)
    Cli-->>Sp: words
    Sp->>Mon: setModelMarkers("spelling", Info)
```

## Relationships
- **Depends on**: [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]] (`languageConfig`)
