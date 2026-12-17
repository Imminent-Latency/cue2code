import type { EditorThemeSpec } from "./types";

export type EditorThemeGroup =
  | "cue2code"
  | "atelier-dark"
  | "atelier-light"
  | "base2tone-dark"
  | "monaco";

export type EditorThemePreviewPalette = {
  bg: string;
  surface: string;
  fg: string;
  comment: string;
  keyword: string;
  func: string;
  string: string;
  number: string;
  type: string;
  accent: string;
  cursor: string;
  border: string;
  isDark: boolean;
};

export type EditorThemeMeta = {
  id: string;
  label: string;
  group: EditorThemeGroup;
  groupLabel: string;
  isDark: boolean;
  attribution?: string;
  preview: EditorThemePreviewPalette;
  spec?: EditorThemeSpec;
};

function stripHash(hex: string): string {
  return hex.startsWith("#") ? hex.slice(1) : hex;
}

function withAlpha(hex: string, alphaHex: string): string {
  return `#${stripHash(hex).slice(0, 6)}${alphaHex}`;
}

type Base16Palette = {
  base00: string;
  base01: string;
  base02: string;
  base03: string;
  base04: string;
  base05: string;
  base06: string;
  base07: string;
  base08: string;
  base09: string;
  base0a: string;
  base0b: string;
  base0c: string;
  base0d: string;
  base0e: string;
  base0f: string;
};

function buildBase16Rules(
  p: Base16Palette,
  mode: "atelier-dark" | "atelier-light" | "base2tone-dark",
): EditorThemeSpec["rules"] {
  const neutralFg = mode === "atelier-light" ? p.base02 : p.base06;
  const mutedPunct = mode === "atelier-light" ? p.base03 : p.base05;
  const commentHex = p.base03;

  // Atelier follows standard Base16 mappings; Base2Tone emphasizes its two-hue split.
  const keywordHex = p.base0e;
  const stringHex = mode === "base2tone-dark" ? p.base0c : p.base0b;
  const numberHex = p.base09;
  const funcHex = p.base0d;
  const typeHex = p.base0a;
  const varHex = mode === "base2tone-dark" ? p.base0f : p.base08;
  const propertyHex = mode === "base2tone-dark" ? p.base0b : p.base0d;
  const regexHex = mode === "base2tone-dark" ? p.base0d : p.base0c;
  const tagHex = p.base08;
  const attrHex = mode === "base2tone-dark" ? p.base0b : p.base09;
  const specialHex = p.base0f;

  return [
    { token: "comment", foreground: stripHash(commentHex), fontStyle: "italic" },
    { token: "comment.doc", foreground: stripHash(commentHex), fontStyle: "italic" },
    { token: "keyword", foreground: stripHash(keywordHex) },
    { token: "keyword.control", foreground: stripHash(keywordHex) },
    { token: "storage", foreground: stripHash(keywordHex) },
    { token: "string", foreground: stripHash(stringHex) },
    { token: "string.escape", foreground: stripHash(regexHex) },
    { token: "regexp", foreground: stripHash(regexHex) },
    { token: "number", foreground: stripHash(numberHex) },
    { token: "constant", foreground: stripHash(numberHex) },
    { token: "type", foreground: stripHash(typeHex) },
    { token: "type.identifier", foreground: stripHash(typeHex) },
    { token: "entity.name.type", foreground: stripHash(typeHex) },
    { token: "entity.name.class", foreground: stripHash(typeHex) },
    { token: "support.type", foreground: stripHash(typeHex) },
    { token: "entity.name.function", foreground: stripHash(funcHex) },
    { token: "support.function", foreground: stripHash(funcHex) },
    { token: "function", foreground: stripHash(funcHex) },
    { token: "variable", foreground: stripHash(neutralFg) },
    { token: "variable.parameter", foreground: stripHash(varHex) },
    { token: "variable.predefined", foreground: stripHash(varHex) },
    { token: "attribute.name", foreground: stripHash(attrHex) },
    { token: "attribute.value", foreground: stripHash(stringHex) },
    { token: "tag", foreground: stripHash(tagHex) },
    { token: "metatag", foreground: stripHash(specialHex) },
    { token: "property", foreground: stripHash(propertyHex) },
    { token: "key", foreground: stripHash(propertyHex) },
    { token: "delimiter", foreground: stripHash(mutedPunct) },
    { token: "delimiter.bracket", foreground: stripHash(mutedPunct) },
    { token: "operator", foreground: stripHash(mutedPunct) },
    { token: "invalid", foreground: stripHash(p.base08), fontStyle: "underline" },
  ];
}

function buildAtelierDarkTheme(slug: string, label: string, p: Base16Palette): EditorThemeMeta {
  const id = `atelier-${slug}-dark`;
  const rules = buildBase16Rules(p, "atelier-dark");
  const spec: EditorThemeSpec = {
    id,
    base: "vs-dark",
    inherit: true,
    rules,
    colors: {
      "editor.background": p.base00,
      "editor.foreground": p.base06,
      "editor.lineHighlightBackground": withAlpha(p.base01, "aa"),
      "editor.lineHighlightBorder": p.base01,
      "editor.selectionBackground": withAlpha(p.base02, "88"),
      "editor.inactiveSelectionBackground": withAlpha(p.base02, "44"),
      "editorLineNumber.foreground": p.base03,
      "editorLineNumber.activeForeground": p.base05,
      "editorGutter.background": p.base00,
      "editorCursor.foreground": p.base0d,
      "editorRuler.foreground": withAlpha(p.base03, "72"),
      "editorIndentGuide.background1": p.base01,
      "editorIndentGuide.activeBackground1": p.base02,
      "editorBracketMatch.background": withAlpha(p.base02, "55"),
      "editorBracketMatch.border": p.base0d,
      "editorWidget.background": p.base01,
      "editorSuggestWidget.background": p.base01,
      "editorSuggestWidget.selectedBackground": p.base02,
      "editorHoverWidget.background": p.base01,
      "editorHoverWidget.foreground": p.base06,
      "editorHoverWidget.border": p.base02,
      "menu.background": p.base01,
      "menu.foreground": p.base06,
      "menu.selectionBackground": p.base02,
      "menu.border": p.base02,
    },
  };
  return {
    id,
    label,
    group: "atelier-dark",
    groupLabel: "Atelier Dark (atelierbram)",
    isDark: true,
    attribution: "Atelier Schemes by Bram de Haan (MIT)",
    spec,
    preview: {
      bg: p.base00,
      surface: p.base01,
      fg: p.base06,
      comment: p.base03,
      keyword: p.base0e,
      func: p.base0d,
      string: p.base0b,
      number: p.base09,
      type: p.base0a,
      accent: p.base0d,
      cursor: p.base0d,
      border: p.base02,
      isDark: true,
    },
  };
}

