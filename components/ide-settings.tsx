"use client";
import {
  AlertTriangle,
  Check,
  Clock3,
  Code2,
  Download,
  FlaskConical,
  ArrowRight,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button as MantineButton,
  NumberInput,
  Select,
  Switch,
  TextInput,
} from "@mantine/core";
import {
  BUILTIN_EDITOR_THEMES,
  DEFAULT_RULER_COLUMN,
  EDITOR_FONT_PRESETS,
  EDITOR_OVERRIDE_LANGUAGE_IDS,
  clampFontSize,
  clampRulerColumn,
  clampTabSize,
  clearLanguageOverrideField,
  clearLanguageOverrides,
  countLanguageOverrides,
  formatFileLanguageLabel,
  getBuiltinThemeMeta,
  listCustomizedLanguages,
  matchEditorFontPreset,
  resolveEditorPreferencesForLanguage,
  setLanguageOverrideField,
  type EditorPreferences,
  type EditorThemeGroup,
  type LanguageEditorOverride,
  type LanguageOverrideKey,
} from "@cue2code/code-editor";
import { DEFAULT_RUNTIME_ASSETS } from "@cue2code/runtimes";
import {
  OfflineAssetManager,
  RUNTIME_CACHE_CHANGED_EVENT,
  usePwaStatus,
  type OfflineLanguageStatus,
} from "@cue2code/vfs/pwa";
import {
  EditorPreviewSnippet,
  RULER_PRESETS,
  useEditorPreferences,
} from "@cue2code/workbench/ext/settings";
import { Button, Panel } from "./ui";
import { ConnectionLine } from "./connections-view";
import { ALL_LANGUAGE_IDS, languageConfig, type LanguageId } from "@/lib/languages";
import {
  classifyRuntimeInstall,
  classifyRuntimeWarmth,
  formatRuntimeSize,
  type RuntimeInstallInfo,
  type RuntimeWarmthInfo,
} from "@/lib/runtime-status";

const BROWSER_EXTRA_LANGUAGES: LanguageId[] = [
  "python",
  "javascript",
  "typescript",
  "rust",
  "csharp",
];

const THEME_GROUP_LABELS: ReadonlyArray<{
  group: EditorThemeGroup;
  label: string;
}> = [
  { group: "cue2code", label: "Cue2Code" },
  { group: "atelier-dark", label: "Atelier Dark" },
  { group: "atelier-light", label: "Atelier Light" },
  { group: "base2tone-dark", label: "Base2Tone Dark" },
  { group: "monaco", label: "Monaco built-in" },
];

const GROUPED_THEME_OPTIONS = THEME_GROUP_LABELS.map(({ group, label }) => ({
  group: label,
  items: BUILTIN_EDITOR_THEMES.filter((t) => t.group === group).map((t) => ({
    value: t.id,
    label: t.label,
  })),
})).filter((g) => g.items.length > 0);

const SYNTAX_THEME_OPTIONS = [
  {
    group: "Linked",
    items: [{ value: "match", label: "Match editor theme" }],
  },
  ...GROUPED_THEME_OPTIONS,
];

const FONT_SELECT_OPTIONS = [
  ...EDITOR_FONT_PRESETS.map((preset) => ({
    value: preset.id,
    label: preset.label,
  })),
  { value: "custom", label: "Custom…" },
];

function renderThemeSwatchOption(value: string, label: string) {
  const meta = value === "match" ? null : getBuiltinThemeMeta(value);
  return (
    <span className="ide-theme-option">
      <span className="ide-theme-option-label">{label}</span>
      {meta && (
        <span className="ide-theme-option-swatches" aria-hidden="true">
          <span style={{ backgroundColor: meta.preview.bg }} />
          <span style={{ backgroundColor: meta.preview.keyword }} />
          <span style={{ backgroundColor: meta.preview.func }} />
          <span style={{ backgroundColor: meta.preview.string }} />
        </span>
      )}
    </span>
  );
}

