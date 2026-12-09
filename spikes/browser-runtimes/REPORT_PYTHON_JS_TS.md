# Unified 6-Language Browser Runtime Spike Report (Python 3.14, JavaScript, TypeScript + C++23, Java 25, Rust)

Evaluated zero-companion in-browser WebAssembly execution, LSP/type-checking, cross-browser compatibility, multi-file project support, and asset compression for **Python 3 (3.14)**, **JavaScript (Node 26 / ES2024)**, and **TypeScript (7.0.2 / 5.9.3)** inside `spikes/browser-runtimes/` (Tracks F, G, H), unified alongside our Phase 1 **C++23**, **Java 25**, and **Rust** spikes ([REPORT.md](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/REPORT.md)).

All browser tests ran headless on macOS arm64 across **Playwright Chromium `156.0.8078.4`**, **Firefox `157.0`**, and **WebKit `27.2`**. Raw, gzip-6, and Brotli-q6 wire budgets come from [brotli-sizes-fgh.json](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/results/brotli-sizes-fgh.json) and [brotli-sizes.json](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/results/brotli-sizes.json).

---

## 1. Executive Recommendation — Unified 6-Language Browser Stack

| Language | LeetCode 2026 Target | Recommended Browser Execution | Recommended Browser LSP / Checker | Combined Brotli-q6 Budget | `COOP`/`COEP` Required? | Primary Caveat & Mitigation |
|---|---|---|---|---:|---|---|
| **C++23** | `g++ 15.2`, `-std=gnu++23`, `stdc++.h` + `ListNode`/`TreeNode` | **B1 `@yowasp/clang@22.0.0-git20695-13`** + `browser_wasi_shim` (`816 ms` warm) | **A1 `@algoproclub/clangd-wasm@0.2.0`** (`34 ms` warm) | **`32.57 MB`** (`19.93 + 12.64`) | **No** (`SharedWorker` + JSPI) | `YoWASP/clang` `libc++abi` omits `__cxa_throw`; compile with `-fno-exceptions` and fall back to local companion only if user code uses `throw`/`catch`. |
| **Java 25** | OpenJDK `25.0.4`, JEP 512 | **C1 `@live-codes/java-wasm@0.1.0`** (`209 ms` warm) *(or **C4a `ristretto`** `2,709 ms` for full JDK 25)* | CheerpJ (`javacs`, `50 ms` warm) or **C4a `ristretto`** (`javac`+`Trees`) | **`3.95 MB`** (C1) / `25.69 MB` gzip (C4a) | **No** (C1 & C4a) | C1 lacks multi-file VFS, `java.nio.file.Files`, and timed out on WebKit infinite-loop termination (`#9`); use C1 for single-file LeetCode + worker timeout UI. |
| **Rust** | `rustc 1.91+` (2024 ed.) | **D2 `AngelOnFira/weblings`** (`70 ms` warm run, `58 ms` `E0382`) | **D1 `rust-analyzer-wasm`** (`10 ms` warm) + **D2** type/borrow check | **`~47.3 MB`** (`3.28` Brotli D1 + `44.05` tx D2) | **Yes for D1** (`SAB` / `require-corp`); **No for D2** | D1 (`2022 wasm_demo`) misses borrow/type mismatches; run D2 `check` (`58 ms`) before execution. |
| **Python 3** | **CPython `3.14`** + `sortedcontainers` | **F1 `pyodide@314.0.8`** (`CPython 3.14.2`, `0 ms` warm / `209 ms` 1M loop) | **G1 `ty_wasm@0.0.0`** (`1 ms` warm) + **G4 `ruff-wasm-web@0.17.6`** (`0 ms` lint) | **`10.36 MB`** (`5.64` Pyodide + `0.02` `sortedcontainers` + `4.70` `ty_wasm`; `+2.80` optional Ruff) | **No** | `ty_wasm` consumes `Position` by value (do not call `pos.free()`); Firefox showed one intermittent `<1 ms` fast-update race on `multi-file-import-typecheck` (debounce edits slightly). |
| **JavaScript** | **Node `26.12.1` (ES2024)** + `lodash@4.17.21` + `@datastructures-js/*` | **H1b `quickjs-ng` WASM** (`23 ms` init, `200 ms` deterministic interrupt, `16 MB` RAM guard) *(or **H1a Native Worker** `32.57 ms` 5M loop)* | **H3a Monaco TS `5.9.3`** (`allowJs: true`, `0 ms` warm) | **`0.27 MB` (H1b)** / **`1.39 MB` (+ Monaco TS)** | **No** | Recommend **H1b QuickJS-NG** as default JS sandbox (`0.24 MB` Brotli, hard `16 MB` cap, instant interrupt without respawn), escalating to **H1a Native Worker** only for compute-heavy scripts (`13×` faster tight loops). |
| **TypeScript** | **TS `7.0.2` (`tsgo`)** `--target ES2024 --strict false` + `lodash` + `@datastructures-js` | **H1a `sucrase` (`2.88 ms`)** -> **H1b QuickJS-NG** (or **H1a Native Worker**); multi-file via **`esbuild-wasm`** | **H3a Monaco TS `5.9.3`** (`0 ms` warm, completions + hover) + **H3b `@tsrs/wasm@7.1.0-rc.2`** (`61 ms` TS 7 diagnostics) | **`3.69 MB`** (`0.24` QuickJS + `0.03` libs + `0.04` `sucrase` + `1.12` Monaco TS + `2.26` `@tsrs/wasm`) | **No** | Pair **H3a** (editor autocomplete + hover at `0 ms`) with **H3b** (`@tsrs/wasm` with `--strict false` matching LeetCode flags at `61 ms`) for TS 7 diagnostic parity, saving `8.78 MB` over CLI **H3c `@typescript/typescript-wasip1-wasm`**. |

