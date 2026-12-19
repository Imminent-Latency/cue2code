import type { IntelliSenseRegistry } from "@cue2code/intellisense";
import { DEFAULT_EDITOR_FONT_FAMILY } from "./fonts";

export type EditOp = { offset: number; length: number; text: string };

export type TextSelectionRange = {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
};

export type EditorSelectionContext = {
  file: string;
  cursor: { line: number; column: number; lineText: string };
  selection?: TextSelectionRange;
};

export const DEFAULT_RULER_COLUMN = 120;

export const LANGUAGE_STANDARD_RULER_COLUMNS: Readonly<Record<string, number>> = {
  python: 88,
  rust: 100,
  java: 120,
  cpp: 120,
  javascript: 120,
  typescript: 120,
  csharp: 120,
};

export const LANGUAGE_DEFAULT_COMPLETE_FUNCTION_CALLS: Readonly<Record<string, boolean>> = {
  java: true,
  csharp: true,
  cpp: true,
  rust: true,
  python: false,
  javascript: false,
  typescript: false,
};

export type LanguageEditorOverride = {
  tabSize?: number;
  showRuler?: boolean;
  rulerColumn?: number | null;
  completeFunctionCalls?: boolean | null;
  wordWrap?: "off" | "on" | "wordWrapColumn" | "bounded";
  minimap?: boolean;
  folding?: boolean;
  stickyScroll?: boolean;
  inlayHints?: boolean;
  spellcheck?: boolean;
  bracketPairColorization?: boolean;
  bracketPairGuides?: boolean;
  indentRainbow?: boolean;
};

export type LanguageOverrideKey = keyof LanguageEditorOverride;

export const LANGUAGE_OVERRIDE_KEYS: readonly LanguageOverrideKey[] = [
  "tabSize",
  "showRuler",
  "rulerColumn",
  "completeFunctionCalls",
  "wordWrap",
  "minimap",
  "folding",
  "stickyScroll",
  "inlayHints",
  "spellcheck",
  "bracketPairColorization",
  "bracketPairGuides",
  "indentRainbow",
];

export const EDITOR_OVERRIDE_LANGUAGE_IDS: readonly string[] = [
  "python",
  "javascript",
  "typescript",
  "java",
  "cpp",
  "rust",
  "csharp",
  "markdown",
  "json",
  "yaml",
  "toml",
  "html",
  "css",
  "shell",
  "sql",
  "dockerfile",
  "dotenv",
  "plaintext",
];

export type EditorPreferences = {
  theme: string;
  uiTheme: string;
  syntaxTheme: string;
  fontSize: number;
  fontFamily: string;
  fontLigatures: boolean;
  lineHeight: number;
  tabSize: number;
  perLanguageTabSize: Record<string, number>;
  languageOverrides: Record<string, LanguageEditorOverride>;
  showRuler: boolean;
  rulerColumn: number | null;
  completeFunctionCalls: boolean | null;
  wordWrap: "off" | "on" | "wordWrapColumn" | "bounded";
  minimap: boolean;
  folding: boolean;
  stickyScroll: boolean;
  inlayHints: boolean;
  spellcheck: boolean;
  bracketPairColorization: boolean;
  bracketPairGuides: boolean;
  indentRainbow: boolean;
  formatOnSave: boolean;
};

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  theme: "c2c-dark",
  uiTheme: "match",
  syntaxTheme: "match",
  fontSize: 14,
  fontFamily: DEFAULT_EDITOR_FONT_FAMILY,
  fontLigatures: true,
  lineHeight: 24,
  tabSize: 4,
  perLanguageTabSize: {},
  languageOverrides: {},
  showRuler: true,
  rulerColumn: null,
  completeFunctionCalls: null,
  wordWrap: "bounded",
  minimap: false,
  folding: true,
  stickyScroll: false,
  inlayHints: true,
  spellcheck: true,
  bracketPairColorization: true,
  bracketPairGuides: false,
  indentRainbow: false,
  formatOnSave: false,
};