function buildAtelierLightTheme(slug: string, label: string, p: Base16Palette): EditorThemeMeta {
  const id = `atelier-${slug}-light`;
  const rules = buildBase16Rules(p, "atelier-light");
  const spec: EditorThemeSpec = {
    id,
    base: "vs",
    inherit: true,
    rules,
    colors: {
      "editor.background": p.base07,
      "editor.foreground": p.base02,
      "editor.lineHighlightBackground": withAlpha(p.base06, "b8"),
      "editor.lineHighlightBorder": p.base06,
      "editor.selectionBackground": withAlpha(p.base04, "42"),
      "editor.inactiveSelectionBackground": withAlpha(p.base04, "26"),
      "editorLineNumber.foreground": p.base04,
      "editorLineNumber.activeForeground": p.base01,
      "editorGutter.background": p.base07,
      "editorCursor.foreground": p.base0d,
      "editorRuler.foreground": withAlpha(p.base04, "78"),
      "editorIndentGuide.background1": p.base06,
      "editorIndentGuide.activeBackground1": p.base04,
      "editorBracketMatch.background": withAlpha(p.base06, "99"),
      "editorBracketMatch.border": p.base0d,
      "editorWidget.background": p.base06,
      "editorSuggestWidget.background": p.base06,
      "editorSuggestWidget.selectedBackground": p.base05,
      "editorHoverWidget.background": p.base06,
      "editorHoverWidget.foreground": p.base02,
      "editorHoverWidget.border": p.base04,
      "menu.background": p.base06,
      "menu.foreground": p.base02,
      "menu.selectionBackground": p.base05,
      "menu.border": p.base04,
    },
  };
  return {
    id,
    label,
    group: "atelier-light",
    groupLabel: "Atelier Light (atelierbram)",
    isDark: false,
    attribution: "Atelier Schemes by Bram de Haan (MIT)",
    spec,
    preview: {
      bg: p.base07,
      surface: p.base06,
      fg: p.base02,
      comment: p.base03,
      keyword: p.base0e,
      func: p.base0d,
      string: p.base0b,
      number: p.base09,
      type: p.base0a,
      accent: p.base0d,
      cursor: p.base0d,
      border: p.base05,
      isDark: false,
    },
  };
}

function buildBase2ToneDarkTheme(slug: string, label: string, p: Base16Palette): EditorThemeMeta {
  const id = `base2tone-${slug}-dark`;
  const rules = buildBase16Rules(p, "base2tone-dark");
  const spec: EditorThemeSpec = {
    id,
    base: "vs-dark",
    inherit: true,
    rules,
    colors: {
      "editor.background": p.base00,
      "editor.foreground": p.base06,
      "editor.lineHighlightBackground": withAlpha(p.base01, "b0"),
      "editor.lineHighlightBorder": p.base01,
      "editor.selectionBackground": withAlpha(p.base02, "85"),
      "editor.inactiveSelectionBackground": withAlpha(p.base02, "44"),
      "editorLineNumber.foreground": p.base03,
      "editorLineNumber.activeForeground": p.base06,
      "editorGutter.background": p.base00,
      "editorCursor.foreground": p.base0c,
      "editorRuler.foreground": withAlpha(p.base03, "72"),
      "editorIndentGuide.background1": p.base01,
      "editorIndentGuide.activeBackground1": p.base02,
      "editorBracketMatch.background": withAlpha(p.base02, "55"),
      "editorBracketMatch.border": p.base0e,
      "editorWidget.background": p.base01,
      "editorSuggestWidget.background": p.base01,
      "editorSuggestWidget.selectedBackground": p.base02,
      "editorHoverWidget.background": p.base01,
      "editorHoverWidget.foreground": p.base06,
      "editorHoverWidget.border": p.base02,
      "menu.background": p.base01,
      "menu.foreground": p.base06,
      "menu.selectionBackground": p.base02,
      "menu.border": p.base02,
    },
  };
  return {
    id,
    label,
    group: "base2tone-dark",
    groupLabel: "Base2Tone Dark (atelierbram)",
    isDark: true,
    attribution: "Base2Tone by Bram de Haan (MIT)",
    spec,
    preview: {
      bg: p.base00,
      surface: p.base01,
      fg: p.base06,
      comment: p.base03,
      keyword: p.base0e,
      func: p.base0d,
      string: p.base0c,
      number: p.base09,
      type: p.base0a,
      accent: p.base0e,
      cursor: p.base0c,
      border: p.base02,
      isDark: true,
    },
  };
}

export const C2C_DARK_THEME: EditorThemeSpec = {
  id: "c2c-dark",
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "858A8D" },
    { token: "comment.doc", foreground: "858A8D" },
    { token: "keyword", foreground: "CBACF5" },
    { token: "keyword.control", foreground: "CBACF5" },
    { token: "storage", foreground: "CBACF5" },
    { token: "string", foreground: "B8D7A7" },
    { token: "number", foreground: "E5B785" },
    { token: "constant", foreground: "E5B785" },
    { token: "type", foreground: "8DD5C4" },
    { token: "type.identifier", foreground: "8DD5C4" },
    { token: "entity.name.type", foreground: "8DD5C4" },
    { token: "entity.name.class", foreground: "8DD5C4" },
    { token: "entity.name.function", foreground: "9BC7F5" },
    { token: "support.function", foreground: "9BC7F5" },
    { token: "function", foreground: "9BC7F5" },
    { token: "delimiter", foreground: "9ea4a8" },
    { token: "operator", foreground: "9ea4a8" },
    { token: "invalid", foreground: "fb7185", fontStyle: "underline" },
  ],
  colors: {
    "editor.background": "#131516",
    "editor.foreground": "#dcdfe0",
    "editorLineNumber.foreground": "#5f6366",
    "editorLineNumber.activeForeground": "#bbbec0",
    "editor.lineHighlightBackground": "#1f2326",
    "editor.selectionBackground": "#3a3e40",
    "editorCursor.foreground": "#ebfff5",
    "editorCursor.background": "#131516",
    "editorRuler.foreground": "#3a3f44",
    "editorWidget.background": "#222526",
    "editorSuggestWidget.background": "#222526",
    "editorSuggestWidget.selectedBackground": "#333637",
    "editorHoverWidget.background": "#222526",
    "editorHoverWidget.foreground": "#dcdfe0",
    "editorHoverWidget.border": "#4a4e50",
    "editorHoverWidget.statusBarBackground": "#1a1d1f",
    "menu.background": "#222526",
    "menu.foreground": "#dcdfe0",
    "menu.selectionBackground": "#333637",
    "menu.selectionForeground": "#e6e8e9",
    "menu.border": "#4a4e50",
    "menu.separatorBackground": "#4a4e50",
  },
};