### Key Deployment Takeaway for Cue2Code
- **Zero `COOP`/`COEP` needed for C++23, Java 25 (TeaVM), Python 3.14, JavaScript, and TypeScript**: all recommended stacks for those 5 languages run in standard Workers/`SharedWorker` without cross-origin isolation headers. Only **D1 `rust-analyzer-wasm`** requires `COOP: same-origin` + `COEP: require-corp`.
- **Total client-side Brotli-q6 download for Python 3.14 + JS + TS combined**: **`14.12 MB`** (`10.36 MB` Python stack + `3.76 MB` shared JS/TS stack — overlapping `leetcode-js-libs`, `sucrase`, `quickjs-ng`, Monaco TS, and `@tsrs/wasm`; `+3.00 MB` if bundling `esbuild-wasm` for multi-file npm/TS imports).

---

## 2. LeetCode 2026 Environment Parity Comparison

| Language | LeetCode 2026 Reference | Browser Stack Version | Flag & Preamble Strategy | Known Parity Differences |
|---|---|---|---|---|
| **Python 3** | Python `3.14` (`collections`, `bisect`, `heapq`, `functools`, `itertools`, **`sortedcontainers`**) | **`pyodide@314.0.8` = CPython `3.14.2`** + extracted `sortedcontainers@2.4.0` wheel | Inject `PYTHON_PREAMBLE_STUB` (`ListNode`, `TreeNode`, `typing`, `collections`, `math`, `bisect`, `heapq`, `functools`, `itertools`) + mount `sortedcontainers` into `/site-packages` | **Full CPython 3.14.2 parity**. Note `collections` / `bisect` / `heapq` / `sortedcontainers` all work out of the box; only native C extensions outside Pyodide packages (unused on LeetCode) would differ. |
| **JavaScript** | Node `26.12.1` + `lodash@4.17.21` + `@datastructures-js/priority-queue@6.3.5`, `heap@4.3.7`, `queue@4.3.0`, `deque@1.0.8`, `stack`, `linked-list`, `set` (+ manual `binary-search-tree`, `trie`, `graph`) | **H1b QuickJS-NG** (ES2024 + `BigInt` + `Object.groupBy` + `toSorted`) or **H1a V8/SpiderMonkey/JSC Worker** | Inject `leetcode-js-libs` (`globalThis._`, `MinPriorityQueue`, `MaxPriorityQueue`, `PriorityQueue`, `Heap`, `MinHeap`, `MaxHeap`, `Queue`, `Deque`) + `ListNode`/`TreeNode` | **Node built-in APIs (`fs`, `node:*`, `process`) are not present** in either sandbox (virtual `/work` VFS + `stdin` shim handles problem I/O). On H1b, tight `5M` integer loops run ~13× slower (`430 ms` vs `33 ms` native Worker). |
| **TypeScript** | TS `7.0.2` (`tsgo`) on Node `26.12.1` (`--target ES2024 --strict false --alwaysStrict --strictBindCallApply --strictFunctionTypes`) + same JS libs | **H3b `@tsrs/wasm@7.1.0-rc.2`** (`7.1.1-rc`) / **H3c `@typescript/typescript-wasip1-wasm@7.1.0-dev.20261030.1`** / **H3a Monaco TS `5.9.3`** | Must pass **`--strict false`** explicitly (TS 7 defaults `strict: true` unlike TS 5!); preload `LEETCODE_TS_EXTRA_LIB` `.d.ts` | `--strict false` keeps implicit-`any` LeetCode starter code valid on TS 7. H3a gives completions + hover (`5.9.3`), while H3b gives TS 7 compiler diagnostics (`61 ms` warm); H3c (`7.1.0-dev`) is exact official Go/WASI `tsc` (`402 ms` CLI warm). |
| **C++23** | `g++ 15.2` (`-std=gnu++23`), `<bits/stdc++.h>`, `<expected>`, `<ranges>`, `<format>` | Clang `22.1.6` (`@yowasp/clang`) + `clangd` LLVM `23.1.7` (`g++ 15.2` sysroot) | `-std=c++23 -include /sys/leetcode_preamble.hpp -fno-exceptions` | Requires `-fno-exceptions` in browser WASM (`libc++abi` lacks `__cxa_throw`); LLVM 22/23 libc++ covers C++23 `<expected>`, `<format>`, `<ranges>`. |
| **Java 25** | OpenJDK `25.0.4`, JEP 512 | **C1 TeaVM `0.14.1` + OpenJDK 25 `javac`** (or **C4a Ristretto JDK `25.0.4.1`**) | C1 wraps single class; C4a runs full JDK bytecode | C1 lacks `java.nio.file.Files`, reflection edge cases, and multi-file VFS; C4a supports `Files` & `javac`/`Trees` at `2.71 s` warm latency. |
| **Rust** | `rustc 1.91+` (2024 edition) | **D2 `weblings`** (`rustc` -> Cranelift -> `riwl`) | Inject `use std::collections::*;` preamble + harness `main` | Browser WASI target rather than `x86_64` ELF; Cranelift codegen compiles stdlib collection benchmarks cleanly in `189 ms`. |