export function clampFontSize(value: number, fallback = DEFAULT_EDITOR_PREFERENCES.fontSize): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(10, Math.min(28, Math.round(value)));
}

export function clampTabSize(value: number, fallback = DEFAULT_EDITOR_PREFERENCES.tabSize): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(16, Math.round(value)));
}

export function clampRulerColumn(value: number, fallback = DEFAULT_RULER_COLUMN): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(40, Math.min(200, Math.round(value)));
}

export type AdaptiveMinimapInput = {
  enabled: boolean;
  lineCount: number;
  maxLineLength: number;
  viewportLines: number;
};

export type AdaptiveMinimapOptions = {
  enabled: boolean;
  maxColumn?: number;
  size?: "proportional" | "fill" | "fit";
  scale?: 1 | 2 | 3;
  renderCharacters?: boolean;
  showSlider?: "always" | "mouseover";
};

/**
 * Scales minimap column width monotonically with file length vs viewport height
 * and longest line width so short/narrow files stay compact rather than wide.
 * Auto-hides the minimap when the entire file fits within the viewport.
 */
export function computeAdaptiveMinimapOptions({
  enabled,
  lineCount,
  maxLineLength,
  viewportLines,
}: AdaptiveMinimapInput): AdaptiveMinimapOptions {
  const safeViewport = Math.max(8, Math.floor(viewportLines || 28));
  const safeLines = Math.max(1, lineCount);
  if (!enabled || safeLines <= safeViewport) {
    return { enabled: false };
  }
  const excessRatio = Math.min(
    1,
    (safeLines - safeViewport) / (safeViewport * 2.5),
  );
  const sizeCap = Math.round(36 + excessRatio * 84);
  const contentCols = Math.max(32, Math.min(120, maxLineLength + 8));
  const rawCols = Math.max(32, Math.min(sizeCap, contentCols));
  const maxColumn = Math.max(32, Math.min(120, Math.round(rawCols / 4) * 4));
  return {
    enabled: true,
    maxColumn,
    size: "proportional",
    scale: 1,
    renderCharacters: true,
    showSlider: "mouseover",
  };
}

export function resolveDefaultRulerColumn(
  language?: string,
  pluginDefault?: number,
): number {
  if (typeof pluginDefault === "number" && Number.isFinite(pluginDefault)) {
    return clampRulerColumn(pluginDefault);
  }
  if (language) {
    const standard = LANGUAGE_STANDARD_RULER_COLUMNS[language.toLowerCase()];
    if (typeof standard === "number") return standard;
  }
  return DEFAULT_RULER_COLUMN;
}

export function resolveRulerColumn(
  rulerColumn: number | null | undefined,
  language?: string,
  pluginDefault?: number,
): number {
  if (typeof rulerColumn === "number" && Number.isFinite(rulerColumn)) {
    return clampRulerColumn(rulerColumn);
  }
  return resolveDefaultRulerColumn(language, pluginDefault);
}

export function resolveDefaultCompleteFunctionCalls(
  language?: string,
  pluginDefault?: boolean,
): boolean {
  if (typeof pluginDefault === "boolean") {
    return pluginDefault;
  }
  if (language) {
    const standard =
      LANGUAGE_DEFAULT_COMPLETE_FUNCTION_CALLS[language.toLowerCase()];
    if (typeof standard === "boolean") return standard;
  }
  return false;
}

export function resolveCompleteFunctionCalls(
  value: boolean | null | undefined,
  language?: string,
  pluginDefault?: boolean,
): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  return resolveDefaultCompleteFunctionCalls(language, pluginDefault);
}