const ATELIER_SCHEMES: Array<{ slug: string; label: string; palette: Base16Palette }> = [
  {
    slug: "cave",
    label: "Atelier Cave",
    palette: {
      base00: "#19171c",
      base01: "#26232a",
      base02: "#585260",
      base03: "#655f6d",
      base04: "#7e7887",
      base05: "#8b8792",
      base06: "#e2dfe7",
      base07: "#efecf4",
      base08: "#be4678",
      base09: "#aa573c",
      base0a: "#a06e3b",
      base0b: "#2a9292",
      base0c: "#398bc6",
      base0d: "#576ddb",
      base0e: "#955ae7",
      base0f: "#bf40bf",
    },
  },
  {
    slug: "dune",
    label: "Atelier Dune",
    palette: {
      base00: "#20201d",
      base01: "#292824",
      base02: "#6e6b5e",
      base03: "#7d7a68",
      base04: "#999580",
      base05: "#a6a28c",
      base06: "#e8e4cf",
      base07: "#fefbec",
      base08: "#d73737",
      base09: "#b65611",
      base0a: "#ae9513",
      base0b: "#60ac39",
      base0c: "#1fad83",
      base0d: "#6684e1",
      base0e: "#b854d4",
      base0f: "#d43552",
    },
  },
  {
    slug: "estuary",
    label: "Atelier Estuary",
    palette: {
      base00: "#22221b",
      base01: "#302f27",
      base02: "#5f5e4e",
      base03: "#6c6b5a",
      base04: "#878573",
      base05: "#929181",
      base06: "#e7e6df",
      base07: "#f4f3ec",
      base08: "#ba6236",
      base09: "#ae7313",
      base0a: "#a5980d",
      base0b: "#7d9726",
      base0c: "#5b9d48",
      base0d: "#36a166",
      base0e: "#5f9182",
      base0f: "#9d6c7c",
    },
  },
  {
    slug: "forest",
    label: "Atelier Forest",
    palette: {
      base00: "#1b1918",
      base01: "#2c2421",
      base02: "#68615e",
      base03: "#766e6b",
      base04: "#9c9491",
      base05: "#a8a19f",
      base06: "#e6e2e0",
      base07: "#f1efee",
      base08: "#f22c40",
      base09: "#df5320",
      base0a: "#c38418",
      base0b: "#7b9726",
      base0c: "#3d97b8",
      base0d: "#407ee7",
      base0e: "#6666ea",
      base0f: "#c33ff3",
    },
  },
  {
    slug: "heath",
    label: "Atelier Heath",
    palette: {
      base00: "#1b181b",
      base01: "#292329",
      base02: "#695d69",
      base03: "#776977",
      base04: "#9e8f9e",
      base05: "#ab9bab",
      base06: "#d8cad8",
      base07: "#f7f3f7",
      base08: "#ca402b",
      base09: "#a65926",
      base0a: "#bb8a35",
      base0b: "#918b3b",
      base0c: "#159393",
      base0d: "#516aec",
      base0e: "#7b59c0",
      base0f: "#cc33cc",
    },
  },
  {
    slug: "lakeside",
    label: "Atelier Lakeside",
    palette: {
      base00: "#161b1d",
      base01: "#1f292e",
      base02: "#516d7b",
      base03: "#5a7b8c",
      base04: "#7195a8",
      base05: "#7ea2b4",
      base06: "#c1e4f6",
      base07: "#ebf8ff",
      base08: "#d22d72",
      base09: "#935c25",
      base0a: "#8a8a0f",
      base0b: "#568c3b",
      base0c: "#2d8f6f",
      base0d: "#257fad",
      base0e: "#6b6bb8",
      base0f: "#b72dd2",
    },
  },
  {
    slug: "plateau",
    label: "Atelier Plateau",
    palette: {
      base00: "#1b1818",
      base01: "#292424",
      base02: "#585050",
      base03: "#655d5d",
      base04: "#7e7777",
      base05: "#8a8585",
      base06: "#e7dfdf",
      base07: "#f4ecec",
      base08: "#ca4949",
      base09: "#b45a3c",
      base0a: "#a06e3b",
      base0b: "#4b8b8b",
      base0c: "#5485b6",
      base0d: "#7272ca",
      base0e: "#8464c4",
      base0f: "#bd5187",
    },
  },
  {
    slug: "savanna",
    label: "Atelier Savanna",
    palette: {
      base00: "#171c19",
      base01: "#232a25",
      base02: "#526057",
      base03: "#5f6d64",
      base04: "#78877d",
      base05: "#87928a",
      base06: "#dfe7e2",
      base07: "#ecf4ee",
      base08: "#b16139",
      base09: "#9f713c",
      base0a: "#a07e3b",
      base0b: "#489963",
      base0c: "#1c9aa0",
      base0d: "#478c90",
      base0e: "#55859b",
      base0f: "#867469",
    },
  },
  {
    slug: "seaside",
    label: "Atelier Seaside",
    palette: {
      base00: "#131513",
      base01: "#242924",
      base02: "#5e6e5e",
      base03: "#687d68",
      base04: "#809980",
      base05: "#8ca68c",
      base06: "#cfe8cf",
      base07: "#f4fbf4",
      base08: "#e6193c",
      base09: "#87711d",
      base0a: "#98981b",
      base0b: "#29a329",
      base0c: "#1999b3",
      base0d: "#3d62f5",
      base0e: "#ad2bee",
      base0f: "#e619c3",
    },
  },
  {
    slug: "sulphurpool",
    label: "Atelier Sulphurpool",
    palette: {
      base00: "#202746",
      base01: "#293256",
      base02: "#5e6687",
      base03: "#6b7394",
      base04: "#898ea4",
      base05: "#979db4",
      base06: "#dfe2f1",
      base07: "#f5f7ff",
      base08: "#c94922",
      base09: "#c76b29",
      base0a: "#c08b30",
      base0b: "#ac9739",
      base0c: "#22a2c9",
      base0d: "#3d8fd1",
      base0e: "#6679cc",
      base0f: "#9c637a",
    },
  },
];

