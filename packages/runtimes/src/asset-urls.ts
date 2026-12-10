const DEFAULT_RUNTIMES_BASE_URL = "/runtimes";

function normalizeBaseUrl(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_RUNTIMES_BASE_URL;
  return trimmed.replace(/\/+$/, "") || DEFAULT_RUNTIMES_BASE_URL;
}

/**
 * Resolve the configured runtime asset base URL.
 * Defaults to `"/runtimes"` for same-origin local hosting, or reads
 * `NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL` when hosted externally.
 */
export function resolveRuntimeAssetBaseUrl(override?: string): string {
  const envBase =
    typeof process !== "undefined"
      ? process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL
      : undefined;
  return normalizeBaseUrl(override ?? envBase);
}

function stripRuntimesPrefix(pathOrRelative: string): string {
  const clean = pathOrRelative.trim();
  if (clean.startsWith("/runtimes/")) {
    return clean.slice("/runtimes/".length);
  }
  if (clean === "/runtimes") return "";
  return clean.replace(/^\/+/, "");
}

/** Resolve a runtime asset path against the configured runtime base URL. */
export function runtimeAssetUrl(
  pathOrRelative: string,
  baseUrl?: string,
): string {
  const base = resolveRuntimeAssetBaseUrl(baseUrl);
  const rel = stripRuntimesPrefix(pathOrRelative);
  return rel ? `${base}/${rel}` : base;
}

/**
 * Keep Worker / SharedWorker entry scripts strictly same-origin so browser
 * worker security rules never reject cross-origin scripts. When an external
 * runtime asset base URL is configured, forward it via `?assetBase=...`.
 */
export function runtimeWorkerUrl(
  workerPath: string,
  assetBaseUrl?: string,
): string {
  const base = resolveRuntimeAssetBaseUrl(assetBaseUrl);
  if (base === DEFAULT_RUNTIMES_BASE_URL) {
    return workerPath;
  }
  if (/[?&]assetBase=/.test(workerPath)) {
    return workerPath;
  }
  const sep = workerPath.includes("?") ? "&" : "?";
  return `${workerPath}${sep}assetBase=${encodeURIComponent(base)}`;
}

/**
 * Resolve a runtime asset URL inside a Web Worker, honoring any `?assetBase=`
 * query parameter forwarded by `runtimeWorkerUrl` and falling back to `/runtimes`.
 */
export function workerRuntimeAssetUrl(
  pathOrRelative: string,
  workerLocationHref?: string,
): string {
  const href =
    workerLocationHref ??
    (typeof self !== "undefined" ? self.location?.href : undefined);
  let assetBase: string | undefined;
  if (href) {
    try {
      const parsed = new URL(href, "http://localhost");
      assetBase = parsed.searchParams.get("assetBase") ?? undefined;
    } catch {
      /* Ignore malformed location href; fall back to default. */
    }
  }
  return runtimeAssetUrl(pathOrRelative, assetBase);
}

/**
 * Build anonymous CORS `RequestInit` when fetching a runtime asset cross-origin.
 */
export function runtimeFetchInit(url: string): RequestInit | undefined {
  if (!/^https?:\/\//i.test(url)) return undefined;
  if (typeof self !== "undefined" && self.location?.origin) {
    try {
      if (new URL(url).origin === self.location.origin) {
        return undefined;
      }
    } catch {
      return undefined;
    }
  }
  return { mode: "cors", credentials: "omit" };
}
