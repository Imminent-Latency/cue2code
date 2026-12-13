---
feature: "[[features/promptbook-reference-help]]"
type: component
files:
  - lib/harnesses/reference-help/providers/python.ts
  - lib/harnesses/reference-help/providers/javascript.ts
  - lib/harnesses/reference-help/providers/typescript.ts
  - lib/harnesses/reference-help/providers/rust.ts
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]]"
related:
  - "[[components/promptbook-reference-help/java-and-cpp-doc-providers|Java and C++ Doc Providers]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "Python, JavaScript, TypeScript and Rust Doc Providers"
  - "Six Language Doc Providers"
summary: "Configures the Python 3.14, JavaScript, TypeScript 7 and Rust Promptbook doc providers, each a createWebDocProvider call with its own tool name, URL allowlist, curated doc index and solution entry patterns."
---

# Python, JavaScript, TypeScript and Rust Doc Providers

## Responsibility
Defines four `ReferenceLanguageProvider` objects for Promptbook: `pythonReferenceProvider`, `javascriptReferenceProvider`, `typescriptReferenceProvider` and `rustReferenceProvider`. The Java and C++ providers are in [[components/promptbook-reference-help/java-and-cpp-doc-providers|Java and C++ Doc Providers]].

## How a provider is built
Each file makes one call to `createWebDocProvider` in `lib/harnesses/reference-help/providers/web-doc-provider.ts`. That factory belongs to the [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]]. The four files hold only configuration: identity strings, a URL regex, a `buildUrl` function, `entries` and `solutionEntryPatterns`. `lib/harnesses/reference-help/registry.ts` registers all four with `registerReferenceProvider`.

| Provider | `id` | `toolName` | `defaultVersion` | `executionProfile` |
|---|---|---|---|---|
| Python | `python` | `read_python_reference` | `python-3.14` | `Pyodide CPython 3.14.2 + sortedcontainers` |
| JavaScript | `javascript` | `read_js_reference` | `es2024` | `QuickJS-NG WASM (ES2024 + @datastructures-js + lodash)` |
| TypeScript | `typescript` | `read_ts_reference` | `ts-7.0` | `Sucrase + QuickJS-NG WASM (--target ES2024 --strict false)` |
| Rust | `rust` | `read_rust_reference` | `rust-2024` | none (`executionProfile: null`) |

The factory builds `runtimeInfo` from the `id`, `editorProfile` and `executionProfile`. The runner sends `runtimeInfo` with each turn.

## URL allowlists and paths
- Python. `PY_ALLOWED_RE` accepts `docs.python.org/3.14/` and `grantjenks.com/docs/sortedcontainers/`. `buildUrl` sends a path that starts with `sortedcontainers/` to `https://grantjenks.com/docs/`. Every other path goes to `https://docs.python.org/3.14/`.
- JavaScript. `JS_ALLOWED_RE` accepts only MDN pages under `developer.mozilla.org/en-US/docs/Web/JavaScript/`.
- TypeScript. `TS_ALLOWED_RE` accepts `www.typescriptlang.org/docs/` and the same MDN prefix. `buildUrl` strips a leading `mdn/` and sends the rest to MDN. Every other path goes to `https://www.typescriptlang.org/docs/`.
- Rust. `RUST_ALLOWED_RE` accepts only `doc.rust-lang.org/std/`.

> [!warning] JavaScript and TypeScript share MDN URLs
> `TS_ALLOWED_RE` matches every URL that `JS_ALLOWED_RE` matches. The runner rejects a tool read when another provider also allows its URL, and the spoiler guard treats such a URL as a cross-language violation. Read from the code and not yet run: a JavaScript or TypeScript MDN page may never count as a verified receipt. No test covers this, because the tests use mock providers.

## Doc indexes
Each `entries` list holds an `id`, `path`, `title` and `aliases` per page.

- Python has 9 entries: `collections`, `heapq`, `bisect`, `functools`, `itertools`, `builtins`, `stdtypes`, `sortedlist` and `sorteddict`.
- JavaScript has 6 entries: `array`, `map`, `set`, `object`, `string` and `math`. The `object` entry points at `Reference/Global_Objects/Object/groupBy`.
- TypeScript has 5 entries: `utility-types`, `everyday-types`, `generics`, `mdn-array` and `mdn-map`.
- Rust has 8 entries: `vec`, `hashmap`, `hashset`, `binaryheap`, `vecdeque`, `btreemap`, `option` and `iterator`.

The factory's `resolveCandidates` scores entries against the question, the selected text and the cursor line. An alias match that contains `.` or `::` adds 14, a plain alias match adds 7, and a title match adds 10. It returns the top 3 entries. `readDoc` rejects a path that contains `..` or starts with a URL scheme.

## Solution entry patterns
`scanAnswerForSpoilers` adds each provider's `solutionEntryPatterns` to its universal patterns. A code block that matches one is flagged as `solution-entry-wrapper`.

- Python matches a class Solution line and a def signature.
- JavaScript matches a var assigned a function expression and a named function declaration.
- TypeScript matches a named function whose parameter list has a type annotation.
- Rust matches an impl Solution block and a pub fn signature.

## Policy notes
`buildReferencePolicy` appends each provider's `policyNotes` to the system prompt.

- Python asks for the time complexity of list, deque, heapq and `SortedList` operations when relevant.
- JavaScript lists the LeetCode globals, such as `MinPriorityQueue` and `Deque`. It mentions subtraction comparison callbacks in sorts and 32-bit versus BigInt arithmetic.
- TypeScript records the LeetCode compiler flags, including `--target ES2024 --strict false`, and the globals `ListNode` and `TreeNode`.
- Rust asks the model to point out ownership and borrowing rules, `Option`/`Result` combinators and `usize` indexing.
