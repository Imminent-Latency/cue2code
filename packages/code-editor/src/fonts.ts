export type EditorFontPreset = {
  id: string;
  label: string;
  fontFamily: string;
  googleFontsHref?: string;
  ligaturesSupported: boolean;
  note?: string;
};

export const DEFAULT_SYSTEM_MONO_FAMILY =
  '"SFMono-Regular",Consolas,"Liberation Mono",monospace';

export const DEFAULT_EDITOR_FONT_FAMILY =
  '"JetBrains Mono",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace';

export const EDITOR_FONT_PRESETS: readonly EditorFontPreset[] = [
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    fontFamily: DEFAULT_EDITOR_FONT_FAMILY,
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=JetBrains+Mono:ital,wght@0,400..700;1,400..700&display=swap",
    ligaturesSupported: true,
    note: "Crisp coding typeface with rich ligatures",
  },
  {
    id: "fira-code",
    label: "Fira Code",
    fontFamily:
      '"Fira Code",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Fira+Code:wght@400..700&display=swap",
    ligaturesSupported: true,
    note: "Classic monospace with programming ligatures",
  },
  {
    id: "cascadia-code",
    label: "Cascadia Code",
    fontFamily:
      '"Cascadia Code",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Cascadia+Code:ital,wght@0,400..700;1,400..700&display=swap",
    ligaturesSupported: true,
    note: "Modern terminal & IDE monospace with ligatures",
  },
  {
    id: "ibm-plex-mono",
    label: "IBM Plex Mono",
    fontFamily:
      '"IBM Plex Mono",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:ital,wght@0,400;0,500;0,600;0,700;1,400;1,600&display=swap",
    ligaturesSupported: false,
    note: "Structured, high-legibility grotesk mono",
  },
  {
    id: "source-code-pro",
    label: "Source Code Pro",
    fontFamily:
      '"Source Code Pro",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Source+Code+Pro:ital,wght@0,400..700;1,400..700&display=swap",
    ligaturesSupported: false,
    note: "Adobe's balanced coding monospace",
  },
  {
    id: "geist-mono",
    label: "Geist Mono",
    fontFamily:
      '"Geist Mono",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400..700&display=swap",
    ligaturesSupported: false,
    note: "Clean geometric technical monospace",
  },
  {
    id: "roboto-mono",
    label: "Roboto Mono",
    fontFamily:
      '"Roboto Mono",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Roboto+Mono:ital,wght@0,400..700;1,400..700&display=swap",
    ligaturesSupported: false,
    note: "Clear geometric screen monospace",
  },
  {
    id: "inconsolata",
    label: "Inconsolata",
    fontFamily:
      '"Inconsolata",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Inconsolata:wght@400..700&display=swap",
    ligaturesSupported: false,
    note: "Compact humanist monospace",
  },
  {
    id: "ubuntu-mono",
    label: "Ubuntu Mono",
    fontFamily:
      '"Ubuntu Mono",ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace',
    googleFontsHref:
      "https://fonts.googleapis.com/css2?family=Ubuntu+Mono:ital,wght@0,400;0,700;1,400;1,700&display=swap",
    ligaturesSupported: false,
    note: "Warm, narrow-set monospace",
  },
  {
    id: "system-mono",
    label: "System Mono",
    fontFamily: DEFAULT_SYSTEM_MONO_FAMILY,
    ligaturesSupported: false,
    note: "OS default monospace stack (no network font)",
  },
];

function normalizeFontStack(fontFamily: string): string {
  return fontFamily.replace(/\s+/g, " ").trim().toLowerCase();
}

function extractPrimaryFamily(fontFamily: string): string {
  const first = fontFamily.split(",")[0] ?? "";
  return first.replace(/^["'\s]+|["'\s]+$/g, "").toLowerCase();
}

/**
 * Matches a CSS font-family stack against built-in presets by exact normalized stack,
 * or by preset id if passed directly.
 */
export function matchEditorFontPreset(fontFamily: string): EditorFontPreset | null {
  const normalized = normalizeFontStack(fontFamily);
  if (!normalized) return null;
  for (const preset of EDITOR_FONT_PRESETS) {
    if (
      normalizeFontStack(preset.fontFamily) === normalized ||
      preset.id === normalized
    ) {
      return preset;
    }
  }
  return null;
}

function findLoadablePreset(fontFamily: string): EditorFontPreset | null {
  const exact = matchEditorFontPreset(fontFamily);
  if (exact) return exact;
  const primary = extractPrimaryFamily(fontFamily);
  if (!primary) return null;
  for (const preset of EDITOR_FONT_PRESETS) {
    if (!preset.googleFontsHref) continue;
    if (extractPrimaryFamily(preset.fontFamily) === primary) {
      return preset;
    }
  }
  return null;
}

const loadedFontPromises = new Map<string, Promise<boolean>>();

/**
 * Ensures any Google Font backing `fontFamily` is injected into `document.head`
 * and waited on via `document.fonts`, returning `true` when an external font was
 * loaded (so callers can remeasure Monaco font metrics).
 */
export async function ensureEditorFontLoaded(fontFamily: string): Promise<boolean> {
  if (typeof document === "undefined") return false;
  const preset = findLoadablePreset(fontFamily);
  if (!preset?.googleFontsHref) return false;

  const cacheKey = preset.id;
  const existing = loadedFontPromises.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const selector = `link[data-c2c-editor-font="${preset.id}"]`;
    let link = document.head.querySelector<HTMLLinkElement>(selector);
    if (!link) {
      link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = preset.googleFontsHref!;
      link.dataset.c2cEditorFont = preset.id;
      const loadDone = new Promise<void>((resolve) => {
        link!.addEventListener("load", () => resolve(), { once: true });
        link!.addEventListener("error", () => resolve(), { once: true });
        // Fallback timeout so slow/offline networks never hang editor setup.
        setTimeout(resolve, 4000);
      });
      document.head.appendChild(link);
      await loadDone;
    }
    try {
      const primaryName = preset.label;
      if (document.fonts && typeof document.fonts.load === "function") {
        await Promise.race([
          document.fonts.load(`400 14px "${primaryName}"`),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
      if (document.fonts && document.fonts.ready) {
        await Promise.race([
          document.fonts.ready,
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      }
    } catch {
      // Non-fatal: system fallback renders cleanly.
    }
    return true;
  })();

  loadedFontPromises.set(cacheKey, promise);
  return promise;
}
