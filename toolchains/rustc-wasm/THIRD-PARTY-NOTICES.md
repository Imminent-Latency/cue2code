# Third-Party Notices (`@cue2code/rustc-wasm`)

`@cue2code/rustc-wasm` stages and runs WebAssembly-compiled `rustc` (`wasm32-wasip1`) with the Cranelift + Waffle (`clif2wasm`) + `riwl` pipeline and WASI `std` sysroot in a Web Worker.

## Components & Licenses

1. **`AngelOnFira/weblings` (`clif2wasm`, `riwl`) & `AngelOnFira/wasm-rustc`**
   - **License**: `MIT`
   - **Upstream**: <https://github.com/AngelOnFira/weblings>, <https://github.com/AngelOnFira/wasm-rustc>
   - **Pinned Release**: `artifacts-test-7` (`SHA256SUMS` verified)

2. **Rust Compiler (`rustc`) & Standard Library (`std`, `core`, `alloc`) + `bjorn3/rust` WASM patches**
   - **License**: `MIT OR Apache-2.0`
   - **Upstream**: <https://github.com/rust-lang/rust>, <https://github.com/bjorn3/rust>, <https://github.com/AngelOnFira/rust/tree/riw-wasm20>

3. **Cranelift (`rustc_codegen_cranelift`, `wasmtime`) & Waffle**
   - **License**: `Apache-2.0 WITH LLVM-exception` (Cranelift), `Apache-2.0` (Waffle)
   - **Upstream**: <https://github.com/bytecodealliance/wasmtime>, <https://github.com/bytecodealliance/waffle>

4. **`wasi-sdk` (`wasi-libc` C runtime in `wasip1-sysroot`)**
   - **License**: `Apache-2.0 WITH LLVM-exception` + `MIT` + `BSD-2-Clause`
   - **Upstream**: <https://github.com/WebAssembly/wasi-sdk>

5. **`@bjorn3/browser_wasi_shim`**
   - **License**: `MIT OR Apache-2.0`
   - **Upstream**: <https://github.com/bjorn3/browser_wasi_shim>