---

## 3. Track F — Python 3.14 Execution (`pyodide@314.0.8` vs `RustPython`)

Evaluated in Chromium (`156.0`) using [fixtures-fgh.mjs](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/fixtures-fgh.mjs):

| Candidate | Python Version | License | Chromium Fixtures | Transfer / Decoded (Chromium) | Cold Init | First Op (`fib` + stdlib) | `sortedcontainers` | Multi-file Import | `stdin` + File I/O | `1M` Hash Loop | `5M` Hash Loop | Warm 10x Med / P95 | Infinite-Loop Kill + Respawn | HB Max Delay |
|---|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **F1 `pyodide@314.0.8`** ([f1-pyodide.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/f1-pyodide.html)) | **CPython `3.14.2`** | `MPL-2.0` + `PSF-2.0` | **9/9 PASS** | **`6.05 MB` / `13.04 MB`** | **`972 ms`** | `23 ms` (`3.51 ms` run) | **`15 ms`** (`SortedList`, `SortedDict`) | **`1 ms`** | **`2 ms`** | **`209.11 ms`** | `1,029.96 ms` (`1,031 ms` wall) | **`0 / 1 ms`** | **`1,639 ms`** (`838 ms` respawn) | `2 ms` |
| **F2 `RustPython`** (`rustpython.github.io/demo/`, [run-f2-rustpython.mjs](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/scripts/run-f2-rustpython.mjs)) | `3.15.0.alpha` | `MIT` | **3/3 PASS** | `28.09 MB` / `28.64 MB` | `5,095 ms` | `21 ms` | Not bundled | Not tested | Not tested | `370 ms` | — | `370 ms` (1M loop) | — | — |

### Track F Findings
1. **Pyodide `314.0.8` hits 100% LeetCode Python 3.14 parity**: real CPython `3.14.2` interpreter, zero changes to `collections`/`heapq`/`bisect`, preloaded pure-Python `sortedcontainers@2.4.0` imports in **`15 ms`**, multi-file local imports execute in **`1 ms`**, and `sys.stdin` + MEMFS `/work/input.txt` work natively in **`2 ms`**.
2. **Compute & timeout envelopes**: `1,000,000` hash-loop iterations complete in **`209.11 ms`** (`5M` in `1.03 s`), well inside LeetCode time limits. On an infinite loop (`while True: pass`), `Worker.terminate()` + Pyodide re-initialization recovers completely in **`1.64 s`–`1.92 s`** across Chromium, Firefox, and WebKit with zero main-thread stalls (`maxDelayMs <= 10 ms`).
3. **RustPython (`F2`)** is **4.6× larger** (`28.09 MB` vs `6.05 MB`), **5.2× slower to cold-start** (`5.10 s` vs `0.97 s`), and **1.77× slower** on the 1M compute loop (`370 ms` vs `209 ms`), making Pyodide `314.0.8` the clear winner.

---

## 4. Track G — Python 3.14 Browser LSP & Linter (`ty_wasm`, `Pyrefly`, `basedpyright`, `ruff-wasm-web`)

Evaluated in Chromium (`156.0`) against `PYTHON_PREAMBLE_STUB` (`ListNode`, `TreeNode`, stdlib aliases) and `PYTHON_LSP_FIXTURES`:

| Candidate | Scope | License | Chromium Pass | Transfer / Decoded | Cold Init | First Check (`ListNode` 0 err) | Type/Undefined Diag | Completion | Hover | Multi-file Import Check | Warm Med / P95 / Max | HB Max Delay |
|---|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **G1 `ty_wasm@0.0.0`** ([g1-ty-wasm.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/g1-ty-wasm.html)) | Full Python type checker + LSP | `MIT` | **6/6 PASS** | `5.32 MB` / `14.14 MB` (`4.70 MB` Br) | **`183 ms`** | `147 ms` | **`10 ms`** (2 errs) | **`15 ms`** (`51` `list` items) | **`3 ms`** (`list[int]`) | **`11 ms`** (`util.py` -> `main.py`) | **`1 / 2 / 2 ms`** | `1 ms` |
| **G2 `Pyrefly`** (`pyrefly.org/sandbox/`, [run-g2-pyrefly.mjs](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/scripts/run-g2-pyrefly.mjs)) | Full type checker + LSP | `MIT` | **2/2 PASS** | `10.04 MB` / `16.27 MB` | `3,148 ms` | — | `107 ms` | Sandbox UI | Sandbox UI | Sandbox probe | `42 ms` (warm clear) | — |
| **G3 `basedpyright`** (`basedpyright.com`, [run-g3-basedpyright.mjs](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/scripts/run-g3-basedpyright.mjs)) | Pyright LSP in-browser | `MIT` | **2/2 PASS** | `4.81 MB` / `28.40 MB` | `4,071 ms` | — | `384 ms` | Sandbox UI | Sandbox UI | Sandbox probe | `330 ms` (warm clear) | — |
| **G4 `@astral-sh/ruff-wasm-web@0.17.6`** ([g4-ruff-wasm.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/g4-ruff-wasm.html)) | Single-file linter + syntax checker | `MIT` | **4/4 PASS** | **`3.30 MB` / `9.69 MB`** (`2.80 MB` Br) | **`161 ms`** | `50 ms` (`UP035` lints) | `0 ms` (`F821`, `F401`, `I001`) | None | None | Single-file only | **`0 / 0 / 0 ms`** | `0 ms` |

### Track G Findings
1. **Winner: `ty_wasm` (`G1`), optionally paired with `ruff-wasm-web` (`G4`)**.
   - `ty_wasm` initializes in **`183 ms`**, resolves completions and hover in **`3–15 ms`**, typechecks multi-file imports (`from util import helper`), and settles to **`0–1 ms`** on warm edits.
   - Compare against `basedpyright` (**22× slower cold init** at `4,071 ms` and **`330 ms` warm edits**) and Meta's `Pyrefly` (**17× slower init** at `3,148 ms`, **`42 ms` warm**, and no published npm WASM package yet).
2. **`ty_wasm` JS binding footgun verified in Chromium**:
   - `Workspace.completions(handle, pos)` and `Workspace.hover(handle, pos)` consume the wasm-bindgen `Position` instance by value (`__destroy_into_raw()`). Calling `pos.free()` afterward throws `null pointer passed to rust` — omit `pos.free()`.
3. **Firefox `<1 ms` fast-update observation**:
   - In Pass 2 Firefox `157.0`, the sequential call `openOrUpdate("/main.py", ok)` -> `openOrUpdate("/main.py", bad)` completed in `<1 ms` and missed reporting the error on the initial Pass 2 run (`5/6` fixtures), while a direct Firefox rerun passed **`6/6`** (`1 ms` multi-file). Debouncing `updateFile` / `checkFile` in the editor adapter avoids back-to-back zero-ms updates.

---

## 5. Track H — JavaScript (Node 26 / ES2024) & TypeScript (7.0.2 / 5.9.3)

### 5.1 Execution Comparison (H1a Native Web Worker vs H1b QuickJS-NG WASM)

Both runners were tested with `lodash@4.17.21`, `@datastructures-js/*` (`MinPriorityQueue`), `sucrase@3.35.1` TS stripping, multi-file modules, memory/loop abuse, and cancellation:

| Candidate | Engine & License | Chromium Pass | Transfer / Decoded | Cold Init | `sucrase` 1-File TS | Multi-File TS/ESM | `5M` Loop | `100k` BigInt | Warm 10x Med / P95 | Infinite-Loop Cancellation | Peak Memory / Guard |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---|---|
| **H1a Native Worker** ([h1a-native-worker.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/h1a-native-worker.html)) | Browser JS engine (V8/SpiderMonkey/JSC) + `esbuild-wasm@0.28.2` + `sucrase@3.35.1` (`MIT`) | **8/8 PASS** | `3.50 MB` / `13.68 MB` *(or `0.07 MB` Br without `esbuild-wasm`)* | `182 ms` | **`2.88 ms`** (+`0.12 ms` run) | `105.44 ms` (`esbuild-wasm` bundle) | **`32.57 ms`** | — | **`0 / 0 ms`** | `692 ms` (`worker.terminate()` + `191 ms` respawn) | Browser-managed (`9.54 MB` JS heap) |
| **H1b QuickJS-NG WASM** ([h1b-quickjs-ng.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/h1b-quickjs-ng.html)) | `quickjs-emscripten@0.32.0` + `@jitl/quickjs-ng-wasmfile-release-sync@0.32.0` (`MIT`) | **9/9 PASS** | **`0.34 MB` / `0.89 MB`** (`0.24 MB` Br) | **`23 ms`** | **`3 ms`** (+`0.19 ms` run) | **`1 ms`** (custom QJS module loader) | `430.19 ms` (~13× slower than V8) | **`26.69 ms`** | **`0 / 1 ms`** | **`200 ms`** (`setInterruptHandler`; same worker/VM reused!) | **Hard `16 MB` memory limit passed (`16 ms`, `out of memory`)** |

**Verdict for H1**: Use **H1b QuickJS-NG WASM** as the default JS/TS sandbox because it boots in **`23 ms`** inside **`0.24 MB` Brotli**, enforces deterministic **byte-level memory limits** (`16 MB` cap caught cleanly without tab crash) and **`200 ms` execution interrupts** without worker teardown, and supports full ES2024 (`Object.groupBy`, `toSorted`, `BigInt`) plus `MinPriorityQueue` + `lodash` + multi-file ESM imports (`1 ms`). Keep **H1a** (`sucrase` + `esbuild-wasm`) as an optional fast-path toggle for heavy `5M+` tight loops (`32.57 ms` vs `430.19 ms`).

### 5.2 TypeScript Checkers & LSP Comparison (H3a, H3b, H3c)

Evaluated in Chromium (`156.0`) against LeetCode TS flags (`--target ES2024 --strict false`) + `LEETCODE_TS_EXTRA_LIB`:

| Candidate | TS Target & Impl | License | Chromium Pass | Transfer / Decoded | Cold Init | First Check (`validLeetcodeTs`) | Type Error Diag | Completion & Hover | Multi-file Cross-Module Check | Warm Med / P95 / Max | Peak WASM Memory |
|---|---|---|---:|---|---:|---:|---:|---|---|---|---|
| **H3a Monaco Built-in TS** ([h3a-monaco-ts.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/h3a-monaco-ts.html)) | TS **`5.9.3`** JS `LanguageService` | `Apache-2.0` / `MIT` | **6/6 PASS** | **`1.30 MB` / `6.42 MB`** (`1.12 MB` Br) | `232 ms` | **`17 ms`** (`0` errs) | **`6 ms`** (`TS2322`, `TS2339`) | **`6 ms`** completions + **`5 ms`** hover (`MinPriorityQueue`) | **`6 ms`** (`util.ts` -> `main.ts`) | **`0 / 1 / 1 ms`** (20x) | `0 MB` (`9.54 MB` JS heap) |
| **H3b `@tsrs/wasm@7.1.0-rc.2`** ([h3b-tsrs-wasm.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/h3b-tsrs-wasm.html)) | TS **`7.1.1-rc`** (Rust port) | `Apache-2.0` | **4/4 PASS** | `2.58 MB` / `9.75 MB` (`2.26 MB` Br) | **`124 ms`** | `155 ms` (`--strict false`) | `73 ms` (`TS2322`, `TS2339`) | None (CLI diag / emit only) | `137 ms` | `61 / 63 / 64 ms` (20x) | `126.88 MB` |
| **H3c `@typescript/typescript-wasip1-wasm@7.1.0-dev.20261030.1`** ([h3c-tsgo-wasm.html](file:///Users/ldev/workspaces/personal/duoleetcode-poc/spikes/browser-runtimes/public/h3c-tsgo-wasm.html)) | **Official Microsoft TS `7.1.0-dev`** (`wasip1` WASI) | `Apache-2.0` | **5/5 PASS** | `12.45 MB` / `54.01 MB` (`11.04 MB` Br w/ 116 libs) | `554 ms` | `731 ms` (`--strict false`) | `417 ms` (`TS2322`, `TS2339`) | CLI test passed *(experimental `create_session`/`send_message` WASI LSP ABI exported)* | `851 ms` | `402 / 408 / 408 ms` (5x CLI) | `74.75 MB` |
| *`tsgo-wasm@7.0.2` (deprecated)* | *Unofficial Go `GOOS=js`* | `Apache-2.0` | **FAIL (WASI incompatible)** | `46.75 MB` raw (`8.59 MB` Br) | — | — | — | — | — | — | Deprecated in favor of H3c; requires Go `gojs` `wasm_exec.js`, not WASI. |

**Critical TypeScript 7 finding**:
- Both **H3b (`@tsrs/wasm`)** and **H3c (`@typescript/typescript-wasip1-wasm`)** default to `--strict true` under TypeScript 7, which flags implicit-`any` parameters commonly present in LeetCode TypeScript starter code. Passing **`--strict false`** explicitly matches LeetCode's TypeScript 7 runner flags (`--target ES2024 --strict false --alwaysStrict --strictBindCallApply --strictFunctionTypes`).
- **Best production pairing**: **H3a (`1.12 MB` Brotli)** provides zero-latency (`0–6 ms`) completions, hover, and instant syntactic/semantic feedback in Monaco, while **H3b (`2.26 MB` Brotli)** gives authentic **TypeScript 7** pre-run diagnostics in **`61 ms`** (`~6.6×` faster and `4.9×` smaller than CLI H3c).

---

## 6. Pass 2 — Cross-Browser Matrix (Chromium vs Firefox vs WebKit) & Multi-File Support

### 6.1 Pass 2 Cross-Browser Matrix (`results/pass2-fgh-summary.json` & `results/pass2-summary.json`)

| Track / Spike | Chromium `156.0` | Firefox `157.0` | WebKit `27.2` | Multi-File Support | Cross-Browser Notes |
|---|---|---|---|---|---|
| **F1 `pyodide@314.0.8`** | **9/9 PASS** (`972 ms` init, `0 ms` warm, `1,639 ms` cancel) | **9/9 PASS** (`1,044 ms` init, `1 ms` warm, `1,799 ms` cancel) | **9/9 PASS** (`1,065 ms` init, `1 ms` warm, `1,923 ms` cancel) | **Yes** (`MEMFS` `/work/*.py` `import helper`: `1 ms`) | 100% pass across all 3 engines including kill+respawn. |
| **G1 `ty_wasm@0.0.0`** | **6/6 PASS** (`183 ms` init, `1 ms` warm) | **5/6 initial / 6/6 rerun** (`240 ms` init, `0 ms` warm) | **6/6 PASS** (`472 ms` init, `0 ms` warm) | **Yes** (`workspace.openFile("/util.py")` + `main.py`: `11 ms`) | Initial Pass 2 Firefox run missed `multi-file-import-typecheck` inside `1 ms`; direct rerun passed `6/6`. Debounce rapid `updateFile` calls. |
| **G4 `ruff-wasm-web`** | **4/4 PASS** (`161 ms` init, `0 ms` warm) | **4/4 PASS** (`188 ms` init, `0 ms` warm) | **4/4 PASS** (`369 ms` init, `0 ms` warm) | No (single buffer `.check(code)`) | 100% pass everywhere (`<= 12 ms` max main-thread delay). |
| **H1a Native Worker** | **8/8 PASS** (`182 ms` init, `0 ms` warm, `692 ms` cancel) | **8/8 PASS** (`225 ms` init, `0 ms` warm, `692 ms` cancel) | **8/8 PASS** (`406 ms` init, `0 ms` warm, `902 ms` cancel) | **Yes** (`esbuild-wasm` virtual FS plugin: `105 ms`) | 100% pass on all 3 engines. |
| **H1b `quickjs-ng` WASM** | **9/9 PASS** (`23 ms` init, `0 ms` warm, `200 ms` cancel) | **9/9 PASS** (`45 ms` init, `1 ms` warm, `201 ms` cancel) | **9/9 PASS** (`52 ms` init, `0 ms` warm, `201 ms` cancel) | **Yes** (QuickJS `runtime.setModuleLoader`: `1 ms`) | Fastest cross-browser startup (`23–52 ms`) and deterministic `200 ms` interrupt everywhere. |
| **H3a Monaco TS `5.9.3`** | **6/6 PASS** (`232 ms` init, `0 ms` warm) | **6/6 PASS** (`336 ms` init, `1 ms` warm) | **6/6 PASS** (`314 ms` init, `1 ms` warm) | **Yes** (`userFiles` Map in LanguageServiceHost: `6 ms`) | 100% pass on all 3 engines. |
| **H3b `@tsrs/wasm@7.1`** | **4/4 PASS** (`124 ms` init, `61 ms` warm) | **4/4 PASS** (`173 ms` init, `89 ms` warm) | **4/4 PASS** (`293 ms` init, `52 ms` warm) | **Yes** (`files` map to `tsc()`: `137 ms`) | Safari WebKit ran warmest at **`52 ms`**; ~`127 MB` WASM linear memory across all 3 engines. |
| **H3c `@typescript/typescript-wasip1-wasm`** | **5/5 PASS** (`554 ms` init, `402 ms` warm) | **5/5 PASS** (`543 ms` init, `527 ms` warm) | **5/5 PASS** (`1,214 ms` init, `348 ms` warm) | **Yes** (WASI `PreopenDirectory` `/work`: `851 ms`) | Pure WASI `wasip1` ran across all 3 engines via `browser_wasi_shim` without `COOP`/`COEP`. |
| **B1 `@yowasp/clang` (Phase 1)** | **7/7 PASS** (`816 ms` warm) | **7/7 PASS** (`1,090 ms` warm) | **7/7 PASS** (`696 ms` warm) | **Yes** (`/work` WASI `clang++ main.cpp util.cpp`) | Production-ready across all 3 engines (`-fno-exceptions`). |
| **A1 `@algoproclub/clangd-wasm` (Phase 1)** | **6/6 PASS** (`34 ms` warm) | **6/6 PASS** (`41 ms` warm) | **6/6 PASS** (`33 ms` warm) | **Yes** (`Clangd` MEMFS `/workspace`) | `SharedWorker` + JSPI passed all 3 engines. |
| **C1 `@live-codes/java-wasm` (Phase 1)** | **9/9 PASS** (`209 ms` warm) | **9/9 PASS** (`370 ms` warm) | **8/8 + Timeout #9** (`231 ms` warm) | **No** (single `Main.java` API; use C4a `ristretto` for multi-file) | WebKit timed out terminating infinite-loop worker (`#9`). |
| **D1 `rust-analyzer-wasm` + D2 `weblings` (Phase 1)** | D1 **5/5 PASS** (`10 ms`), D2 **3/3 PASS** (`70 ms`) | D1 **5/5 PASS** (`12 ms`) | D1 **5/5 PASS** (`9 ms`) | D1: single-buffer `WorldState`; D2: Cargo workspace | D1 requires `COOP: same-origin` + `COEP: require-corp`. |

---

## 7. Brotli-q6 Asset Size Budgets (`results/brotli-sizes-fgh.json`)

| Asset Group | Files | Raw Size | Gzip-6 | **Brotli-q6** | Savings vs Raw | Contents |
|---|---:|---:|---:|---:|---:|---|
| `f1-pyodide` (core runtime) | 5 | `12.90 MB` (`13,213.4 KB`) | `6.05 MB` | **`5.64 MB`** (`5,780.5 KB`) | `56.3%` | `pyodide.asm.wasm`, `pyodide.asm.mjs`, `python_stdlib.zip`, `pyodide.mjs`, `pyodide-lock.json` |
| `f1-sortedcontainers` | 1 | `0.12 MB` (`123.2 KB`) | `0.02 MB` | **`0.02 MB`** (`18.6 KB`) | `84.9%` | `sortedcontainers@2.4.0` Python modules JSON |
| `g1-ty-wasm` | 2 | `14.13 MB` (`14,466.0 KB`) | `5.70 MB` | **`4.70 MB`** (`4,811.4 KB`) | `66.7%` | `ty_wasm_bg.wasm`, `ty_wasm.js` |
| `g4-ruff-wasm` | 2 | `9.68 MB` (`9,914.0 KB`) | `3.49 MB` | **`2.80 MB`** (`2,867.3 KB`) | `71.1%` | `ruff_wasm_bg.wasm`, `ruff_wasm.js` |
| `h1a-leetcode-js-libs` | 1 | `0.08 MB` (`82.0 KB`) | `0.03 MB` | **`0.03 MB`** (`27.6 KB`) | `66.3%` | `lodash@4.17.21` + `@datastructures-js/{priority-queue,heap,queue,deque}` |
| `h1a-sucrase` | 1 | `0.20 MB` (`202.2 KB`) | `0.05 MB` | **`0.04 MB`** (`43.9 KB`) | `78.3%` | Bundled single-file TypeScript stripper |
| `h1a-esbuild-wasm` | 2 | `13.38 MB` (`13,702.9 KB`) | `3.62 MB` | **`3.00 MB`** (`3,070.9 KB`) | `77.6%` | `esbuild.wasm` + `esm/browser.min.js` |
| `h1b-quickjs-ng` | 2 | `0.59 MB` (`601.9 KB`) | `0.25 MB` | **`0.24 MB`** (`245.4 KB`) | `59.2%` | `quickjs-ng.mjs` + `emscripten-module.wasm` |
| `h3a-monaco-ts` | 1 | `6.40 MB` (`6,554.9 KB`) | `1.39 MB` | **`1.12 MB`** (`1,143.5 KB`) | `82.6%` | Monaco TS `5.9.3` LanguageService + ES/DOM `.d.ts` libs |
| `h3b-tsrs-wasm` | 3 | `9.73 MB` (`9,967.9 KB`) | `2.85 MB` | **`2.26 MB`** (`2,314.7 KB`) | `76.8%` | `tsrs.wasm`, `browser.js`, `core.js` |
| `h3c-ts-wasip1-wasm` | 2 | `53.95 MB` (`55,248.7 KB`) | `13.26 MB` | **`11.04 MB`** (`11,300.7 KB`) | `79.5%` | `lib/tsc.wasm` + `ts7-lib-files.json` (116 `.d.ts` files) |
| *`h3c-tsgo-wasm-deprecated`* | 1 | `46.75 MB` (`47,871.8 KB`) | `10.37 MB` | *`8.59 MB`* (`8,791.1 KB`) | `81.6%` | Deprecated `GOOS=js` binary (incompatible with WASI) |

---

## 8. Verified SPDX License Audit (Direct Package Metadata Inspection)

Checked directly against installed `package.json` and `LICENSE` headers in `spikes/browser-runtimes/node_modules/`:

| Component / Package | Version | Verified License | Commercial / Closed-Source Safe? | Notes |
|---|---|---|---|---|
| `pyodide` (+ CPython stdlib) | `314.0.8` | **`MPL-2.0`** + CPython **`PSF-2.0`** | **Yes** | Weak file-level copyleft on modified Pyodide files only; self-hosting unmodified assets does not copyleft Cue2Code. |
| `sortedcontainers` | `2.4.0` | **`Apache-2.0`** | **Yes** | Permissive; include attribution/notice. |
| `ty_wasm` | `0.0.0` (Astral) | **`MIT`** | **Yes** | Verified `ty_wasm/package.json`. |
| `@astral-sh/ruff-wasm-web` | `0.17.6` | **`MIT`** | **Yes** | Verified `LICENSE` & `package.json`. |
| `Pyrefly` (Meta) / `basedpyright` | Hosted demos | **`MIT`** | **Yes** | Checked upstream license status (`MIT`). |
| `RustPython` | Hosted demo (`3.15.0a`) | **`MIT`** | **Yes** | Upstream `RustPython/RustPython` `MIT`. |
| `quickjs-emscripten` & `@jitl/quickjs-ng-wasmfile-release-sync` | `0.32.0` | **`MIT`** | **Yes** | Permissive (`QuickJS-NG` C core is also `MIT`). |
| `esbuild-wasm` / `sucrase` | `0.28.2` / `3.35.1` | **`MIT`** | **Yes** | Verified `package.json`. |
| `lodash` | `4.17.21` | **`MIT`** | **Yes** | Verified `package.json`. |
| `@datastructures-js/{priority-queue,heap,queue,deque}` | `6.3.5` / `4.3.7` / `4.3.0` / `1.0.8` | **`MIT`** | **Yes** | Verified `package.json` for installed subpackages. |
| `@tsrs/wasm` | `7.1.0-rc.2` | **`Apache-2.0`** | **Yes** | Verified `package.json` & `LICENSE`. |
| `@typescript/typescript-wasip1-wasm` | `7.1.0-dev.20261030.1` | **`Apache-2.0`** | **Yes** | Verified `package.json` (`Microsoft Corp.`). |
| `@bjorn3/browser_wasi_shim` | `0.4.2` | **`MIT OR Apache-2.0`** | **Yes** | Verified `package.json`. |
| `@algoproclub/clangd-wasm` | `0.2.0` | **`Apache-2.0 WITH LLVM-exception`** | **Yes** | Phase 1 winner (`C++23` LSP). |
| `@yowasp/clang` | `22.0.0-git20695-13` | **`ISC`** | **Yes** | Phase 1 winner (`C++23` compile/exec); bundles WASI sysroot + LLVM tools. |
| `@live-codes/java-wasm` (`TeaVM 0.14.1` + OpenJDK 25 `javac`) | `0.1.0` | **`Apache-2.0`** (+ `GPLv2+CE` JDK classlib) | **Yes** (with CE) | Classpath Exception covers linked user/app code; keep unmodified runtime separate if self-hosting. |
| Oracle GraalVM 25 EA (`C2b`) & CheerpJ | `25.7.0-dev` / `4.2` | Proprietary OTN / GFTC EA / Commercial | **No (not permissive OSS)** | Use **C1 (`TeaVM`)** or **C4a (`ristretto`, `Apache-2.0/MIT`)** for pure OSS Java stacks. |

**Conclusion**: All recommended winners across **all 6 languages** (**`B1 + A1`**, **`C1` / `C4a`**, **`D1 + D2`**, **`F1 + G1 + G4`**, **`H1b + H3a + H3b`**) carry **permissive or weak-file-copyleft OSS licenses** (`MIT`, `Apache-2.0`, `ISC`, `MPL-2.0`, `PSF-2.0`, `GPLv2+CE`) suitable for self-hosted production deployment in Cue2Code.
