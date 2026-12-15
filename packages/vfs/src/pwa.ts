"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_RUNTIME_ASSETS,
  RUNTIME_CACHE_NAME,
  resolveOfflineAssetUrl,
  runtimeFetchInit,
  selectRuntimeAssets,
} from "@cue2code/runtimes";

export const RUNTIME_CACHE_CHANGED_EVENT = "cue2code:runtime-cache-changed";

export function notifyRuntimeCacheChanged(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(RUNTIME_CACHE_CHANGED_EVENT));
  } catch {
    /* ignore custom event errors in restricted environments */
  }
}

export type OfflineLanguageStatus = {
  language: string;
  cachedAssets: number;
  totalAssets: number;
  ready: boolean;
};

export type CacheAssetsOptions = {
  force?: boolean;
  onProgress?: (progress: {
    completed: number;
    total: number;
    url: string;
  }) => void;
};

type CacheStorageLike = Pick<CacheStorage, "open" | "delete" | "has">;

export class OfflineAssetManager {
  private readonly cacheName: string;
  private readonly cachesImpl?: CacheStorageLike;
  private readonly fetchImpl: typeof fetch;

  constructor(
    options: {
      cacheName?: string;
      cachesImpl?: CacheStorageLike;
      fetchImpl?: typeof fetch;
    } = {},
  ) {
    this.cacheName = options.cacheName ?? RUNTIME_CACHE_NAME;
    this.cachesImpl =
      options.cachesImpl ??
      (typeof globalThis !== "undefined" && "caches" in globalThis
        ? globalThis.caches
        : undefined);
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
  }

  isSupported(): boolean {
    return Boolean(this.cachesImpl);
  }

  private ownUrlsForLanguage(language: string): string[] {
    const [spec] = selectRuntimeAssets([language]);
    if (!spec) return [];
    return [...new Set(spec.offlinePrecacheUrls.map((u) => resolveOfflineAssetUrl(u)))];
  }

  urlsForLanguages(languages: string[]): string[] {
    const visited = new Set<string>();
    const urls = new Set<string>();
    const collect = (langId: string) => {
      if (visited.has(langId)) return;
      visited.add(langId);
      const spec = DEFAULT_RUNTIME_ASSETS[langId];
      if (!spec) return;
      for (const u of spec.offlinePrecacheUrls) {
        urls.add(resolveOfflineAssetUrl(u));
      }
      for (const dep of spec.sharedRuntimeDeps ?? []) {
        collect(dep);
      }
    };
    for (const lang of languages) {
      collect(lang);
    }
    return [...urls];
  }

  async cacheLanguageAssets(
    language: string,
    explicitUrls?: string[],
    options?: CacheAssetsOptions,
  ): Promise<{ cached: number; failed: string[] }> {
    if (!this.cachesImpl) return { cached: 0, failed: [] };
    const urls = explicitUrls ?? this.urlsForLanguages([language]);
    const cache = await this.cachesImpl.open(this.cacheName);
    let cached = 0;
    let completed = 0;
    const failed: string[] = [];

    try {
      for (const url of urls) {
        try {
          if (!options?.force) {
            const existing = await cache.match(url);
            if (existing && existing.ok) {
              cached += 1;
              continue;
            }
          }
          const init = runtimeFetchInit(url);
          const res = init
            ? await this.fetchImpl(url, init)
            : await this.fetchImpl(url);
          if (!res.ok) {
            failed.push(url);
            continue;
          }
          await cache.put(url, res.clone());
          cached += 1;
        } catch {
          failed.push(url);
        } finally {
          completed += 1;
          options?.onProgress?.({ completed, total: urls.length, url });
        }
      }
      return { cached, failed };
    } finally {
      if (urls.length > 0) {
        notifyRuntimeCacheChanged();
      }
    }
  }

