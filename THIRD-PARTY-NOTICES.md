# Third-Party Software Notices (Cue2Code 7-Language Browser Runtimes)

Cue2Code bundles client-side WebAssembly toolchains and libraries across **Java 25**, **C++23**, **Python 3.14**, **JavaScript**, **TypeScript**, **Rust**, and **C# 14 (.NET 10)**. All components listed below are redistributed under permissive or weak-copyleft / classpath-exception OSS licenses.

## Licensing Audit Summary

1. **Rust Clean-Room Compliance (`Frank-III/ra-monaco-astro` Excluded)**: Zero binaries or source files from the unlicensed `ra-monaco-astro` repository are included. Cue2Code uses a clean-room `MIT OR Apache-2.0` Rust Monaco/Worker LSP adapter (`lib/browser-runtimes/workers/rust-lsp-worker.ts`) and `@cue2code/rustc-wasm` (`MIT`, <https://github.com/AngelOnFira/wasm-rustc> + `MIT OR Apache-2.0` Rust sysroot + Apache-2.0/MIT Cranelift/Waffle/WASI) — full notices in [`public/runtimes/rust/LICENSES.md`](runtimes/rust/LICENSES.md).
2. **C++23 `clangd-wasm` Sysroot Notices Populated**: `@algoproclub/clangd-wasm@0.2.0` omitted its populated GNU sysroot notice files inside `LICENSES/`. Complete LLVM (`Apache-2.0 WITH LLVM-exception`), Emscripten (`MIT OR NCSA`), GNU `libstdc++` (`GPL-3.0-or-later WITH GCC-exception-3.1`), and `glibc` (`LGPL-2.1-or-later`) notices and upstream source links are explicitly provided in [`public/runtimes/cpp/LICENSES.md`](runtimes/cpp/LICENSES.md).
3. **Java 25 Open-Source Stack (`Apache-2.0` + `GPL-2.0 WITH Classpath-exception-2.0`)**: `@cue2code/java-lsp-wasm` (TeaVM 0.14.1 WasmGC + OpenJDK 25 `jdk.compiler` & stripped `java.base` API stubs) replaces CheerpJ with 100% open-source self-hosted assets; `@live-codes/java-wasm@0.1.0` (`TeaVM` `Apache-2.0` + OpenJDK 25 `GPL-2.0 WITH Classpath-exception-2.0`) upstream notice is preserved in [`public/runtimes/java/THIRD-PARTY-NOTICES.md`](runtimes/java/THIRD-PARTY-NOTICES.md).
4. **Pyodide Weak Copyleft (`MPL-2.0`)**: Unmodified Pyodide runtime artifacts are served under `/runtimes/python/pyodide/` without modification; upstream source is <https://github.com/pyodide/pyodide>.
5. **English Spellcheck Dictionary (`(MIT AND BSD)`)**: SCOWL `en_US` Hunspell dictionary and compiled `nspell` worker notices are served beside the dictionary at [`/spell/license`](/spell/license) and `/spell/worker.js.LEGAL.txt`.

## Package Inventory

| Package / Component | Language Track | Version | Verified License | Upstream Source | Notes |
|---|---|---:|---|---|---|
| `pyodide` | Python 3.14 | `314.0.8` | `MPL-2.0 (Pyodide) + PSF-2.0 (CPython stdlib) + MIT/NCSA (Emscripten)` | <https://github.com/pyodide/pyodide> | Unmodified upstream runtime assets self-hosted under public/runtimes/python/pyodide/. |
| `ty_wasm` | Python 3.14 LSP | `0.0.0` | `MIT` | <https://github.com/astral-sh/ty> | Astral ty Python type checker & LSP WebAssembly module. |
| `@astral-sh/ruff-wasm-web` | Python 3.14 Lint | `0.17.6` | `MIT` | <https://github.com/astral-sh/ruff> | Astral ruff Python linter & syntax checker WebAssembly module. |
| `sortedcontainers` | Python 3.14 Stdlib Extension | `2.4.0` | `Apache-2.0` | <https://github.com/grantjenks/python-sortedcontainers> | Pure-Python SortedList / SortedDict / SortedSet mounted in Pyodide /site-packages. |
| `quickjs-emscripten` | JavaScript / TypeScript Exec | `0.32.0` | `MIT` | <https://github.com/justjake/quickjs-emscripten> | Emscripten WASM bindings for QuickJS-NG. |
| `@jitl/quickjs-ng-wasmfile-release-sync` | JavaScript / TypeScript Exec | `0.32.0` | `MIT` | <https://github.com/quickjs-ng/quickjs> | QuickJS-NG ES2024 JavaScript engine compiled to WebAssembly. |
| `sucrase` | TypeScript Transpile | `3.35.1` | `MIT` | <https://github.com/alangpierce/sucrase> | Fast TypeScript syntax stripping for single-file execution. |
| `esbuild-wasm` | JS / TS Multi-File Bundler | `0.28.2` | `MIT` | <https://github.com/evanw/esbuild> | Optional multi-file ES module bundler for browser JS/TS projects. |
| `@tsrs/wasm` | TypeScript 7 Checker | `7.1.0-rc.2` | `Apache-2.0` | <https://github.com/oxc-project/tsrs> | Rust port targeting TypeScript 7 compiler diagnostics in WebAssembly. |
| `monaco-editor` | Editor & Built-in TS 5.9.3 LSP | `0.57.0` | `MIT` | <https://github.com/microsoft/monaco-editor> | Bundles Microsoft TypeScript 5.9.3 (Apache-2.0) LanguageService for instant JS/TS completions & hover. |
| `lodash` | JS / TS LeetCode Runtime Lib | `4.17.21` | `MIT` | <https://github.com/lodash/lodash> | Exposed on globalThis._ matching LeetCode Node 26 environment. |
| `@datastructures-js/priority-queue` | JS / TS LeetCode Runtime Lib | `6.3.5` | `MIT` | <https://github.com/datastructures-js/priority-queue> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/heap` | JS / TS LeetCode Runtime Lib | `4.3.7` | `MIT` | <https://github.com/datastructures-js/heap> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/queue` | JS / TS LeetCode Runtime Lib | `4.3.0` | `MIT` | <https://github.com/datastructures-js/queue> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/deque` | JS / TS LeetCode Runtime Lib | `1.0.8` | `MIT` | <https://github.com/datastructures-js/deque> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/stack` | JS / TS LeetCode Runtime Lib | `3.1.6` | `MIT` | <https://github.com/datastructures-js/stack> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/linked-list` | JS / TS LeetCode Runtime Lib | `6.1.4` | `MIT` | <https://github.com/datastructures-js/linked-list> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/set` | JS / TS LeetCode Runtime Lib | `4.2.2` | `MIT` | <https://github.com/datastructures-js/set> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/binary-search-tree` | JS / TS LeetCode Runtime Lib | `5.4.0` | `MIT` | <https://github.com/datastructures-js/binary-search-tree> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/trie` | JS / TS LeetCode Runtime Lib | `4.2.3` | `MIT` | <https://github.com/datastructures-js/trie> | LeetCode Node 26 built-in data structures library. |
| `@datastructures-js/graph` | JS / TS LeetCode Runtime Lib | `5.3.1` | `MIT` | <https://github.com/datastructures-js/graph> | LeetCode Node 26 built-in data structures library. |
| `@algoproclub/clangd-wasm` | C++23 Browser LSP | `0.2.0` | `Apache-2.0 WITH LLVM-exception` | <https://github.com/algoproclub/clangd-wasm> | Apache-2.0 WITH LLVM-exception; bundled headers.data includes Ubuntu GCC 15.2 libstdc++ (GPLv3 WITH GCC-exception-3.1) and glibc (LGPL-2.1) headers — full notices in public/runtimes/cpp/LICENSES.md. |
| `@yowasp/clang` | C++23 Browser Compiler/Exec | `22.0.0-git20695-13` | `ISC` | <https://codeberg.org/YoWASP/clang> | ISC wrapper bundling LLVM/Clang/libc++ (Apache-2.0 WITH LLVM-exception) compiled to wasm32-unknown-wasip1. |
| `@bjorn3/browser_wasi_shim` | C++23 & Rust WASI Shim | `0.4.2` | `MIT OR Apache-2.0` | <https://github.com/bjorn3/browser_wasi_shim> | Pure JS WASI preview1 filesystem and stdio host for browser WASM execution. |
| `@live-codes/java-wasm` | Java 25 Browser Exec | `0.1.0` | `Apache-2.0 (TeaVM) + GPLv2 WITH Classpath-exception-2.0 (OpenJDK 25 javac/classlib)` | <https://github.com/live-codes/java-wasm> | Full TeaVM & OpenJDK 25 notice copied to public/runtimes/java/THIRD-PARTY-NOTICES.md. |
| `@cue2code/java-lsp-wasm` | Java 25 Browser LSP | `0.1.0` | `Apache-2.0 (TeaVM 0.14.1 + shims) + GPL-2.0-only WITH Classpath-exception-2.0 (OpenJDK 25 javac & java.base stubs)` | <https://github.com/Vsprocessing/teavm-javac> | Compiles OpenJDK 25 jdk.compiler to WasmGC with stripped java.base API stubs (see public/runtimes/java/THIRD-PARTY-NOTICES.md). |
| `@cue2code/dotnet-wasm` | C# 14 (.NET 10) Browser LSP & Exec | `0.1.0` | `Apache-2.0 (Cue2Code wrappers) + MIT (.NET 10 runtime, BCL refs & Roslyn Microsoft.CodeAnalysis.CSharp)` | <https://github.com/dotnet/roslyn> | Compiles Roslyn Microsoft.CodeAnalysis.CSharp on single-threaded .NET 10 browser-wasm (see public/runtimes/csharp/LICENSES.md). |

## Rust Zero-Companion Toolchain (`MIT` / `MIT OR Apache-2.0`)

- **Rust Browser LSP Worker** (`lib/browser-runtimes/workers/rust-lsp-worker.ts`): `MIT OR Apache-2.0` (Cue2Code clean-room implementation; zero assets copied from `ra-monaco-astro`).
- **Rust Execution Runner** (`@cue2code/rustc-wasm`, `lib/browser-runtimes/workers/rust-exec-worker.ts`): `MIT`, running `AngelOnFira/wasm-rustc@artifacts-test-7` (`MIT`, <https://github.com/AngelOnFira/wasm-rustc>, Rust `std` `MIT OR Apache-2.0`) with `@bjorn3/browser_wasi_shim` (`MIT OR Apache-2.0`). Full notices in `public/runtimes/rust/LICENSES.md`.

## Application & Spellcheck Dependencies

| Package / Component | Purpose | Version | Verified License | Upstream Source | Notes |
|---|---|---:|---|---|---|
| `dictionary-en` | Spellcheck dictionary (SCOWL en_US Hunspell) | `4.0.0` | `(MIT AND BSD)` | <https://github.com/wooorm/dictionaries> | Full upstream SCOWL notice is staged alongside dictionary files in `public/spell/license`. |
| `nspell` | Hunspell spellchecker engine | `2.1.5` | `MIT` | <https://github.com/wooorm/nspell> | Bundled into `public/spell/worker.js` with banner notice in `public/spell/worker.js.LEGAL.txt`. |
| `next` | React full-stack framework | `16.4.5` | `MIT` | <https://github.com/vercel/next.js> | App Router, server routes, and static asset serving. |
| `react` | UI rendering library | `19.3.1` | `MIT` | <https://github.com/facebook/react> | Client and server React runtime. |
| `react-dom` | DOM renderer for React | `19.3.1` | `MIT` | <https://github.com/facebook/react> | Browser DOM bindings for React. |
| `@mantine/core` | UI component library | `9.7.5` | `MIT` | <https://github.com/mantinedev/mantine> | Core inputs, modals, menus, tabs, and dark theme primitives. |
| `@mantine/hooks` | UI state & DOM hooks | `9.7.5` | `MIT` | <https://github.com/mantinedev/mantine> | Companion hooks for `@mantine/core`. |
| `@monaco-editor/loader` | Monaco loader wrapper | `1.7.0` | `MIT` | <https://github.com/suren-atoyan/monaco-react> | Loads self-hosted Monaco assets from `public/monaco/vs`. |
| `dompurify` | HTML sanitizer | `3.4.17` | `(MPL-2.0 OR Apache-2.0)` | <https://github.com/cure53/DOMPurify> | Dual-licensed MPL-2.0 OR Apache-2.0; Cue2Code elects Apache-2.0. |
| `lucide-react` | UI icon set | `1.69.0` | `ISC` | <https://github.com/lucide-icons/lucide> | Permissive ISC icon components. |
| `react-markdown` | Markdown renderer | `10.1.0` | `MIT` | <https://github.com/remarkjs/react-markdown> | Renders coach, review, and Promptbook prose safely. |
| `remark-gfm` | GitHub Flavored Markdown plugin | `4.0.1` | `MIT` | <https://github.com/remarkjs/remark-gfm> | GFM tables, task lists, and strikethrough support. |
| `remark-math` | Markdown math parser plugin | `6.0.0` | `MIT` | <https://github.com/remarkjs/remark-math> | Parses inline ($...$) and display ($$...$$) LaTeX math syntax in CoachText. |
| `rehype-katex` | KaTeX rehype renderer plugin | `7.0.1` | `MIT` | <https://github.com/remarkjs/remark-math> | Converts parsed math nodes into KaTeX HTML/MathML output. |
| `katex` | LaTeX math typesetting library | `0.19.1` | `MIT` | <https://github.com/KaTeX/KaTeX> | Renders mathematical notation and complexity expressions cleanly across themes. |
| `modern-screenshot` | Client DOM screenshot capture | `4.7.0` | `MIT` | <https://github.com/qq15725/modern-screenshot> | Local bug-report screenshot helper in `components/report-problem.tsx`. |
| `idb` | IndexedDB promise wrapper | `8.0.4` | `ISC` | <https://github.com/jakearchibald/idb> | Powers `duoleetcode-recovery` and `c2c-problem-cache` IndexedDB stores. |
| `zod` | Runtime schema validation | `4.6.7` | `MIT` | <https://github.com/colinhacks/zod> | Validates API payloads, snapshots, settings, and structured outputs. |
| `@pydantic/monty` | Sandboxed Python coach runtime | `1.7.0` | `MIT AND Python-2.0.1 AND Apache-2.0` | <https://github.com/pydantic/monty> | Executes structured reflection notebook scripts in a sandboxed interpreter. |
| `@agentclientprotocol/codex-acp` | ACP adapter for OpenAI Codex | `2.10.0` | `Apache-2.0` | <https://github.com/zed-industries/codex-acp> | Spawns local Codex ACP sessions when configured by the user. |
| `@agentclientprotocol/claude-agent-acp` | ACP adapter for Claude Code | `0.110.1` | `Apache-2.0` | <https://github.com/zed-industries/claude-agent-acp> | Apache-2.0 adapter; pulls proprietary transitive dependency `@anthropic-ai/claude-agent-sdk` (see Transitive & External Distribution Notes). |

## Transitive & External Distribution Notes

- **Proprietary Transitive SDK (`@anthropic-ai/claude-agent-sdk`)**: Pulled in as a transitive dependency of `@agentclientprotocol/claude-agent-acp` (`Apache-2.0`). Its package license states `© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements outlined here: https://code.claude.com/docs/en/legal-and-compliance.` End users install it from npm when setting up from source; do **not** redistribute standalone archives or container images containing pre-bundled `node_modules/@anthropic-ai/claude-agent-sdk` without verifying Anthropic's distribution terms.
- **LGPL-3.0 Image Codecs (`@img/sharp-libvips-*`)**: Optional native transitive dependencies pulled in by `next` for `next/image`. If distributing packaged builds that bundle `node_modules/`, preserve the LGPL-3.0 notices and relinkability requirements.
- **Build-Time Browser Data (`caniuse-lite`)**: Transitive `CC-BY-4.0` dependency used by `next`/Browserslist during compilation; attribution to Alexis Deveria / Can I Use (<https://github.com/browserslist/caniuse-lite>).
- **Atelier & Base2Tone Color Schemes (`atelierbram/syntax-highlighting`)**: `MIT` License, Copyright (c) Bram de Haan (<https://github.com/atelierbram/syntax-highlighting>). All 10 Atelier schemes (Dark and Light) and 10 Base2Tone Dark palettes are ported into `packages/code-editor/src/themes.ts`.
- **External Web Fonts**: UI fonts (`DM Sans`, `Manrope`) via `app/globals.css` under `OFL-1.1`, plus optional monospace editor fonts loaded on demand from Google Fonts (`JetBrains Mono`, `Fira Code`, `Cascadia Code`, `IBM Plex Mono`, `Source Code Pro`, `Geist Mono`, `Roboto Mono`, `Inconsolata`, `Ubuntu Mono` under `OFL-1.1` / `Apache-2.0` / `Ubuntu Font License 1.0`); zero font binaries are vendored in this repository.

## Development Tooling (Not Shipped in the App)

| Component | Purpose | Version | Verified License | Upstream Source | Notes |
|---|---|---:|---|---|---|
| `doctrack` | Repository knowledge graph & LSP validation skill | `4.0.0` | `MIT` | <https://github.com/liamstar97/doctrack> | Skill definition and references kept under `.agents/skills/doctrack/`. |
| `unslop` | Interface copy and general writing | `2026-12-13 snapshot` | `MIT` | <https://github.com/cursor/plugins/tree/main/pstack/skills/unslop> | By Lauren Tan. See `.agents/skills/unslop/LICENSE` and the source note in `SKILL.md`. |
