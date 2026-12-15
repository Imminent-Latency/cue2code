---
type: decision
status: accepted
date: 2026-12-15
related_features:
  - "[[features/editor-and-languages]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/leetcode-bridge-and-catalog]]"
last_updated: 2026-12-15
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose .NET 10 Roslyn Browser WASM for C# 14"
summary: "Zero-companion single-threaded .NET 10 browser-wasm + Roslyn 5.0 C# 14 compiler and LSP staged under public/runtimes/csharp/."
---

# Decision: Chose .NET 10 Roslyn Browser WASM for C# 14

> [!abstract] At a glance
> Cue2Code runs C# 14 on `.NET 10` (`langSlug: "csharp"`, standard `.NET 10` BCL, zero third-party packages) 100% client-side using a single-threaded `.NET 10.0.405` `browser-wasm` build paired with Roslyn 5.0 (`Microsoft.CodeAnalysis.CSharp`), packed into `@cue2code/dotnet-wasm` (`toolchains/dotnet-wasm/prebuilt.zip`, 10.84 MB) and staged into `public/runtimes/csharp/` (13.62 MB).

## Status
**Accepted**

## Context
LeetCode executes C# submissions on C# 14 / `.NET 10` (`langSlug: "csharp"`) with `ImplicitUsings`-compatible `System.*` standard libraries and zero external NuGet dependencies. Supporting C# 14 as the seventh zero-companion browser language required:
1. Full C# 14 language syntax (including `field` keyword and collection expressions) and `.NET 10` BCL metadata for both compilation/execution and Roslyn LSP analysis (diagnostics, completions including LINQ extension methods, hover, signature help, definitions, references, document symbols, formatting, and quick fixes).
2. Strict single-threaded WASM execution (`<WasmEnableThreads>false</WasmEnableThreads>`) with zero `COOP`/`COEP` headers.
3. MIT-compatible licensing and fast cold/warm boot inside browser Web Workers without breaking offline PWA precaching.

## Decision
1. **Single-Threaded `.NET 10` `browser-wasm` + Roslyn 5.0 Toolchain (`toolchains/dotnet-wasm/`)**:
   - `Cue2Code.DotNetWasm.csproj` targets `net10.0`, `LangVersion=14`, `Microsoft.CodeAnalysis.CSharp` `5.0.0`, `<WasmEnableThreads>false</WasmEnableThreads>`, `<InvariantGlobalization>true</InvariantGlobalization>`, `<WasmEnableWebcil>true</WasmEnableWebcil>`, and partial trimming with explicit Roslyn + BCL root assemblies.
   - `CSharpEngineCore.cs` (`DotNetWasmExports.cs` `[JSExport]` bridge) compiles in-memory C# 14 multi-file workspaces + non-C# data files (input files, CLI `args`, `stdin`, `async Task` top-level statements) and serves Roslyn LSP queries from the 167 `.NET 10` `Microsoft.NETCore.App.Ref` reference assemblies bundled in `bcl-refs.zip`.
   - `npm run dotnet:wasm:pack` produces `toolchains/dotnet-wasm/prebuilt.zip` (**10.84 MB**), and `tools/prepare-app.mjs` (`stageDotNetWasmArtifacts`) unpacks **13.62 MB** (`13,619,806` bytes) into `public/runtimes/csharp/dotnet/` (`dotnet.native.wasm` 3.00 MB, `assemblies.zip` 7.31 MB across 69 Webcil assemblies, `bcl-refs.zip` 2.78 MB across 167 BCL ref DLLs) so contributors without `.NET 10 SDK` restore cleanly in <1s.
2. **Browser-WASM Single-Threaded Runtime Quirks Resolved in Workers & Core**:
   - `lib/browser-runtimes/workers/csharp-runtime.ts` sets `globalThis.dotnetSidecar = true` synchronously before dynamically importing `public/runtimes/csharp/dotnet/dotnet.js` because Web Workers attach `ctx.onmessage` up front; otherwise `.NET 10` runtime loader treats the worker as a pthread sub-worker and waits forever on `coreAssetsInMemory`.
   - `CSharpEngineCore.cs` passes `concurrentBuild: false` to both `CSharpCompilationOptions` constructors so Roslyn does not invoke parallel monitor waits (`PlatformNotSupportedException: Cannot wait on monitors on this runtime.`) during semantic analysis or `Emit`.
   - `CSharpEngineCore.RunCoreAsync` guards `Console.In` before calling `Console.SetIn(...)` (since `.NET 10 browser-wasm` throws `PlatformNotSupportedException` on uninitialized stdin) and falls back from collectible `AssemblyLoadContext` to `Assembly.Load` when unsupported.
3. **Host Integration, Demo & Licensing**:
   - Wired across `@cue2code/languages/csharp`, `csharp-lsp-worker.ts` / `csharp-exec-worker.ts`, `lib/leetcode-support.ts` (`wrapCSharpForLsp`, canonical `ListNode`/`TreeNode` helpers), `lib/demo.ts` + `lib/demo-judge.ts`, `lib/harnesses/reference-help/providers/csharp.ts`, `packages/vfs` / `/settings/ide` (7-language offline cache + warm-up), AoC / Systems Check workbenches (C# entry file Program.cs under `src/` with optional local `dotnet` fallback), and `spikes/leetcode/` bridge extraction (`client.mjs` & `extension/`).
   - 100% MIT licensed runtime + Roslyn notices staged at `public/runtimes/csharp/LICENSES.md` (`tools/generate-third-party-notices.mjs`).

## Measured Chromium Benchmarks
Verified in headless Chromium against the production build (`npm run build`):
- **Exec worker (`public/runtimes/csharp/exec-worker.js`)**: cold boot + `InitRefs` **376 ms**; cold multi-file C# 14 compile+run **750 ms** (compile 720 ms, run 9 ms); warm compile+run **16 ms** (compile 14 ms, run 0 ms).
- **Roslyn LSP worker (`public/runtimes/csharp/lsp-worker.js`)**: cold boot + warmup **583 ms**; warm diagnostics (`CS0029`) **68 ms**; 107 dot-completion items including `Add`, `Count`, and LINQ extension `Where`.

## Consequences
- All 7 Cue2Code languages (`java`, `cpp`, `python`, `javascript`, `typescript`, `rust`, `csharp`) compile and run zero-companion in the browser with no COOP/COEP changes and MIT/permissive licensing.
- Fresh checkouts need zero `.NET` SDK install unless modifying and repacking `toolchains/dotnet-wasm/wasm/`.

## Related Documentation
- [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]
- [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
- [[features/editor-and-languages|Editor and Languages]]