  async getCacheStatus(languages: string[]): Promise<OfflineLanguageStatus[]> {
    if (!this.cachesImpl) {
      return languages.map((lang) => ({
        language: lang,
        cachedAssets: 0,
        totalAssets: this.urlsForLanguages([lang]).length,
        ready: false,
      }));
    }
    const cache = await this.cachesImpl.open(this.cacheName);
    const matchMemo = new Map<string, boolean>();
    const isCached = async (url: string): Promise<boolean> => {
      if (matchMemo.has(url)) return matchMemo.get(url)!;
      const match = await cache.match(url);
      const ok = Boolean(match);
      matchMemo.set(url, ok);
      return ok;
    };

    const out: OfflineLanguageStatus[] = [];
    for (const lang of languages) {
      const ownUrls = this.ownUrlsForLanguage(lang);
      const allUrls = this.urlsForLanguages([lang]);
      const spec = DEFAULT_RUNTIME_ASSETS[lang];
      const hasSharedDeps = Boolean(spec?.sharedRuntimeDeps?.length);

      let ownCached = 0;
      for (const url of ownUrls) {
        if (await isCached(url)) ownCached += 1;
      }

      if (ownUrls.length > 0 && ownCached === 0 && hasSharedDeps) {
        out.push({
          language: lang,
          cachedAssets: 0,
          totalAssets: allUrls.length,
          ready: false,
        });
        continue;
      }

      let cachedAssets = 0;
      for (const url of allUrls) {
        if (await isCached(url)) cachedAssets += 1;
      }
      out.push({
        language: lang,
        cachedAssets,
        totalAssets: allUrls.length,
        ready: allUrls.length > 0 && cachedAssets === allUrls.length,
      });
    }
    return out;
  }

  async clearLanguageCache(language?: string): Promise<boolean> {
    if (!this.cachesImpl) return false;
    if (!language) {
      const deleted = await this.cachesImpl.delete(this.cacheName);
      notifyRuntimeCacheChanged();
      return deleted;
    }
    const urls = this.ownUrlsForLanguage(language);
    const cache = await this.cachesImpl.open(this.cacheName);
    for (const url of urls) {
      await cache.delete(url);
    }
    notifyRuntimeCacheChanged();
    return true;
  }
}

function detectInstalledDisplayMode(): boolean {
  if (typeof window === "undefined") return false;
  const standaloneMedia =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const navigatorStandalone = Boolean(
    typeof navigator !== "undefined" &&
      (navigator as Navigator & { standalone?: boolean }).standalone,
  );
  return Boolean(standaloneMedia || navigatorStandalone);
}

export async function registerIdeServiceWorker(
  options: {
    enabled?: boolean;
    swUrl?: string;
    scope?: string;
  } = {},
): Promise<ServiceWorkerRegistration | null> {
  if (options.enabled === false) return null;
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  const resolvedScope =
    options.scope ??
    (window.location.pathname.startsWith("/ide") ? "/ide" : "/");
  try {
    return await navigator.serviceWorker.register(
      options.swUrl ?? "/ide-sw.js",
      { scope: resolvedScope },
    );
  } catch {
    return null;
  }
}

export function usePwaStatus(
  options: { enabled?: boolean; swUrl?: string; scope?: string } = {},
) {
  const [online, setOnline] = useState(true);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [installed, setInstalled] = useState(() => detectInstalledDisplayMode());

  useEffect(() => {
    if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
      setOnline(navigator.onLine);
    }
    if (options.enabled === false || typeof window === "undefined") return;
    setInstalled(detectInstalledDisplayMode());
    void registerIdeServiceWorker({
      enabled: options.enabled,
      swUrl: options.swUrl,
      scope: options.scope,
    });
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    const media =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: standalone)")
        : null;
    const onDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) setInstalled(true);
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    media?.addEventListener?.("change", onDisplayModeChange);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      media?.removeEventListener?.("change", onDisplayModeChange);
    };
  }, [options.enabled, options.scope, options.swUrl]);

  const promptInstall = async (): Promise<boolean> => {
    if (!installPrompt?.prompt) return false;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice?.catch(() => null);
    setInstallPrompt(null);
    const accepted = res?.outcome === "accepted";
    if (accepted) {
      setInstalled(true);
    }
    return accepted;
  };

  return {
    online,
    installable: Boolean(installPrompt),
    installed,
    promptInstall,
  };
}
