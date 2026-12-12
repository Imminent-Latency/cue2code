# Third-Party Software Notices (Cue2Code 6-Language Browser Runtimes)

Cue2Code bundles client-side WebAssembly toolchains and libraries across **Java 25**, **C++23**, **Python 3.14**, **JavaScript**, **TypeScript**, and **Rust**. All components listed below are redistributed under permissive or weak-copyleft / classpath-exception OSS licenses.

## Licensing Audit Summary

1. **Rust Clean-Room Compliance (`Frank-III/ra-monaco-astro` Excluded)**: Zero binaries or source files from the unlicensed `ra-monaco-astro` repository are included. Cue2Code uses a clean-room `MIT OR Apache-2.0` Rust Monaco/Worker LSP adapter (`lib/browser-runtimes/workers/rust-lsp-worker.ts`) and `@cue2code/rustc-wasm` (`MIT`, <https://github.com/AngelOnFira/wasm-rustc> + `MIT OR Apache-2.0` Rust sysroot + Apache-2.0/MIT Cranelift/Waffle/WASI) — full notices in [`public/runtimes/rust/LICENSES.md`](runtimes/rust/LICENSES.md).
2. **C++23 `clangd-wasm` Sysroot Notices Populated**: `@algoproclub/clangd-wasm@0.2.0` omitted its populated GNU sysroot notice files inside `LICENSES/`. Complete LLVM (`Apache-2.0 WITH LLVM-exception`), Emscripten (`MIT OR NCSA`), GNU `libstdc++` (`GPL-3.0-or-later WITH GCC-exception-3.1`), and `glibc` (`LGPL-2.1-or-later`) notices and upstream source links are explicitly provided in [`public/runtimes/cpp/LICENSES.md`](runtimes/cpp/LICENSES.md).
3. **Java 25 Open-Source Stack (`Apache-2.0` + `GPL-2.0 WITH Classpath-exception-2.0`)**: `@cue2code/java-lsp-wasm` (TeaVM 0.14.1 WasmGC + OpenJDK 25 `jdk.compiler` & stripped `java.base` API stubs) replaces CheerpJ with 100% open-source self-hosted assets; `@live-codes/java-wasm@0.1.0` (`TeaVM` `Apache-2.0` + OpenJDK 25 `GPL-2.0 WITH Classpath-exception-2.0`) upstream notice is preserved in [`public/runtimes/java/THIRD-PARTY-NOTICES.md`](runtimes/java/THIRD-PARTY-NOTICES.md).
4. **Pyodide Weak Copyleft (`MPL-2.0`)**: Unmodified Pyodide runtime artifacts are served under `/runtimes/python/pyodide/` without modification; upstream source is <https://github.com/pyodide/pyodide>.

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

## Rust Zero-Companion Toolchain (`MIT` / `MIT OR Apache-2.0`)

- **Rust Browser LSP Worker** (`lib/browser-runtimes/workers/rust-lsp-worker.ts`): `MIT OR Apache-2.0` (Cue2Code clean-room implementation; zero assets copied from `ra-monaco-astro`).
- **Rust Execution Runner** (`@cue2code/rustc-wasm`, `lib/browser-runtimes/workers/rust-exec-worker.ts`): `MIT`, running `AngelOnFira/wasm-rustc@artifacts-test-7` (`MIT`, <https://github.com/AngelOnFira/wasm-rustc>, Rust `std` `MIT OR Apache-2.0`) with `@bjorn3/browser_wasi_shim` (`MIT OR Apache-2.0`). Full notices in `public/runtimes/rust/LICENSES.md`.

## Development Tooling (Not Shipped in the App)

| Component | Purpose | Version | Verified License | Upstream Source | Notes |
|---|---|---:|---|---|---|
| `unslop` | Agent skill for UI polish | `8091f22aaf30` | `CC-BY-4.0` | <https://github.com/heydamir/unslop> | By Damir Sokolovsky ([@heydamir](https://x.com/heydamir)). Unmodified copy of `skills/unslop` in `.agents/skills/unslop/`, with the licence text and provenance beside it. Used by `.agents/skills/ui-polish/`. |
