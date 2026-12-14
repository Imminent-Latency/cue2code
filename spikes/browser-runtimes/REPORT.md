# Browser-runtime zero-companion spike report

This report evaluates zero-companion in-browser WebAssembly toolchains for C++23, Java 25, and Rust across isolated test pages in `spikes/browser-runtimes/`. It compares those stacks against full-OS VM baselines (`container2wasm`, `v86`) and Cue2Code's earlier CheerpJ spike (`spikes/java-browser/README.md`).

All Playwright runs used Playwright Chromium `156.0.8078.4`, Firefox `157.0`, and WebKit `27.2` on macOS arm64. Raw, gzip-6, and Brotli-q6 asset sizes come directly from `results/brotli-sizes.json`.

---

## 1. Executive recommendation for Cue2Code

### Recommended zero-companion stack by language

| Language | Recommended browser LSP or analysis | Recommended browser execution | Total Brotli wire budget | Requires `COOP`/`COEP`? | Key caveat |
|---|---|---|---|---|---|
| **C++23** | **A1 `@algoproclub/clangd-wasm@0.2.0`** (`34 ms` Chromium, `41 ms` Firefox, `33 ms` WebKit warm median) | **B1 `YoWASP/clang` (`@yowasp/clang@22.0.0-git20695-13`)** + `@bjorn3/browser_wasi_shim` (`816 ms` Chromium, `1,090 ms` Firefox, `696 ms` WebKit warm median) | `32.57 MB` (`12.64 MB` + `19.93 MB`) | No (A1 uses `SharedWorker` + JSPI; B1 uses standard Worker WASI) | B1's `libc++abi` omits `__cxa_throw`, so user code must compile with `-fno-exceptions`. |
| **Java 25 (execution-first)** | CheerpJ (`javacs`) or experimental **C2 Oracle Web Image (`javacs-wasm`)** or **C4 `ristretto`** | **C1 `@live-codes/java-wasm@0.1.0`** (`TeaVM 0.14.1` + OpenJDK 25 `javac`; `209 ms` Chromium, `370 ms` Firefox, `231 ms` WebKit warm) | `3.95 MB` (C1) | No | C1 lacks `java.nio.file` (AoC file I/O) and multi-file VFS API; fails WebKit worker-kill test cleanly on infinite loops. |
| **Java 25 (full JDK + open-source)** | `javacs` inside **C4 `theseus-rs/ristretto`** (`wasm32-wasip3`, MIT/Apache-2.0) | **C4 `theseus-rs/ristretto`** (OpenJDK `25.0.4.1`, `javac=true`, `trees=true`) | `~25.69 MB` (CDN gzipped playground bundle) | Hosted playground uses Worker WASI (`wasm32-wasip3`) | Interpreted `wasm32` execution is slow (`23.1 s` cold first run, `2.71 s` warm loop vs `50 ms` on CheerpJ or `209 ms` on TeaVM). |
| **Rust** | **D1 `rust-analyzer-wasm`** (`Frank-III/ra-monaco-astro`, `10 ms` / `12 ms` / `9 ms` warm median) | **D2 `AngelOnFira/weblings`** (`rustc` to Cranelift, Waffle, and `riwl`; `189 ms` first collections run, `70 ms` warm, `58 ms` `E0382` borrow check) | `~47.3 MB` (`3.28 MB` Brotli D1 + `44.05 MB` transferred D2) | Yes for D1 (`wasm-bindgen-rayon` requires `SharedArrayBuffer`); No for D2 | D1 (`2022 wasm_demo`) omits full borrow/type diagnostics; pair it with D2's `checkRust` (`58 ms`). |

### Deployment header and extension strategy

1. **`COOP: same-origin` plus `COEP: require-corp` works across all three engines.** Chromium, Firefox, and WebKit all passed, and this header pair did not break Cue2Code's Chrome MV3 extension (`Cue2Code Local Bridge` `chrome.runtime.sendMessage` succeeded under `require-corp`).
2. **Never rely on `COEP: credentialless`.** WebKit `27.2` returned `crossOriginIsolated: false` and `workerHasSab: false` under `credentialless`.
3. **Avoid headers when only C++23 or Java 25 is active.** The recommended C++23 stack (A1 + B1) and Java 25 stack (C1) need zero COOP/COEP headers. Only D1 (`rust-analyzer-wasm` rayon threads) and A2/C3/D3 require COOP/COEP.

