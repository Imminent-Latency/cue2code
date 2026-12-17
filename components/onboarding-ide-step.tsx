"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import {
  EditorLoadingPlaceholder,
  resolveEditorPreferencesForLanguage,
  type EditorPreferences,
} from "@cue2code/code-editor";
import type { LanguageId } from "@/lib/languages";
import {
  ONBOARDING_EDITOR_SUBSTEPS,
  ONBOARDING_EDITOR_SNIPPETS,
  renderOnboardingSnippet,
  type OnboardingEditorSubstepId,
} from "@/lib/onboarding-ide";
import { EditorPreferencesControls } from "./editor-preferences-controls";

const OnboardingIdeWorkbench = dynamic(
  () => import("./onboarding-ide-workbench"),
  {
    ssr: false,
    loading: () => <EditorLoadingPlaceholder />,
  },
);

export type OnboardingIdeStepProps = {
  language: LanguageId;
  prefs: EditorPreferences;
  setPrefs: (
    next: EditorPreferences | ((prev: EditorPreferences) => EditorPreferences),
  ) => void;
  substep: OnboardingEditorSubstepId;
  onSubstepChange: (next: OnboardingEditorSubstepId) => void;
};

export function OnboardingIdeStep({
  language,
  prefs,
  setPrefs,
  substep,
  onSubstepChange,
}: OnboardingIdeStepProps) {
  const [scopeLang, setScopeLang] = useState<string>("__all__");
  const snippet = ONBOARDING_EDITOR_SNIPPETS[language];
  const effectivePrefs = useMemo(
    () => resolveEditorPreferencesForLanguage(prefs, language),
    [prefs, language],
  );
  const code = useMemo(
    () => renderOnboardingSnippet(language, effectivePrefs.tabSize),
    [language, effectivePrefs.tabSize],
  );
  const substepIndex = Math.max(
    0,
    ONBOARDING_EDITOR_SUBSTEPS.findIndex((s) => s.id === substep),
  );

  return (
    <div className="onboarding-ide-layout">
      <div className="onboarding-ide-preview-wrap">
        <div className="onboarding-ide-workbench">
          <OnboardingIdeWorkbench
            key={language}
            language={language}
            filename={snippet.filename}
            code={code}
          />
        </div>
        <p className="onboarding-ide-caption">
          Saved automatically across your workspace. Per-language overrides live
          in Settings.
        </p>
      </div>

      <div
        className="onboarding-substeps"
        role="tablist"
        aria-label="Editor customization steps"
      >
        {ONBOARDING_EDITOR_SUBSTEPS.map((item, idx) => {
          const isActive = item.id === substep;
          const isDone = idx < substepIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={
                isActive
                  ? "onboarding-substep-tab active"
                  : isDone
                    ? "onboarding-substep-tab done"
                    : "onboarding-substep-tab"
              }
              onClick={() => onSubstepChange(item.id)}
            >
              <span className="onboarding-substep-num">{idx + 1}</span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="onboarding-ide-controls">
        <EditorPreferencesControls
          prefs={prefs}
          setPrefs={setPrefs}
          scopeLang={scopeLang}
          onScopeLangChange={setScopeLang}
          section={substep}
          showScopeBar={false}
          withinPortal={false}
          compact
        />
      </div>
    </div>
  );
}