export function resolveLineHeight(
  fontSize: number,
  configuredLineHeight = DEFAULT_EDITOR_PREFERENCES.lineHeight,
): number {
  if (
    configuredLineHeight === DEFAULT_EDITOR_PREFERENCES.lineHeight &&
    fontSize !== DEFAULT_EDITOR_PREFERENCES.fontSize
  ) {
    return Math.max(fontSize + 6, Math.round(fontSize * 1.65));
  }
  return configuredLineHeight;
}

export function normalizeOverrideLanguageId(language?: string): string {
  return (language ?? "").trim().toLowerCase();
}

function isValidWordWrap(val: unknown): val is EditorPreferences["wordWrap"] {
  return (
    val === "off" ||
    val === "on" ||
    val === "wordWrapColumn" ||
    val === "bounded"
  );
}

function normalizeLanguageOverrideEntry(
  raw: unknown,
): LanguageEditorOverride | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const input = raw as Record<string, unknown>;
  const entry: LanguageEditorOverride = {};
  if (typeof input.tabSize === "number" && Number.isFinite(input.tabSize)) {
    entry.tabSize = clampTabSize(input.tabSize);
  }
  if ("rulerColumn" in input) {
    if (input.rulerColumn === null) {
      entry.rulerColumn = null;
    } else if (
      typeof input.rulerColumn === "number" &&
      Number.isFinite(input.rulerColumn)
    ) {
      entry.rulerColumn = clampRulerColumn(input.rulerColumn);
    }
  }
  if ("completeFunctionCalls" in input) {
    if (
      input.completeFunctionCalls === null ||
      typeof input.completeFunctionCalls === "boolean"
    ) {
      entry.completeFunctionCalls = input.completeFunctionCalls;
    }
  }
  if (isValidWordWrap(input.wordWrap)) {
    entry.wordWrap = input.wordWrap;
  }
  for (const flag of [
    "showRuler",
    "minimap",
    "folding",
    "stickyScroll",
    "inlayHints",
    "spellcheck",
    "bracketPairColorization",
    "bracketPairGuides",
    "indentRainbow",
  ] as const) {
    if (typeof input[flag] === "boolean") {
      entry[flag] = input[flag] as boolean;
    }
  }
  return Object.keys(entry).length > 0 ? entry : undefined;
}

