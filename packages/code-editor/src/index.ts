export {
  computeAdaptiveMinimapOptions,
  countLanguageOverrides,
  clearLanguageOverrideField,
  clearLanguageOverrides,
  DEFAULT_EDITOR_PREFERENCES,
  DEFAULT_RULER_COLUMN,
  EDITOR_OVERRIDE_LANGUAGE_IDS,
  LANGUAGE_DEFAULT_COMPLETE_FUNCTION_CALLS,
  LANGUAGE_OVERRIDE_KEYS,
  LANGUAGE_STANDARD_RULER_COLUMNS,
  listCustomizedLanguages,
  normalizeEditorPreferences,
  normalizeOverrideLanguageId,
  resolveCompleteFunctionCalls,
  resolveDefaultCompleteFunctionCalls,
  resolveDefaultRulerColumn,
  resolveEditorPreferencesForLanguage,
  resolveLineHeight,
  resolveRulerColumn,
  setLanguageOverrideField,
  clampFontSize,
  clampRulerColumn,
  clampTabSize,
  type AdaptiveMinimapInput,
  type AdaptiveMinimapOptions,
  type CodeEditorHandle,
  type CoreCodeEditorProps,
  type EditOp,
  type EditorActionSpec,
  type EditorDecorationSpec,
  type EditorPreferences,
  type EditorSelectionContext,
  type EditorThemeSpec,
  type LanguageEditorOverride,
  type LanguageOverrideKey,
  type RunTargetRequest,
  type TextSelectionRange,
} from "./types";
export * from "./fonts";
export * from "./themes";
export * from "./file-languages";
export * from "./indent-rainbow";
export * from "./diff-utils";
export * from "./spelling-client";
export * from "./editor-spelling";
export {
  CoreCodeEditor,
  EditorLoadingPlaceholder,
  serializeHostContextKey,
} from "./code-editor";
