---
type: decision
status: accepted
date: 2026-12-09
related_features:
  - "[[features/editor-and-languages]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/leetcode-bridge-and-catalog]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Six-Language Browser WASM Runtimes and Licensing Compliance Architecture"
summary: "Six zero-companion browser runtimes + LSPs staged under public/runtimes/ (tools/prepare-app.mjs)."
---

# Decision: Chose Six-Language Browser WASM Runtimes and Licensing Compliance Architecture

> [!abstract] At a glance
> All six languages run client-side through open-source WASM LSP workers and execution sandboxes staged outside Turbopack into `public/runtimes/` by `tools/prepare-app.mjs`. Build-time tooling (`tools/generate-third-party-notices.mjs`) bundles verbatim SPDX texts and excludes proprietary CheerpJ and un-licensed third-party code.

## Status
**Accepted**

## Context
Cue2Code originally supported only Java 25 (via CheerpJ `javacs` Web Worker) and C++23 (via local `clangd` child process) and required local JDK/clang++ toolchains for AoC execution. Expanding to **all 6 languages**—**Java 25**, **C++23**, **Python 3.14**, **JavaScript (ES2024)**, **TypeScript 7**, and **Rust**—inside a zero-companion browser architecture introduced three engineering and licensing constraints:
1. **Unlicensed upstream Rust IDE code**: Candidate repo `Frank-III/ra-monaco-astro` had no OSI/FSF license file and therefore could not be copied or redistributed.
2. **Sysroot copyleft notices in C++23 & Java WASM**: `@algoproclub/clangd-wasm` bundles `libstdc++` (`GPL-3.0-or-later WITH GCC-exception-3.1`) and `glibc` (`LGPL-2.1-or-later`) without shipping complete sysroot license notices inside its npm package, and `@live-codes/java-wasm` distributes OpenJDK 25 (`GPL-2.0-only WITH Classpath-exception-2.0`) alongside TeaVM (`Apache-2.0`).
3. **Turbopack / Next 16 WASM bundling hazards**: Importing large `.wasm` packages and Emscripten bundles directly into Next.js client/server module graphs causes build failures and breaks worker script URL resolution.

## Decision
1. **Six zero-companion browser runtimes + LSPs staged under `public/runtimes/` (`tools/prepare-app.mjs`)**:
   - **Java 25**: Zero-companion open-source `@cue2code/java-lsp-wasm` (OpenJDK 25 `javac` compiled via TeaVM `0.14.1` WasmGC + stripped 7,367-class `jdk25-api-stubs.bin`, Apache-2.0 / GPL-2.0-with-CPE; replacing proprietary CheerpJ) with optional `/api/java/lsp` local JDK `javacs` fallback, paired with `@live-codes/java-wasm` TeaVM OpenJDK 25 browser runner (`lib/browser-runtimes/runner.ts`) and local JDK 25+ fallback.
   - **C++23**: Browser-first `@algoproclub/clangd-wasm` SharedWorker (`lib/cpp.ts`, JSPI) with `/api/cpp/lsp` local `clangd` fallback, paired with `@yowasp/clang` (`-std=c++23 -fno-exceptions` + WASI) in `cpp-exec-worker.ts` and local `clang++/g++` fallback.
   - **Python 3.14**: `ty_wasm` + `ruff-wasm-web` worker LSP (`python-lsp-worker.ts`, `lib/browser-lsp/python-engine.ts`) + Pyodide `314.0.8` with pre-loaded `sortedcontainers@2.4.0` (`python-exec-worker.ts`).
   - **JavaScript (ES2024)**: Monaco built-in TS 5.9.3 LanguageService (`allowJs: true`, ES2024, `LEETCODE_JS_TS_DTS`) + QuickJS-NG WASM sandbox pre-loaded with all 10 `@datastructures-js/*` packages and `lodash` (`js-exec-worker.ts`).
   - **TypeScript 7**: `@tsrs/wasm` (`--strict false`, ES2024) worker type-checker (`ts-check-worker.ts`, `lib/browser-lsp/jsts-engine.ts`) + Sucrase TS strip + QuickJS-NG WASM execution.
   - **Rust**: Clean-room `MIT OR Apache-2.0` stdlib/syntax browser LSP upgraded with lazy `rustc.wasm --emit metadata` borrow-checker/type diagnostics (`rust-lsp-worker.ts`), paired with `@cue2code/rustc-wasm` (`toolchains/rustc-wasm/`, `rustc.wasm` + `sysroot-wasip1.bundle`, Cranelift wasm32-wasip1 + `clif2wasm` narrow-int patch + conformance suite + `.github/workflows/build-rustc-wasm.yml` CI builder) in `rust-exec-worker.ts`, with `/api/rust/run` local `rustc` fallback.
