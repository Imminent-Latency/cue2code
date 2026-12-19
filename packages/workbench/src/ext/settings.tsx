"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, Settings } from "lucide-react";
import {
  BUILTIN_EDITOR_THEMES,
  DEFAULT_EDITOR_PREFERENCES,
  EDITOR_FONT_PRESETS,
  EDITOR_OVERRIDE_LANGUAGE_IDS,
  clampFontSize,
  clampRulerColumn,
  clampTabSize,
  clearLanguageOverrideField,
  clearLanguageOverrides,
  countLanguageOverrides,
  ensureEditorFontLoaded,
  formatFileLanguageLabel,
  getComposedPreviewPalette,
  getIndentRainbowStyle,
  listCustomizedLanguages,
  matchEditorFontPreset,
  normalizeEditorPreferences,
  normalizeOverrideLanguageId,
  resolveDefaultCompleteFunctionCalls,
  resolveEditorPreferencesForLanguage,
  resolveWorkbenchThemeTokens,
  setLanguageOverrideField,
  type EditorPreferences,
  type EditorThemeGroup,
  type LanguageEditorOverride,
  type LanguageOverrideKey,
} from "@cue2code/code-editor";
import {
  createDefaultStorageAdapter,
  type StorageAdapter,
} from "@cue2code/vfs";
import type { WorkbenchExtension } from "../extensions";

export const DEFAULT_PREFS_STORAGE_KEY = "cue2code.editor.preferences";
export const EDITOR_PREFS_EVENT = "cue2code:editor-preferences";

const THEME_GROUP_ORDER: ReadonlyArray<{ group: EditorThemeGroup; label: string }> = [
  { group: "cue2code", label: "Cue2Code" },
  { group: "atelier-dark", label: "Atelier Dark" },
  { group: "atelier-light", label: "Atelier Light" },
  { group: "base2tone-dark", label: "Base2Tone Dark" },
  { group: "monaco", label: "Monaco built-in" },
];

export function loadEditorPreferences(
  storage: StorageAdapter = createDefaultStorageAdapter(),
  key = DEFAULT_PREFS_STORAGE_KEY,
): EditorPreferences {
  try {
    const raw = storage.get(key);
    if (!raw) return normalizeEditorPreferences(undefined);
    const parsed = JSON.parse(raw);
    return normalizeEditorPreferences(
      parsed && typeof parsed === "object"
        ? (parsed as Partial<EditorPreferences>)
        : undefined,
    );
  } catch {
    return normalizeEditorPreferences(undefined);
  }
}

export function saveEditorPreferences(
  prefs: EditorPreferences,
  storage: StorageAdapter = createDefaultStorageAdapter(),
  key = DEFAULT_PREFS_STORAGE_KEY,
): void {
  const normalized = normalizeEditorPreferences(prefs);
  try {
    storage.set(key, JSON.stringify(normalized));
  } catch {
    /* ignore storage quota failures */
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent<EditorPreferences>(EDITOR_PREFS_EVENT, {
          detail: normalized,
        }),
      );
    } catch {
      /* ignore event dispatch errors in restricted envs */
    }
  }
}

