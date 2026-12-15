# Third-Party Notices (`@cue2code/dotnet-wasm`)

`@cue2code/dotnet-wasm` compiles Roslyn (`Microsoft.CodeAnalysis.CSharp`) and Cue2Code's C# 14 / .NET 10 Language Server and execution engine to single-threaded WebAssembly (`browser-wasm`) via the .NET 10 SDK, paired with standard .NET 10 Base Class Library (BCL) reference assemblies (`bcl-refs.zip`).

## Components & Licenses

1. **.NET 10 Runtime (`dotnet/runtime`) & .NET 10 BCL Reference Assemblies**
   - **License**: `MIT`
   - **Copyright**: `Copyright (c) .NET Foundation and Contributors`
   - **Upstream**: <https://github.com/dotnet/runtime>
   - **Notes**: Single-threaded `browser-wasm` runtime (`dotnet.js`, `dotnet.runtime.js`, `dotnet.native.js`, `dotnet.native.wasm`), managed runtime assemblies (`assemblies.zip`), and stripped .NET 10 reference metadata (`bcl-refs.zip`).

2. **Roslyn C# Compiler & Code Analysis (`Microsoft.CodeAnalysis.CSharp` / `Microsoft.CodeAnalysis.Common`)**
   - **License**: `MIT`
   - **Copyright**: `Copyright (c) .NET Foundation and Contributors`
   - **Upstream**: <https://github.com/dotnet/roslyn>
   - **Notes**: Provides full C# 14 parsing, semantic model diagnostics, completions, hover, signature help, definitions, references, code actions, and in-memory IL emit.
