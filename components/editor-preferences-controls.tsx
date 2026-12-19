"use client";

import { RotateCcw } from "lucide-react";
import { NumberInput, Select, Switch, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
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
  resolveDefaultCompleteFunctionCalls,
  resolveEditorPreferencesForLanguage,
  setLanguageOverrideField,
  type EditorPreferences,
  type EditorThemeGroup,
  type LanguageEditorOverride,
  type LanguageOverrideKey,
} from "@cue2code/code-editor";
import { RULER_PRESETS } from "@cue2code/workbench/ext/settings";
import { Button } from "./ui";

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

export const GROUPED_THEME_OPTIONS = THEME_GROUP_LABELS.map(({ group, label }) => ({
  group: label,
  items: BUILTIN_EDITOR_THEMES.filter((t) => t.group === group).map((t) => ({
    value: t.id,
    label: t.label,
  })),
})).filter((g) => g.items.length > 0);

export const SYNTAX_THEME_OPTIONS = [
  {
    group: "Linked",
    items: [{ value: "match", label: "Match editor theme" }],
  },
  ...GROUPED_THEME_OPTIONS,
];

export const UI_THEME_OPTIONS = SYNTAX_THEME_OPTIONS;

export const FONT_SELECT_OPTIONS = [
  ...EDITOR_FONT_PRESETS.map((preset) => ({
    value: preset.id,
    label: preset.label,
  })),
  { value: "custom", label: "Custom…" },
];

