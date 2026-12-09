"use client";

import { useEffect, useState } from "react";
import {
  RUNTIME_CACHE_NAME,
  selectRuntimeAssets,
} from "@cue2code/runtimes";

export type OfflineLanguageStatus = {
  language: string;
  cachedAssets: number;
  totalAssets: number;
  ready: boolean;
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

  urlsForLanguages(languages: string[]): string[] {
    return selectRuntimeAssets(languages).flatMap(
      (spec) => spec.offlinePrecacheUrls,
    );
  }

  async cacheLanguageAssets(
    language: string,
    explicitUrls?: string[],
  ): Promise<{ cached: number; failed: string[] }> {
    if (!this.cachesImpl) return { cached: 0, failed: [] };
    const urls = explicitUrls ?? this.urlsForLanguages([language]);
    const cache = await this.cachesImpl.open(this.cacheName);
    let cached = 0;
    const failed: string[] = [];

    for (const url of urls) {
      try {
        const res = await this.fetchImpl(url);
        if (!res.ok) {
          failed.push(url);
          continue;
        }
        await cache.put(url, res.clone());
        cached += 1;
      } catch {
        failed.push(url);
      }
    }
    return { cached, failed };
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
    const out: OfflineLanguageStatus[] = [];
    for (const lang of languages) {
      const urls = this.urlsForLanguages([lang]);
      let cachedAssets = 0;
      for (const url of urls) {
        const match = await cache.match(url);
        if (match) cachedAssets += 1;
      }
      out.push({
        language: lang,
        cachedAssets,
        totalAssets: urls.length,
        ready: urls.length > 0 && cachedAssets === urls.length,
      });
    }
    return out;
  }

  async clearLanguageCache(language?: string): Promise<boolean> {
    if (!this.cachesImpl) return false;
    if (!language) {
      return this.cachesImpl.delete(this.cacheName);
    }
    const urls = this.urlsForLanguages([language]);
    const cache = await this.cachesImpl.open(this.cacheName);
    for (const url of urls) {
      await cache.delete(url);
    }
    return true;
  }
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
  try {
    return await navigator.serviceWorker.register(
      options.swUrl ?? "/ide-sw.js",
      { scope: options.scope ?? "/ide" },
    );
  } catch {
    return null;
  }
}

export function usePwaStatus(
  options: { enabled?: boolean; swUrl?: string } = {},
) {
  const [online, setOnline] = useState(true);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
      setOnline(navigator.onLine);
    }
    if (options.enabled === false || typeof window === "undefined") return;
    void registerIdeServiceWorker({
      enabled: options.enabled,
      swUrl: options.swUrl,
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
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [options.enabled, options.swUrl]);

  const promptInstall = async (): Promise<boolean> => {
    if (!installPrompt?.prompt) return false;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice?.catch(() => null);
    setInstallPrompt(null);
    return res?.outcome === "accepted";
  };

  return {
    online,
    installable: Boolean(installPrompt),
    installed,
    promptInstall,
  };
}