const BASE2TONE_SCHEMES: Array<{ slug: string; label: string; palette: Base16Palette }> = [
  {
    slug: "cave",
    label: "Base2Tone Cave",
    palette: {
      base00: "#222021",
      base01: "#2f2d2d",
      base02: "#585153",
      base03: "#665c5f",
      base04: "#74676c",
      base05: "#9b7d88",
      base06: "#dbbdc7",
      base07: "#ffebf2",
      base08: "#ab2151",
      base09: "#d2bc4b",
      base0a: "#e5cf61",
      base0b: "#c6be95",
      base0c: "#ffee99",
      base0d: "#f4e07c",
      base0e: "#e21d62",
      base0f: "#c5205a",
    },
  },
  {
    slug: "desert",
    label: "Base2Tone Desert",
    palette: {
      base00: "#292824",
      base01: "#3d3a34",
      base02: "#615e51",
      base03: "#7e7967",
      base04: "#67604c",
      base05: "#af9f6a",
      base06: "#e6d499",
      base07: "#faf5e5",
      base08: "#7a7152",
      base09: "#dd7c3c",
      base0a: "#ed975e",
      base0b: "#c49a7e",
      base0c: "#ffb380",
      base0d: "#f7a56e",
      base0e: "#9f9160",
      base0f: "#8a7f5c",
    },
  },
  {
    slug: "earth",
    label: "Base2Tone Earth",
    palette: {
      base00: "#322d29",
      base01: "#3f3a37",
      base02: "#5b534d",
      base03: "#6a5f58",
      base04: "#796b63",
      base05: "#88786d",
      base06: "#a48774",
      base07: "#fff3eb",
      base08: "#da8952",
      base09: "#bfa05a",
      base0a: "#ccad66",
      base0b: "#a89771",
      base0c: "#fcc440",
      base0d: "#d7b975",
      base0e: "#eba475",
      base0f: "#e39663",
    },
  },
  {
    slug: "forest",
    label: "Base2Tone Forest",
    palette: {
      base00: "#2a2d2a",
      base01: "#353b35",
      base02: "#485148",
      base03: "#535f53",
      base04: "#5e6e5e",
      base05: "#687d68",
      base06: "#b3d6b3",
      base07: "#f0fff0",
      base08: "#45a145",
      base09: "#a2b34d",
      base0a: "#afc059",
      base0b: "#919966",
      base0c: "#e5fb79",
      base0d: "#bed161",
      base0e: "#53c653",
      base0f: "#46b946",
    },
  },
  {
    slug: "heath",
    label: "Base2Tone Heath",
    palette: {
      base00: "#222022",
      base01: "#2f2d2f",
      base02: "#575158",
      base03: "#655c66",
      base04: "#736774",
      base05: "#997d9b",
      base06: "#d9bddb",
      base07: "#fdebff",
      base08: "#a021ab",
      base09: "#d29a4b",
      base0a: "#e5ae61",
      base0b: "#b9a17e",
      base0c: "#ffd599",
      base0d: "#f4c27c",
      base0e: "#d11de2",
      base0f: "#b820c5",
    },
  },
  {
    slug: "lake",
    label: "Base2Tone Lake",
    palette: {
      base00: "#182234",
      base01: "#222d44",
      base02: "#3a4b6e",
      base03: "#46587c",
      base04: "#526589",
      base05: "#4e72bc",
      base06: "#a5c2fe",
      base07: "#e1ebff",
      base08: "#295cc2",
      base09: "#f075b5",
      base0a: "#f584bf",
      base0b: "#ba97a9",
      base0c: "#ffa3d3",
      base0d: "#f994c9",
      base0e: "#406abf",
      base0f: "#3264c8",
    },
  },
  {
    slug: "meadow",
    label: "Base2Tone Meadow",
    palette: {
      base00: "#1c2626",
      base01: "#273434",
      base02: "#495e5f",
      base03: "#556c6d",
      base04: "#62797a",
      base05: "#528c8e",
      base06: "#83f3f6",
      base07: "#e0feff",
      base08: "#207174",
      base09: "#5cb82e",
      base0a: "#71dd3c",
      base0b: "#85987c",
      base0c: "#acf986",
      base0d: "#8eed5e",
      base0e: "#3f8688",
      base0f: "#2e7d7f",
    },
  },
  {
    slug: "pool",
    label: "Base2Tone Pool",
    palette: {
      base00: "#1e2138",
      base01: "#292c47",
      base02: "#44486f",
      base03: "#51557b",
      base04: "#5e6287",
      base05: "#6771c5",
      base06: "#a5adfe",
      base07: "#e1e4ff",
      base08: "#2d3dd2",
      base09: "#ed5e87",
      base0a: "#f4769a",
      base0b: "#ad8590",
      base0c: "#ffa8c1",
      base0d: "#f990ad",
      base0e: "#5762c7",
      base0f: "#3f4ecf",
    },
  },
  {
    slug: "sea",
    label: "Base2Tone Sea",
    palette: {
      base00: "#1d262f",
      base01: "#27323f",
      base02: "#405368",
      base03: "#4a5f78",
      base04: "#536c88",
      base05: "#57718e",
      base06: "#7eb6f6",
      base07: "#ebf4ff",
      base08: "#298dff",
      base09: "#24cc94",
      base0a: "#29e0a3",
      base0b: "#708f85",
      base0c: "#5cffc9",
      base0d: "#47ebb4",
      base0e: "#5ca8ff",
      base0f: "#6bb0ff",
    },
  },
  {
    slug: "space",
    label: "Base2Tone Space",
    palette: {
      base00: "#24242e",
      base01: "#2f2f3c",
      base02: "#515167",
      base03: "#5b5b76",
      base04: "#646487",
      base05: "#767693",
      base06: "#9d9dc8",
      base07: "#ebebff",
      base08: "#5151e6",
      base09: "#dd672c",
      base0a: "#f36e2b",
      base0b: "#6a574d",
      base0c: "#fe8c52",
      base0d: "#f97c3e",
      base0e: "#7676f4",
      base0f: "#6363ee",
    },
  },
];

