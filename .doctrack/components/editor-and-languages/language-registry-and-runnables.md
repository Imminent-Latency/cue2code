---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - lib/languages.ts
  - lib/java-snippets.ts
  - lib/cpp-snippets.ts
last_updated: 2026-12-08
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
  - "[[components/editor-and-languages/java-browser-lsp|Java Browser LSP]]"
  - "[[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
related:
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
  - "[[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]"
aliases:
  - "Language Registry and Snippets"
summary: "Centralizes supported programming language metadata, normalization helpers, starter-code resolution, and live-template completion snippets for Java 25 and C++23 across the IDE, recording, and..."
---

# Language Registry and Snippets

## Responsibility
Centralizes supported programming language metadata, normalization helpers, starter-code resolution, and live-template completion snippets for Java 25 and C++23 across the IDE, recording, and Promptbook subsystems.

## Architecture & Key Symbols

### `lib/languages.ts`
- **Types & Schemas**:
  - `LanguageId`: `"java" | "cpp"`
  - `DEFAULT_LANGUAGE`: `"java"`
  - `languageIdSchema`: Zod enum (`z.enum(["java", "cpp"])`) used to validate persisted/API language parameters.
  - `PREFERRED_LANGUAGE_KEY`: `"c2c-preferred-language"` (`localStorage` persistence key).
  - `LanguageConfig`: Maps `id` to UI labels (`label`, `shortLabel`, `badge`, `profileLabel`), external slugs (`leetcodeSlug`), Monaco language ID (`monacoLanguage`), virtual file path (`filename`: `"Solution.java"` | `"solution.cpp"`), markdown code fence (`fence`), Promptbook label (`helpLabel` sourced from `PROMPTBOOK_NAME` in `lib/promptbook.ts`), and example prompts (`examplePrompt`, `outsideHelpExample`).
- **Registry**: `LANGUAGE_CONFIGS: Record<LanguageId, LanguageConfig>` defines `"java"` (`"Java 25"`, `"Solution.java"`) and `"cpp"` (`"C++23"`, `"solution.cpp"`).
- **Helpers**:
  - `normalizeLanguage(lang?)`: Defaults any unknown or nullish input to `"java"` (`"cpp"` only when exact match).
  - `attemptLanguage(attempt?)`: Extracts and normalizes `attempt?.language`.
  - `languageConfig(lang?)`: Returns the `LanguageConfig` for normalized `lang`.
  - `starterForLanguage(problem, lang)`: Returns `problem.cppStarter` or `problem.javaStarter` if non-empty after `.trim()`, else `null`.
  - `availableLanguages(problem)`: Returns `LanguageId[]` in deterministic order (`["java", "cpp"]` subset) for whichever starters are populated.

### `lib/java-snippets.ts` & `lib/cpp-snippets.ts`
Template snippets complement semantic LSP completions without pretending to be language syntax:
- **`javaSnippets`** (`lib/java-snippets.ts`): Array of `{ label, detail, insertText }` using Monaco snippet tab-stop syntax (`${1}`, `$0`): `sout` (`System.out.println`), `souf` (`System.out.printf`), `serr` (`System.err.println`), `fori` (indexed `for`), `foreach` (enhanced `for`).
- **`cppSnippets`** (`lib/cpp-snippets.ts`): Array of `{ label, detail, insertText }`: `cout` (`std::cout << ... << '\n'`), `cerr` (`std::cerr`), `println` (`std::println` for C++23), `fori` (`++i` indexed `for`), `fora` (`for (const auto& x : container)`), `all` (`v.begin(), v.end()`).
- **`shouldOfferSnippets(linePrefix)`** (`lib/cpp-snippets.ts`): Suppresses C++ snippet suggestions after member/scope accessors (`/(?:->|::|\.)\s*$/`) so member completion lists stay focused on semantic clangd results.

## Internal Logic

```mermaid
flowchart LR
    LANG[language-registry-and-runnables] --> MON[monaco-code-editor]
    LANG --> JLS[java-browser-lsp]
    LANG --> CLS[cpp-clangd-lsp]
    LANG --> PB[promptbook-reference-help]
    MON --> JS[javaSnippets]
    MON --> CS[cppSnippets]
    class LANG,MON,JLS,CLS,PB internal-link;
```

## Relationships
- **Part of**: [[features/editor-and-languages|Editor and Languages]]
- **Used by**: [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]], [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]], [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Related Concepts**: [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
- **Related Interfaces**: [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]
