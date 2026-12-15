/// <reference lib="webworker" />
// Shared single-flight loader for the .NET 10 single-threaded browser-wasm runtime & Roslyn C# 14 engine.

import { unzipSync } from "fflate";
import {
  DOTNET_WASM_ASSET_URLS,
  type DotNetAnalyzerExports,
} from "@cue2code/dotnet-wasm";
import {
  fetchCachedRuntimeAsset,
  workerRuntimeAssetUrl,
} from "../asset-cache";

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

function absAssetUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const origin =
    typeof self !== "undefined" && self.location?.origin
      ? self.location.origin
      : "";
  return origin && origin !== "null" ? `${origin}${url}` : url;
}

function findZipEntry(
  unzipped: Record<string, Uint8Array>,
  name: string,
): Uint8Array | undefined {
  if (unzipped[name]) return unzipped[name];
  const base = name.split("/").pop() ?? name;
  if (unzipped[base]) return unzipped[base];
  const webcilSwap = base.endsWith(".dll")
    ? `${base.slice(0, -4)}.wasm`
    : base.endsWith(".wasm")
      ? `${base.slice(0, -5)}.dll`
      : base;
  if (unzipped[webcilSwap]) return unzipped[webcilSwap];
  for (const [k, v] of Object.entries(unzipped)) {
    const kb = k.split("/").pop() ?? k;
    if (kb === base || kb === webcilSwap) return v;
  }
  return undefined;
}

let exportsPromise: Promise<DotNetAnalyzerExports> | null = null;

export function ensureDotNetAnalyzer(
  onStatus?: (message: string) => void,
): Promise<DotNetAnalyzerExports> {
  if (!exportsPromise) {
    exportsPromise = (async () => {
      onStatus?.("Loading .NET 10 Roslyn WASM runtime…");
      // .NET 10's dotnet.js only auto-sets globalThis.dotnetSidecar when globalThis.onmessage
      // is unset at module load; our workers bind ctx.onmessage before lazy dynamic import,
      // so declare sidecar mode explicitly so dotnet.js runs standalone in this Web Worker.
      (globalThis as Record<string, unknown>).dotnetSidecar = true;
      const dotnetJsUrl = workerRuntimeAssetUrl(DOTNET_WASM_ASSET_URLS.dotnetJs);
      const runtimeJsUrl = workerRuntimeAssetUrl(DOTNET_WASM_ASSET_URLS.runtimeJs);
      const nativeJsUrl = workerRuntimeAssetUrl(DOTNET_WASM_ASSET_URLS.nativeJs);
      const nativeWasmUrl = workerRuntimeAssetUrl(DOTNET_WASM_ASSET_URLS.nativeWasm);
      const assembliesZipUrl = workerRuntimeAssetUrl(
        DOTNET_WASM_ASSET_URLS.assembliesZip,
      );
      const bclRefsZipUrl = workerRuntimeAssetUrl(DOTNET_WASM_ASSET_URLS.bclRefsZip);
      const bootManifestUrl = workerRuntimeAssetUrl(
        DOTNET_WASM_ASSET_URLS.bootManifest,
      );

      const [
        dotnetMod,
        nativeWasmRes,
        assembliesRes,
        bclRefsRes,
        manifestRes,
      ] = await Promise.all([
        dynamicImport(absAssetUrl(dotnetJsUrl)),
        fetchCachedRuntimeAsset(nativeWasmUrl),
        fetchCachedRuntimeAsset(assembliesZipUrl),
        fetchCachedRuntimeAsset(bclRefsZipUrl),
        fetchCachedRuntimeAsset(bootManifestUrl),
      ]);

      if (!nativeWasmRes.ok) {
        throw new Error(`Failed to fetch ${nativeWasmUrl} (${nativeWasmRes.status})`);
      }
      if (!assembliesRes.ok) {
        throw new Error(`Failed to fetch ${assembliesZipUrl} (${assembliesRes.status})`);
      }
      if (!bclRefsRes.ok) {
        throw new Error(`Failed to fetch ${bclRefsZipUrl} (${bclRefsRes.status})`);
      }
      if (!manifestRes.ok) {
        throw new Error(`Failed to fetch ${bootManifestUrl} (${manifestRes.status})`);
      }

      onStatus?.("Initializing .NET 10 runtime…");
      const [nativeWasmBuf, assembliesBuf, bclRefsBuf] = await Promise.all([
        nativeWasmRes.arrayBuffer(),
        assembliesRes.arrayBuffer(),
        bclRefsRes.arrayBuffer(),
        manifestRes.arrayBuffer(),
      ]);

      const assemblyMap = unzipSync(new Uint8Array(assembliesBuf));

      const builder = dotnetMod.dotnet
        .withConfig({
          disableIntegrityCheck: true,
          loadAllSatelliteResources: false,
        })
        .withDiagnosticTracing(false)
        .withResourceLoader(
          (
            type: string,
            name: string,
            _defaultUri: string,
            _integrity: string,
            behavior: string,
          ) => {
            if (type === "dotnetjs") {
              if (
                behavior === "js-module-runtime" ||
                name.includes("dotnet.runtime")
              ) {
                return absAssetUrl(runtimeJsUrl);
              }
              if (
                behavior === "js-module-native" ||
                name.includes("dotnet.native")
              ) {
                return absAssetUrl(nativeJsUrl);
              }
              return undefined;
            }
            if (type === "dotnetwasm" || behavior === "dotnetwasm") {
              return Promise.resolve(
                new Response(nativeWasmBuf, {
                  status: 200,
                  headers: { "Content-Type": "application/wasm" },
                }),
              );
            }
            const entry = findZipEntry(assemblyMap, name);
            if (entry) {
              return Promise.resolve(
                new Response(new Uint8Array(entry), {
                  status: 200,
                  headers: { "Content-Type": "application/wasm" },
                }),
              );
            }
            return undefined;
          },
        );

      const runtime = await builder.create();
      const allExports = await runtime.getAssemblyExports("Cue2Code.DotNetWasm");
      const analyzer: DotNetAnalyzerExports | undefined =
        allExports?.Cue2Code?.DotNetWasm?.DotNetWasmExports;
      if (!analyzer) {
        throw new Error(
          "Cue2Code.DotNetWasm.DotNetWasmExports was not found in .NET exports.",
        );
      }

      onStatus?.("Loading .NET 10 BCL reference assemblies…");
      analyzer.InitRefs(new Uint8Array(bclRefsBuf));
      return analyzer;
    })().catch((err) => {
      exportsPromise = null;
      throw err;
    });
  }
  return exportsPromise;
}

export function isDotNetRuntimeReady(): boolean {
  return Boolean(exportsPromise);
}
