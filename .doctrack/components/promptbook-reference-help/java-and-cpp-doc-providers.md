---
feature: "[[features/promptbook-reference-help]]"
type: component
files:
  - lib/harnesses/reference-help/providers/java.ts
  - lib/harnesses/reference-help/providers/cpp.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/editor-and-languages/language-reference-research|Language Reference and Research]]"
related:
  - "[[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
aliases:
  - "Java and C++ Doc Providers"
summary: "Implements the concrete ReferenceLanguageProvider plugins for Java 25 (javaReferenceProvider) and C++23 (cppReferenceProvider), supplying local curated doc indexes for candidate scoring/prefetch, strict official URL allowlists, solution entry-point regexes, and readDoc delegation to Cue2Code's verified language reference tools."
---

# Java and C++ Doc Providers

> [!abstract] At a glance
> `javaReferenceProvider` and `cppReferenceProvider` supply curated stdlib and language-spec indexes that prefetch up to three official Oracle, cppreference, or C++ draft excerpts before a Promptbook turn runs. Strict URL allowlists and LeetCode entry-point regexes isolate each language's reference boundary.

## Responsibility
Implements the concrete `ReferenceLanguageProvider` plugins for **Java 25** (`javaReferenceProvider`) and **C++23** (`cppReferenceProvider`), supplying local curated doc indexes for candidate scoring/prefetch, strict official URL allowlists, solution entry-point regexes, and `readDoc` delegation to Cue2Code's verified language reference tools.

## Provider Resolution Flow

```mermaid
flowchart TD
    Q[Question + EditorChatContext] --> H[Build Lowercased Haystack]
    H --> JAVA[javaReferenceProvider.resolveCandidates]
    H --> CPP[cppReferenceProvider.resolveCandidates]
    JAVA --> JURL[javaReferenceUrl + readJavaReference]
    CPP --> CURL[cppReferenceUrl + readCppReference]
    JURL --> RES[language-reference-research]
    CURL --> RES
    class JAVA,CPP,RES internal-link;
```

## Internal Logic

### `javaReferenceProvider` (`lib/harnesses/reference-help/providers/java.ts`)
- **Identity & Runtime**: `id: "java"`, `displayName: "Java 25"`, `shortName: "Java"`, `fence: "java"`, `defaultVersion: "25"`, `runtimeInfo: { language: "java", editorJava: 25, executionJava: null, editorProfile: "Java 25", executionProfile: null }`.
- **Tool Binding**: Binds `javaReferenceTool` (`read_java_reference`) and `readJavaReference` from `lib/java-reference.ts`.
- **Policy Notes & Solution Patterns**: Warns that the editor profile is Java 25 and LeetCode's runtime support must not be claimed without evidence; defines `solutionEntryPatterns` matching `class Solution` and `public <returnType> <name>(...[]|List<|Map<|TreeNode|ListNode...) {`.
- **URL Allowlist (`isAllowedUrl`)**: Matches `^https://docs\.oracle\.com/(?:en/java/javase/(?:11|17|21|25)/docs/api/|javase/8/docs/api/|javase/specs/jls/se(?:8|11|17|21|25)/html/)/i`.
- **Curated `JAVA_DOC_INDEX` & Scoring**: Covers 38 entries across `java.base/java/util`, `java.lang`, `BigInteger`, `Pattern`, streams/collectors, and JLS chapters, with alias phrases for array manipulation prefetching.
  - `scoreCandidate` builds a lowercased haystack from `question`, `editor?.selection?.text`, and `editor?.cursor?.lineText`, awarding `+10` for word-boundary `title` matches, `+14` for dotted alias matches (e.g., `map.getordefault`), and `+6` for plain alias matches, returning the top 3 candidates as Java 25 `fetchArgs`.

> [!info]- Details: Indexed Java classes and array-manipulation aliases
> - Covers `HashMap`, `LinkedHashMap`, `TreeMap`, `Map`, `HashSet`, `TreeSet`, `Set`, `ArrayList`, `LinkedList`, `List`, `ArrayDeque`, `PriorityQueue`, `Queue`, `Stack`, `BitSet`, `Arrays`, `Collections`, `Comparator`, `Objects`, `Optional`, `Iterator`, `String`, `StringBuilder`, `Character`, `Integer`, `Long`, `Math`, `Comparable`, `Record`, `Stream`/`IntStream`/`Collectors`, and `jls-4`, `jls-10`, `jls-14`, `jls-15`.
> - `Arrays` and `Collections` also index `"reverse array"`, `"reverse an array"`, `"copyofrange"`, `"copy range"`, and `"int[]"`.

### `cppReferenceProvider` (`lib/harnesses/reference-help/providers/cpp.ts`)
- **Identity & Runtime**: `id: "cpp"`, `displayName: "C++23"`, `shortName: "C++"`, `fence: "cpp"`, `defaultVersion: "c++23"`, `runtimeInfo: { language: "cpp", editorProfile: "C++23", executionProfile: null }`.
- **Tool Binding**: Binds `cppReferenceTool` (`read_cpp_reference`) and `readCppReference` from `lib/cpp-reference.ts`.
- **Policy Notes & Solution Patterns**: Matches the C++23 editor profile, sticks to C++23 standard APIs/syntax (calling out features that require C++26), warns against assuming LeetCode runtime support without evidence, and instructs including required headers and iterator/reference invalidation notes; defines `solutionEntryPatterns` for `class Solution` and LeetCode-style signatures taking `vector<`, `string`, `TreeNode`, or `ListNode`.
- **URL Allowlist (`isAllowedUrl`)**: Matches `^https://(?:eel\.is/c\+\+draft/|en\.cppreference\.com/(?:w/)?cpp/)/i`.
- **Curated `CPP_DOC_INDEX` & Scoring**: Covers 36 entries across `cppreference` containers, strings, algorithms/ranges, numeric/bit utilities (`eel.is` draft), and language rules.
  - `scoreCandidate` strips a leading `std::` from `title` for word-boundary matching (`+10` if `bare.length >= 3`), adds `+14` for `::`-qualified aliases and `+6` for bare aliases, and returns up to 3 top-scoring `fetchArgs` with `standard: "c++23"`.

> [!info]- Details: Indexed C++23 documentation entries
> - Containers (`vector`, `unordered_map`, `unordered_map/emplace`, `unordered_set`, `map`, `set`, `deque`, `priority_queue`, `queue`, `stack`, `array`, `span`), strings (`basic_string`, `basic_string_view`, `byte`), algorithms (`sort`, `stable_sort`, `lower_bound`, `upper_bound`, `binary_search`, `nth_element`, `max_element`, `reverse`, `next_permutation`, `ranges/sort`), utilities (`accumulate`, `gcd`, `bit.pow.two`, `pair`, `tuple`, `optional`, `greater`, `distance`, `climits`), and rules (`structured_binding`, `lambda`).

## Relationships
- **Registered by**: [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]] (`registry.ts`)
- **Depends on**: [[components/editor-and-languages/language-reference-research|Language Reference and Research]] (`java-reference`, `cpp-reference`)
