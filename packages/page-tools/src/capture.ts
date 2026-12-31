import {
  DEFAULT_OVERLAY_SELECTOR,
  DEFAULT_REDACTED_ATTRIBUTE,
  DEFAULT_REDACTED_PLACEHOLDER,
  redactCaptureClone,
} from "./inspector";
import type {
  ScreenshotAdapter,
  ScreenshotCaptureOptions,
  ScreenshotResult,
} from "./types";

export function createModernScreenshotAdapter(
  defaults: Partial<Omit<ScreenshotCaptureOptions, "viewport">> = {},
): ScreenshotAdapter {
  return async (options: ScreenshotCaptureOptions): Promise<ScreenshotResult> => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return { note: "Screenshot unavailable outside browser." };
    }

    const merged = { ...defaults, ...options };
    const overlaySelector = merged.overlaySelector ?? DEFAULT_OVERLAY_SELECTOR;
    const ignoreClassNames = merged.ignoreClassNames ?? [];
    const scale = merged.scale ?? 1;
    const quality = merged.quality ?? 0.78;
    const backgroundColor = merged.backgroundColor ?? "#0f1112";
    const libraryTimeoutMs = merged.libraryTimeoutMs ?? 3000;
    const timeoutMs = merged.timeoutMs ?? 7000;
    const maxDataUrlLength = merged.maxDataUrlLength ?? 5_500_000;
    const redactionOptions = {
      rules: merged.redactionRules,
      redactedAttribute: merged.redactedAttribute ?? DEFAULT_REDACTED_ATTRIBUTE,
      placeholderText: merged.placeholderText ?? DEFAULT_REDACTED_PLACEHOLDER,
    };

    try {
      const { domToJpeg } = await import("modern-screenshot");
      const scrollX = window.scrollX || window.pageXOffset || 0;
      const scrollY = window.scrollY || window.pageYOffset || 0;
      const targetNode = document.body ?? document.documentElement;
      const capturePromise = domToJpeg(targetNode, {
        width: merged.viewport.width,
        height: merged.viewport.height,
        scale,
        quality,
        backgroundColor,
        timeout: libraryTimeoutMs,
        features: {
          copyScrollbar: false,
        },
        font: false,
        fetch: {
          requestInit: { credentials: "same-origin" },
        },
        style:
          scrollX || scrollY
            ? {
                transform: `translate(${-scrollX}px, ${-scrollY}px)`,
                transformOrigin: "top left",
              }
            : undefined,
        onCloneNode: (cloned) => {
          redactCaptureClone(cloned, redactionOptions);
        },
        filter: (node) => {
          if (!(node instanceof Element)) return true;
          const tag = node.tagName;
          if (tag === "SCRIPT" || tag === "NOSCRIPT") return false;
          if (overlaySelector && node.closest(overlaySelector)) return false;
          if (ignoreClassNames.some((cls) => node.classList.contains(cls))) {
            return false;
          }
          if (
            node instanceof HTMLElement &&
            (node.hidden ||
              node.style.display === "none" ||
              node.style.visibility === "hidden")
          ) {
            return false;
          }
          return true;
        },
      });

      const dataUrl = await Promise.race<string>([
        capturePromise,
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error("Screenshot timed out.")), timeoutMs),
        ),
      ]);
      if (!dataUrl || dataUrl.length > maxDataUrlLength) {
        return { note: "Screenshot skipped (capture exceeded size budget)." };
      }
      return { dataUrl };
    } catch (err) {
      return {
        note: `Screenshot unavailable (${err instanceof Error ? err.message : "capture error"}).`,
      };
    }
  };
}

export type ErrorCollector = {
  attach: (win?: Window) => () => void;
  push: (msg: string) => void;
  list: () => string[];
  clear: () => void;
};

export function createErrorCollector(
  options: { maxEntries?: number; maxLength?: number } = {},
): ErrorCollector {
  const maxEntries = Math.max(1, options.maxEntries ?? 8);
  const maxLength = Math.max(16, options.maxLength ?? 300);
  const entries: string[] = [];

  const push = (msg: string) => {
    const clean = msg.replace(/\s+/g, " ").trim().slice(0, maxLength);
    if (!clean) return;
    if (entries.length >= maxEntries) entries.shift();
    entries.push(clean);
  };

  const attach = (win?: Window) => {
    const target = win ?? (typeof window !== "undefined" ? window : undefined);
    if (!target) return () => {};
    const onError = (e: ErrorEvent) => {
      if (e.message) push(`error: ${e.message}`);
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason =
        e.reason instanceof Error ? e.reason.message : String(e.reason ?? "");
      if (reason) push(`unhandledrejection: ${reason}`);
    };
    target.addEventListener("error", onError);
    target.addEventListener("unhandledrejection", onRejection);
    return () => {
      target.removeEventListener("error", onError);
      target.removeEventListener("unhandledrejection", onRejection);
    };
  };

  return {
    attach,
    push,
    list: () => [...entries],
    clear: () => {
      entries.length = 0;
    },
  };
}