function ClampedMantineNumber({
  label,
  ariaLabel,
  value,
  min,
  max,
  suffix,
  width,
  disabled,
  clamp,
  onCommit,
}: {
  label: string;
  ariaLabel?: string;
  value: number;
  min: number;
  max: number;
  suffix: string;
  width?: number;
  disabled?: boolean;
  clamp: (n: number) => number;
  onCommit: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | number>(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const handleBlur = () => {
    const parsed =
      typeof draft === "number" ? draft : Number(String(draft).trim());
    if (draft === "" || !Number.isFinite(parsed)) {
      setDraft(value);
      return;
    }
    const clamped = clamp(parsed);
    setDraft(clamped);
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <NumberInput
      label={label}
      aria-label={ariaLabel}
      size="sm"
      min={min}
      max={max}
      step={1}
      suffix={suffix}
      w={width}
      disabled={disabled}
      hideControls
      allowDecimal={false}
      value={draft}
      onChange={(val) => {
        setDraft(val);
        if (val === "") return;
        const parsed = typeof val === "number" ? val : Number(val);
        if (Number.isInteger(parsed) && parsed >= min && parsed <= max) {
          onCommit(parsed);
        }
      }}
      onBlur={handleBlur}
    />
  );
}

export default function IdeSettings({
  busy,
  javaStatus,
  javaDetail = "Java 25 · OpenJDK 25 javac WasmGC LSP (offline-capable)",
  cppStatus,
  cppDetail,
  engineStatuses,
  onWarmJava,
  onWarmCpp,
  onWarmEngine,
  onOpenDemo,
  initialCacheStatuses,
  cacheSupportedOverride,
}: {
  busy: boolean;
  javaStatus: string;
  javaDetail?: string;
  cppStatus: string;
  cppDetail: string;
  engineStatuses?: Partial<
    Record<LanguageId, { state: string; detail: string }>
  >;
  onWarmJava: () => void;
  onWarmCpp: () => void;
  onWarmEngine?: (lang: LanguageId) => void;
  onOpenDemo: () => void;
  initialCacheStatuses?: Partial<Record<LanguageId, OfflineLanguageStatus>>;
  cacheSupportedOverride?: boolean;
}) {
  const assetManager = useMemo(() => new OfflineAssetManager(), []);
  const [cacheSupported, setCacheSupported] = useState<boolean>(
    () => cacheSupportedOverride ?? Boolean(initialCacheStatuses),
  );
  const [cacheStatuses, setCacheStatuses] = useState<
    Partial<Record<LanguageId, OfflineLanguageStatus>>
  >(() => initialCacheStatuses ?? {});
  const [installingByLang, setInstallingByLang] = useState<
    Partial<Record<LanguageId, { completed: number; total: number }>>
  >({});
  const [installErrors, setInstallErrors] = useState<
    Partial<Record<LanguageId, string>>
  >({});

  const refreshCacheStatuses = useCallback(async () => {
    if (!assetManager.isSupported()) return;
    const rows = await assetManager.getCacheStatus([...ALL_LANGUAGE_IDS]);
    const next: Partial<Record<LanguageId, OfflineLanguageStatus>> = {};
    for (const row of rows) {
      next[row.language as LanguageId] = row;
    }
    setCacheStatuses(next);
  }, [assetManager]);

  const engineReadySignature = [
    javaStatus,
    cppStatus,
    ...BROWSER_EXTRA_LANGUAGES.map((id) => engineStatuses?.[id]?.state ?? ""),
  ].join("|");

  useEffect(() => {
    if (cacheSupportedOverride !== undefined) {
      setCacheSupported(cacheSupportedOverride);
      return;
    }
    setCacheSupported(assetManager.isSupported());
  }, [assetManager, cacheSupportedOverride]);

  useEffect(() => {
    if (!cacheSupported || initialCacheStatuses) return;
    void refreshCacheStatuses();
  }, [
    cacheSupported,
    initialCacheStatuses,
    engineReadySignature,
    refreshCacheStatuses,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChanged = () => {
      void refreshCacheStatuses();
    };
    window.addEventListener(RUNTIME_CACHE_CHANGED_EVENT, onChanged);
    return () =>
      window.removeEventListener(RUNTIME_CACHE_CHANGED_EVENT, onChanged);
  }, [refreshCacheStatuses]);

  const handleInstallLanguage = async (langId: LanguageId) => {
    const total = assetManager.urlsForLanguages([langId]).length;
    setInstallErrors((prev) => {
      const next = { ...prev };
      delete next[langId];
      return next;
    });
    setInstallingByLang((prev) => ({
      ...prev,
      [langId]: { completed: 0, total },
    }));
    try {
      const res = await assetManager.cacheLanguageAssets(langId, undefined, {
        onProgress: (progress) => {
          setInstallingByLang((prev) => ({
            ...prev,
            [langId]: { completed: progress.completed, total: progress.total },
          }));
        },
      });
      if (res.failed.length > 0) {
        setInstallErrors((prev) => ({
          ...prev,
          [langId]: `${res.failed.length} asset${res.failed.length === 1 ? "" : "s"} failed to download`,
        }));
      }
      await refreshCacheStatuses();
    } catch (err) {
      setInstallErrors((prev) => ({
        ...prev,
        [langId]: err instanceof Error ? err.message : "Install failed",
      }));
    } finally {
      setInstallingByLang((prev) => {
        const next = { ...prev };
        delete next[langId];
        return next;
      });
    }
  };

  const handleRemoveLanguage = async (langId: LanguageId) => {
    setInstallErrors((prev) => {
      const next = { ...prev };
      delete next[langId];
      return next;
    });
    await assetManager.clearLanguageCache(langId);
    await refreshCacheStatuses();
  };

  // Every editor language in one list: each row surfaces both its persistent
  // offline cache state (Installed / Not installed) and its ephemeral
  // in-memory warmth state (Built-in / Warmed up / Sleeping / Cold).
  const rawEngines: {
    id: LanguageId;
    name: string;
    rawStatus: string;
    detail: string;
    onWarm?: () => void;
  }[] = [
    {
      id: "java",
      name: languageConfig("java").label,
      rawStatus: javaStatus,
      detail: javaDetail,
      onWarm: onWarmJava,
    },
    {
      id: "cpp",
      name: languageConfig("cpp").label,
      rawStatus: cppStatus,
      detail: cppDetail,
      onWarm: onWarmCpp,
    },
    ...BROWSER_EXTRA_LANGUAGES.map((langId) => {
      const cfg = languageConfig(langId);
      const entry = engineStatuses?.[langId];
      return {
        id: langId,
        name: cfg.label,
        rawStatus: entry?.state || "Not loaded",
        detail: entry?.detail || cfg.profileLabel,
        onWarm: onWarmEngine ? () => onWarmEngine(langId) : undefined,
      };
    }),
  ];

  const runtimeRows: {
    id: LanguageId;
    name: string;
    detail: string;
    sizeLabel: string;
    warmth: RuntimeWarmthInfo;
    install: RuntimeInstallInfo;
    installError?: string;
    onWarm?: () => void;
  }[] = rawEngines.map((row) => {
    const assetSpec = DEFAULT_RUNTIME_ASSETS[row.id];
    const install = classifyRuntimeInstall({
      status: cacheStatuses[row.id],
      installing: installingByLang[row.id],
      cacheSupported,
      approxSizeMb: assetSpec?.approxSizeMb,
    });
    return {
      id: row.id,
      name: row.name,
      detail: row.detail,
      sizeLabel: formatRuntimeSize(assetSpec?.approxSizeMb),
      warmth: classifyRuntimeWarmth(row.id, row.rawStatus),
      install,
      installError: installErrors[row.id],
      onWarm: row.onWarm,
    };
  });

  const installedCount = runtimeRows.filter(
    (r) => r.install.kind === "installed",
  ).length;
  const warmCount = runtimeRows.filter(
    (r) => r.warmth.kind === "warm" || r.warmth.kind === "built-in",
  ).length;
  const pwaStatus = usePwaStatus({ enabled: true });
  const [prefs, setPrefs, resetPrefs] = useEditorPreferences();
  const [scopeLang, setScopeLang] = useState<string>("__all__");
  const isLangScope = scopeLang !== "__all__";
  const scopedPrefs = useMemo(
    () =>
      isLangScope
        ? resolveEditorPreferencesForLanguage(prefs, scopeLang)
        : prefs,
    [isLangScope, prefs, scopeLang],
  );
  const displayTabSize = isLangScope ? scopedPrefs.tabSize : prefs.tabSize;
  const displayShowRuler = isLangScope ? scopedPrefs.showRuler : prefs.showRuler;
  const displayRulerColumn = isLangScope
    ? scopedPrefs.rulerColumn
    : prefs.rulerColumn;
  const displayWordWrap = isLangScope ? scopedPrefs.wordWrap : prefs.wordWrap;

  const matchedFont = matchEditorFontPreset(prefs.fontFamily);
  const [customFontMode, setCustomFontMode] = useState<boolean>(
    () => matchedFont === null,
  );
  const [customFontDraft, setCustomFontDraft] = useState<string>(prefs.fontFamily);
  const [customRulerMode, setCustomRulerMode] = useState<boolean>(
    () =>
      displayRulerColumn !== null &&
      !RULER_PRESETS.includes(
        displayRulerColumn as (typeof RULER_PRESETS)[number],
      ),
  );

  useEffect(() => {
    setCustomFontDraft(prefs.fontFamily);
    if (matchEditorFontPreset(prefs.fontFamily) === null) {
      setCustomFontMode(true);
    }
  }, [prefs.fontFamily]);

  useEffect(() => {
    setCustomRulerMode(
      displayRulerColumn !== null &&
        !RULER_PRESETS.includes(
          displayRulerColumn as (typeof RULER_PRESETS)[number],
        ),
    );
  }, [displayRulerColumn, scopeLang]);

  const updatePref = <K extends keyof EditorPreferences>(
    key: K,
    value: EditorPreferences[K],
  ) => {
    setPrefs((prev) => ({ ...prev, [key]: value }));
  };

  const updateScopedPref = <K extends LanguageOverrideKey>(
    key: K,
    value: LanguageEditorOverride[K],
  ) => {
    if (!isLangScope) {
      setPrefs((prev) => ({ ...prev, [key]: value }) as EditorPreferences);
      return;
    }
    setPrefs((prev) => setLanguageOverrideField(prev, scopeLang, key, value));
  };

  const isFieldOverridden = (key: LanguageOverrideKey): boolean => {
    if (!isLangScope) return false;
    const entry = prefs.languageOverrides[scopeLang];
    if (entry && key in entry) return true;
    return key === "tabSize" && prefs.perLanguageTabSize[scopeLang] !== undefined;
  };

  const customizedLanguages = listCustomizedLanguages(prefs);
  const scopeOverrideCount = isLangScope
    ? countLanguageOverrides(prefs, scopeLang)
    : 0;
  const coreScopeIds = [
    "python",
    "javascript",
    "typescript",
    "java",
    "cpp",
    "rust",
    "csharp",
  ];
  const extraScopeIds = Array.from(
    new Set([
      ...EDITOR_OVERRIDE_LANGUAGE_IDS.filter(
        (id) => !coreScopeIds.includes(id),
      ),
      ...customizedLanguages
        .map((c) => c.id)
        .filter((id) => !coreScopeIds.includes(id)),
    ]),
  );
  const scopeSelectData = [
    { value: "__all__", label: "All languages (default)" },
    {
      group: "Core languages",
      items: coreScopeIds.map((id) => {
        const count = countLanguageOverrides(prefs, id);
        const label = formatFileLanguageLabel(id);
        return { value: id, label: count > 0 ? `${label} (${count})` : label };
      }),
    },
    {
      group: "Config & markup",
      items: extraScopeIds.map((id) => {
        const count = countLanguageOverrides(prefs, id);
        const label = formatFileLanguageLabel(id);
        return { value: id, label: count > 0 ? `${label} (${count})` : label };
      }),
    },
  ];

  const fontSelectValue =
    customFontMode || !matchedFont ? "custom" : matchedFont.id;
  const rulerSelectValue = customRulerMode
    ? "custom"
    : displayRulerColumn === null
      ? "auto"
      : String(displayRulerColumn);
  const activeThemeLabel =
    getBuiltinThemeMeta(prefs.theme)?.label ?? prefs.theme;
  const activeFontLabel = matchedFont?.label ?? "Custom";
  const tabLabel =
    displayTabSize === 1 ? "1 space" : `${displayTabSize} spaces`;
  const rulerLabel = !displayShowRuler
    ? "Guide off"
    : displayRulerColumn === null
      ? "Language guide"
      : `Column ${displayRulerColumn}`;

  const runtimeFailing = runtimeRows.filter((r) => r.warmth.tone === "warn");
  const installErrorList = runtimeRows.filter((r) => Boolean(r.installError));
  const summaryLabel = cacheSupported
    ? `${installedCount} of ${runtimeRows.length} installed · ${warmCount} of ${runtimeRows.length} warmed up`
    : `${warmCount} of ${runtimeRows.length} warmed up`;
  const summaryTone =
    runtimeFailing.length > 0 || installErrorList.length > 0
      ? "warn"
      : warmCount === runtimeRows.length &&
          (!cacheSupported || installedCount === runtimeRows.length)
        ? "ok"
        : "pending";
  const summaryDetail =
    runtimeFailing.length > 0
      ? runtimeFailing.map((r) => r.warmth.label).join(" · ")
      : installErrorList.length > 0
        ? installErrorList.map((r) => `${r.name}: ${r.installError}`).join(" · ")
        : summaryTone === "ok"
          ? "Every toolchain is installed offline and warmed up in memory."
          : warmCount === runtimeRows.length
            ? "Every editor engine is warm in this tab. Install any language for offline reloads."
            : "Installed toolchains persist offline; warmed-up engines stay in memory for this tab and sleep when idle.";
  const warmAllRuntimes = () => {
    onWarmJava();
    onWarmCpp();
    if (onWarmEngine)
      for (const langId of BROWSER_EXTRA_LANGUAGES) onWarmEngine(langId);
  };
  return (
    <div className="settings-subpage connections-page">
      <div className="connections-list">
        <Panel
          className="panel connection-card ide-editor-card"
          aria-label="Editor preferences"
        >
          <span className="connection-icon" aria-hidden="true">
            <SlidersHorizontal size={16} />
          </span>
          <div className="connection-main">
            <h2>Editor preferences</h2>
            <p>
              Theme, syntax palette, monospace font, indentation, and page-edge
              guide across every editor.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              {activeThemeLabel} · {activeFontLabel} · {tabLabel} ·{" "}
              {rulerLabel}
            </p>
          </div>
          <div className="connection-actions">
            <Button
              type="button"
              className="button secondary"
              onClick={() => {
                setCustomFontMode(false);
                setCustomRulerMode(false);
                resetPrefs();
              }}
            >
              Reset defaults <RotateCcw size={16} />
            </Button>
          </div>
          <div className="connection-setup ide-editor-setup">
            <div className="ide-editor-controls">
              <div className="ide-editor-grid-2">
                <Select
                  label="Editor theme"
                  size="sm"
                  searchable
                  allowDeselect={false}
                  data={GROUPED_THEME_OPTIONS}
                  value={prefs.theme}
                  onChange={(val) => {
                    if (val) updatePref("theme", val);
                  }}
                  renderOption={({ option }) =>
                    renderThemeSwatchOption(option.value, option.label)
                  }
                />
                <Select
                  label="Syntax highlighting"
                  size="sm"
                  searchable
                  allowDeselect={false}
                  data={SYNTAX_THEME_OPTIONS}
                  value={prefs.syntaxTheme}
                  onChange={(val) => {
                    if (val) updatePref("syntaxTheme", val);
                  }}
                  renderOption={({ option }) =>
                    renderThemeSwatchOption(option.value, option.label)
                  }
                />
              </div>
              <div className="ide-editor-font-row">
                <Select
                  label="Font family"
                  size="sm"
                  searchable
                  allowDeselect={false}
                  data={FONT_SELECT_OPTIONS}
                  value={fontSelectValue}
                  onChange={(val) => {
                    if (!val) return;
                    if (val === "custom") {
                      setCustomFontMode(true);
                      return;
                    }
                    const preset = EDITOR_FONT_PRESETS.find((p) => p.id === val);
                    if (preset) {
                      setCustomFontMode(false);
                      updatePref("fontFamily", preset.fontFamily);
                    }
                  }}
                />
                <ClampedMantineNumber
                  label="Font size"
                  min={10}
                  max={28}
                  suffix=" px"
                  value={prefs.fontSize}
                  clamp={clampFontSize}
                  onCommit={(next) => updatePref("fontSize", next)}
                />
                <div className="ide-editor-font-switch">
                  <Switch
                    size="sm"
                    label="Font ligatures"
                    checked={prefs.fontLigatures}
                    onChange={(e) =>
                      updatePref("fontLigatures", e.currentTarget.checked)
                    }
                  />
                </div>
                {(customFontMode || fontSelectValue === "custom") && (
                  <div className="ide-editor-grid-span">
                    <TextInput
                      label="Custom CSS font-family stack"
                      size="sm"
                      placeholder='"JetBrains Mono", ui-monospace, monospace'
                      value={customFontDraft}
                      onChange={(e) => {
                        const next = e.currentTarget.value;
                        setCustomFontDraft(next);
                        if (next.trim()) {
                          updatePref("fontFamily", next);
                        }
                      }}
                    />
                  </div>
                )}
              </div>
              <div className="ide-editor-scope-bar">
                <div className="ide-editor-scope-row">
                  <Select
                    label="Settings scope"
                    aria-label="Settings language scope"
                    size="sm"
                    searchable
                    allowDeselect={false}
                    data={scopeSelectData}
                    value={scopeLang}
                    onChange={(val) => {
                      if (typeof val === "string" && val) setScopeLang(val);
                    }}
                  />
                  {isLangScope && scopeOverrideCount > 0 && (
                    <Button
                      type="button"
                      className="button secondary ide-editor-scope-clear"
                      aria-label={`Clear ${formatFileLanguageLabel(scopeLang)} overrides`}
                      onClick={() =>
                        setPrefs((prev) =>
                          clearLanguageOverrides(prev, scopeLang),
                        )
                      }
                    >
                      Clear {formatFileLanguageLabel(scopeLang)} ({scopeOverrideCount})
                    </Button>
                  )}
                </div>
                {isLangScope ? (
                  <p className="ide-editor-scope-note">
                    Changes below apply only to{" "}
                    {formatFileLanguageLabel(scopeLang)}. Unchanged settings
                    inherit All languages.
                  </p>
                ) : customizedLanguages.length > 0 ? (
                  <div className="ide-editor-scope-chips">
                    {customizedLanguages.map(({ id, count }) => (
                      <button
                        key={id}
                        type="button"
                        className="ide-editor-scope-chip"
                        onClick={() => setScopeLang(id)}
                      >
                        {formatFileLanguageLabel(id)} ({count})
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="ide-editor-grid-3">
                <ClampedMantineNumber
                  label="Tab size"
                  min={1}
                  max={16}
                  suffix=" spaces"
                  value={displayTabSize}
                  clamp={clampTabSize}
                  onCommit={(next) => updateScopedPref("tabSize", next)}
                />
                <Select
                  label="Word wrap"
                  size="sm"
                  allowDeselect={false}
                  data={[
                    { value: "bounded", label: "Bounded (at guide)" },
                    { value: "wordWrapColumn", label: "Hard wrap at guide" },
                    { value: "on", label: "Viewport" },
                    { value: "off", label: "Off" },
                  ]}
                  value={displayWordWrap}
                  onChange={(val) => {
                    if (val) {
                      updateScopedPref(
                        "wordWrap",
                        val as EditorPreferences["wordWrap"],
                      );
                    }
                  }}
                />
                <Select
                  label="Guide column"
                  size="sm"
                  allowDeselect={false}
                  disabled={!displayShowRuler}
                  data={[
                    { value: "auto", label: "Auto (by language)" },
                    ...RULER_PRESETS.map((cols) => ({
                      value: String(cols),
                      label: `${cols} cols`,
                    })),
                    { value: "custom", label: "Custom…" },
                  ]}
                  value={rulerSelectValue}
                  onChange={(val) => {
                    if (!val) return;
                    if (val === "custom") {
                      setCustomRulerMode(true);
                      return;
                    }
                    setCustomRulerMode(false);
                    if (val === "auto") {
                      updateScopedPref("rulerColumn", null);
                      return;
                    }
                    const parsed = Number(val);
                    if (Number.isFinite(parsed)) {
                      updateScopedPref("rulerColumn", clampRulerColumn(parsed));
                    }
                  }}
                />
                {(customRulerMode || rulerSelectValue === "custom") && (
                  <div className="ide-editor-grid-span">
                    <ClampedMantineNumber
                      ariaLabel="Custom guide column"
                      label="Custom guide column"
                      min={40}
                      max={200}
                      suffix=" cols"
                      disabled={!displayShowRuler}
                      value={displayRulerColumn ?? DEFAULT_RULER_COLUMN}
                      clamp={clampRulerColumn}
                      onCommit={(next) => updateScopedPref("rulerColumn", next)}
                    />
                  </div>
                )}
              </div>
              <div className="ide-editor-switches">
                {(
                  [
                    ["showRuler", "Page-edge guide", undefined],
                    [
                      "minimap",
                      "Minimap",
                      "Show scaled minimap when a file scrolls past the viewport",
                    ],
                    ["folding", "Code folding", undefined],
                    ["stickyScroll", "Sticky scroll", undefined],
                    ["inlayHints", "Inlay type hints", undefined],
                    ["spellcheck", "Spellcheck comments", undefined],
                    [
                      "bracketPairColorization",
                      "Rainbow braces",
                      "Color matching brackets, parentheses, and braces",
                    ],
                    [
                      "bracketPairGuides",
                      "Bracket pair guides",
                      "Draw vertical and horizontal lines connecting active brace pairs",
                    ],
                    ["indentRainbow", "Rainbow tabs", undefined],
                  ] as const
                ).map(([key, label, tooltip]) => {
                  const overridden = isFieldOverridden(key);
                  const checked = Boolean(
                    isLangScope ? scopedPrefs[key] : prefs[key],
                  );
                  return (
                    <div
                      key={key}
                      className="ide-editor-switch-cell"
                      data-overridden={overridden ? "true" : undefined}
                    >
                      <Switch
                        size="sm"
                        label={label}
                        title={tooltip}
                        checked={checked}
                        onChange={(e) =>
                          updateScopedPref(key, e.currentTarget.checked)
                        }
                      />
                      {overridden && (
                        <button
                          type="button"
                          className="ide-editor-field-reset"
                          title={`Reset ${label} for ${formatFileLanguageLabel(scopeLang)}`}
                          aria-label={`Reset ${label} for ${formatFileLanguageLabel(scopeLang)}`}
                          onClick={() =>
                            setPrefs((prev) =>
                              clearLanguageOverrideField(prev, scopeLang, key),
                            )
                          }
                        >
                          <RotateCcw size={14} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="ide-editor-preview-col">
              <EditorPreviewSnippet
                preferences={prefs}
                activeLanguage={isLangScope ? scopeLang : undefined}
                className="ide-editor-preview"
              />
              <p className="ide-editor-attribution">
                Language guides: Python 88, Rust 100, others 120. Atelier and
                Base2Tone color schemes by Bram de Haan, MIT license.
              </p>
            </div>
          </div>
        </Panel>
        <Panel className="panel connection-card runtime-card">
          <span className="connection-icon" aria-hidden="true">
            <Code2 size={16} />
          </span>
          <div className="connection-main">
            <h2>Editor languages</h2>
            <p>
              Install browser toolchains for offline use, or warm up a language
              engine in memory before you start coding.
            </p>
          </div>
          <div className="connection-status">
            <ConnectionLine
              ok={summaryTone === "ok"}
              tone={summaryTone}
              label={summaryLabel}
              detail={summaryDetail}
            />
          </div>
          <div className="connection-actions">
            <Button className="button secondary" onClick={warmAllRuntimes}>
              Warm up all <RotateCcw size={16} />
            </Button>
          </div>
          <div className="connection-setup connection-runtimes">
            <ul
              className="connection-runtime-list"
              aria-label="Editor language runtimes"
            >
              <li className="connection-runtime-head" aria-hidden="true">
                <span />
                <span>Language</span>
                <span>Offline</span>
                <span>Memory</span>
                <span />
              </li>
              {runtimeRows.map((row) => (
                <li
                  key={row.id}
                  className="connection-runtime-row"
                  data-tone={row.warmth.tone}
                >
                  <span
                    className={
                      row.warmth.tone === "ok"
                        ? "connection-check"
                        : `connection-check ${row.warmth.tone}`
                    }
                    aria-hidden="true"
                  >
                    {row.warmth.tone === "ok" ? (
                      <Check size={14} />
                    ) : row.warmth.tone === "warn" ? (
                      <AlertTriangle size={14} />
                    ) : (
                      <Clock3 size={14} />
                    )}
                  </span>
                  <div className="connection-runtime-info">
                    <div className="connection-runtime-title">
                      <strong className="connection-runtime-name">
                        {row.name}
                      </strong>
                      {row.sizeLabel && (
                        <span className="connection-runtime-size">
                          {row.sizeLabel}
                        </span>
                      )}
                    </div>
                    {(row.installError || row.warmth.kind === "error") && (
                      <span
                        className="connection-runtime-detail connection-runtime-error"
                        title={row.installError ?? row.detail}
                      >
                        {row.installError ?? row.detail}
                      </span>
                    )}
                  </div>
                  <span
                    className="connection-runtime-pill"
                    data-label="Offline"
                    data-tone={row.installError ? "warn" : row.install.tone}
                    data-kind={row.install.kind}
                    title={row.installError ?? row.install.description}
                  >
                    {row.install.label}
                  </span>
                  <span
                    className="connection-runtime-pill"
                    data-label="Memory"
                    data-tone={row.warmth.tone}
                    data-kind={row.warmth.kind}
                    title={row.warmth.description}
                  >
                    {row.warmth.label}
                  </span>
                  <div className="connection-runtime-actions">
                    {cacheSupported &&
                      (row.install.kind === "installing" ? (
                        <Button
                          className="button secondary compact connection-runtime-btn"
                          disabled
                          aria-label={`Installing ${row.name} offline`}
                        >
                          Installing…
                        </Button>
                      ) : row.install.canInstall ? (
                        <Button
                          className="button secondary compact connection-runtime-btn"
                          aria-label={`Install ${row.name} offline`}
                          onClick={() => void handleInstallLanguage(row.id)}
                        >
                          Install
                        </Button>
                      ) : row.install.canRemove ? (
                        <Button
                          className="button quiet compact connection-runtime-btn"
                          aria-label={`Remove ${row.name} offline cache`}
                          onClick={() => void handleRemoveLanguage(row.id)}
                        >
                          Remove
                        </Button>
                      ) : null)}
                    {row.onWarm && row.warmth.canWarm && (
                      <Button
                        className="button secondary compact connection-runtime-btn connection-runtime-warm"
                        aria-label={`Warm up ${row.name}`}
                        onClick={row.onWarm}
                      >
                        Warm up
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <details className="connection-runtime-about">
              <summary>About these runtimes</summary>
              <ul>
                <li>
                  <strong>Installed vs. warmed up</strong>: <em>Install</em>{" "}
                  saves a language&rsquo;s WASM toolchain into browser offline
                  storage so it persists across reloads. <em>Warm up</em> boots
                  its editor worker in this tab&rsquo;s memory; engines load on
                  first use and sleep after inactivity without clearing cached
                  files.
                </li>
                <li>
                  <strong>Java</strong>: completion, hover signatures and
                  diagnostics from OpenJDK 25 javac in a browser TeaVM WasmGC
                  worker (offline-capable once installed).
                </li>
                <li>
                  <strong>C++23</strong>: completion, hover signatures and
                  diagnostics from browser clangd-wasm with YoWASP Clang
                  (offline once installed), or local clangd (or C2C_CLANGD_BIN)
                  as the fallback, using &minus;std=c++23.
                </li>
                <li>
                  <strong>Python, JS, TypeScript and Rust</strong>:
                  zero-companion WASM runtimes (Pyodide 3.14 + ty/ruff,
                  QuickJS-NG, @tsrs/wasm TS 7, clean-room MIT Rust LSP). JS
                  editor intelligence is built into Monaco; installing caches
                  execution and LSP bundles offline.
                </li>
                <li>
                  <strong>C# 14 (.NET 10)</strong>: zero-companion .NET 10
                  browser WASM runtime paired with Roslyn C# 14 compilation,
                  diagnostics, completions, hover, and definitions (MIT, offline-capable
                  once installed).
                </li>
              </ul>
              <p>
                <a
                  href="/runtimes/THIRD-PARTY-NOTICES.md"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Third-party runtime notices
                </a>
              </p>
            </details>
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Download size={16} />
          </span>
          <div className="connection-main">
            <h2>Offline app</h2>
            <p>
              Install Cue2Code Web IDE as a standalone app to code offline with
              your installed languages.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              {pwaStatus.installed
                ? "Installed and running as an app."
                : pwaStatus.installable
                  ? "Ready to install in this browser."
                  : "Open the Web IDE to install from your browser’s app menu."}
            </p>
          </div>
          <div className="connection-actions">
            {pwaStatus.installable && !pwaStatus.installed ? (
              <Button
                type="button"
                className="button secondary"
                onClick={() => void pwaStatus.promptInstall()}
              >
                Install app <Download size={16} />
              </Button>
            ) : (
              <MantineButton
                component="a"
                href="/ide"
                variant="default"
                size="sm"
                className="button secondary"
              >
                Open Web IDE <ArrowRight size={16} />
              </MantineButton>
            )}
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <FlaskConical size={16} />
          </span>
          <div className="connection-main">
            <h2>Demo exercise</h2>
            <p>
              Try an original exercise with the editor, timer, and review flow.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              Run and submit in your browser. Demo sessions are excluded from
              progress.
            </p>
          </div>
          <div className="connection-actions">
            <Button
              className="button secondary"
              disabled={busy}
              onClick={onOpenDemo}
            >
              Try demo exercise <ArrowRight size={16} />
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
