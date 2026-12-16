/// <reference lib="webworker" />
import { fetchCachedRuntimeAsset, workerRuntimeAssetUrl } from "../asset-cache";

const ctx = (typeof self !== "undefined" ? self : null) as DedicatedWorkerGlobalScope | null;

export interface NormalizedTsrsDiagnostic {
  code: unknown;
  severity: number;
  message: string;
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
}

function stripLeadingSlashes(filePath: string): string {
  return filePath.replace(/^\/+/, "");
}

function mapTsrsSeverity(category: unknown): number {
  if (category === 0 || category === "warning") return 2;
  if (category === 2 || category === 3 || category === "suggestion" || category === "message") {
    return 3;
  }
  return 1;
}

/**
 * Normalizes `@tsrs/wasm` JSON diagnostics (`fileName`, `text`, 0-indexed `startPosition`/`endPosition`)
 * with fallbacks for legacy 1-indexed `line`/`column` payloads.
 */
export function normalizeTsrsDiagnostics(
  rawDiagnostics: unknown,
  entryPath: string,
): NormalizedTsrsDiagnostic[] {
  if (!Array.isArray(rawDiagnostics)) return [];
  const entryNoSlash = stripLeadingSlashes(entryPath);

  return rawDiagnostics
    .filter((d: any) => {
      const diagFile = typeof d?.fileName === "string" ? d.fileName : d?.file;
      if (typeof diagFile !== "string" || diagFile.trim() === "") return true;
      return stripLeadingSlashes(diagFile) === entryNoSlash;
    })
    .map((d: any) => {
      const startLine = Math.max(
        0,
        Number(d?.startPosition?.line ?? (d?.line != null ? Number(d.line) - 1 : 0)),
      );
      const startChar = Math.max(
        0,
        Number(d?.startPosition?.character ?? (d?.column != null ? Number(d.column) - 1 : 0)),
      );
      const rawEndLine = Math.max(
        0,
        Number(
          d?.endPosition?.line ??
            (d?.endLine != null ? Number(d.endLine) - 1 : startLine),
        ),
      );
      const endLine = Math.max(startLine, rawEndLine);
      const rawEndChar = Math.max(
        0,
        Number(
          d?.endPosition?.character ??
            (d?.endColumn != null ? Number(d.endColumn) - 1 : startChar),
        ),
      );
      const endChar =
        endLine === startLine && rawEndChar <= startChar ? startChar + 1 : rawEndChar;

      const rawMessage = d?.text ?? d?.message ?? "";
      const message =
        String(rawMessage).trim() ||
        (d?.code != null ? `TypeScript error TS${d.code}` : "TypeScript error");

      return {
        code: d?.code,
        severity: mapTsrsSeverity(d?.category),
        message,
        range: {
          start: { line: startLine, character: startChar },
          end: { line: endLine, character: endChar },
        },
      };
    });
}

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

let modPromise: Promise<{ module: any; tsc: any }> | null = null;

function ensureTsrs() {
  if (!modPromise) {
    modPromise = (async () => {
      const wasmUrl = workerRuntimeAssetUrl("/runtimes/ts/tsrs/tsrs.wasm");
      const [api, wasmRes] = await Promise.all([
        dynamicImport(workerRuntimeAssetUrl("/runtimes/ts/tsrs/browser.js")),
        fetchCachedRuntimeAsset(wasmUrl),
      ]);
      if (!wasmRes.ok) {
        throw new Error(`tsrs-wasm: fetching ${wasmUrl} failed with ${wasmRes.status}`);
      }
      const module =
        typeof WebAssembly.compileStreaming === "function" &&
        (wasmRes.headers.get("content-type") ?? "").startsWith("application/wasm")
          ? await WebAssembly.compileStreaming(wasmRes.clone()).catch(async () =>
              WebAssembly.compile(await wasmRes.arrayBuffer()),
            )
          : await WebAssembly.compile(await wasmRes.arrayBuffer());
      return { module, tsc: api.tsc };
    })();
  }
  return modPromise;
}

if (ctx) {
  const worker = ctx;
  worker.onmessage = async (event: MessageEvent) => {
    const msg = event.data;
    try {
      const { module, tsc } = await ensureTsrs();

      if (msg.type === "init" || msg.type === "ping") {
        const ver = await tsc(["--version"], { module });
        worker.postMessage({
          id: msg.id,
          ok: true,
          result: { ready: ver.exitCode === 0, version: ver.stdout.trim() },
        });
        return;
      }

      if (msg.type === "check") {
        const files: Record<string, string> = {};
        for (const [k, v] of Object.entries((msg.files ?? {}) as Record<string, string>)) {
          files[`/${k.replace(/^\/+/, "")}`] = v;
        }
        const entry = `/${String(msg.entryPath || "solution.ts").replace(/^\/+/, "")}`;
        const args = [
          "--noEmit",
          "--target",
          "ES2024",
          "--strict",
          "false",
          "--alwaysStrict",
          "--strictBindCallApply",
          "--strictFunctionTypes",
          "--allowJs",
          ...(files["/types/leetcode.d.ts"] ? ["/types/leetcode.d.ts"] : []),
          entry,
        ];

        const res = await tsc(args, {
          module,
          cwd: "/",
          files,
          diagnostics: "json",
        });

        const diagnostics = normalizeTsrsDiagnostics(res.diagnostics, entry);

        worker.postMessage({
          id: msg.id,
          ok: true,
          result: {
            exitCode: res.exitCode,
            diagnostics,
            memoryMB: Number(((res.memoryBytes || 0) / 1048576).toFixed(2)),
          },
        });
        return;
      }

      worker.postMessage({ id: msg.id, ok: false, error: `Unknown ts-check message: ${msg.type}` });
    } catch (err) {
      worker.postMessage({
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

export {};
