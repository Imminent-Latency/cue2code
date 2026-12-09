---
type: decision
status: accepted
date: 2026-12-09
related_features:
  - editor-and-languages
  - workspace-shell-and-routing
  - advent-of-code-workbench
  - promptbook-reference-help
  - leetcode-bridge-and-catalog
last_updated: 2026-12-09
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/claude
---

# Decision: Chose Six-Language Browser WASM Runtimes and Licensing Compliance Architecture

## Status
**Accepted**

## Context
Cue2Code originally supported only Java 25 (via CheerpJ `javacs` Web Worker) and C++23 (via local `clangd` child process) and required local JDK/clang++ toolchains for AoC execution. Expanding to **all 6 languages**—**Java 25**, **C++23**, **Python 3.14**, **JavaScript (ES2024)**, **TypeScript 7**, and **Rust**—inside a zero-companion browser architecture introduced three engineering and licensing constraints:
1. **Unlicensed upstream Rust IDE code**: Candidate repo `Frank-III/ra-monaco-astro` had no OSI/FSF license file and therefore could not be copied or redistributed.
2. **Sysroot copyleft notices in C++23 & Java WASM**: `@algoproclub/clangd-wasm` bundles `libstdc++` (`GPL-3.0-or-later WITH GCC-exception-3.1`) and `glibc` (`LGPL-2.1-or-later`) without shipping complete sysroot license notices inside its npm package, and `@live-codes/java-wasm` distributes OpenJDK 25 (`GPL-2.0-only WITH Classpath-exception-2.0`) alongside TeaVM (`Apache-2.0`).
3. **Turbopack / Next 16 WASM bundling hazards**: Importing large `.wasm` packages and Emscripten bundles directly into Next.js client/server module graphs causes build failures and breaks worker script URL resolution.

## Decision
1. **Six zero-companion browser runtimes + LSPs staged under `public/runtimes/` (`tools/prepare-app.mjs`)**:
   - **Java 25**: CheerpJ `javacs` LSP (`lib/java.ts`) + `@live-codes/java-wasm` TeaVM OpenJDK 25 browser runner (`lib/browser-runtimes/runner.ts`), with local JDK 25+ as optional AoC fallback.
   - **C++23**: Browser-first `@algoproclub/clangd-wasm` SharedWorker (`lib/cpp.ts`, JSPI) with `/api/cpp/lsp` local `clangd` fallback, paired with `@yowasp/clang` (`-std=c++23 -fno-exceptions` + WASI) in `cpp-exec-worker.ts` and local `clang++/g++` fallback.
   - **Python 3.14**: `ty_wasm` + `ruff-wasm-web` worker LSP (`python-lsp-worker.ts`, `lib/browser-lsp/python-engine.ts`) + Pyodide `314.0.8` with pre-loaded `sortedcontainers@2.4.0` (`python-exec-worker.ts`).
   - **JavaScript (ES2024)**: Monaco built-in TS 5.9.3 LanguageService (`allowJs: true`, ES2024, `LEETCODE_JS_TS_DTS`) + QuickJS-NG WASM sandbox pre-loaded with all 10 `@datastructures-js/*` packages and `lodash` (`js-exec-worker.ts`).
   - **TypeScript 7**: `@tsrs/wasm` (`--strict false`, ES2024) worker type-checker (`ts-check-worker.ts`, `lib/browser-lsp/jsts-engine.ts`) + Sucrase TS strip + QuickJS-NG WASM execution.
   - **Rust**: Clean-room `MIT OR Apache-2.0` stdlib/syntax browser LSP (`rust-lsp-worker.ts`, zero files from `ra-monaco-astro`) + clean `MIT` WASI worker interface (`rust-exec-worker.ts`) paired with local `rustc` (`--edition 2024`) runner in AoC.
2. **Static runtime pipeline outside Turbopack**:
   - All 23 WASM/runtime dependencies sit in root `devDependencies`; `tools/prepare-app.mjs` bundles all 7 Web Workers (`lib/browser-runtimes/workers/*.ts`), JS libs, and `@algoproclub/clangd-wasm` / `pyodide` / `@tsrs/wasm` / `@yowasp/clang` / `@live-codes/java-wasm` into gitignored `public/runtimes/`.
   - `next.config.ts` serves `/runtimes/:path*` with `Cache-Control: public, max-age=31536000, immutable` and `Cross-Origin-Resource-Policy: same-origin` while excluding `./public/runtimes/**` from server output file tracing.
3. **Automated third-party notice generation (`tools/generate-third-party-notices.mjs`)**:
   - Generates root `THIRD-PARTY-NOTICES.md`, `public/runtimes/THIRD-PARTY-NOTICES.md`, `public/runtimes/cpp/LICENSES.md` (LLVM, Emscripten, GNU `libstdc++`, `glibc`), and `public/runtimes/java/THIRD-PARTY-NOTICES.md` (preserving OpenJDK `GPLv2+CE` & TeaVM `Apache-2.0` text), surfaced in Settings -> Connections.

## Consequences
- Every language works zero-companion for LSP checks and in-browser AoC execution (except Rust compilation, which gracefully directs local runs to `rustc` while keeping browser LSP and LeetCode judging active).
- Full legal compliance and source-offer documentation are automatically regenerated on every build and verified by unit (`tests/six-languages.test.ts`) and Playwright E2E checks (`tools/verify-six-languages-e2e.mjs`).
- Untracked research clones under `spikes/browser-runtimes/vendor/` (including `ra-monaco-astro` and broken-symlinked `b-jvm`) are permanently removed and excluded.

## Related Documentation
- [[features/editor-and-languages|Editor and Languages]]
- [[features/advent-of-code-workbench|Advent of Code Workbench]]
- [[features/promptbook-reference-help|Promptbook Reference Help]]
- [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
