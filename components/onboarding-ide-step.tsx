"use client";

import dynamic from "next/dynamic";
import { RotateCcw } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import {
  EditorLoadingPlaceholder,
  getBuiltinThemeMeta,
  resolveDefaultRulerColumn,
  resolveEditorPreferencesForLanguage,
  resolveWorkbenchThemeTokens,
  workbenchThemeStyle,
  type EditorPreferences,
} from "@cue2code/code-editor";
import { FileTypeIcon } from "@cue2code/workbench";
import { languageConfig, type LanguageId } from "@/lib/languages";
import {
  ONBOARDING_EDITOR_SNIPPETS,
  renderOnboardingSnippet,
} from "@/lib/onboarding-ide";
import { EditorPreferencesControls } from "./editor-preferences-controls";

const CodeEditor = dynamic(() => import("./code-editor"), {
  ssr: false,
  loading: () => <EditorLoadingPlaceholder />,
});

export type OnboardingIdeStepProps = {
  language: LanguageId;
  prefs: EditorPreferences;
  setPrefs: (
    next: EditorPreferences | ((prev: EditorPreferences) => EditorPreferences),
  ) => void;
};

export function OnboardingIdeStep({
  language,
  prefs,
  setPrefs,
}: OnboardingIdeStepProps) {
  const [scopeLang, setScopeLang] = useState<string>("__all__");
  const [editedSnippets, setEditedSnippets] = useState<
    Partial<Record<LanguageId, string>>
  >({});

  const langCfg = languageConfig(language);
  const snippet = ONBOARDING_EDITOR_SNIPPETS[language];
  const effectivePrefs = useMemo(
    () => resolveEditorPreferencesForLanguage(prefs, language),
    [prefs, language],
  );
  const wbTokens = useMemo(
    () => resolveWorkbenchThemeTokens(prefs.theme),
    [prefs.theme],
  );
  const wbStyle = useMemo(() => workbenchThemeStyle(wbTokens), [wbTokens]);

  const customCode = editedSnippets[language];
  const isEdited = customCode !== undefined;
  const code =
    customCode ?? renderOnboardingSnippet(language, effectivePrefs.tabSize);

  const themeLabel = getBuiltinThemeMeta(prefs.theme)?.label ?? prefs.theme;
  const rulerCols =
    effectivePrefs.rulerColumn ?? resolveDefaultRulerColumn(language);
  const rulerLabel = effectivePrefs.showRuler
    ? `Col ${rulerCols}`
    : "Guide off";
  const tabLabel =
    effectivePrefs.tabSize === 1
      ? "1 space"
      : `${effectivePrefs.tabSize} spaces`;

  return (
    <div className="onboarding-ide-layout">
      <div className="onboarding-ide-preview-wrap">
        <div
          className="onboarding-ide-frame"
          style={wbStyle as CSSProperties | undefined}
          data-wb-theme={wbTokens?.themeId}
          data-wb-scheme={wbTokens?.colorScheme}
        >
          <div className="onboarding-ide-tabbar">
            <span className="onboarding-ide-tab">
              <FileTypeIcon filePath={snippet.filename} size={14} />
              <span>{snippet.filename}</span>
            </span>
            <span className="onboarding-ide-tab-meta">Live editor</span>
            {isEdited && (
              <button
                type="button"
                className="onboarding-ide-reset-btn"
                onClick={() =>
                  setEditedSnippets((prev) => {
                    const next = { ...prev };
                    delete next[language];
                    return next;
                  })
                }
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Reset snippet</span>
              </button>
            )}
          </div>
          <div className="onboarding-ide-canvas">
            <CodeEditor
              key={language}
              value={code}
              language={language}
              filePath={snippet.filename}
              disableLsp
              onEdit={(nextValue) =>
                setEditedSnippets((prev) => ({
                  ...prev,
                  [language]: nextValue,
                }))
              }
            />
          </div>
          <div className="onboarding-ide-statusbar">
            <span>{themeLabel}</span>
            <span>
              {tabLabel} · {rulerLabel} · {langCfg.badge}
            </span>
          </div>
        </div>
        <p className="onboarding-ide-caption">
          Saved automatically for all workspaces. Language checks and inlay hints
          run during practice sessions.
        </p>
      </div>

      <div className="onboarding-ide-controls">
        <EditorPreferencesControls
          prefs={prefs}
          setPrefs={setPrefs}
          scopeLang={scopeLang}
          onScopeLangChange={setScopeLang}
          compact
        />
      </div>
    </div>
  );
}