const C2C_DARK_META: EditorThemeMeta = {
  id: "c2c-dark",
  label: "Cue2Code Dark",
  group: "cue2code",
  groupLabel: "Cue2Code",
  isDark: true,
  spec: C2C_DARK_THEME,
  preview: {
    bg: "#131516",
    surface: "#1a1d1f",
    fg: "#dcdfe0",
    comment: "#858A8D",
    keyword: "#CBACF5",
    func: "#9BC7F5",
    string: "#B8D7A7",
    number: "#E5B785",
    type: "#8DD5C4",
    accent: "#b3edcf",
    cursor: "#ebfff5",
    border: "#3a3e40",
    isDark: true,
  },
};

const MONACO_BUILTIN_METAS: EditorThemeMeta[] = [
  {
    id: "vs-dark",
    label: "VS Dark",
    group: "monaco",
    groupLabel: "Monaco Built-in",
    isDark: true,
    preview: {
      bg: "#1e1e1e",
      surface: "#252526",
      fg: "#d4d4d4",
      comment: "#6a9955",
      keyword: "#569cd6",
      func: "#dcdcaa",
      string: "#ce9178",
      number: "#b5cea8",
      type: "#4ec9b0",
      accent: "#569cd6",
      cursor: "#aeafad",
      border: "#3c3c3c",
      isDark: true,
    },
  },
  {
    id: "vs",
    label: "VS Light",
    group: "monaco",
    groupLabel: "Monaco Built-in",
    isDark: false,
    preview: {
      bg: "#ffffff",
      surface: "#f3f3f3",
      fg: "#1e1e1e",
      comment: "#008000",
      keyword: "#0000ff",
      func: "#795e26",
      string: "#a31515",
      number: "#098658",
      type: "#267f99",
      accent: "#0066bf",
      cursor: "#000000",
      border: "#e5e5e5",
      isDark: false,
    },
  },
  {
    id: "hc-black",
    label: "High Contrast Dark",
    group: "monaco",
    groupLabel: "Monaco Built-in",
    isDark: true,
    preview: {
      bg: "#000000",
      surface: "#0d0d0d",
      fg: "#ffffff",
      comment: "#7ca668",
      keyword: "#569cd6",
      func: "#dcdcaa",
      string: "#ce9178",
      number: "#b5cea8",
      type: "#4ec9b0",
      accent: "#f38518",
      cursor: "#ffffff",
      border: "#6fc3df",
      isDark: true,
    },
  },
  {
    id: "hc-light",
    label: "High Contrast Light",
    group: "monaco",
    groupLabel: "Monaco Built-in",
    isDark: false,
    preview: {
      bg: "#ffffff",
      surface: "#f5f5f5",
      fg: "#292929",
      comment: "#515151",
      keyword: "#0f4a85",
      func: "#5e2ca5",
      string: "#a31515",
      number: "#096d48",
      type: "#185e73",
      accent: "#0f4a85",
      cursor: "#0f4a85",
      border: "#0f4a85",
      isDark: false,
    },
  },
];

export const BUILTIN_EDITOR_THEMES: readonly EditorThemeMeta[] = [
  C2C_DARK_META,
  ...ATELIER_SCHEMES.map((s) =>
    buildAtelierDarkTheme(s.slug, `${s.label} Dark`, s.palette),
  ),
  ...ATELIER_SCHEMES.map((s) =>
    buildAtelierLightTheme(s.slug, `${s.label} Light`, s.palette),
  ),
  ...BASE2TONE_SCHEMES.map((s) =>
    buildBase2ToneDarkTheme(s.slug, `${s.label} Dark`, s.palette),
  ),
  ...MONACO_BUILTIN_METAS,
];

export const BUILTIN_EDITOR_THEME_SPECS: readonly EditorThemeSpec[] =
  BUILTIN_EDITOR_THEMES.flatMap((meta) => (meta.spec ? [meta.spec] : []));

const THEME_META_BY_ID = new Map<string, EditorThemeMeta>(
  BUILTIN_EDITOR_THEMES.map((meta) => [meta.id, meta]),
);

const MONACO_RAW_BUILTINS = new Set<string>(["vs", "vs-dark", "hc-black", "hc-light"]);

function fallbackSpecForMonacoBuiltin(meta: EditorThemeMeta): EditorThemeSpec {
  const base = (
    meta.id === "vs" ||
    meta.id === "vs-dark" ||
    meta.id === "hc-black" ||
    meta.id === "hc-light"
      ? meta.id
      : meta.isDark
        ? "vs-dark"
        : "vs"
  ) as EditorThemeSpec["base"];

  return {
    id: meta.id,
    base,
    inherit: true,
    rules: [
      { token: "comment", foreground: stripHash(meta.preview.comment), fontStyle: "italic" },
      { token: "keyword", foreground: stripHash(meta.preview.keyword) },
      { token: "string", foreground: stripHash(meta.preview.string) },
      { token: "number", foreground: stripHash(meta.preview.number) },
      { token: "constant", foreground: stripHash(meta.preview.number) },
      { token: "type", foreground: stripHash(meta.preview.type) },
      { token: "entity.name.type", foreground: stripHash(meta.preview.type) },
      { token: "entity.name.function", foreground: stripHash(meta.preview.func) },
      { token: "support.function", foreground: stripHash(meta.preview.func) },
    ],
    colors: {
      "editor.background": meta.preview.bg,
      "editor.foreground": meta.preview.fg,
      "editor.lineHighlightBackground": meta.preview.surface,
      "editorRuler.foreground": withAlpha(meta.preview.border, "88"),
    },
  };
}

export function getBuiltinThemeMeta(themeId: string): EditorThemeMeta | null {
  return THEME_META_BY_ID.get(themeId) ?? null;
}

export function resolveEditorTheme(
  themeName: string | undefined,
  customThemes: EditorThemeSpec[] = [],
): string {
  if (!themeName) return "c2c-dark";
  if (customThemes.some((t) => t.id === themeName)) return themeName;
  if (THEME_META_BY_ID.has(themeName) || MONACO_RAW_BUILTINS.has(themeName)) {
    return themeName;
  }
  return "c2c-dark";
}

function getThemeSpecOrFallback(
  resolvedId: string,
  customThemes: EditorThemeSpec[] = [],
): EditorThemeSpec | null {
  const custom = customThemes.find((t) => t.id === resolvedId);
  if (custom) return custom;
  const meta = THEME_META_BY_ID.get(resolvedId);
  if (!meta) return null;
  if (meta.spec) return meta.spec;
  return fallbackSpecForMonacoBuiltin(meta);
}

function sanitizeThemeSegment(id: string): string {
  return id.replace(/[^a-zA-Z0-9-]/g, "-");
}