export function normalizeEditorPreferences(
  raw: Partial<EditorPreferences> | null | undefined,
): EditorPreferences {
  const input = raw ?? {};
  const perLanguageTabSize: Record<string, number> = {};
  if (input.perLanguageTabSize && typeof input.perLanguageTabSize === "object") {
    for (const [lang, size] of Object.entries(input.perLanguageTabSize)) {
      const langKey = normalizeOverrideLanguageId(lang);
      if (langKey && typeof size === "number" && Number.isFinite(size)) {
        perLanguageTabSize[langKey] = clampTabSize(size);
      }
    }
  }
  const languageOverrides: Record<string, LanguageEditorOverride> = {};
  if (input.languageOverrides && typeof input.languageOverrides === "object") {
    for (const [lang, rawEntry] of Object.entries(input.languageOverrides)) {
      const langKey = normalizeOverrideLanguageId(lang);
      if (!langKey) continue;
      const entry = normalizeLanguageOverrideEntry(rawEntry);
      if (entry) {
        languageOverrides[langKey] = entry;
      }
    }
  }
  const fontSize =
    typeof input.fontSize === "number"
      ? clampFontSize(input.fontSize)
      : DEFAULT_EDITOR_PREFERENCES.fontSize;
  const lineHeight =
    typeof input.lineHeight === "number" && Number.isFinite(input.lineHeight)
      ? Math.max(14, Math.min(48, Math.round(input.lineHeight)))
      : DEFAULT_EDITOR_PREFERENCES.lineHeight;
  const tabSize =
    typeof input.tabSize === "number"
      ? clampTabSize(input.tabSize)
      : DEFAULT_EDITOR_PREFERENCES.tabSize;
  const rulerColumn =
    typeof input.rulerColumn === "number" && Number.isFinite(input.rulerColumn)
      ? clampRulerColumn(input.rulerColumn)
      : null;
  const completeFunctionCalls =
    typeof input.completeFunctionCalls === "boolean"
      ? input.completeFunctionCalls
      : null;
  const validWordWrap = isValidWordWrap(input.wordWrap)
    ? input.wordWrap
    : DEFAULT_EDITOR_PREFERENCES.wordWrap;

  return {
    theme:
      typeof input.theme === "string" && input.theme.trim()
        ? input.theme.trim()
        : DEFAULT_EDITOR_PREFERENCES.theme,
    uiTheme:
      typeof input.uiTheme === "string" && input.uiTheme.trim()
        ? input.uiTheme.trim()
        : DEFAULT_EDITOR_PREFERENCES.uiTheme,
    syntaxTheme:
      typeof input.syntaxTheme === "string" && input.syntaxTheme.trim()
        ? input.syntaxTheme.trim()
        : DEFAULT_EDITOR_PREFERENCES.syntaxTheme,
    fontSize,
    fontFamily:
      typeof input.fontFamily === "string" && input.fontFamily.trim()
        ? input.fontFamily
        : DEFAULT_EDITOR_PREFERENCES.fontFamily,
    fontLigatures:
      typeof input.fontLigatures === "boolean"
        ? input.fontLigatures
        : DEFAULT_EDITOR_PREFERENCES.fontLigatures,
    lineHeight,
    tabSize,
    perLanguageTabSize,
    languageOverrides,
    showRuler:
      typeof input.showRuler === "boolean"
        ? input.showRuler
        : DEFAULT_EDITOR_PREFERENCES.showRuler,
    rulerColumn,
    completeFunctionCalls,
    wordWrap: validWordWrap,
    minimap:
      typeof input.minimap === "boolean"
        ? input.minimap
        : DEFAULT_EDITOR_PREFERENCES.minimap,
    folding:
      typeof input.folding === "boolean"
        ? input.folding
        : DEFAULT_EDITOR_PREFERENCES.folding,
    stickyScroll:
      typeof input.stickyScroll === "boolean"
        ? input.stickyScroll
        : DEFAULT_EDITOR_PREFERENCES.stickyScroll,
    inlayHints:
      typeof input.inlayHints === "boolean"
        ? input.inlayHints
        : DEFAULT_EDITOR_PREFERENCES.inlayHints,
    spellcheck:
      typeof input.spellcheck === "boolean"
        ? input.spellcheck
        : DEFAULT_EDITOR_PREFERENCES.spellcheck,
    bracketPairColorization:
      typeof input.bracketPairColorization === "boolean"
        ? input.bracketPairColorization
        : DEFAULT_EDITOR_PREFERENCES.bracketPairColorization,
    bracketPairGuides:
      typeof input.bracketPairGuides === "boolean"
        ? input.bracketPairGuides
        : DEFAULT_EDITOR_PREFERENCES.bracketPairGuides,
    indentRainbow:
      typeof input.indentRainbow === "boolean"
        ? input.indentRainbow
        : DEFAULT_EDITOR_PREFERENCES.indentRainbow,
    formatOnSave:
      typeof input.formatOnSave === "boolean"
        ? input.formatOnSave
        : DEFAULT_EDITOR_PREFERENCES.formatOnSave,
  };
}

