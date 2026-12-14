---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - toolchains/java-lsp-wasm/lsp/src/main/java/com/cue2code/javalsp/JavaFormatter.java
  - toolchains/java-lsp-wasm/lsp/src/main/java/com/cue2code/javalsp/JsonUtil.java
  - toolchains/java-lsp-wasm/lsp/src/main/java/org/teavm/javac/FileData.java
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/editor-and-languages/java-browser-lsp|Java Browser LSP]]"
related:
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
  - "[[decisions/version-java-lsp-for-local-setup|Version the Java browser bundle for local setup]]"
aliases:
  - "Java LSP WasmGC Helpers"
summary: "Provides the reflection-free JSON parser, brace-indentation formatter, and in-memory JavaFileObject adapter compiled into the @cue2code/java-lsp-wasm TeaVM WasmGC binary."
---

# Java LSP WasmGC Helpers

> [!abstract] At a glance
> Holds the three Java support classes inside `toolchains/java-lsp-wasm/` that TeaVM WasmGC compiles alongside `JavaLspCore`: a reflection-free JSON codec (`JsonUtil`), a comment-aware formatter (`JavaFormatter`), and the in-memory `JavaFileObject` wrapper (`FileData`). Open this note when modifying Wasm-safe serialization, formatting, or virtual workspace URIs.

## How it works

```mermaid
flowchart LR
    FD[FileData JavaFileObject] --> CORE[components/editor-and-languages/java-browser-lsp|Java Browser LSP]
    JF[JavaFormatter] --> CORE
    JU[JsonUtil] --> CORE
    class CORE internal-link;
```

- `FileData` (`org.teavm.javac`) implements `javax.tools.JavaFileObject` in memory (`byte[] data`, `isJavaBase`, `realPath`), mapping project files to `file:///files/project/` URIs.
- `JsonUtil` (`com.cue2code.javalsp`) serializes escaped strings and LSP ranges without Java reflection so TeaVM dead-code elimination keeps the WasmGC binary small.
- `JavaFormatter` (`com.cue2code.javalsp`) re-indents Java source line by line while tracking block comments (`/* ... */`), string/char literals, and Java text blocks (`"""..."""`) verbatim.

## Key Symbols

| Symbol | File | Role |
| --- | --- | --- |
| `JavaFormatter.formatDocument` | `toolchains/java-lsp-wasm/lsp/src/main/java/com/cue2code/javalsp/JavaFormatter.java` | Computes brace-depth indentation using tabs or spaces without altering text blocks. |
| `JsonUtil.quote` | `toolchains/java-lsp-wasm/lsp/src/main/java/com/cue2code/javalsp/JsonUtil.java` | Escapes JSON strings (`\n`, `\r`, `\t`, control characters) without reflection. |
| `JsonUtil.rangeJson` | `toolchains/java-lsp-wasm/lsp/src/main/java/com/cue2code/javalsp/JsonUtil.java` | Formats a 0-based LSP `{ start, end }` JSON range payload. |
| `JsonUtil.parse` | `toolchains/java-lsp-wasm/lsp/src/main/java/com/cue2code/javalsp/JsonUtil.java` | Parses JSON objects, arrays, strings, booleans, null, and numbers via `Parser`. |
| `FileData` | `toolchains/java-lsp-wasm/lsp/src/main/java/org/teavm/javac/FileData.java` | Backs virtual `javac` files with byte arrays and `file:///files/project/` URIs. |

## Relationships

- Used directly by `JavaLspCore` and `JavaLspLib`, documented in [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]].