---

## 2. Spike 0: Platform, COI headers, and extension matrix

Measured via `public/spike0.html` and the Chrome MV3 helper (`results/spike0-summary.json`):

| COI header mode | Browser | `crossOriginIsolated` | `hasSharedArrayBuffer` | `hasWasmGC` / `hasWasmEH` / `hasJSPI` | Worker SAB (`Atomics`) | Popup + `postMessage` | Status |
|---|---|---|---|---|---|---|---|
| `require-corp` | Chromium `156.0` | `true` | `true` | `true / true / true` | `true` (`9 ms`) | `true` (`13 ms`) | PASS |
| `require-corp` | Firefox `157.0` | `true` | `true` | `true / true / true` | `true` (`8 ms`) | `true` (`74 ms`) | PASS |
| `require-corp` | WebKit `27.2` | `true` | `true` | `true / true / true` | `true` (`5 ms`) | `true` (`12 ms`) | PASS |
| `credentialless` | Chromium `156.0` | `true` | `true` | `true / true / true` | `true` (`3 ms`) | `true` (`9 ms`) | PASS |
| `credentialless` | Firefox `157.0` | `true` | `true` | `true / true / true` | `true` (`7 ms`) | `true` (`61 ms`) | PASS |
| `credentialless` | WebKit `27.2` | `false` | `false` | `true / true / true` | `false` (`4 ms`) | `true` (`12 ms`) | FAIL |
| `none` | Chromium / Firefox / WebKit | `false` | `false` | `true / true / true` | `false` | `true` | PASS |

- **MV3 extension under `COOP: same-origin` plus `COEP: require-corp` (`127.0.0.1:4320`).** Extension `lodbloofininlhaelhppdkahkfiglmbm` injected `chrome.runtime` cleanly (`hasChromeRuntime: true`), and `sendMessage` returned a structured bridge response (`errorCode: "UNTRUSTED_CALLER"` solely because the origin port was `4320` instead of `4318`).

---

## 3. Track A: C++23 browser LSP

Evaluated against `CPP_LSP_FIXTURES` with hidden `CPP_PREAMBLE` plus `struct ListNode` (zero `#include` inside user editor, `-std=c++23`, and 20 warm edits) for A1 and A2, and headerless C API calls for A3.

| Candidate | Architecture and sysroot | Chromium pass | Cold init | First op | Typo diag | Completion | Hover | QuickFix (`->`) | Warm median / p95 / max | Main-thread max delay | COOP/COEP required? |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **A1 `@algoproclub/clangd-wasm@0.2.0`** | LLVM `23.1.7`, `g++ 15.2` sysroot + prebuilt `system.index`, `SharedWorker` + JSPI | 6/6 PASS | `616 ms` | `1,227 ms` | `45 ms` | `64 ms` | `48 ms` | `38 ms` | `34 / 40 / 40 ms` | `2 ms` | No (needs JSPI + `SharedWorker`) |
| **A2 `guyutongxue/clangd-in-browser`** | LLVM `21.1.0`, WASI SDK `29.0` sysroot, Dedicated Worker + `pthread` + `2 GB INITIAL_MEMORY` | 6/6 PASS | `1,215 ms` | `3,421 ms` | `555 ms` | `59 ms` | `566 ms` | `99 ms` | `98 / 106 / 119 ms` | `1 ms` | Yes (`SharedArrayBuffer`) |
| **A3 `TheComputerM/libclang-wasm` (`v0`)** | Emscripten `libclang.wasm` C FFI (`exports.txt`), no sysroot headers | 5/5 PASS (headerless) | `519 ms` | `57 ms` | `3 ms` | `5 ms` (user struct) | None (no LSP) | None (no LSP) | `1 / 1 / 1 ms` (headerless reparse) | `1 ms` | No |

