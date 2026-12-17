import assert from "node:assert/strict";
import test from "node:test";
import {
  BUILTIN_EDITOR_THEMES,
  BUILTIN_EDITOR_THEME_SPECS,
  C2C_DARK_THEME,
  DEFAULT_EDITOR_PREFERENCES,
  DEFAULT_RULER_COLUMN,
  EDITOR_FONT_PRESETS,
  clampFontSize,
  clampRulerColumn,
  clampTabSize,
  getComposedPreviewPalette,
  getThemePreviewPalette,
  matchEditorFontPreset,
  normalizeEditorPreferences,
  resolveComposedEditorTheme,
  resolveDefaultRulerColumn,
  resolveEditorTheme,
  resolveLineHeight,
  resolveRulerColumn,
  resolveWorkbenchThemeTokens,
  workbenchThemeStyle,
  type EditorThemeSpec,
} from "@cue2code/code-editor";

const hostTheme: EditorThemeSpec = {
  id: "host-paper",
  base: "vs",
  inherit: true,
  rules: [],
  colors: {},
};

test("resolveEditorTheme keeps the default theme, Monaco built-ins, Atelier/Base2Tone and host themes", () => {
  assert.equal(resolveEditorTheme("c2c-dark"), "c2c-dark");
  assert.equal(DEFAULT_EDITOR_PREFERENCES.theme, "c2c-dark");
  assert.equal(C2C_DARK_THEME.colors["editor.background"], "#131516");
  assert.equal(C2C_DARK_THEME.colors["editorCursor.foreground"], "#ebfff5");
  assert.equal(C2C_DARK_THEME.colors["editorCursor.background"], "#131516");
  assert.equal(C2C_DARK_THEME.colors["editorRuler.foreground"], "#3a3f44");
  assert.ok(
    C2C_DARK_THEME.rules.some(
      (r) => r.token === "keyword" && r.foreground === "CBACF5",
    ),
  );

  for (const name of ["vs", "vs-dark", "hc-black", "hc-light"]) {
    assert.equal(resolveEditorTheme(name), name);
  }
  assert.equal(resolveEditorTheme("host-paper", [hostTheme]), "host-paper");

  assert.equal(BUILTIN_EDITOR_THEMES.length, 35);
  assert.equal(BUILTIN_EDITOR_THEME_SPECS.length, 31);
  for (const meta of BUILTIN_EDITOR_THEMES) {
    assert.equal(resolveEditorTheme(meta.id), meta.id);
    if (meta.spec) {
      assert.ok(meta.spec.rules.length > 0, `${meta.id} has rules`);
      assert.ok(
        meta.spec.colors["editorRuler.foreground"],
        `${meta.id} has ruler color`,
      );
      assert.ok(
        meta.spec.colors["editorWidget.background"] &&
          meta.spec.colors["menu.background"],
        `${meta.id} has widget/menu colors`,
      );
    }
  }
});

test("resolveEditorTheme falls back to the default for a name Monaco would not know", () => {
  // Saved before the theme was renamed; Monaco would silently show its light theme for it.
  assert.equal(resolveEditorTheme("duo-dark"), "c2c-dark");
  assert.equal(resolveEditorTheme("something-else"), "c2c-dark");
  assert.equal(resolveEditorTheme("host-paper"), "c2c-dark");
  assert.equal(resolveEditorTheme(undefined), "c2c-dark");
  assert.equal(resolveEditorTheme(""), "c2c-dark");
});

test("resolveComposedEditorTheme composes base theme colors with independent syntax rules", () => {
  const matched = resolveComposedEditorTheme("atelier-cave-dark", "match");
  assert.equal(matched.monacoThemeId, "atelier-cave-dark");
  assert.equal(matched.baseThemeId, "atelier-cave-dark");
  assert.equal(matched.syntaxThemeId, "atelier-cave-dark");

  const same = resolveComposedEditorTheme("atelier-dune-light", "atelier-dune-light");
  assert.equal(same.monacoThemeId, "atelier-dune-light");

  const composed = resolveComposedEditorTheme("atelier-cave-dark", "base2tone-sea-dark");
  assert.equal(composed.monacoThemeId, "c2c-composed--atelier-cave-dark--base2tone-sea-dark");
  assert.ok(composed.spec);
  assert.equal(composed.spec.colors["editor.background"], "#19171c");
  assert.ok(
    composed.spec.rules.some(
      (r) => r.token === "keyword" && r.foreground === "5ca8ff",
    ),
  );

  const withBuiltin = resolveComposedEditorTheme("c2c-dark", "vs");
  assert.equal(withBuiltin.monacoThemeId, "c2c-composed--c2c-dark--vs");
  assert.equal(withBuiltin.spec?.base, "vs-dark");
  assert.equal(withBuiltin.spec?.colors["editor.background"], "#131516");
  assert.ok((withBuiltin.spec?.rules.length ?? 0) > 0);

  const preview = getComposedPreviewPalette("atelier-cave-dark", "base2tone-sea-dark");
  assert.equal(preview.bg, "#19171c");
  assert.equal(preview.keyword, "#5ca8ff");

  assert.equal(getThemePreviewPalette("c2c-dark").cursor, "#ebfff5");
  assert.equal(getComposedPreviewPalette("c2c-dark", "atelier-forest-dark").cursor, "#ebfff5");
});

