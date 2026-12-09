"use client";

export const RUNTIME_CACHE_NAME = "cue2code-runtimes-v1";

/**
 * Fetch and cache runtime WASM/tar/zip bundles using the Cache API when available.
 * Never throws on Cache API restriction (e.g. private browsing); falls back to regular fetch.
 */
export async function fetchCachedRuntimeAsset(url: string): Promise<Response> {
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(RUNTIME_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached && cached.ok) return cached;
      const fresh = await fetch(url);
      if (fresh.ok) {
        await cache.put(url, fresh.clone()).catch(() => {});
      }
      return fresh;
    } catch {
      /* Fall back to direct fetch. */
    }
  }
  return fetch(url);
}

export async function clearRuntimeAssetCache(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    return await caches.delete(RUNTIME_CACHE_NAME);
  } catch {
    return false;
  }
}
