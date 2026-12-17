import {
  resolveWorkbenchThemeTokens,
  workbenchThemeStyle,
} from "@cue2code/code-editor";

export const SITE_THEME_CACHE_KEY = "cue2code.site.theme.cache";

const appliedSiteThemeKeys = new Set<string>();

/** Applies the active editor theme tokens to `document.documentElement` site-wide. */
export function applySiteTheme(themeId: string | undefined): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const tokens = resolveWorkbenchThemeTokens(themeId);
  const vars = workbenchThemeStyle(tokens);

  if (!tokens || !vars) {
    try {
      const raw = window.localStorage.getItem(SITE_THEME_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { vars?: Record<string, string> };
        if (parsed?.vars && typeof parsed.vars === "object") {
          for (const key of Object.keys(parsed.vars)) {
            if (key.startsWith("--")) appliedSiteThemeKeys.add(key);
          }
        }
      }
      window.localStorage.removeItem(SITE_THEME_CACHE_KEY);
    } catch {
      /* ignore storage errors */
    }
    for (const key of appliedSiteThemeKeys) {
      root.style.removeProperty(key);
    }
    appliedSiteThemeKeys.clear();
    root.style.colorScheme = "dark";
    root.removeAttribute("data-wb-theme");
    root.removeAttribute("data-wb-scheme");
    root.setAttribute("data-mantine-color-scheme", "dark");
    return;
  }

  for (const [key, value] of Object.entries(vars)) {
    if (key.startsWith("--")) {
      root.style.setProperty(key, value);
      appliedSiteThemeKeys.add(key);
    }
  }
  root.style.colorScheme = tokens.colorScheme;
  root.setAttribute("data-wb-theme", tokens.themeId);
  root.setAttribute("data-wb-scheme", tokens.colorScheme);
  root.setAttribute("data-mantine-color-scheme", tokens.colorScheme);

  try {
    window.localStorage.setItem(
      SITE_THEME_CACHE_KEY,
      JSON.stringify({
        themeId: tokens.themeId,
        colorScheme: tokens.colorScheme,
        vars,
      }),
    );
  } catch {
    /* ignore storage quota failures */
  }
}

export const SITE_THEME_BOOTSTRAP_SCRIPT = `(()=>{try{var raw=localStorage.getItem("${SITE_THEME_CACHE_KEY}");if(!raw)return;var data=JSON.parse(raw);if(!data||typeof data!=="object")return;var root=document.documentElement;var vars=data.vars;if(vars&&typeof vars==="object"){for(var k in vars){if(Object.prototype.hasOwnProperty.call(vars,k)&&k.indexOf("--")===0){root.style.setProperty(k,vars[k]);}}}if(data.colorScheme==="light"||data.colorScheme==="dark"){root.style.colorScheme=data.colorScheme;root.setAttribute("data-wb-scheme",data.colorScheme);root.setAttribute("data-mantine-color-scheme",data.colorScheme);}if(typeof data.themeId==="string"&&data.themeId){root.setAttribute("data-wb-theme",data.themeId);}}catch{}})();`;
