import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import {
  DEFAULT_EDITOR_PREFERENCES,
  EditorLoadingPlaceholder,
  resolveDefaultRulerColumn,
} from "@cue2code/code-editor";
import { ALL_LANGUAGE_IDS } from "../lib/languages";
import {
  ONBOARDING_EDITOR_SUBSTEPS,
  ONBOARDING_EDITOR_SNIPPETS,
  ONBOARDING_STEPS,
  hasCustomEditorPreferences,
  renderOnboardingSnippet,
  summarizeEditorPreferences,
} from "../lib/onboarding-ide";
import {
  computeWalkthroughPopoverPosition,
  getWalkthroughSteps,
} from "../lib/platform-walkthrough";
import { EditorPreferencesControls } from "../components/editor-preferences-controls";
import ProfileSettings from "../components/profile-settings";
import { PlatformWalkthrough } from "../components/platform-walkthrough";

test("ONBOARDING_EDITOR_SNIPPETS covers all 7 languages and renderOnboardingSnippet applies tabSize", () => {
  for (const lang of ALL_LANGUAGE_IDS) {
    const snippet = ONBOARDING_EDITOR_SNIPPETS[lang];
    assert.ok(snippet, `Missing snippet for ${lang}`);
    assert.ok(snippet.filename.length > 0);
    assert.ok(snippet.code.split("\n").length >= 20, `Expected >=20 lines for ${lang}`);
    assert.match(snippet.code, /\t/, `Expected tab indent placeholders for ${lang}`);
    const topLines = renderOnboardingSnippet(lang, 4).split("\n").slice(0, 12);
    const reqCols = resolveDefaultRulerColumn(lang);
    assert.ok(
      topLines.some((line) => line.length >= reqCols),
      `Expected a line in lines 1..12 of ${lang} >= ${reqCols} chars`,
    );
  }

  const py2 = renderOnboardingSnippet("python", 2);
  const py4 = renderOnboardingSnippet("python", 4);
  const py8 = renderOnboardingSnippet("python", 8);
  assert.doesNotMatch(py2, /\t/);
  assert.match(py2, /\n  def two_sum/);
  assert.match(py4, /\n    def two_sum/);
  assert.match(py8, /\n        def two_sum/);
});

test("hasCustomEditorPreferences and summarizeEditorPreferences reflect globals and overrides", () => {
  assert.equal(hasCustomEditorPreferences(DEFAULT_EDITOR_PREFERENCES), false);

  const withTheme = {
    ...DEFAULT_EDITOR_PREFERENCES,
    theme: "atelier-dune-light",
  };
  assert.equal(hasCustomEditorPreferences(withTheme), true);
  assert.match(summarizeEditorPreferences(withTheme, "python"), /Atelier Dune Light/);
  assert.match(summarizeEditorPreferences(withTheme, "python"), /4 spaces/);

  const withSeparateUiTheme = {
    ...DEFAULT_EDITOR_PREFERENCES,
    uiTheme: "atelier-lakeside-light",
  };
  assert.equal(hasCustomEditorPreferences(withSeparateUiTheme), true);
  assert.match(
    summarizeEditorPreferences(withSeparateUiTheme, "python"),
    /Cue2Code Dark · UI Atelier Lakeside Light/,
  );

  const withPythonOverride = {
    ...DEFAULT_EDITOR_PREFERENCES,
    languageOverrides: { python: { tabSize: 2 } },
  };
  assert.equal(hasCustomEditorPreferences(withPythonOverride), true);
  assert.match(summarizeEditorPreferences(withPythonOverride, "python"), /2 spaces/);
  assert.match(summarizeEditorPreferences(withPythonOverride, "java"), /4 spaces/);
});

test("getWalkthroughSteps gates AI, evals, and signed-in copy cleanly", () => {
  const full = getWalkthroughSteps({
    showAiSettings: true,
    showEvalSuite: true,
    isSignedIn: false,
  });
  assert.equal(full.length, 8);
  assert.ok(full.some((s) => s.id === "agents"));
  assert.match(
    full.find((s) => s.id === "agents")!.highlights.join(" "),
    /Eval suite/,
  );
  assert.match(full.at(-1)!.description, /Demo exercise/);

  const minimal = getWalkthroughSteps({
    showAiSettings: false,
    showEvalSuite: false,
    isSignedIn: true,
  });
  assert.equal(minimal.length, 7);
  assert.equal(minimal.some((s) => s.id === "agents"), false);
  assert.match(minimal.at(-1)!.description, /recommended challenge/);
});

test("computeWalkthroughPopoverPosition clamps within viewport margins and handles narrow/null targets", () => {
  const centered = computeWalkthroughPopoverPosition(
    null,
    { width: 380, height: 320 },
    { width: 1440, height: 900 },
    "right",
  );
  assert.equal(centered.centered, true);
  assert.equal(centered.left, 530);
  assert.equal(centered.top, 290);

  const anchored1440 = computeWalkthroughPopoverPosition(
    { top: 120, left: 16, right: 240, bottom: 160, width: 224, height: 40 },
    { width: 380, height: 320 },
    { width: 1440, height: 900 },
    "right",
  );
  assert.equal(anchored1440.centered, false);
  assert.equal(anchored1440.left, 254);
  assert.equal(anchored1440.top, 120);

  const clampedBottom1024 = computeWalkthroughPopoverPosition(
    { top: 710, left: 16, right: 240, bottom: 750, width: 224, height: 40 },
    { width: 380, height: 320 },
    { width: 1024, height: 768 },
    "right",
  );
  assert.equal(clampedBottom1024.centered, false);
  assert.equal(clampedBottom1024.top, 432);

  const mobileFallback = computeWalkthroughPopoverPosition(
    { top: 120, left: 16, right: 240, bottom: 160, width: 224, height: 40 },
    { width: 380, height: 320 },
    { width: 720, height: 900 },
    "right",
  );
  assert.equal(mobileFallback.centered, true);
  assert.ok(mobileFallback.left >= 16);
});