- **Winner: A1 (`@algoproclub/clangd-wasm`).** Prebuilt `system.index` (`5.80 MB` raw) eliminates per-session C++23 stdlib background indexing (giving `1.2 s` cold diagnostics vs A2's `3.4 s`). It needs no COOP/COEP headers, supports `-include prelude.hpp` without shifting editor line numbers, and runs 3x faster on warm edits (`34 ms` vs `98 ms`).
- **A3 elimination reason.** `#include <vector>` fails (`stdlib-vector-missing-expected` confirmed zero bundled sysroot headers), and A3 exposes raw wasm32 C functions (`clang_parseTranslationUnit2`, `clang_codeCompleteAt`) rather than an LSP server.

---

## 4. Track B: C++23 browser execution

| Candidate | Toolchain or source | Chromium pass | Cold init | First C++23 op | Warm median / p95 | Cancel + respawn | Transfer / decoded (Chromium) | Main-thread max delay | C++23 and caveats |
|---|---|---|---:|---:|---:|---:|---|---|---|
| **B1 `YoWASP/clang`** (`@yowasp/clang@22.0.0-git20695-13`) | `codeberg.org/YoWASP/clang`, Clang `22.1.6` (`wasm32-unknown-wasip1`) + `browser_wasi_shim` | 7/7 PASS | `1,893 ms` | `2,738 ms` | `816 / 927 ms` | `1,578 ms` | `99.36 MB` / `99.63 MB` (`19.93 MB` Brotli-q6) | `1 ms` | Full C++23 (`__cplusplus == 202302`, `<expected>`, `<format>`, `<ranges>`). Multi-file, `stdin`/`argv`, `stdout`/`stderr`, `-O2` loop, and compile error pass. Requires `-fno-exceptions` (`libc++abi` lacks `__cxa_throw`). |
| **B2 `xeus-cpp-wasm`** | `compiler-research.org/xeus-cpp-wasm` (JupyterLite `cppinterop-1.7.0` + `boost` + `openblas` + `clang-repl`) | 4/4 PASS | `2,997 ms` | `5,095 ms` | `232 ms` | N/A (REPL notebook) | `8.16 MB`* / `109.61 MB` (137 requests) | N/A | Real `__cplusplus=202302`, `<ranges>`, `<expected>`, `<format>`, but stateful notebook REPL (syntax errors poison subsequent cells) and heavy multi-package footprint. |
| **B3 `@wasmer/sdk`** (`clang/clang@0.160000.1`) | Wasmer JS SDK `0.19.1` registry package | FAIL | `6,149 ms` | `193 ms` (flag reject) | Timed out (`>20,029 ms` on C++2b) | Timed out | `107.38 MB` / `110.65 MB` | `1,692 ms` (earlier `Wasmer.create()` stall) | Bundles only Clang 16 (rejects `-std=c++23`), has no `clang++` entrypoint (`clang --driver-mode=g++` needed), and timed out compiling stdlib headers past the 20s command cap. |

*\*Playwright `page.on("response")` reported `transferBytes: 0` on B2 service-worker/tarball streams while capturing `109.61 MB` total decoded payload.*

- **Winner: B1 (`YoWASP/clang` from Codeberg).** B1 is self-hostable (`~19.93 MB` Brotli-q6), needs zero COOP/COEP headers, recovers from infinite loops via ephemeral Worker termination (`1.58 s` recovery), and supports full C++23 libraries. Cue2Code wraps compilation with `-fno-exceptions` and documents that C++ `try`, `throw`, and `catch` are disabled in the browser runner. Fall back to the local companion when code uses exceptions.

---

## 5. Track C: Open-source Java 25 vs CheerpJ baseline

Earlier CheerpJ 4.2 baseline from `spikes/java-browser/README.md`: `4,622 ms` cold init, `2,272 ms` first completion, `20/20` warm completions passed at `50 / 56 / 60 ms` (median/p95/max). A commercial license is required beyond the free tier.

| Candidate | Runtime and Java version | License | Chromium pass | Cold init | First op | Warm median | Transfer / decoded (Chromium) | `javac` and `Trees` (`javacs`)? | JEP 512 `void main()`? | Key strengths and gaps |
|---|---|---|---:|---:|---:|---:|---|---|---|
| **C1 `@live-codes/java-wasm@0.1.0`** (`teavm-javac`) | OpenJDK 25 `javac` + `TeaVM 0.14.1` WasmGC | Apache-2.0 + GPLv2+CE | 9/9 PASS | `268 ms` | `401 ms` | `209 ms` (`243 ms` p95) | `4.12 MB` / `7.80 MB` (`3.95 MB` Brotli-q6) | Capability probe N/A (single-file runner API) | Yes (`245 ms`) | Small download, `Scanner` works (`700 ms`), 5M loop runs in `5.4 ms` exec (`216 ms` total), `1,920 ms` kill+respawn. No multi-file VFS, and `java.nio.file.Files` throws null deref. |
| **C2a GraalVM CE `25.6.5.1`** | Community Edition macOS aarch64 | GPLv2+CE | N/A | N/A | N/A | N/A | N/A | N/A | N/A | Does not ship Web Image: `Error: Unknown name in option specification: tool:svm-wasm`. |
| **C2b Oracle GraalVM 25 EA** (`25.7.0-dev+4.1`) | `--tool:svm-wasm` + Binaryen `134.a` WasmGC | OTN / GFTC EA (non-OSS) | 2/2 PASS | `52 ms` (`HelloWasm`) | `170 ms` (`JavacProbe`) | N/A (AOT) | `3.21 MB` / `9.19 MB` (both probes; `javacs-wasm` built at `8.05 MiB` / `2.62 MB` Brotli) | Yes (`JavacTool` AOT compiled) | N/A (host `javac`) | Fast startup (`52 ms`), but cannot run user-compiled bytecode dynamically (closed-world AOT). Useful only if paired with CheerpJ or TeaVM to host `javacs` AOT. |
| **C3 `bmarti44/javabox`** | OpenJDK `21.0.10` Zero interpreter (Emscripten) + `CompileServer` | MIT (repo) + GPLv2+CE | 3/4 (`javac`, `Trees`, `BigInteger`, loop pass; JEP 512 fails) | `4,189 ms` | `1,822 ms` | `800 ms` | `73.25 MB` / `75.65 MB` | Yes (`javac=true`, `trees=true`) | No (OpenJDK 21 rejects without `--enable-preview`) | Full JDK 21 VM + `javac` + `Trees` in-browser, but `75.6 MB` download, requires `COOP`/`COEP`, slow `~800 ms` Zero interpreter, stuck on Java 21. |
| **C4a `theseus-rs/ristretto`** | Pure-Rust JVM (`wasm32-wasip3`) + JDK `25.0.4.1` | Apache-2.0 / MIT (JVM) | 3/3 PASS | `436 ms` (UI) | `23,098 ms` | `2,709 ms` | `25.69 MB` / `27.03 MB` | Yes (`javac=true`, `trees=true`) | Not tested separately (`record`/`getFirst()`/pattern match pass) | Only permissive OSS OpenJDK 25 JVM in browser WASM (`javac=true`, `trees=true`, reflection). Warm latency (`2.71 s`) is ~13x slower than TeaVM and ~54x slower than CheerpJ. |
| **C4b `anematode/b-jvm`** | C `musttail` interpreter targeting JDK 23 | MIT | Not prebuilt | N/A | N/A | N/A | `bjvm_main.wasm` symlink dangling | No `javac` bundled | No (JDK 23 target) | Prebuilt demo binary missing from repo (`../../build/bjvm_main.wasm`); requires source Emscripten + JRE build. |

---

## 6. Track D (Rust) and Track E (VM control baseline)

### Track D: Rust browser LSP and execution

| Candidate | Engine | Chromium pass | Cold init | First op | Borrow check / diagnostic | Warm median / p95 | Transfer / decoded | COOP/COEP required? | Notes |
|---|---|---|---:|---:|---:|---:|---|---|---|
| **D1 `rust-analyzer-wasm`** (`Frank-III/ra-monaco-astro`) | `wasm_demo_bg.wasm` + `fake_{std,core,alloc}.rs` | 5/5 PASS | `399 ms` | `3,247 ms` | `34 ms` (syntax/unresolved) | `10 / 12 ms` | `17.43 MB` / `23.96 MB` (`3.28 MB` Brotli-q6) | Yes (`wasm-bindgen-rayon`) | `179` Vec completions (`80 ms`), hover (`15 ms`). 2022 `wasm_demo` returned `0` diagnostics for type mismatch `let x: i32 = "not_an_int"`. Tested local repo build (`https://rust-snippet.com` live demo had SSL error 526). |
| **D2 `AngelOnFira/weblings`** | `rustc` to Cranelift, Waffle, and `riwl` WASM linker | 3/3 PASS | `3,809 ms` | `189 ms` (`HashMap`+`BinaryHeap`) | `58 ms` (`E0382` moved borrow) | `70 ms` (loop) | `44.05 MB` / `47.01 MB` | No (`rustc.wasm` single-threaded) | Fastest full Rust compiler+runner in browser (`189 ms` stdlib collections, `58 ms` borrow-checker errors, `70 ms` warm run). Pairs cleanly with D1. |
| **D3 `oligamiq/rubrc`** | `wasi_virt_layer` (`rustc_opt`, `cargo_opt`, `llvm_opt`, `lsp_opt`, `clang`) | Partial (`rustc_compile_probe` + Monaco OK; version timeout) | `8,185 ms` | `60,194 ms` (prompt/wait timeout) | Monaco mounted | `8,547 ms` compile probe | `74.52 MB` / `83.79 MB` | Yes (`COOP`/`COEP`) | Heavy multi-module bundle (`83.8 MB`), long cold startup (`8.2 s` UI + sysroot fetch). |

### Track E: VM control baseline

| Target | Image or emulator | Result within 85 to 90 s budget | Elapsed | Transfer / decoded | Verdict |
|---|---|---|---:|---|---|
| **E1a `container2wasm`** | `ktock.github.io/container2wasm-demo/riscv64-vim.html` | Did not reach shell prompt (`Timeout 85000ms`) | `85,573 ms` | `0.03 MB`* / `35.67 MB` | Too slow for interactive coding startup. |
| **E1b `v86`** | `copy.sh/v86/?profile=buildroot` | Did not reach login/shell prompt (`Timeout 85000ms`) | `86,103 ms` | `5.42 MB` / `7.01 MB` | Even tiny Buildroot Linux does not boot to prompt inside 85 s headless. |

---

## 7. Pass 2: Cross-browser matrix (Chromium vs Firefox vs WebKit) and Brotli footprint

### Pass 2 cross-browser execution results (`results/pass2-summary.json`)

| Spike | Chromium `156.0` | Firefox `157.0` | WebKit `27.2` | Cross-browser notes |
|---|---|---|---|---|
| **B1 `@yowasp/clang`** | 7/7 PASS (`816 ms` warm) | 7/7 PASS (`1,090 ms` warm) | 7/7 PASS (`696 ms` warm) | Passed on all three engines; Safari WebKit was fastest on warm compile+run. |
| **A1 `@algoproclub/clangd-wasm`** | 6/6 PASS (`34 ms` warm) | 6/6 PASS (`41 ms` warm) | 6/6 PASS (`33 ms` warm) | `SharedWorker` + JSPI passed across Chromium, Firefox, and WebKit. |
| **A2 `clangd-in-browser`** | 6/6 PASS (`98 ms` warm) | 6/6 PASS (`98 ms` warm) | FAIL (`0/0`) | WebKit built a `19.3 MB` preamble (`9.46 s`), then stalled indexing stdlib past the 60 s timeout. |
| **A3 `libclang-wasm`** | 5/5 PASS (`1 ms` warm) | 5/5 PASS (`1 ms` warm) | 5/5 PASS (`1 ms` warm) | Works across engines, but lacks C++ sysroot headers and an LSP layer. |
| **C1 `@live-codes/java-wasm`** | 9/9 PASS (`209 ms` warm) | 9/9 PASS (`370 ms` warm) | 8/8 + timeout on #9 (`231 ms` warm) | WebKit passed Java 25, JEP 512, `Scanner`, 5M loop, and 10x warm runs, and timed out only on infinite-loop worker termination/respawn. |
| **C2 GraalVM 25 Web Image** | 2/2 PASS (`52 ms` Hello) | 2/2 PASS (`56 ms` Hello) | 2/2 PASS (`101 ms` Hello) | WasmGC ran cleanly on all three browsers; `javac-probe` ran in `170 / 314 / 318 ms`. |
| **D1 `rust-analyzer-wasm`** | 5/5 PASS (`10 ms` warm) | 5/5 PASS (`12 ms` warm) | 5/5 PASS (`9 ms` warm) | `wasm-bindgen-rayon` worked across all three engines under `COOP`/`COEP: require-corp`. |

### Measured asset sizes: raw vs gzip vs Brotli-q6 (`results/brotli-sizes.json`)

Note: Chromium reported only `0.01 MB` for A1 inside `probe-runner.mjs` because `SharedWorker` fetches bypass window `page.on("response")` and ResourceTiming. True A1 payload sizes from disk appear below.

| Asset group | Files | Raw size (MB) | Gzip-6 (MB) | Brotli-q6 (MB) | Key components |
|---|---:|---:|---:|---:|---|
| `b1-yowasp-clang` | 6 | `99.56` | `25.69` | `19.93` | `llvm.core.wasm` (71.0 MB raw), `llvm-resources.tar` (28.3 MB raw) |
| `a1-algoproclub-clangd` | 7 | `61.86` | `16.52` | `12.64` | `headers.data` (29.6 MB raw), `clangd.wasm` (26.3 MB raw), `system.index` (5.5 MB raw) |
| `a2-clangd-in-browser` | 2 | `120.82` | `24.00` | `18.29` | `clangd.wasm` (120.7 MB raw), `clangd.js` (0.14 MB) |
| `a3-libclang-wasm` | 2 | `60.76` | `14.27` | `10.76` | `libclang.wasm`, `libclang.mjs` |
| `c1-teavm-javac` | 8 | `7.76` | `4.21` | `3.95` | `compiler.wasm`, `runtime-classlib-teavm.bin`, `compile-classlib-teavm.bin` |
| `c2-graalvm-hello` | 2 | `1.37` | `0.49` | `0.43` | `hello-wasm.js.wasm`, `hello-wasm.js` |
| `c2-graalvm-javac-probe` | 2 | `7.81` | `2.97` | `2.54` | `javac-probe.js.wasm`, `javac-probe.js` |
| `c2-graalvm-javacs` | 2 | `8.15` | `3.08` | `2.62` | `javacs-wasm.js.wasm`, `javacs-wasm.js` |
| `d1-rust-analyzer` | 8 | `23.95` | `4.18` | `3.28` | `wasm_demo_bg.wasm` (8.4 MB), `fake_core.rs`, `fake_std.rs`, `fake_alloc.rs` |

---

## 8. Caveats and engineering next steps

1. **C++23 exceptions gap (B1).** Because `@yowasp/clang`'s `libc++abi` omits `__cxa_allocate_exception` and `__cxa_throw`, C++ execution in-browser requires `-fno-exceptions` (or rebuilding upstream `YoWASP/clang` with Emscripten/WasmEH C++ exception support).
2. **Java 25 tradeoff.** No single open-source runtime matches CheerpJ (`50 ms` warm plus full Java 25 reflection, NIO, and `javacs`), leaving two open-source options:
   - **TeaVM (`@live-codes/java-wasm`, `3.95 MB` Brotli, `209 ms` warm)** handles single-file LeetCode problems using JDK 25 / JEP 512, paired with graceful WebKit worker-kill timeout handling or CheerpJ for AoC `Files.readAllLines` and `javacs`.
   - **Ristretto (`25.69 MB`, OpenJDK `25.0.4.1`, MIT/Apache-2.0)** works when full open-source JDK 25 plus `Files` and `javac`/`Trees` outweighs its `2.7 s` warm run latency.
3. **Browser target policy.** Serve all static WASM assets with Brotli (`br`) compression (`~32.6 MB` total for full C++23 LSP + execution) and send `Cross-Origin-Opener-Policy: same-origin` plus `Cross-Origin-Embedder-Policy: require-corp` when enabling multi-threaded Rust/pthread engines (`D1`).