export type ComposedEditorTheme = {
  monacoThemeId: string;
  baseThemeId: string;
  syntaxThemeId: string;
  spec?: EditorThemeSpec;
};

/**
 * Resolves a base editor theme (`themeName`) optionally paired with an independent
 * syntax highlighting token theme (`syntaxTheme`). When `syntaxTheme` is `"match"`
 * or matches the resolved base theme, returns the uncomposed theme directly.
 */
export function resolveComposedEditorTheme(
  themeName: string | undefined,
  syntaxTheme: string = "match",
  customThemes: EditorThemeSpec[] = [],
): ComposedEditorTheme {
  const baseThemeId = resolveEditorTheme(themeName, customThemes);
  const syntaxThemeId =
    !syntaxTheme || syntaxTheme === "match"
      ? baseThemeId
      : resolveEditorTheme(syntaxTheme, customThemes);

  if (baseThemeId === syntaxThemeId) {
    const meta = THEME_META_BY_ID.get(baseThemeId);
    const custom = customThemes.find((t) => t.id === baseThemeId);
    return {
      monacoThemeId: baseThemeId,
      baseThemeId,
      syntaxThemeId,
      spec: custom ?? meta?.spec,
    };
  }

  const baseSpec = getThemeSpecOrFallback(baseThemeId, customThemes);
  const syntaxSpec = getThemeSpecOrFallback(syntaxThemeId, customThemes);
  if (!baseSpec || !syntaxSpec) {
    return {
      monacoThemeId: baseThemeId,
      baseThemeId,
      syntaxThemeId: baseThemeId,
      spec: baseSpec ?? undefined,
    };
  }

  const composedId = `c2c-composed--${sanitizeThemeSegment(baseThemeId)}--${sanitizeThemeSegment(syntaxThemeId)}`;
  // Keep editor foreground readable on the base theme surface if syntax rules set root text.
  const filteredRules = syntaxSpec.rules.filter((r) => r.token !== "");
  const composedSpec: EditorThemeSpec = {
    id: composedId,
    base: baseSpec.base,
    inherit: baseSpec.inherit,
    colors: { ...baseSpec.colors },
    rules: filteredRules,
  };

  return {
    monacoThemeId: composedId,
    baseThemeId,
    syntaxThemeId,
    spec: composedSpec,
  };
}

function previewFromCustomSpec(spec: EditorThemeSpec): EditorThemePreviewPalette {
  const ruleFg = (tokens: string[], fallback: string): string => {
    for (const token of tokens) {
      const hit = spec.rules.find((r) => r.token === token && r.foreground);
      if (hit?.foreground) return `#${stripHash(hit.foreground)}`;
    }
    return fallback;
  };
  const isDark = spec.base !== "vs" && spec.base !== "hc-light";
  const fg = spec.colors["editor.foreground"] ?? (isDark ? "#eef2f8" : "#1e1e1e");
  return {
    bg: spec.colors["editor.background"] ?? (isDark ? "#15181d" : "#ffffff"),
    surface: spec.colors["editor.lineHighlightBackground"] ?? (isDark ? "#1c2026" : "#f3f3f3"),
    fg,
    comment: ruleFg(["comment"], isDark ? "#667387" : "#6a737d"),
    keyword: ruleFg(["keyword", "keyword.control"], isDark ? "#56b8e6" : "#005cc5"),
    func: ruleFg(["entity.name.function", "support.function", "function"], isDark ? "#93c5fd" : "#6f42c1"),
    string: ruleFg(["string"], isDark ? "#80e5bf" : "#22863a"),
    number: ruleFg(["number", "constant"], isDark ? "#f2c97d" : "#e36209"),
    type: ruleFg(["type", "entity.name.type", "type.identifier"], isDark ? "#c4b5fd" : "#267f99"),
    accent: spec.colors["editorCursor.foreground"] ?? (isDark ? "#56b8e6" : "#005cc5"),
    cursor: spec.colors["editorCursor.foreground"] ?? (isDark ? "#ffffff" : "#000000"),
    border: spec.colors["editorBracketMatch.border"] ?? (isDark ? "#2a303a" : "#d0d7de"),
    isDark,
  };
}

export function getThemePreviewPalette(
  themeName: string | undefined,
  customThemes: EditorThemeSpec[] = [],
): EditorThemePreviewPalette {
  const resolved = resolveEditorTheme(themeName, customThemes);
  const custom = customThemes.find((t) => t.id === resolved);
  if (custom) return previewFromCustomSpec(custom);
  return THEME_META_BY_ID.get(resolved)?.preview ?? C2C_DARK_META.preview;
}

export function getComposedPreviewPalette(
  themeName: string | undefined,
  syntaxTheme: string = "match",
  customThemes: EditorThemeSpec[] = [],
): EditorThemePreviewPalette {
  const basePreview = getThemePreviewPalette(themeName, customThemes);
  if (!syntaxTheme || syntaxTheme === "match") {
    return basePreview;
  }
  const resolvedSyntax = resolveEditorTheme(syntaxTheme, customThemes);
  if (resolvedSyntax === resolveEditorTheme(themeName, customThemes)) {
    return basePreview;
  }
  const syntaxPreview = getThemePreviewPalette(resolvedSyntax, customThemes);
  return {
    ...basePreview,
    comment: syntaxPreview.comment,
    keyword: syntaxPreview.keyword,
    func: syntaxPreview.func,
    string: syntaxPreview.string,
    number: syntaxPreview.number,
    type: syntaxPreview.type,
  };
}

function parseHex(hex: string): [number, number, number] {
  let clean = stripHash(hex).trim();
  if (clean.length === 3) {
    clean = clean[0]! + clean[0]! + clean[1]! + clean[1]! + clean[2]! + clean[2]!;
  }
  if (clean.length < 6) return [21, 24, 29];
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return [
    Number.isFinite(r) ? r : 21,
    Number.isFinite(g) ? g : 24,
    Number.isFinite(b) ? b : 29,
  ];
}