export function useEditorPreferences(
  initialOverride?: Partial<EditorPreferences>,
  storageKey = DEFAULT_PREFS_STORAGE_KEY,
) {
  const [prefs, setPrefs] = useState<EditorPreferences>(() =>
    normalizeEditorPreferences(initialOverride),
  );
  const prefsRef = useRef<EditorPreferences>(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    const storage = createDefaultStorageAdapter();
    const sync = () => {
      const stored = loadEditorPreferences(storage, storageKey);
      const next = initialOverride
        ? normalizeEditorPreferences({ ...stored, ...initialOverride })
        : stored;
      prefsRef.current = next;
      setPrefs(next);
    };
    sync();

    const onCustom = (event: Event) => {
      const custom = event as CustomEvent<EditorPreferences>;
      if (custom.detail && typeof custom.detail === "object") {
        const next = normalizeEditorPreferences(custom.detail);
        prefsRef.current = next;
        setPrefs(next);
      } else {
        sync();
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey) {
        sync();
      }
    };

    window.addEventListener(EDITOR_PREFS_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EDITOR_PREFS_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const updatePrefs = useCallback(
    (
      next:
        | EditorPreferences
        | ((prev: EditorPreferences) => EditorPreferences),
    ) => {
      const prev = prefsRef.current;
      const resolved = normalizeEditorPreferences(
        typeof next === "function" ? next(prev) : next,
      );
      prefsRef.current = resolved;
      setPrefs(resolved);
      saveEditorPreferences(resolved, createDefaultStorageAdapter(), storageKey);
    },
    [storageKey],
  );

  const resetPrefs = useCallback(() => {
    const defaults = normalizeEditorPreferences(undefined);
    prefsRef.current = defaults;
    setPrefs(defaults);
    saveEditorPreferences(defaults, createDefaultStorageAdapter(), storageKey);
  }, [storageKey]);

  return [prefs, updatePrefs, resetPrefs] as const;
}

function ClampedNumberInput({
  value,
  min,
  max,
  clamp,
  onCommit,
  className = "wb-settings-input",
}: {
  value: number;
  min: number;
  max: number;
  clamp: (n: number) => number;
  onCommit: (next: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string>(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commitDraft = () => {
    const parsed = Number(draft.trim());
    if (!draft.trim() || !Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = clamp(parsed);
    setDraft(String(clamped));
    if (clamped !== value) {
      onCommit(clamped);
    }
  };

  return (
    <input
      type="number"
      className={className}
      min={min}
      max={max}
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (!raw.trim()) return;
        const parsed = Number(raw);
        if (Number.isInteger(parsed) && parsed >= min && parsed <= max) {
          onCommit(parsed);
        }
      }}
      onBlur={commitDraft}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commitDraft();
        }
      }}
    />
  );
}

export const RULER_PRESETS = [80, 88, 100, 120] as const;

export function EditorPreviewSnippet({
  preferences,
  activeLanguage,
  className,
}: {
  preferences: EditorPreferences;
  activeLanguage?: string;
  className?: string;
}) {
  const previewLang = normalizeOverrideLanguageId(activeLanguage);
  const resolved = resolveEditorPreferencesForLanguage(
    preferences,
    previewLang || undefined,
  );
  const palette = getComposedPreviewPalette(
    resolved.theme,
    resolved.syntaxTheme,
  );
  const previewTokens = resolveWorkbenchThemeTokens(resolved.theme, [], {
    includeDefault: true,
  });
  const indent = " ".repeat(clampTabSize(resolved.tabSize));
  const matchedFont = matchEditorFontPreset(resolved.fontFamily);
  const previewFontSize =
    resolved.fontSize <= 12 ? 12 : resolved.fontSize >= 15 ? 14 : 13;
  const tabSummary =
    resolved.tabSize === 1 ? "1 space" : `${resolved.tabSize} spaces`;
  const effectiveRulerColumn = resolved.effectiveRulerColumn;
  const rulerSummary = !resolved.showRuler
    ? "Guide off"
    : resolved.rulerColumn === null
      ? `Auto (${effectiveRulerColumn})`
      : `Column ${effectiveRulerColumn}`;
  const isPythonPreview = previewLang === "python";
  const longestLineChars = Math.max(24, clampTabSize(resolved.tabSize) + 20);
  const rulerPct =
    82 + ((clampRulerColumn(effectiveRulerColumn) - 40) / 160) * 12;
  const rulerLeft = `max(calc(12px + ${longestLineChars + 3}ch), calc(${rulerPct.toFixed(1)}% - 8px))`;
  const scopeLabel = previewLang ? formatFileLanguageLabel(previewLang) : "";

  useEffect(() => {
    void ensureEditorFontLoaded(resolved.fontFamily);
  }, [resolved.fontFamily]);

  return (
    <div
      className={
        className
          ? `wb-settings-preview ${className}`
          : "wb-settings-preview"
      }
      style={{
        ...getIndentRainbowStyle(palette),
        backgroundColor: palette.bg,
        color: palette.fg,
        borderColor: palette.border,
      }}
      aria-label="Live editor theme and typography preview"
    >
      <div
        className="wb-settings-preview-bar"
        style={{
          backgroundColor: palette.surface,
          borderBottomColor: palette.border,
          color: previewTokens?.text ?? palette.fg,
        }}
      >
        <span
          title={
            scopeLabel
              ? `${scopeLabel} · ${matchedFont?.label ?? "Custom"}`
              : matchedFont?.label ?? "Custom"
          }
        >
          {scopeLabel
            ? `${scopeLabel} · ${matchedFont?.label ?? "Custom"}`
            : matchedFont?.label ?? "Custom"}
        </span>
        <span>
          {tabSummary} · {rulerSummary}
        </span>
      </div>
      <div
        className="wb-settings-preview-code"
        style={{
          fontFamily: resolved.fontFamily,
          fontSize: `${previewFontSize}px`,
          lineHeight: 1.55,
          fontVariantLigatures: resolved.fontLigatures ? "normal" : "none",
          fontFeatureSettings: resolved.fontLigatures
            ? '"liga" 1, "calt" 1'
            : '"liga" 0, "calt" 0',
        }}
      >
        <div className="wb-settings-preview-inner">
          {resolved.showRuler && (
            <span
              aria-hidden="true"
              className="wb-settings-preview-ruler"
              style={{
                left: rulerLeft,
                backgroundColor: palette.border,
              }}
            />
          )}
          {isPythonPreview ? (
            <>
              <div style={{ color: palette.comment }}># Editor preview</div>
              <div>
                <span style={{ color: palette.keyword }}>def </span>
                <span style={{ color: palette.func }}>solve</span>
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.number }
                      : undefined
                  }
                >
                  (
                </span>
                <span style={{ color: palette.fg }}>n</span>
                <span>: </span>
                <span style={{ color: palette.type }}>int</span>
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.number }
                      : undefined
                  }
                >
                  )
                </span>
                <span> -&gt; </span>
                <span style={{ color: palette.type }}>str</span>
                <span>:</span>
              </div>
              <div>
                <span
                  className={
                    resolved.indentRainbow ? "c2c-indent-rainbow-0" : undefined
                  }
                >
                  {indent}
                </span>
                <span style={{ color: palette.keyword }}>if </span>
                <span>n &gt; </span>
                <span style={{ color: palette.number }}>0</span>
                <span>: </span>
                <span style={{ color: palette.keyword }}>return </span>
                <span>str(n)</span>
              </div>
              <div
                className="wb-settings-preview-line-active"
                style={{ backgroundColor: palette.surface }}
              >
                <span
                  className={
                    resolved.indentRainbow ? "c2c-indent-rainbow-0" : undefined
                  }
                >
                  {indent}
                </span>
                <span style={{ color: palette.keyword }}>return </span>
                <span style={{ color: palette.string }}>{'f"#{n}"'}</span>
                <span
                  aria-hidden="true"
                  className="wb-settings-preview-cursor"
                  style={{ backgroundColor: palette.cursor }}
                />
              </div>
            </>
          ) : (
            <>
              {resolved.bracketPairGuides && (
                <span
                  aria-hidden="true"
                  className="wb-settings-preview-brace-guide"
                  style={{
                    backgroundColor: resolved.bracketPairColorization
                      ? palette.keyword
                      : palette.border,
                  }}
                />
              )}
              <div style={{ color: palette.comment }}>// Editor preview</div>
              <div>
                <span style={{ color: palette.keyword }}>function </span>
                <span style={{ color: palette.func }}>f</span>
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.number }
                      : undefined
                  }
                >
                  (
                </span>
                <span style={{ color: palette.fg }}>n</span>
                <span>: </span>
                <span style={{ color: palette.type }}>number</span>
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.number }
                      : undefined
                  }
                >
                  )
                </span>{" "}
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.keyword }
                      : undefined
                  }
                >
                  {"{"}
                </span>
              </div>
              <div>
                <span
                  className={
                    resolved.indentRainbow ? "c2c-indent-rainbow-0" : undefined
                  }
                >
                  {indent}
                </span>
                <span style={{ color: palette.keyword }}>if </span>
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.number }
                      : undefined
                  }
                >
                  (
                </span>
                <span>n &gt; </span>
                <span style={{ color: palette.number }}>0</span>
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.number }
                      : undefined
                  }
                >
                  )
                </span>{" "}
                <span style={{ color: palette.keyword }}>return </span>
                <span>n;</span>
              </div>
              <div
                className="wb-settings-preview-line-active"
                style={{ backgroundColor: palette.surface }}
              >
                <span
                  className={
                    resolved.indentRainbow ? "c2c-indent-rainbow-0" : undefined
                  }
                >
                  {indent}
                </span>
                <span style={{ color: palette.keyword }}>return </span>
                <span style={{ color: palette.string }}>{"`#${n}`"}</span>
                <span>;</span>
                <span
                  aria-hidden="true"
                  className="wb-settings-preview-cursor"
                  style={{ backgroundColor: palette.cursor }}
                />
              </div>
              <div>
                <span
                  style={
                    resolved.bracketPairColorization
                      ? { color: palette.keyword }
                      : undefined
                  }
                >
                  {"}"}
                </span>
              </div>
            </>
          )}
        </div>
      </div>
      <div className="wb-settings-swatches" aria-hidden="true">
        {[
          palette.bg,
          palette.fg,
          palette.keyword,
          palette.func,
          palette.string,
          palette.number,
          palette.type,
        ].map((hex, i) => (
          <span
            key={`${hex}-${i}`}
            className="wb-settings-swatch"
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>
    </div>
  );
}

function renderGroupedThemeOptions() {
  return THEME_GROUP_ORDER.map(({ group, label }) => {
    const items = BUILTIN_EDITOR_THEMES.filter((t) => t.group === group);
    if (items.length === 0) return null;
    return (
      <optgroup key={group} label={label}>
        {items.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </optgroup>
    );
  });
}

function WbSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <span className="wb-switch">
      <input
        type="checkbox"
        role="switch"
        className="wb-switch-input"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="wb-switch-track" aria-hidden="true">
        <span className="wb-switch-thumb" />
      </span>
    </span>
  );
}