export function resolveEditorPreferencesForLanguage(
  preferences: Partial<EditorPreferences> | null | undefined,
  language?: string,
  defaults?: {
    defaultTabSize?: number;
    defaultRulerColumn?: number;
    defaultCompleteFunctionCalls?: boolean;
  },
): EditorPreferences & {
  effectiveRulerColumn: number;
  effectiveCompleteFunctionCalls: boolean;
} {
  const base = normalizeEditorPreferences(preferences);
  const langKey = normalizeOverrideLanguageId(language);
  const override = langKey ? base.languageOverrides[langKey] : undefined;
  const legacyTab = langKey ? base.perLanguageTabSize[langKey] : undefined;

  const tabSize = clampTabSize(
    override?.tabSize ??
      legacyTab ??
      (preferences?.tabSize !== undefined
        ? base.tabSize
        : (defaults?.defaultTabSize ?? base.tabSize)),
  );
  const rulerColumn =
    override && "rulerColumn" in override
      ? (override.rulerColumn ?? null)
      : base.rulerColumn;
  const effectiveRulerColumn = resolveRulerColumn(
    rulerColumn,
    langKey || undefined,
    defaults?.defaultRulerColumn,
  );
  const completeFunctionCalls =
    override && "completeFunctionCalls" in override
      ? (override.completeFunctionCalls ?? null)
      : base.completeFunctionCalls;
  const effectiveCompleteFunctionCalls = resolveCompleteFunctionCalls(
    completeFunctionCalls,
    langKey || undefined,
    defaults?.defaultCompleteFunctionCalls,
  );

  return {
    ...base,
    tabSize,
    rulerColumn,
    effectiveRulerColumn,
    completeFunctionCalls,
    effectiveCompleteFunctionCalls,
    showRuler: override?.showRuler ?? base.showRuler,
    wordWrap: override?.wordWrap ?? base.wordWrap,
    minimap: override?.minimap ?? base.minimap,
    folding: override?.folding ?? base.folding,
    stickyScroll: override?.stickyScroll ?? base.stickyScroll,
    inlayHints: override?.inlayHints ?? base.inlayHints,
    spellcheck: override?.spellcheck ?? base.spellcheck,
    bracketPairColorization:
      override?.bracketPairColorization ?? base.bracketPairColorization,
    bracketPairGuides: override?.bracketPairGuides ?? base.bracketPairGuides,
    indentRainbow: override?.indentRainbow ?? base.indentRainbow,
  };
}

export function setLanguageOverrideField<K extends LanguageOverrideKey>(
  prefs: EditorPreferences,
  language: string,
  key: K,
  value: LanguageEditorOverride[K],
): EditorPreferences {
  const base = normalizeEditorPreferences(prefs);
  const langKey = normalizeOverrideLanguageId(language);
  if (!langKey) return base;
  const nextOverrides = { ...base.languageOverrides };
  nextOverrides[langKey] = {
    ...(nextOverrides[langKey] ?? {}),
    [key]: value,
  };
  const nextPerLangTab = { ...base.perLanguageTabSize };
  if (key === "tabSize") {
    delete nextPerLangTab[langKey];
  }
  return normalizeEditorPreferences({
    ...base,
    perLanguageTabSize: nextPerLangTab,
    languageOverrides: nextOverrides,
  });
}

export function clearLanguageOverrideField(
  prefs: EditorPreferences,
  language: string,
  key: LanguageOverrideKey,
): EditorPreferences {
  const base = normalizeEditorPreferences(prefs);
  const langKey = normalizeOverrideLanguageId(language);
  if (!langKey) return base;
  const nextOverrides = { ...base.languageOverrides };
  const current = { ...(nextOverrides[langKey] ?? {}) };
  delete current[key];
  if (Object.keys(current).length === 0) {
    delete nextOverrides[langKey];
  } else {
    nextOverrides[langKey] = current;
  }
  const nextPerLangTab = { ...base.perLanguageTabSize };
  if (key === "tabSize") {
    delete nextPerLangTab[langKey];
  }
  return normalizeEditorPreferences({
    ...base,
    perLanguageTabSize: nextPerLangTab,
    languageOverrides: nextOverrides,
  });
}

