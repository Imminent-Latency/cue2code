---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - lib/java-reference.ts
  - lib/java-research.ts
  - lib/cpp-reference.ts
  - lib/cpp-research.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
related:
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "Language Reference and Research"
summary: "Provides allowlisted, cached official documentation readers for Promptbook (read_java_reference, read_cpp_reference) and verified multi-tier research harnesses (JavaResearch, CppResearch) with source-receipt verification for coaching and assessment agents."
---

# Language Reference and Research

> [!abstract] At a glance
> Exposes allowlisted, cached documentation readers (`read_java_reference`, `read_cpp_reference`) for Promptbook alongside `JavaResearch` and `CppResearch` verification harnesses for coaching and assessment agents. Open this note when adjusting URL allowlists, secondary search gates, or source-receipt verification rules.

## Responsibility
Provides allowlisted, cached official documentation readers for Promptbook (`read_java_reference`, `read_cpp_reference`) and verified multi-tier research harnesses (`JavaResearch`, `CppResearch`) with source-receipt verification for coaching and assessment agents.

## Architecture & Key Symbols

### `lib/java-reference.ts` & `lib/cpp-reference.ts` (Promptbook Reference Tools)
- **Response Schemas & Policies**:
  - `javaReferenceSchema` / `cppReferenceSchema`: `{ answer, kind: "reference" | "clarification" | "redirect", topics }` (max 5 topics).
  - `javaReferencePolicy` / `cppReferencePolicy`: Guardrail prompts allowing isolated API/syntax help during timed assessments while redirecting solution/algorithm coaching (`kind: "redirect"`).
- **Java Reference Reader (`lib/java-reference.ts`)**:
  - `javaVersionSchema`: `8 | 11 | 17 | 21 | 25` (defaults to `25`).
  - `javaReferenceUrl` / `readJavaReference` / `clearJavaReferenceCache` / `javaReferenceTool` (`read_java_reference`):
  - `normalizeJavaReferenceInput` maps module names (`document: "java.base"` to `document: "api"` + `<module>/...`) and prepends `java.base/` to bare `java/` or `javax/` paths on SE 11 to 25 before `.html` / JLS path checks on `docs.oracle.com`.
  - Fetches use `redirect: "error"`, a `10s` timeout, `2.5MB` HTML limit, section-anchor slicing (falling back to the class overview with a missing-section note for nonexistent methods such as `Arrays.reverse(int[])`), HTML stripping, `18000`-char cap, and a `200`-entry cache.
- **C++ Reference Reader (`lib/cpp-reference.ts`)**:
  - `cppStandardSchema`: `"c++11" | "c++14" | "c++17" | "c++20" | "c++23" | "c++26"` (defaults to `"c++23"`).
  - `cppReferenceUrl` / `readCppReference` / `clearCppReferenceCache` / `cppReferenceTool` (`read_cpp_reference`):
  - Restricts `source: "standard"` to `https://eel.is/c++draft/{path}` and `source: "cppreference"` to `https://en.cppreference.com/cpp/{path}`. Extracts `<h2/h3>` sections or `t-dcl-begin` declaration tables for `cppreference` and `</section>` for `eel.is`, cached up to `200` entries.

### `lib/java-research.ts` & `lib/cpp-research.ts` (Coaching Research Harnesses)
- **Shared Schemas** (exported from `lib/java-research.ts`): `technicalClaimsSchema` (`claim`, `basis: "documented" | "implementation-derived" | "unverified"`, `sourceIds`, `use: "explanation" | "assessment"`), `researchSearchSchema`, `SearchTier`.
- **`JavaResearch`** (`lib/java-research.ts`, with `researchPolicy`, `researchTools`, `searchDomains`, `allowedSearchResult`, `javaSourceLocation`):
  - Tools: `read_java_reference`, `read_java_source`, `search_java_reference`, `read_secondary_reference`, `resolve_java_symbol`.
  - `read_java_source`: Fetches up to `221` lines from pinned GitHub OpenJDK tags (`jdk8-b132`, `jdk-11+28`, `jdk-17+35`, `jdk-21+35`, `jdk-25+36`).
  - Official search domains: `docs.oracle.com`, dev.java, `openjdk.org`, `github.com/openjdk/jdk*`.
- **`CppResearch`** (`lib/cpp-research.ts`, with `cppResearchPolicy`, `cppResearchTools`, `cppSearchDomains`, `allowedCppSearchResult`, `cppSourceLocation`):
  - Tools: `read_cpp_reference`, `read_cpp_source`, `search_cpp_reference`, `read_secondary_reference`, `resolve_cpp_symbol`.
  - `read_cpp_source`: Fetches up to `221` lines from LLVM `libcxx` (`llvmorg-21.1.0`) or GCC `libstdc++` (`releases/gcc-15.1.0`).
  - Official search domains: `eel.is`, `en.cppreference.com`, `isocpp.org`, `open-std.org`, `libcxx.llvm.org`, `gcc.gnu.org`, `github.com/llvm/llvm-project`, `github.com/gcc-mirror/gcc`.
- **Verification & Budgeting (`handle` / `finish`)**:
  - Call budget starts at `maxCalls = 14` (`grantRecoveryAllowance` caps at `22`), while `resolve_*_symbol` (delegating to `requestJavaSymbol` / `requestCppSymbol` in `lib/agent-symbols.ts`) is capped at `3` calls per reply.
  - **Secondary Gate (`fallback`)**: `read_secondary_reference` and `tier: "secondary"` search (`stackoverflow.com` via Stack Exchange API `2.3`) remain locked until `primaryRead && officialSearch` and an unresolved `reason` (`>= 20` chars) are provided.
  - **Receipt Integrity (`finish`)**: Computes SHA-256 `digest` and `r<uuid8>` IDs on retrieved `ResearchSource`s, supports `inheritedSources`, requires `official-docs` for `"documented"`, `official-source` for `"implementation-derived"`, forbids `"unverified"` or secondary-only sources on `"assessment"` claims, and blocks negative learner outcomes when any claim is `"unverified"`.

## Internal Logic

```mermaid
flowchart TD
    Q[Agent Tool Call] --> P{Primary Tier}
    P -->|Docs| REF[read_java/cpp_reference]
    P -->|Stdlib Source| SRC[read_java/cpp_source]
    P -->|Discovery| SRCH[search_java/cpp_reference]
    P -->|LSP Snapshot| SYM[resolve_java/cpp_symbol]
    REF --> GATE{primaryRead + officialSearch + reason >= 20?}
    SRCH --> GATE
    GATE -->|Unlocked| SEC[read_secondary_reference]
    REF --> FIN[finish: Verify Claims vs Source Receipts]
    SRC --> FIN
    SEC --> FIN
```

## Relationships
- **Depends on**: `lib/agent-symbols.ts` (LSP symbol inspection), `lib/research-types.ts`