export function EditorSettingsPanel({
  preferences,
  onChange,
  activeLanguage,
  extraSection,
}: {
  preferences: EditorPreferences;
  onChange: (next: EditorPreferences) => void;
  activeLanguage?: string;
  extraSection?: React.ReactNode;
}) {
  const normalized = normalizeEditorPreferences(preferences);
  const matchedPreset = matchEditorFontPreset(normalized.fontFamily);
  const [scopeLang, setScopeLang] = useState<string>("__all__");
  const isLangScope = scopeLang !== "__all__";
  const normalizedActiveLang = normalizeOverrideLanguageId(activeLanguage);
  const previewLanguage = isLangScope
    ? scopeLang
    : normalizedActiveLang || undefined;
  const scopedPrefs = useMemo(
    () =>
      isLangScope
        ? resolveEditorPreferencesForLanguage(normalized, scopeLang)
        : resolveEditorPreferencesForLanguage(
            normalized,
            normalizedActiveLang || undefined,
          ),
    [isLangScope, normalized, normalizedActiveLang, scopeLang],
  );
  const displayRulerColumn = isLangScope
    ? scopedPrefs.rulerColumn
    : normalized.rulerColumn;
  const displayTabSize = isLangScope ? scopedPrefs.tabSize : normalized.tabSize;
  const displayShowRuler = isLangScope
    ? scopedPrefs.showRuler
    : normalized.showRuler;
  const displayWordWrap = isLangScope
    ? scopedPrefs.wordWrap
    : normalized.wordWrap;
  const displayCompleteFunctionCalls = isLangScope
    ? scopedPrefs.completeFunctionCalls
    : normalized.completeFunctionCalls;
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

  const [customFontMode, setCustomFontMode] = useState<boolean>(
    () => matchedPreset === null,
  );
  const [fontDraft, setFontDraft] = useState<string>(normalized.fontFamily);
  const [customRulerMode, setCustomRulerMode] = useState<boolean>(
    () =>
      displayRulerColumn !== null &&
      !RULER_PRESETS.includes(
        displayRulerColumn as (typeof RULER_PRESETS)[number],
      ),
  );

  useEffect(() => {
    setFontDraft(normalized.fontFamily);
    if (matchEditorFontPreset(normalized.fontFamily) === null) {
      setCustomFontMode(true);
    }
  }, [normalized.fontFamily]);

  useEffect(() => {
    setCustomRulerMode(
      displayRulerColumn !== null &&
        !RULER_PRESETS.includes(
          displayRulerColumn as (typeof RULER_PRESETS)[number],
        ),
    );
  }, [displayRulerColumn, scopeLang]);

  const update = <K extends keyof EditorPreferences>(
    field: K,
    val: EditorPreferences[K],
  ) => onChange({ ...normalized, [field]: val });

  const updateScoped = <K extends LanguageOverrideKey>(
    field: K,
    val: LanguageEditorOverride[K],
  ) => {
    if (!isLangScope) {
      onChange({ ...normalized, [field]: val } as EditorPreferences);
      return;
    }
    onChange(setLanguageOverrideField(normalized, scopeLang, field, val));
  };

  const isFieldOverridden = (field: LanguageOverrideKey): boolean => {
    if (!isLangScope) return false;
    const entry = normalized.languageOverrides[scopeLang];
    if (entry && field in entry) return true;
    return (
      field === "tabSize" &&
      normalized.perLanguageTabSize[scopeLang] !== undefined
    );
  };

  const resetScopedField = (field: LanguageOverrideKey, label: string) => {
    if (!isLangScope) return;
    return (
      <button
        type="button"
        className="wb-settings-field-reset"
        title={`Reset ${label} for ${formatFileLanguageLabel(scopeLang)}`}
        aria-label={`Reset ${label} for ${formatFileLanguageLabel(scopeLang)}`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onChange(clearLanguageOverrideField(normalized, scopeLang, field));
        }}
      >
        <RotateCcw size={14} aria-hidden="true" />
      </button>
    );
  };

  const customizedLanguages = listCustomizedLanguages(normalized);
  const scopeOverrideCount = isLangScope
    ? countLanguageOverrides(normalized, scopeLang)
    : 0;
  const knownScopeIds = Array.from(
    new Set([
      ...EDITOR_OVERRIDE_LANGUAGE_IDS,
      ...customizedLanguages.map((c) => c.id),
      ...(normalizedActiveLang ? [normalizedActiveLang] : []),
    ]),
  );
  const coreScopeIds = ["python", "javascript", "typescript", "java", "cpp", "rust", "csharp"];
  const extraScopeIds = knownScopeIds.filter((id) => !coreScopeIds.includes(id));

  const formatScopeOption = (id: string) => {
    const label = formatFileLanguageLabel(id);
    const count = countLanguageOverrides(normalized, id);
    const suffix: string[] = [];
    if (normalizedActiveLang === id) suffix.push("current");
    if (count > 0) suffix.push(String(count));
    return suffix.length > 0 ? `${label} (${suffix.join(" · ")})` : label;
  };

  const fontSelectValue =
    customFontMode || !matchedPreset ? "custom" : matchedPreset.id;
  const effectiveRulerColumn = scopedPrefs.effectiveRulerColumn;
  const rulerSelectValue = customRulerMode
    ? "custom"
    : displayRulerColumn === null
      ? "auto"
      : String(displayRulerColumn);

  return (
    <div className="wb-ext-pane wb-settings-pane" aria-label="Editor settings">
      <section className="wb-settings-section" aria-label="Appearance">
        <h3 className="wb-settings-section-label">Appearance</h3>
        <EditorPreviewSnippet
          preferences={normalized}
          activeLanguage={previewLanguage}
        />
        <label className="wb-settings-row wb-settings-row-stacked">
          <span>Editor theme</span>
          <select
            className="wb-settings-select wb-settings-select-wide"
            value={normalized.theme}
            onChange={(e) => update("theme", e.target.value)}
          >
            {renderGroupedThemeOptions()}
          </select>
        </label>
        <label className="wb-settings-row wb-settings-row-stacked">
          <span>Syntax highlighting</span>
          <select
            className="wb-settings-select wb-settings-select-wide"
            value={normalized.syntaxTheme}
            onChange={(e) => update("syntaxTheme", e.target.value)}
          >
            <option value="match">Match editor theme</option>
            {renderGroupedThemeOptions()}
          </select>
        </label>
      </section>

      <section className="wb-settings-section" aria-label="Text">
        <h3 className="wb-settings-section-label">Text &amp; layout</h3>
        <label className="wb-settings-row wb-settings-row-stacked">
          <span>Font family</span>
          <select
            className="wb-settings-select wb-settings-select-wide"
            value={fontSelectValue}
            onChange={(e) => {
              const id = e.target.value;
              if (id === "custom") {
                setCustomFontMode(true);
                return;
              }
              const preset = EDITOR_FONT_PRESETS.find((p) => p.id === id);
              if (preset) {
                setCustomFontMode(false);
                update("fontFamily", preset.fontFamily);
              }
            }}
          >
            {EDITOR_FONT_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
        </label>
        {(customFontMode || fontSelectValue === "custom") && (
          <div className="wb-settings-row wb-settings-row-stacked">
            <span>Custom CSS font stack</span>
            <input
              type="text"
              className="wb-settings-input wb-settings-input-wide"
              value={fontDraft}
              placeholder='"JetBrains Mono", monospace'
              onChange={(e) => {
                setFontDraft(e.target.value);
                if (e.target.value.trim()) {
                  update("fontFamily", e.target.value);
                }
              }}
            />
          </div>
        )}
        <label className="wb-settings-row">
          <span>Font size</span>
          <span className="wb-settings-number">
            <ClampedNumberInput
              min={10}
              max={28}
              value={normalized.fontSize}
              clamp={clampFontSize}
              onCommit={(next) => update("fontSize", next)}
            />
            px
          </span>
        </label>
        <label className="wb-settings-row">
          <span>Font ligatures</span>
          <WbSwitch
            checked={normalized.fontLigatures}
            onChange={(checked) => update("fontLigatures", checked)}
          />
        </label>
      </section>

      <section className="wb-settings-section" aria-label="Language settings scope">
        <div className="wb-settings-scope-box">
          <div className="wb-settings-scope-head">
            <label
              htmlFor="wb-settings-lang-scope"
              className="wb-settings-section-label"
            >
              Settings scope
            </label>
            {isLangScope && scopeOverrideCount > 0 && (
              <button
                type="button"
                className="wb-settings-reset-btn wb-settings-scope-clear"
                aria-label={`Clear ${formatFileLanguageLabel(scopeLang)} overrides`}
                onClick={() =>
                  onChange(clearLanguageOverrides(normalized, scopeLang))
                }
              >
                <RotateCcw size={14} aria-hidden="true" />
                Clear ({scopeOverrideCount})
              </button>
            )}
          </div>
          <select
            id="wb-settings-lang-scope"
            aria-label="Settings language scope"
            className="wb-settings-select wb-settings-select-wide"
            value={scopeLang}
            onChange={(e) => setScopeLang(e.target.value)}
          >
            <option value="__all__">All languages (default)</option>
            <optgroup label="Core languages">
              {coreScopeIds.map((id) => (
                <option key={id} value={id}>
                  {formatScopeOption(id)}
                </option>
              ))}
            </optgroup>
            <optgroup label="Config &amp; markup">
              {extraScopeIds.map((id) => (
                <option key={id} value={id}>
                  {formatScopeOption(id)}
                </option>
              ))}
            </optgroup>
          </select>
          {isLangScope ? (
            <p className="wb-offline-caption">
              Changes below apply only to {formatFileLanguageLabel(scopeLang)}.
              Unchanged settings inherit All languages.
            </p>
          ) : customizedLanguages.length > 0 ? (
            <div className="wb-settings-scope-chips">
              {customizedLanguages.map(({ id, count }) => (
                <button
                  key={id}
                  type="button"
                  className="wb-settings-scope-chip"
                  onClick={() => setScopeLang(id)}
                >
                  {formatFileLanguageLabel(id)} ({count})
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <label
          className="wb-settings-row"
          data-overridden={isFieldOverridden("tabSize") ? "true" : undefined}
        >
          <span>Tab size</span>
          <span className="wb-settings-number">
            {isFieldOverridden("tabSize") &&
              resetScopedField("tabSize", "Tab size")}
            <ClampedNumberInput
              min={1}
              max={16}
              value={displayTabSize}
              clamp={clampTabSize}
              onCommit={(next) => updateScoped("tabSize", next)}
            />
            spaces
          </span>
        </label>
        <label
          className="wb-settings-row"
          data-overridden={isFieldOverridden("showRuler") ? "true" : undefined}
        >
          <span>Page-edge guide</span>
          <span className="wb-settings-control-group">
            {isFieldOverridden("showRuler") &&
              resetScopedField("showRuler", "Page-edge guide")}
            <WbSwitch
              checked={displayShowRuler}
              onChange={(checked) => updateScoped("showRuler", checked)}
            />
          </span>
        </label>
        {displayShowRuler && (
          <>
            <label
              className="wb-settings-row wb-settings-row-stacked"
              data-overridden={
                isFieldOverridden("rulerColumn") ? "true" : undefined
              }
            >
              <span className="wb-settings-row-label-split">
                <span>Guide column</span>
                {isFieldOverridden("rulerColumn") &&
                  resetScopedField("rulerColumn", "Guide column")}
              </span>
              <select
                className="wb-settings-select wb-settings-select-wide"
                value={rulerSelectValue}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "custom") {
                    setCustomRulerMode(true);
                    return;
                  }
                  setCustomRulerMode(false);
                  if (val === "auto") {
                    updateScoped("rulerColumn", null);
                    return;
                  }
                  const parsed = Number(val);
                  if (Number.isFinite(parsed)) {
                    updateScoped("rulerColumn", clampRulerColumn(parsed));
                  }
                }}
              >
                <option value="auto">Auto (by language)</option>
                {RULER_PRESETS.map((cols) => (
                  <option key={cols} value={String(cols)}>
                    {cols} cols
                  </option>
                ))}
                <option value="custom">Custom…</option>
              </select>
            </label>
            {(customRulerMode || rulerSelectValue === "custom") && (
              <label
                className="wb-settings-row"
                data-overridden={
                  isFieldOverridden("rulerColumn") ? "true" : undefined
                }
              >
                <span>Custom guide column</span>
                <span className="wb-settings-number">
                  <ClampedNumberInput
                    min={40}
                    max={200}
                    value={displayRulerColumn ?? effectiveRulerColumn}
                    clamp={clampRulerColumn}
                    onCommit={(next) => updateScoped("rulerColumn", next)}
                  />
                  cols
                </span>
              </label>
            )}
          </>
        )}
        <label
          className="wb-settings-row wb-settings-row-stacked"
          data-overridden={isFieldOverridden("wordWrap") ? "true" : undefined}
        >
          <span className="wb-settings-row-label-split">
            <span>Word wrap</span>
            {isFieldOverridden("wordWrap") &&
              resetScopedField("wordWrap", "Word wrap")}
          </span>
          <select
            className="wb-settings-select wb-settings-select-wide"
            value={displayWordWrap}
            onChange={(e) =>
              updateScoped(
                "wordWrap",
                e.target.value as EditorPreferences["wordWrap"],
              )
            }
          >
            <option value="bounded">Bounded (at guide)</option>
            <option value="wordWrapColumn">Hard wrap at guide</option>
            <option value="on">Viewport</option>
            <option value="off">Off</option>
          </select>
        </label>
      </section>

      <section className="wb-settings-section" aria-label="Editor features">
        <h3 className="wb-settings-section-label">Editor features</h3>
        <label
          className="wb-settings-row wb-settings-row-stacked"
          title="Automatically append () when accepting method or function completions"
          data-overridden={
            isFieldOverridden("completeFunctionCalls") ? "true" : undefined
          }
        >
          <span className="wb-settings-row-label-split">
            <span>Auto-complete parentheses</span>
            {isFieldOverridden("completeFunctionCalls") &&
              resetScopedField(
                "completeFunctionCalls",
                "Auto-complete parentheses",
              )}
          </span>
          <select
            className="wb-settings-select wb-settings-select-wide"
            value={completeParensValue}
            onChange={(e) => {
              const val = e.target.value;
              updateScoped(
                "completeFunctionCalls",
                val === "auto" ? null : val === "on",
              );
            }}
          >
            <option value="auto">{autoParensLabel}</option>
            <option value="on">{isLangScope ? "On" : "Always on"}</option>
            <option value="off">{isLangScope ? "Off" : "Always off"}</option>
          </select>
        </label>
        {(
          [
            ["minimap", "Minimap", "Show scaled minimap when a file scrolls past the viewport"],
            ["folding", "Code folding", undefined],
            ["stickyScroll", "Sticky scroll", undefined],
            ["inlayHints", "Inlay type hints", undefined],
            ["spellcheck", "Spellcheck comments", undefined],
            ["bracketPairColorization", "Rainbow braces", "Color matching brackets, parentheses, and braces"],
            ["bracketPairGuides", "Bracket pair guides", "Draw vertical and horizontal lines connecting active brace pairs"],
            ["indentRainbow", "Rainbow tabs", undefined],
          ] as const
        ).map(([key, label, tooltip]) => (
          <label
            key={key}
            className="wb-settings-row"
            title={tooltip}
            data-overridden={isFieldOverridden(key) ? "true" : undefined}
          >
            <span>{label}</span>
            <span className="wb-settings-control-group">
              {isFieldOverridden(key) && resetScopedField(key, label)}
              <WbSwitch
                checked={Boolean(isLangScope ? scopedPrefs[key] : normalized[key])}
                onChange={(checked) => updateScoped(key, checked)}
              />
            </span>
          </label>
        ))}
      </section>

      <div className="wb-settings-footer">
        <button
          type="button"
          className="wb-settings-reset-btn"
          onClick={() => {
            setCustomFontMode(false);
            setCustomRulerMode(false);
            onChange(normalizeEditorPreferences(undefined));
          }}
        >
          <RotateCcw size={14} aria-hidden="true" />
          Reset defaults
        </button>
      </div>
      {extraSection}
    </div>
  );
}

export function createSettingsExtension(options: {
  getPreferences: () => EditorPreferences;
  onChangePreferences: (next: EditorPreferences) => void;
  getActiveLanguage?: () => string | undefined;
  renderExtraSection?: () => React.ReactNode;
}): WorkbenchExtension {
  return {
    id: "builtin.settings",
    name: "Editor settings",
    activate(ctx) {
      const tabSub = ctx.ui.registerEditorTabType({
        type: "settings",
        title: "Settings",
        render: () => (
          <EditorSettingsPanel
            preferences={options.getPreferences()}
            onChange={options.onChangePreferences}
            activeLanguage={options.getActiveLanguage?.()}
            extraSection={options.renderExtraSection?.()}
          />
        ),
      });
      const cmdSub = ctx.ui.registerCommand({
        id: "workbench.settings.open",
        title: "Open editor settings",
        category: "Preferences",
        keybinding: "Mod+,",
        run: () =>
          ctx.ui.openVirtualTab({
            id: "settings",
            type: "settings",
            title: "Settings",
          }),
      });
      const paneSub = ctx.ui.registerDockPane({
        id: "settings",
        title: "Settings",
        icon: <Settings size={14} />,
        defaultZone: "right",
        defaultCollapsed: true,
        render: () => (
          <EditorSettingsPanel
            preferences={options.getPreferences()}
            onChange={options.onChangePreferences}
            activeLanguage={options.getActiveLanguage?.()}
            extraSection={options.renderExtraSection?.()}
          />
        ),
      });
      return () => {
        tabSub();
        cmdSub();
        paneSub();
      };
    },
  };
}