export function clearLanguageOverrides(
  prefs: EditorPreferences,
  language: string,
): EditorPreferences {
  const base = normalizeEditorPreferences(prefs);
  const langKey = normalizeOverrideLanguageId(language);
  if (!langKey) return base;
  const nextOverrides = { ...base.languageOverrides };
  delete nextOverrides[langKey];
  const nextPerLangTab = { ...base.perLanguageTabSize };
  delete nextPerLangTab[langKey];
  return normalizeEditorPreferences({
    ...base,
    perLanguageTabSize: nextPerLangTab,
    languageOverrides: nextOverrides,
  });
}

export function countLanguageOverrides(
  prefs: EditorPreferences,
  language: string,
): number {
  const base = normalizeEditorPreferences(prefs);
  const langKey = normalizeOverrideLanguageId(language);
  if (!langKey) return 0;
  const override = base.languageOverrides[langKey];
  let count = override ? Object.keys(override).length : 0;
  if (
    base.perLanguageTabSize[langKey] !== undefined &&
    override?.tabSize === undefined
  ) {
    count += 1;
  }
  return count;
}

export function listCustomizedLanguages(
  prefs: EditorPreferences,
): Array<{ id: string; count: number }> {
  const base = normalizeEditorPreferences(prefs);
  const ids = new Set<string>([
    ...Object.keys(base.languageOverrides),
    ...Object.keys(base.perLanguageTabSize),
  ]);
  const out: Array<{ id: string; count: number }> = [];
  for (const id of ids) {
    const count = countLanguageOverrides(base, id);
    if (count > 0) {
      out.push({ id, count });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export type EditorThemeSpec = {
  id: string;
  base: "vs" | "vs-dark" | "hc-black" | "hc-light";
  inherit: boolean;
  rules: Array<{ token: string; foreground?: string; background?: string; fontStyle?: string }>;
  colors: Record<string, string>;
};

export type EditorActionSpec = {
  id: string;
  label: string;
  keybindings?: number[] | ((monaco: any) => number[]);
  contextMenuGroupId?: string;
  contextMenuOrder?: number;
  precondition?: string;
  disabled?: boolean;
  run: (ctx: EditorSelectionContext) => void;
};

export type EditorDecorationSpec = {
  range: {
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
  };
  className?: string;
  isWholeLine?: boolean;
  hoverMessage?: string;
  inlineClassName?: string;
};

export type CodeEditorHandle = {
  getValue: () => string;
  getSelectionContext: () => EditorSelectionContext | undefined;
  revealRange: (range: {
    startLine: number;
    startColumn: number;
    endLine?: number;
    endColumn?: number;
  }) => void;
  applyEdits: (edits: Array<{
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
    text: string;
  }>) => void;
  setDecorations: (owner: string, decorations: EditorDecorationSpec[]) => void;
  formatDocument: () => Promise<void>;
  focus: () => void;
};

export type RunTargetRequest = {
  filePath: string;
  line: number;
  kind: "class" | "method";
  label: string;
};

export type CoreCodeEditorProps = {
  registry: IntelliSenseRegistry;
  value: string;
  language: string;
  filePath?: string;
  workspaceFiles?: Record<string, string>;
  workspaceRevision?: number;
  monacoLanguage?: string;
  disableLsp?: boolean;
  readOnly?: boolean;
  preferences?: Partial<EditorPreferences>;
  customThemes?: EditorThemeSpec[];
  actions?: EditorActionSpec[];
  monacoVsPath?: string;
  spellWorkerUrl?: string;
  onEdit?: (value: string, edits: EditOp[], origin: string) => void;
  diffFrom?: string;
  label?: string;
  revealLine?: number;
  onDiagnostics?: (count: number, status: string, detail?: string) => void;
  diagnosticsRetry?: number;
  onSelectionContext?: (context: EditorSelectionContext, source?: string) => void;
  onRunTarget?: (target: RunTargetRequest) => void;
  runBusy?: boolean;
  selectionResetKey?: number;
  hostContext?: unknown;
  editorRef?: { current: CodeEditorHandle | null };
  dataAttributes?: Record<string, string | undefined>;
};