2. **Static runtime pipeline outside Turbopack**:
   - Large `.wasm`/runtime dependencies sit in root `devDependencies` and `toolchains/`; `tools/prepare-app.mjs` bundles all browser Web Workers under `lib/browser-runtimes/workers/`, JS libs, TeaVM Java 25 LSP, `rustc.wasm` + `sysroot-wasip1.bundle`, and `@algoproclub/clangd-wasm` / `pyodide` / `@tsrs/wasm` / `@yowasp/clang` / `@live-codes/java-wasm` into gitignored `public/runtimes/`.
   - `next.config.ts` serves `/runtimes/:path*` with `Cache-Control: public, max-age=31536000, immutable` and `Cross-Origin-Resource-Policy: same-origin` while excluding `./public/runtimes/**`, `./toolchains/*/build/**`, and `./toolchains/*/.gradle/**` from server output file tracing.
3. **Repository Licensing & Automated Third-Party Notice Generation (`LICENSE`, `NOTICE`, `LICENSES/`, `tools/generate-third-party-notices.mjs`)**:
   - Cue2Code itself is licensed under `Apache-2.0` via root `LICENSE`, `NOTICE`, `"license": "Apache-2.0"` across root `package.json` and all 9 `packages/*/package.json` workspaces, and a complete `Apache-2.0` text in `toolchains/java-lsp-wasm/LICENSE`. Canonical SPDX verbatim license texts for bundled third-party components live under `LICENSES/`.
   - Generates root `THIRD-PARTY-NOTICES.md`, `public/runtimes/THIRD-PARTY-NOTICES.md`, `public/runtimes/cpp/LICENSES.md` (with full verbatim Apache-2.0, LLVM-exception, MIT, NCSA, GPL-3.0-or-later, GCC-exception-3.1, and LGPL-2.1-or-later texts), `public/runtimes/java/THIRD-PARTY-NOTICES.md` (OpenJDK `GPLv2+CE` & TeaVM `Apache-2.0`), and `public/runtimes/rust/LICENSES.md` (with full verbatim MIT, Apache-2.0, LLVM-exception, and BSD-2-Clause texts), surfaced in Settings -> Connections.
   - Root `THIRD-PARTY-NOTICES.md` also catalogs shipped app & spellcheck dependencies (`APP_PACKAGES`) and transitive distribution notes (`@anthropic-ai/claude-agent-sdk` proprietary notice, `@img/sharp-libvips-*` `LGPL-3.0-or-later`, `caniuse-lite` `CC-BY-4.0`, and external Google Fonts `OFL-1.1`).
   - Root `THIRD-PARTY-NOTICES.md` ends with "Development Tooling (Not Shipped in the App)" (`DEV_TOOLING`: `doctrack` and `unslop`); `public/runtimes/` serves only shipped assets cleanly alongside `/spell/license`.

## Consequences
- All 6 languages work 100% open-source and zero-companion (Level 0) for both browser LSP checks and in-browser compilation/execution without proprietary CheerpJ dependencies, while optional `/api/{cpp,java,rust}/*` routes remain available for local native companions.
- Full legal compliance and source-offer documentation are automatically regenerated on every build and verified by unit (`tests/six-languages.test.ts`) and Playwright E2E checks (`tools/verify-six-languages-e2e.mjs`).
- Untracked research clones under `spikes/browser-runtimes/vendor/` (including `ra-monaco-astro` and broken-symlinked `b-jvm`) are permanently removed and excluded.

## Related Documentation
- [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
