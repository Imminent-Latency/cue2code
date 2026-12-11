import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_EDITOR_PREFERENCES,
  resolveEditorTheme,
  type EditorThemeSpec,
} from "@cue2code/code-editor";

const hostTheme: EditorThemeSpec = {
  id: "host-paper",
  base: "vs",
  inherit: true,
  rules: [],
  colors: {},
};

test("resolveEditorTheme keeps the default theme, Monaco built-ins and host themes", () => {
  assert.equal(resolveEditorTheme("c2c-dark"), "c2c-dark");
  assert.equal(DEFAULT_EDITOR_PREFERENCES.theme, "c2c-dark");
  for (const name of ["vs", "vs-dark", "hc-black", "hc-light"]) {
    assert.equal(resolveEditorTheme(name), name);
  }
  assert.equal(resolveEditorTheme("host-paper", [hostTheme]), "host-paper");
});

test("resolveEditorTheme falls back to the default for a name Monaco would not know", () => {
  // Saved before the theme was renamed; Monaco would silently show its light theme for it.
  assert.equal(resolveEditorTheme("duo-dark"), "c2c-dark");
  assert.equal(resolveEditorTheme("something-else"), "c2c-dark");
  assert.equal(resolveEditorTheme("host-paper"), "c2c-dark");
  assert.equal(resolveEditorTheme(undefined), "c2c-dark");
  assert.equal(resolveEditorTheme(""), "c2c-dark");
});