test("editor font presets and preference normalization clamp bounds and clear legacy JS/TS overrides", () => {
  const jb = EDITOR_FONT_PRESETS.find((f) => f.id === "jetbrains-mono");
  assert.ok(jb);
  assert.equal(matchEditorFontPreset(jb.fontFamily)?.id, "jetbrains-mono");
  assert.equal(matchEditorFontPreset("jetbrains-mono")?.id, "jetbrains-mono");
  assert.equal(matchEditorFontPreset('"MyCustomMono", monospace'), null);

  assert.equal(clampFontSize(4), 10);
  assert.equal(clampFontSize(99), 28);
  assert.equal(clampTabSize(0), 1);
  assert.equal(clampTabSize(24), 16);
  assert.equal(clampRulerColumn(12), 40);
  assert.equal(clampRulerColumn(400), 200);

  assert.deepEqual(DEFAULT_EDITOR_PREFERENCES.perLanguageTabSize, {});
  assert.equal(DEFAULT_EDITOR_PREFERENCES.rulerColumn, null);
  assert.equal(DEFAULT_RULER_COLUMN, 120);

  assert.equal(resolveRulerColumn(null, "python"), 88);
  assert.equal(resolveRulerColumn(null, "rust"), 100);
  assert.equal(resolveRulerColumn(null, "java"), 120);
  assert.equal(resolveRulerColumn(null, "cpp"), 120);
  assert.equal(resolveRulerColumn(null, "javascript"), 120);
  assert.equal(resolveRulerColumn(null, "typescript"), 120);
  assert.equal(resolveRulerColumn(null, "go"), 120);
  assert.equal(resolveDefaultRulerColumn("custom", 90), 90);
  assert.equal(resolveRulerColumn(null, "custom", 90), 90);
  assert.equal(resolveRulerColumn(96, "python", 88), 96);

  assert.equal(resolveLineHeight(14, 24), 24);
  assert.ok(resolveLineHeight(24, 24) >= 38);

  const normalized = normalizeEditorPreferences({
    fontSize: 40,
    tabSize: 3,
    rulerColumn: 100,
    showRuler: true,
    fontLigatures: false,
    syntaxTheme: "base2tone-lake-dark",
  });
  assert.equal(normalized.fontSize, 28);
  assert.equal(normalized.tabSize, 3);
  assert.equal(normalized.rulerColumn, 100);
  assert.equal(normalized.showRuler, true);
  assert.equal(normalized.fontLigatures, false);
  assert.equal(normalized.syntaxTheme, "base2tone-lake-dark");

  assert.equal(normalizeEditorPreferences({}).rulerColumn, null);
  assert.equal(DEFAULT_EDITOR_PREFERENCES.folding, true);
  assert.equal(DEFAULT_EDITOR_PREFERENCES.wordWrap, "bounded");
  assert.equal(
    matchEditorFontPreset(DEFAULT_EDITOR_PREFERENCES.fontFamily)?.id,
    "jetbrains-mono",
  );
});

test("resolveWorkbenchThemeTokens and workbenchThemeStyle derive light and dark pane tokens", () => {
  assert.equal(resolveWorkbenchThemeTokens("c2c-dark"), null);
  assert.equal(workbenchThemeStyle(null), undefined);

  const light = resolveWorkbenchThemeTokens("atelier-cave-light");
  assert.ok(light);
  assert.equal(light.themeId, "atelier-cave-light");
  assert.equal(light.colorScheme, "light");
  assert.equal(light.page, "#efecf4");
  const lightStyle = workbenchThemeStyle(light)!;
  assert.equal(lightStyle.colorScheme, "light");
  assert.equal(lightStyle["--wb-page"], "#efecf4");
  assert.equal(lightStyle["--bg"], "#efecf4");
  assert.equal(lightStyle["--sidebar"], light.well);
  assert.equal(lightStyle["--mint-dark"], light.accentSoft);
  assert.equal(lightStyle["--mantine-color-body"], "#efecf4");
  assert.equal(lightStyle["--mantine-color-default"], light.raised);
  assert.equal(lightStyle["--mantine-primary-color-filled"], light.accent);
  assert.equal(lightStyle["--mantine-primary-color-contrast"], light.accentFg);
  assert.equal(lightStyle["--red"], light.danger);
  assert.equal(lightStyle["--amber"], light.warn);

  const dark = resolveWorkbenchThemeTokens("atelier-sulphurpool-dark");
  assert.ok(dark);
  assert.equal(dark.colorScheme, "dark");
  assert.equal(dark.page, "#202746");
});