test("EditorPreferencesControls, ProfileSettings, and PlatformWalkthrough render SSR markup cleanly", () => {
  assert.deepEqual(
    ONBOARDING_STEPS.map((s) => ({
      id: s.id,
      label: s.label,
      optional: s.optional,
    })),
    [
      { id: 1, label: "Language", optional: false },
      { id: 2, label: "Editor", optional: true },
      { id: 3, label: "Difficulty", optional: false },
      { id: 4, label: "Preferences", optional: true },
      { id: 5, label: "Extension", optional: true },
      { id: 6, label: "Ready", optional: false },
    ],
  );

  const controlsHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorPreferencesControls, {
        prefs: DEFAULT_EDITOR_PREFERENCES,
        setPrefs: () => {},
        scopeLang: "__all__",
        onScopeLangChange: () => {},
        compact: true,
      }),
    ),
  );
  assert.match(controlsHtml, /Editor theme/);
  assert.match(controlsHtml, /Dashboard theme/);
  assert.match(controlsHtml, /Syntax highlighting/);
  assert.match(controlsHtml, /Font family/);
  assert.match(controlsHtml, /Rainbow braces/);

  assert.deepEqual(
    ONBOARDING_EDITOR_SUBSTEPS.map((s) => s.id),
    ["theme", "typography", "features"],
  );

  const renderSection = (section: "theme" | "typography" | "features") =>
    renderToStaticMarkup(
      createElement(
        MantineProvider,
        null,
        createElement(EditorPreferencesControls, {
          prefs: DEFAULT_EDITOR_PREFERENCES,
          setPrefs: () => {},
          scopeLang: "__all__",
          onScopeLangChange: () => {},
          section,
          showScopeBar: false,
          compact: true,
        }),
      ),
    );

  const themeHtml = renderSection("theme");
  assert.match(themeHtml, /Editor theme/);
  assert.match(themeHtml, /Dashboard theme/);
  assert.doesNotMatch(themeHtml, /Tab size/);
  assert.doesNotMatch(themeHtml, /Rainbow tabs/);

  const typographyHtml = renderSection("typography");
  assert.match(typographyHtml, /Font family/);
  assert.match(typographyHtml, /Guide column/);
  assert.match(typographyHtml, /Page-edge guide/);
  assert.doesNotMatch(typographyHtml, /Editor theme/);
  assert.doesNotMatch(typographyHtml, /Rainbow tabs/);

  const featuresHtml = renderSection("features");
  assert.match(featuresHtml, /Code folding/);
  assert.match(featuresHtml, /Rainbow tabs/);
  assert.doesNotMatch(featuresHtml, /Editor theme/);
  assert.doesNotMatch(featuresHtml, /Tab size/);

  const profileHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ProfileSettings, {
        language: "python",
        profileName: "Default",
        onLanguageChange: async () => {},
        onStartTour: () => {},
      }),
    ),
  );
  assert.match(profileHtml, /Platform walkthrough/);
  assert.match(profileHtml, /Start tour/);

  const stepsWithoutAi = getWalkthroughSteps({
    showAiSettings: false,
    isSignedIn: false,
  });
  assert.equal(stepsWithoutAi.length, 7);

  const steps = getWalkthroughSteps({ showAiSettings: true, isSignedIn: false });
  assert.equal(steps.length, 8);
  const tourHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(PlatformWalkthrough, {
        open: true,
        steps,
        stepIndex: 0,
        isSignedIn: false,
        onStepIndexChange: () => {},
        onFinish: () => {},
        onDismiss: () => {},
      }),
    ),
  );
  assert.match(tourHtml, /Step 1 of 8/);
  assert.match(tourHtml, /Welcome to Cue2Code/);
  assert.match(tourHtml, /Skip tour/);
  assert.match(tourHtml, /Next/);

  const puzzlesStep = steps.find((s) => s.id === "puzzles");
  assert.equal(puzzlesStep?.title, "Puzzles");
  const allCopy = steps
    .map((s) => `${s.title} ${s.description} ${s.highlights.join(" ")}`)
    .join(" ");
  assert.doesNotMatch(allCopy, /\bUntimed\b|\bBYOK\b|all seven/i);

  const editorPlaceholderHtml = renderToStaticMarkup(
    createElement(EditorLoadingPlaceholder),
  );
  assert.match(editorPlaceholderHtml, /aria-label="Loading editor"/);
  assert.match(editorPlaceholderHtml, /aria-busy="true"/);
  assert.match(editorPlaceholderHtml, /editor-loading-line/);
});
