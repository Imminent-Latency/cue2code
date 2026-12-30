export type ThemeId = "graphite" | "cue" | "obsidian" | "slate" | "paper";

export type ThemeTokens = {
  well: string;
  bg: string;
  panel: string;
  hover: string;
  active: string;
  line: string;
  lineStrong: string;
  muted: string;
  text2: string;
  text: string;
  accent: string;
  accentInk: string;
  danger: string;
  /** Outline drawn on top of the inspected page (hover box, regions). */
  mark: string;
  /** Contrasting ring around `mark`, so it reads on light and dark pages. */
  halo: string;
  shadow: string;
};

export type ThemeDefinition = {
  id: ThemeId;
  name: string;
  description: string;
  scheme: "dark" | "light";
  tokens: ThemeTokens;
};

const DARK_HALO = "rgba(0, 0, 0, 0.6)";
const DARK_SHADOW = "rgba(0, 0, 0, 0.46)";

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: "graphite",
    name: "Graphite",
    description: "Neutral carbon, silver accent",
    scheme: "dark",
    tokens: {
      well: "#111113",
      bg: "#161618",
      panel: "#1d1d20",
      hover: "#27272a",
      active: "#303034",
      line: "#35353a",
      lineStrong: "#4e4e55",
      muted: "#9a9aa3",
      text2: "#c4c4ca",
      text: "#ececee",
      accent: "#e4e4e7",
      accentInk: "#161618",
      danger: "#ff9b9b",
      mark: "#d4d4d8",
      halo: DARK_HALO,
      shadow: DARK_SHADOW,
    },
  },
  {
    id: "cue",
    name: "Cue Mint",
    description: "Dark neutral, mint accent",
    scheme: "dark",
    tokens: {
      well: "#0f1112",
      bg: "#131516",
      panel: "#1a1d1f",
      hover: "#222526",
      active: "#2b2e2f",
      line: "#333637",
      lineStrong: "#4a4e50",
      muted: "#909497",
      text2: "#bbbec0",
      text: "#e6e8e9",
      accent: "#b8eacb",
      accentInk: "#0f1112",
      danger: "#ff9fa2",
      mark: "#b8eacb",
      halo: DARK_HALO,
      shadow: DARK_SHADOW,
    },
  },
  {
    id: "obsidian",
    name: "Obsidian Amber",
    description: "Warm charcoal, amber accent",
    scheme: "dark",
    tokens: {
      well: "#0c0b0a",
      bg: "#141210",
      panel: "#1d1a17",
      hover: "#27231f",
      active: "#322d27",
      line: "#3a342d",
      lineStrong: "#574e43",
      muted: "#a1978a",
      text2: "#cbc2b6",
      text: "#f0eae2",
      accent: "#f4c97a",
      accentInk: "#1a1408",
      danger: "#ff9e8f",
      mark: "#f4c97a",
      halo: DARK_HALO,
      shadow: DARK_SHADOW,
    },
  },
  {
    id: "slate",
    name: "Slate Cobalt",
    description: "Cool slate, sky accent",
    scheme: "dark",
    tokens: {
      well: "#0d1117",
      bg: "#131922",
      panel: "#1a222d",
      hover: "#232d3a",
      active: "#2c3848",
      line: "#334052",
      lineStrong: "#4c5d74",
      muted: "#8f9db0",
      text2: "#bcc7d5",
      text: "#e6ecf3",
      accent: "#7cc4fa",
      accentInk: "#0a1420",
      danger: "#ff9fa2",
      mark: "#7cc4fa",
      halo: DARK_HALO,
      shadow: DARK_SHADOW,
    },
  },
  {
    id: "paper",
    name: "Paper Light",
    description: "Light surfaces, ink accent",
    scheme: "light",
    tokens: {
      well: "#f1f2f4",
      bg: "#f8f9fa",
      panel: "#ffffff",
      hover: "#e9ebee",
      active: "#dfe2e6",
      line: "#d5d8dd",
      lineStrong: "#a9aeb6",
      muted: "#5f656e",
      text2: "#3f444c",
      text: "#18181b",
      accent: "#18181b",
      accentInk: "#ffffff",
      danger: "#b42318",
      mark: "#18181b",
      halo: "rgba(255, 255, 255, 0.85)",
      shadow: "rgba(20, 24, 32, 0.18)",
    },
  },
];

export const DEFAULT_THEME_ID: ThemeId = "graphite";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

function cssVarName(token: string): string {
  return `--pt-${token.replace(/([A-Z])/g, "-$1").replace(/(\d)/g, "-$1").toLowerCase()}`;
}

/** Theme tokens for any element carrying `data-pt-theme`, shared by the overlay and Options. */
export const THEME_CSS = `
[data-pt-theme] {
  --pt-accent-soft: color-mix(in srgb, var(--pt-accent) 14%, transparent);
  --pt-accent-line: color-mix(in srgb, var(--pt-accent) 45%, transparent);
  --pt-danger-soft: color-mix(in srgb, var(--pt-danger) 16%, transparent);
  --pt-danger-line: color-mix(in srgb, var(--pt-danger) 44%, transparent);
  --pt-mark-fill: color-mix(in srgb, var(--pt-mark) 7%, transparent);
  --pt-mark-fill-strong: color-mix(in srgb, var(--pt-mark) 14%, transparent);
  --pt-glass: color-mix(in srgb, var(--pt-panel) 94%, transparent);
}
${THEMES.map(
  (theme) => `[data-pt-theme="${theme.id}"] {
  color-scheme: ${theme.scheme};
${Object.entries(theme.tokens)
  .map(([token, value]) => `  ${cssVarName(token)}: ${value};`)
  .join("\n")}
}`,
).join("\n")}
`;