function toHex([r, g, b]: [number, number, number]): string {
  const ch = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${ch(r)}${ch(g)}${ch(b)}`;
}

function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const k = Math.max(0, Math.min(1, t));
  return toHex([ar + (br - ar) * k, ag + (bg - ag) * k, ab + (bb - ab) * k]);
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG 2.1 contrast ratio between two hex colors in `[1, 21]`. */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function minContrastAgainst(fgHex: string, bgHexes: readonly string[]): number {
  let min = Infinity;
  for (const bg of bgHexes) {
    const ratio = contrastRatio(fgHex, bg);
    if (ratio < min) min = ratio;
  }
  return min;
}

function pickBestForeground(
  bgHex: string,
  darkFg = "#111415",
  lightFg = "#ffffff",
): string {
  return contrastRatio(darkFg, bgHex) >= contrastRatio(lightFg, bgHex)
    ? darkFg
    : lightFg;
}

function ensureContrast(
  fgHex: string,
  bgHexes: readonly string[],
  minRatio: number,
  targetPole: string,
): string {
  if (minContrastAgainst(fgHex, bgHexes) >= minRatio) {
    return fgHex;
  }
  let lo = 0;
  let hi = 1;
  let best = mixHex(fgHex, targetPole, 1);
  if (minContrastAgainst(best, bgHexes) < minRatio) {
    return best;
  }
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    const candidate = mixHex(fgHex, targetPole, mid);
    if (minContrastAgainst(candidate, bgHexes) >= minRatio) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return best;
}

export type WorkbenchThemeTokens = {
  themeId: string;
  colorScheme: "dark" | "light";
  well: string;
  page: string;
  bg: string;
  raised: string;
  active: string;
  headerBg: string;
  railBg: string;
  border: string;
  borderStrong: string;
  text: string;
  text2: string;
  muted: string;
  accent: string;
  accentFg: string;
  accentSoft: string;
  switchOn: string;
  danger: string;
  warn: string;
  info: string;
};

const C2C_DARK_WORKBENCH_TOKENS: WorkbenchThemeTokens = {
  themeId: "c2c-dark",
  colorScheme: "dark",
  well: "#0f1112",
  page: "#131516",
  bg: "#1a1d1f",
  raised: "#222526",
  active: "#2b2e2f",
  headerBg: "#131516",
  railBg: "#0f1112",
  border: "#333637",
  borderStrong: "#4a4e50",
  text: "#e6e8e9",
  text2: "#bbbec0",
  muted: "#909497",
  accent: "#9ce0be",
  accentFg: "#111415",
  accentSoft: "rgba(156, 224, 190, 0.14)",
  switchOn: "#2f9e6d",
  danger: "#f38ba8",
  warn: "#e8c48b",
  info: "#8cc2ff",
};

/**
 * Resolves the effective site-wide UI theme from editor preferences. When
 * `uiTheme` is `"match"` (the default), follows the editor theme.
 */
export function resolveEffectiveUiTheme(
  preferences: { theme?: string; uiTheme?: string } | null | undefined,
  customThemes: EditorThemeSpec[] = [],
): string {
  const uiTheme = preferences?.uiTheme?.trim();
  if (uiTheme && uiTheme !== "match") {
    return resolveEditorTheme(uiTheme, customThemes);
  }
  return resolveEditorTheme(preferences?.theme, customThemes);
}

/**
 * Derives coherent UI surface, border, text, and accent tokens for workbench
 * chrome and panels from the active editor theme. Returns `null` for `"c2c-dark"`
 * by default so the app's native CSS ramp applies unchanged, or explicit tokens
 * when `options.includeDefault` is `true` (e.g. isolating a dark workbench inside
 * a light dashboard).
 */
export function resolveWorkbenchThemeTokens(
  themeName: string | undefined,
  customThemes: EditorThemeSpec[] = [],
  options?: { includeDefault?: boolean },
): WorkbenchThemeTokens | null {
  const resolvedId = resolveEditorTheme(themeName, customThemes);
  if (resolvedId === "c2c-dark") {
    return options?.includeDefault ? { ...C2C_DARK_WORKBENCH_TOKENS } : null;
  }

  const preview = getThemePreviewPalette(resolvedId, customThemes);

  if (!preview.isDark) {
    const page = preview.bg;
    const well = mixHex(preview.bg, preview.fg, 0.075);
    const bg = mixHex(preview.bg, preview.fg, 0.04);
    const raised = mixHex(preview.bg, preview.fg, 0.095);
    const active = mixHex(preview.bg, preview.fg, 0.145);
    const text = ensureContrast(
      mixHex(preview.fg, "#000000", 0.35),
      [page, bg, well, raised, active],
      7.0,
      "#0b0d0e",
    );
    const text2 = ensureContrast(
      preview.fg,
      [page, bg, well, raised, active],
      5.2,
      "#0b0d0e",
    );
    // Blend from text toward page so muted stays neutral-to-theme rather than vivid comment hues.
    const muted = ensureContrast(
      mixHex(text, page, 0.34),
      [page, bg, well, raised],
      4.6,
      "#0b0d0e",
    );
    const border = ensureContrast(
      mixHex(preview.bg, preview.fg, 0.22),
      [bg],
      1.5,
      "#000000",
    );
    const borderStrong = ensureContrast(
      mixHex(preview.bg, preview.fg, 0.36),
      [bg, raised],
      2.4,
      "#000000",
    );
    const accent = ensureContrast(preview.accent, [page, bg, well], 4.6, "#0b0d0e");
    const accentFg = pickBestForeground(accent);
    const switchOn = ensureContrast(accent, ["#ffffff"], 3.1, "#0b0d0e");
    const danger = ensureContrast("#c93b4b", [page, bg, well], 4.6, "#5c0f19");
    const warn = ensureContrast("#9a6700", [page, bg, well], 4.6, "#4d3000");
    const info = ensureContrast("#1d64b8", [page, bg, well], 4.6, "#0b2e59");

    return {
      themeId: resolvedId,
      colorScheme: "light",
      well,
      page,
      bg,
      raised,
      active,
      headerBg: well,
      railBg: well,
      border,
      borderStrong,
      text,
      text2,
      muted,
      accent,
      accentFg,
      accentSoft: hexToRgba(accent, 0.14),
      switchOn,
      danger,
      warn,
      info,
    };
  }

  const page = preview.bg;
  const well = mixHex(preview.bg, "#000000", 0.24);
  const rawBg = mixHex(preview.bg, preview.surface, 0.7);
  // Ensure pure-black high-contrast themes still distinguish panel surfaces from the page.
  const bg =
    relativeLuminance(page) < 0.004 && contrastRatio(rawBg, page) < 1.05
      ? "#121416"
      : rawBg;
  const raised = mixHex(bg, preview.fg, 0.08);
  const active = mixHex(bg, preview.fg, 0.14);
  const text = ensureContrast(
    preview.fg,
    [page, bg, well, raised, active],
    7.0,
    "#f5f7f8",
  );
  const text2 = ensureContrast(
    mixHex(text, preview.comment, 0.26),
    [page, bg, well, raised, active],
    5.2,
    "#f5f7f8",
  );
  const muted = ensureContrast(
    mixHex(text, page, 0.34),
    [page, bg, well, raised],
    4.6,
    "#f5f7f8",
  );
  const border = ensureContrast(
    mixHex(preview.bg, preview.fg, 0.2),
    [bg],
    1.5,
    "#ffffff",
  );
  const borderStrong = ensureContrast(
    mixHex(preview.bg, preview.fg, 0.32),
    [bg, raised],
    2.3,
    "#ffffff",
  );
  const accent = ensureContrast(preview.accent, [page, bg, well], 4.6, "#f5f7f8");
  const accentFg = pickBestForeground(accent);
  const switchOn = ensureContrast(accent, ["#ffffff"], 3.1, "#0b0d0e");
  const danger = ensureContrast("#f38ba8", [page, bg, well], 4.6, "#ffe4ec");
  const warn = ensureContrast("#e8c48b", [page, bg, well], 4.6, "#fff2cc");
  const info = ensureContrast("#8cc2ff", [page, bg, well], 4.6, "#e6f2ff");

  return {
    themeId: resolvedId,
    colorScheme: "dark",
    well,
    page,
    bg,
    raised,
    active,
    headerBg: page,
    railBg: well,
    border,
    borderStrong,
    text,
    text2,
    muted,
    accent,
    accentFg,
    accentSoft: hexToRgba(accent, 0.16),
    switchOn,
    danger,
    warn,
    info,
  };
}

/**
 * Converts `WorkbenchThemeTokens` into CSS custom properties covering
 * `@cue2code/workbench` (`--wb-*`), Cue2Code host tokens (`--bg`, `--panel`, ...),
 * and Mantine surface/text variables so both plain and Mantine panes inherit cleanly.
 */
export function workbenchThemeStyle(
  tokens: WorkbenchThemeTokens | null,
): Record<string, string> | undefined {
  if (!tokens) return undefined;
  const accentHover =
    tokens.accentFg === "#111415"
      ? mixHex(tokens.accent, "#ffffff", 0.1)
      : mixHex(tokens.accent, "#000000", 0.12);
  return {
    colorScheme: tokens.colorScheme,
    "--wb-well": tokens.well,
    "--wb-page": tokens.page,
    "--wb-bg": tokens.bg,
    "--wb-raised": tokens.raised,
    "--wb-active": tokens.active,
    "--wb-header-bg": tokens.headerBg,
    "--wb-rail-bg": tokens.railBg,
    "--wb-border": tokens.border,
    "--wb-border-strong": tokens.borderStrong,
    "--wb-text": tokens.text,
    "--wb-text-2": tokens.text2,
    "--wb-muted": tokens.muted,
    "--wb-accent": tokens.accent,
    "--wb-accent-fg": tokens.accentFg,
    "--wb-accent-soft": tokens.accentSoft,
    "--wb-switch-off": tokens.borderStrong,
    "--wb-switch-on": tokens.switchOn,
    "--wb-danger": tokens.danger,
    "--wb-warn": tokens.warn,
    "--wb-info": tokens.info,
    "--well": tokens.well,
    "--sidebar": tokens.well,
    "--bg": tokens.page,
    "--panel": tokens.bg,
    "--panel-hover": tokens.raised,
    "--panel-active": tokens.active,
    "--line": tokens.border,
    "--line-strong": tokens.borderStrong,
    "--text": tokens.text,
    "--text-2": tokens.text2,
    "--muted": tokens.muted,
    "--mint": tokens.accent,
    "--mint-dark": tokens.accentSoft,
    "--blue": tokens.info,
    "--red": tokens.danger,
    "--amber": tokens.warn,
    "--mantine-color-text": tokens.text,
    "--mantine-color-dimmed": tokens.muted,
    "--mantine-color-body": tokens.page,
    "--mantine-color-default": tokens.raised,
    "--mantine-color-default-hover": tokens.active,
    "--mantine-color-default-color": tokens.text,
    "--mantine-color-default-border": tokens.borderStrong,
    "--mantine-color-mint-filled": tokens.accent,
    "--mantine-color-mint-filled-hover": accentHover,
    "--mantine-color-mint-contrast": tokens.accentFg,
    "--mantine-color-mint-5": tokens.accent,
    "--mantine-primary-color-filled": tokens.accent,
    "--mantine-primary-color-filled-hover": accentHover,
    "--mantine-primary-color-contrast": tokens.accentFg,
    "--mantine-color-dark-0": tokens.text,
    "--mantine-color-dark-1": tokens.text2,
    "--mantine-color-dark-2": tokens.muted,
    "--mantine-color-dark-3": tokens.borderStrong,
    "--mantine-color-dark-4": tokens.border,
    "--mantine-color-dark-5": tokens.border,
    "--mantine-color-dark-6": tokens.raised,
    "--mantine-color-dark-7": tokens.bg,
    "--mantine-color-dark-8": tokens.page,
    "--mantine-color-dark-9": tokens.well,
  };
}

/**
 * Derives subtle theme-matched CSS custom properties for rainbow indentation bands.
 */
export function getIndentRainbowStyle(
  palette: EditorThemePreviewPalette,
): Record<string, string> {
  const bgAlpha = palette.isDark ? 0.095 : 0.14;
  const borderAlpha = palette.isDark ? 0.24 : 0.34;
  const bands = [palette.number, palette.string, palette.keyword, palette.func];
  const errHex = palette.isDark ? "#f38ba8" : "#c93b4b";
  return {
    "--c2c-indent-0": hexToRgba(bands[0]!, bgAlpha),
    "--c2c-indent-1": hexToRgba(bands[1]!, bgAlpha),
    "--c2c-indent-2": hexToRgba(bands[2]!, bgAlpha),
    "--c2c-indent-3": hexToRgba(bands[3]!, bgAlpha),
    "--c2c-indent-border-0": hexToRgba(bands[0]!, borderAlpha),
    "--c2c-indent-border-1": hexToRgba(bands[1]!, borderAlpha),
    "--c2c-indent-border-2": hexToRgba(bands[2]!, borderAlpha),
    "--c2c-indent-border-3": hexToRgba(bands[3]!, borderAlpha),
    "--c2c-indent-err": hexToRgba(errHex, palette.isDark ? 0.15 : 0.18),
    "--c2c-indent-border-err": hexToRgba(errHex, palette.isDark ? 0.42 : 0.5),
  };
}
