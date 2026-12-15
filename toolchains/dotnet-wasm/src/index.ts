/**
 * Shared metadata and URI helpers for @cue2code/dotnet-wasm (C# 14 / .NET 10 Roslyn browser WASM).
 */

export const CSHARP_LSP_DEFAULT_URI = "file:///files/project/Solution.cs";

export const DOTNET_WASM_ASSET_URLS = {
  dotnetJs: "/runtimes/csharp/dotnet/dotnet.js",
  runtimeJs: "/runtimes/csharp/dotnet/dotnet.runtime.js",
  nativeJs: "/runtimes/csharp/dotnet/dotnet.native.js",
  nativeWasm: "/runtimes/csharp/dotnet/dotnet.native.wasm",
  assembliesZip: "/runtimes/csharp/dotnet/assemblies.zip",
  bclRefsZip: "/runtimes/csharp/dotnet/bcl-refs.zip",
  bootManifest: "/runtimes/csharp/dotnet/boot-manifest.json",
  meta: "/runtimes/csharp/dotnet/artifacts-meta.json",
} as const;

export type DotNetRunResult = {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  compileError?: string;
  compileMs: number;
  runMs: number;
};

export type DotNetAnalyzerExports = {
  InitRefs(bclRefsZipBytes: Uint8Array): void;
  SetFile(path: string, content: string): void;
  DeleteFile(path: string): void;
  ClearFiles(): void;
  DiagnosticsJson(path: string): string;
  CompletionJson(path: string, line: number, character: number): string;
  HoverJson(path: string, line: number, character: number): string;
  SignatureHelpJson(path: string, line: number, character: number): string;
  DefinitionJson(path: string, line: number, character: number): string;
  ReferencesJson(
    path: string,
    line: number,
    character: number,
    includeDeclaration: boolean,
  ): string;
  DocumentSymbolsJson(path: string): string;
  CodeActionsJson(
    path: string,
    startLine: number,
    startChar: number,
    endLine: number,
    endChar: number,
    diagnosticsJson: string,
  ): string;
  FormatJson(path: string, tabSize: number, insertSpaces: boolean): string;
  RunJsonAsync(
    filesJson: string,
    entryPath: string,
    argsJson: string,
    stdinText: string,
    releaseOpt?: boolean,
  ): Promise<string>;
};

export function normalizeCSharpRelPath(filePath?: string): string {
  if (!filePath || typeof filePath !== "string") return "Solution.cs";
  const cleaned = filePath
    .replace(/^file:\/\/\/files\/project\//, "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
  return cleaned || "Solution.cs";
}

export function resolveCSharpUri(filePath?: string): string {
  if (filePath && filePath.startsWith("file://")) return filePath;
  return `file:///files/project/${normalizeCSharpRelPath(filePath)}`;
}
