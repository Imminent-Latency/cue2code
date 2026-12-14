---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - packages/runtimes/src/index.ts
  - packages/runtimes/src/staging.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]"
  - "[[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]]"
depends_on:
  - "[[components/editor-and-languages/java-browser-lsp|Java Browser LSP]]"
  - "[[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]]"
related:
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
aliases:
  - "Browser Runtimes Staging and Barrel"
summary: "Provides the @cue2code/runtimes package barrel and DEFAULT_RUNTIME_ASSETS / selectRuntimeAssets manifest mapping each language to its WASM worker, sysroot, and offline precache asset URLs."
---

# Browser Runtimes Staging and Barrel

> [!abstract] At a glance
> `@cue2code/runtimes` exports the browser worker pool runner, asset cache, CORS URL resolvers, and runtime registry used across all six language environments. `staging.ts` defines the precache asset lists and third-party notice paths so offline PWA downloads fetch only the selected language bundles.

## Responsibility
Provides the `@cue2code/runtimes` public package barrel (`packages/runtimes/src/index.ts`) and the canonical browser runtime asset manifest (`packages/runtimes/src/staging.ts`) listing `/runtimes/*` worker scripts, WASM binaries, license notices, and offline precache sets for Java, C++, Python, JavaScript, TypeScript, and Rust.

## Architecture & Key Symbols

| Symbol | Source | Details |
|---|---|---|
| Package barrel | `packages/runtimes/src/index.ts` | Re-exports `./types`, `./worker-runner`, `./registry`, `./asset-cache`, `./asset-urls`, and `./staging`. |
| `DEFAULT_RUNTIME_ASSETS` | `packages/runtimes/src/staging.ts` | Maps `java`, `cpp`, `python`, `javascript`, `typescript`, and `rust` to `runtimeDir`, `licenseNoticePath`, and `offlinePrecacheUrls`. |
| `selectRuntimeAssets` | `packages/runtimes/src/staging.ts` | Returns `RuntimeAssetSpec[]` for requested `languageIds` or all six entries when omitted. |

## Relationships
- **Consumed by**: [[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]] (offline save), [[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]] (`asset-urls.ts`)
- **Related**: [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]], [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]]
