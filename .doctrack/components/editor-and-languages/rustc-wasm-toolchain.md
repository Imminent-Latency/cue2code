---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - toolchains/rustc-wasm/src/bundle.ts
  - toolchains/rustc-wasm/src/diagnostics.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/editor-and-languages/python-and-rust-language-packs|Python and Rust Language Packs]]"
related:
  - "[[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]"
aliases:
  - "Rustc Wasm Bundle and Diagnostics"
summary: "Implements @cue2code/rustc-wasm archive unpacking (parseArtifactsLock, parseRiwb1Bundle, extractSingleFilesFromTar) and structured stderr parsing (parseRustcJsonDiagnostics, formatRustCompileError) for browser Rust compilation."
---

# Rustc Wasm Bundle and Diagnostics

> [!abstract] At a glance
> `toolchains/rustc-wasm/src/bundle.ts` unpacks lockfile-verified artifacts, RIWB1 sysroot bundles, and TAR entries without shelling out to native tools. `diagnostics.ts` strips `riwl-timing` telemetry, maps `rustc --error-format=json` spans onto editor paths, and annotates `clif2wasm` lowering errors.

## Responsibility
Provides pure-TypeScript binary archive parsing (`toolchains/rustc-wasm/src/bundle.ts`) and compiler JSON diagnostic normalization (`toolchains/rustc-wasm/src/diagnostics.ts`) for `@cue2code/rustc-wasm`.

## Architecture & Key Symbols

| Export | Source | Purpose |
|---|---|---|
| `parseArtifactsLock` | `toolchains/rustc-wasm/src/bundle.ts` | Parses `repo`, `tag`, and lowercased `sha256=` entries from `artifacts.lock`. |
| `parseRiwb1Bundle` | `toolchains/rustc-wasm/src/bundle.ts` | Validates `RIWB1\n` magic + LE index framing and slices sysroot file buffers (skipping `manifest.json`). |
| `extractSingleFilesFromTar` | `toolchains/rustc-wasm/src/bundle.ts` | Extracts wanted basenames from USTAR, PAX (`x`), and GNU longname (`L`) TAR streams. |
| `parseRustcJsonDiagnostics` | `toolchains/rustc-wasm/src/diagnostics.ts` | Extracts `riwl-timing` phase timings, strips ANSI codes, remaps `workPath` to `entryAlias`, and builds 0-based `RustDiagnostic` spans. |
| `formatRustCompileError` | `toolchains/rustc-wasm/src/diagnostics.ts` | Joins severity-1 compiler errors or stderr logs and appends local `rustc` guidance on `clif2wasm` traps. |

## Relationships
- **Used by**: [[components/editor-and-languages/python-and-rust-language-packs|Python and Rust Language Packs]]
- **Decided in**: [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]