const CORE_SCOPE_IDS = [
  "python",
  "javascript",
  "typescript",
  "java",
  "cpp",
  "rust",
  "csharp",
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

export function ClampedMantineNumber({
  label,
  ariaLabel,
  value,
  min,
  max,
  suffix,
  width,
  disabled,
  size = "sm",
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
  size?: "xs" | "sm";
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
      size={size}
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

export type EditorPreferencesSection = "all" | "theme" | "typography" | "features";

export type EditorPreferencesControlsProps = {
  prefs: EditorPreferences;
  setPrefs: (
    next: EditorPreferences | ((prev: EditorPreferences) => EditorPreferences),
  ) => void;
  scopeLang: string;
  onScopeLangChange: (lang: string) => void;
  showScopeBar?: boolean;
  compact?: boolean;
  withinPortal?: boolean;
  section?: EditorPreferencesSection;
};

export function EditorPreferencesControls({
  prefs,
  setPrefs,
  scopeLang,
  onScopeLangChange,
  showScopeBar = true,
  compact = false,
  withinPortal = true,
  section = "all",
}: EditorPreferencesControlsProps) {
  const controlSize = compact ? "xs" : "sm";
  const selectComboboxProps = withinPortal ? undefined : { withinPortal: false };
  const isAllSections = section === "all";
  const showThemeSection = isAllSections || section === "theme";
  const showTypographySection = isAllSections || section === "typography";
  const showFeaturesSection = isAllSections || section === "features";
  const isLangScope = scopeLang !== "__all__";
  const scopedPrefs = isLangScope
    ? resolveEditorPreferencesForLanguage(prefs, scopeLang)
    : prefs;
  const displayTabSize = isLangScope ? scopedPrefs.tabSize : prefs.tabSize;
  const displayShowRuler = isLangScope
    ? scopedPrefs.showRuler
    : prefs.showRuler;
  const displayRulerColumn = isLangScope
    ? scopedPrefs.rulerColumn
    : prefs.rulerColumn;
  const displayCompleteFunctionCalls = isLangScope
    ? scopedPrefs.completeFunctionCalls
    : prefs.completeFunctionCalls;
  const completeParensValue =
    displayCompleteFunctionCalls === null
      ? "auto"
      : displayCompleteFunctionCalls
        ? "on"
        : "off";
  const autoParensLabel = isLangScope
    ? resolveDefaultCompleteFunctionCalls(scopeLang)
      ? "Auto (On)"
      : "Auto (Off)"
    : "Auto (by language)";
  const displayWordWrap = isLangScope ? scopedPrefs.wordWrap : prefs.wordWrap;

  const matchedFont = matchEditorFontPreset(prefs.fontFamily);
  const [customFontMode, setCustomFontMode] = useState<boolean>(
    () => matchedFont === null,
  );
  const [customFontDraft, setCustomFontDraft] = useState<string>(
    prefs.fontFamily,
  );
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
    } else {
      setCustomFontMode(false);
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
    return (
      key === "tabSize" && prefs.perLanguageTabSize[scopeLang] !== undefined
    );
  };

  const customizedLanguages = listCustomizedLanguages(prefs);
  const scopeOverrideCount = isLangScope
    ? countLanguageOverrides(prefs, scopeLang)
    : 0;
  const extraScopeIds = Array.from(
    new Set([
      ...EDITOR_OVERRIDE_LANGUAGE_IDS.filter(
        (id) => !CORE_SCOPE_IDS.includes(id),
      ),
      ...customizedLanguages
        .map((c) => c.id)
        .filter((id) => !CORE_SCOPE_IDS.includes(id)),
    ]),
  );
  const scopeSelectData = [
    { value: "__all__", label: "All languages (default)" },
    {
      group: "Core languages",
      items: CORE_SCOPE_IDS.map((id) => {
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

  const featureSwitchEntries = (
    [
      ...(isAllSections ? [["showRuler", "Page-edge guide", undefined] as const] : []),
      ["folding", "Code folding", undefined],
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
      [
        "minimap",
        "Minimap",
        "Show scaled minimap when a file scrolls past the viewport",
      ],
      ["stickyScroll", "Sticky scroll", undefined],
      ["inlayHints", "Inlay type hints", undefined],
      ["spellcheck", "Spellcheck comments", undefined],
    ] as ReadonlyArray<readonly [LanguageOverrideKey, string, string | undefined]>
  );

  return (
    <div
      className={[
        "ide-editor-controls",
        compact ? "is-compact" : "",
        !isAllSections ? "is-onboarding-section" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {showThemeSection && (
        <div className="ide-editor-themes-grid">
          <Select
            label="Editor theme"
            size={controlSize}
            searchable
            allowDeselect={false}
            comboboxProps={selectComboboxProps}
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
            label="Dashboard theme"
            size={controlSize}
            searchable
            allowDeselect={false}
            comboboxProps={selectComboboxProps}
            data={UI_THEME_OPTIONS}
            value={prefs.uiTheme}
            onChange={(val) => {
              if (val) updatePref("uiTheme", val);
            }}
            renderOption={({ option }) =>
              renderThemeSwatchOption(option.value, option.label)
            }
          />
          <Select
            label="Syntax highlighting"
            size={controlSize}
            searchable
            allowDeselect={false}
            comboboxProps={selectComboboxProps}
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
      )}
      {showTypographySection && (
        <div className="ide-editor-font-row">
          <Select
            label="Font family"
            size={controlSize}
            searchable
            allowDeselect={false}
            comboboxProps={selectComboboxProps}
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
            size={controlSize}
            min={10}
            max={28}
            suffix=" px"
            value={prefs.fontSize}
            clamp={clampFontSize}
            onCommit={(next) => updatePref("fontSize", next)}
          />
          <div className="ide-editor-font-switch">
            <Switch
              size={controlSize}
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
                size={controlSize}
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
      )}
      {showScopeBar && isAllSections && (
        <div className="ide-editor-scope-bar">
          <div className="ide-editor-scope-row">
            <Select
              label="Settings scope"
              aria-label="Settings language scope"
              size={controlSize}
              searchable
              allowDeselect={false}
              comboboxProps={selectComboboxProps}
              data={scopeSelectData}
              value={scopeLang}
              onChange={(val) => {
                if (typeof val === "string" && val) onScopeLangChange(val);
              }}
            />
            {isLangScope && scopeOverrideCount > 0 && (
              <Button
                type="button"
                className="button secondary ide-editor-scope-clear"
                aria-label={`Clear ${formatFileLanguageLabel(scopeLang)} overrides`}
                onClick={() =>
                  setPrefs((prev) => clearLanguageOverrides(prev, scopeLang))
                }
              >
                Clear {formatFileLanguageLabel(scopeLang)} ({scopeOverrideCount})
              </Button>
            )}
          </div>
          {isLangScope ? (
            <p className="ide-editor-scope-note">
              Changes below apply only to {formatFileLanguageLabel(scopeLang)}.
              Unchanged settings inherit All languages.
            </p>
          ) : customizedLanguages.length > 0 ? (
            <div className="ide-editor-scope-chips">
              {customizedLanguages.map(({ id, count }) => (
                <button
                  key={id}
                  type="button"
                  className="ide-editor-scope-chip"
                  onClick={() => onScopeLangChange(id)}
                >
                  {formatFileLanguageLabel(id)} ({count})
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
      {showTypographySection && (
        <>
          <div className="ide-editor-grid-3">
            <ClampedMantineNumber
              label="Tab size"
              size={controlSize}
              min={1}
              max={16}
              suffix=" spaces"
              value={displayTabSize}
              clamp={clampTabSize}
              onCommit={(next) => updateScopedPref("tabSize", next)}
            />
            <Select
              label="Word wrap"
              size={controlSize}
              allowDeselect={false}
              comboboxProps={selectComboboxProps}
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
              size={controlSize}
              allowDeselect={false}
              comboboxProps={selectComboboxProps}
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
                  size={controlSize}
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
          {!isAllSections && (
            <div className="ide-editor-typography-ruler">
              <Switch
                size={controlSize}
                label="Page-edge guide"
                checked={Boolean(displayShowRuler)}
                onChange={(e) =>
                  updateScopedPref("showRuler", e.currentTarget.checked)
                }
              />
            </div>
          )}
        </>
      )}
      {showFeaturesSection && (
        <>
          <div className="ide-editor-switches">
            <div
              className="ide-editor-switch-cell"
              data-overridden={
                isFieldOverridden("completeFunctionCalls") ? "true" : undefined
              }
            >
              <Select
                label="Auto-complete parentheses"
                title="Automatically append () when accepting method or function completions"
                size={controlSize}
                allowDeselect={false}
                comboboxProps={selectComboboxProps}
                data={[
                  { value: "auto", label: autoParensLabel },
                  { value: "on", label: isLangScope ? "On" : "Always on" },
                  { value: "off", label: isLangScope ? "Off" : "Always off" },
                ]}
                value={completeParensValue}
                onChange={(val) => {
                  if (!val) return;
                  updateScopedPref(
                    "completeFunctionCalls",
                    val === "auto" ? null : val === "on",
                  );
                }}
              />
              {isFieldOverridden("completeFunctionCalls") && (
                <button
                  type="button"
                  className="ide-editor-field-reset"
                  title={`Reset Auto-complete parentheses for ${formatFileLanguageLabel(scopeLang)}`}
                  aria-label={`Reset Auto-complete parentheses for ${formatFileLanguageLabel(scopeLang)}`}
                  onClick={() =>
                    setPrefs((prev) =>
                      clearLanguageOverrideField(
                        prev,
                        scopeLang,
                        "completeFunctionCalls",
                      ),
                    )
                  }
                >
                  <RotateCcw size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          <div className="ide-editor-switches">
          {featureSwitchEntries.map(([key, label, tooltip]) => {
            const overridden = isFieldOverridden(key);
            const checked = Boolean(isLangScope ? scopedPrefs[key] : prefs[key]);
            return (
              <div
                key={key}
                className="ide-editor-switch-cell"
                data-overridden={overridden ? "true" : undefined}
              >
                <Switch
                  size={controlSize}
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
        </>
      )}
    </div>
  );
}
