/**
 * Shared metadata and URI helpers for @cue2code/java-lsp-wasm (OpenJDK 25 javac WasmGC LSP).
 */

export const JAVA_LSP_DEFAULT_URI = "file:///files/project/Solution.java";

export const JAVA_LSP_ASSET_URLS = {
  runtimeJs: "/runtimes/java/lsp/java-lsp.wasm-runtime.js",
  wasm: "/runtimes/java/lsp/java-lsp.wasm",
  sdkStubs: "/runtimes/java/lsp/jdk25-api-stubs.bin",
  classIndex: "/runtimes/java/lsp/jdk25-class-index.json",
  meta: "/runtimes/java/lsp/artifacts-meta.json",
} as const;

export function normalizeJavaRelPath(filePath?: string): string {
  if (!filePath || typeof filePath !== "string") return "Solution.java";
  const cleaned = filePath
    .replace(/^file:\/\/\/files\/project\//, "")
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
  return cleaned || "Solution.java";
}

export function resolveJavaUri(filePath?: string): string {
  if (filePath && filePath.startsWith("file://")) return filePath;
  return `file:///files/project/${normalizeJavaRelPath(filePath)}`;
}
