"use client";

import { Settings } from "lucide-react";
import {
  DEFAULT_EDITOR_PREFERENCES,
  type EditorPreferences,
} from "@cue2code/code-editor";
import {
  createDefaultStorageAdapter,
  type StorageAdapter,
} from "@cue2code/vfs";
import type { WorkbenchExtension } from "../extensions";

export const DEFAULT_PREFS_STORAGE_KEY = "cue2code.editor.preferences";

export function loadEditorPreferences(
  storage: StorageAdapter = createDefaultStorageAdapter(),
  key = DEFAULT_PREFS_STORAGE_KEY,
): EditorPreferences {
  try {
    const raw = storage.get(key);
    if (!raw) return { ...DEFAULT_EDITOR_PREFERENCES };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_EDITOR_PREFERENCES,
      ...(parsed && typeof parsed === "object" ? parsed : {}),
      perLanguageTabSize: {
        ...DEFAULT_EDITOR_PREFERENCES.perLanguageTabSize,
        ...(parsed?.perLanguageTabSize ?? {}),
      },
    };
  } catch {
    return { ...DEFAULT_EDITOR_PREFERENCES };
  }
}

export function saveEditorPreferences(
  prefs: EditorPreferences,
  storage: StorageAdapter = createDefaultStorageAdapter(),
  key = DEFAULT_PREFS_STORAGE_KEY,
): void {
  try {
    storage.set(key, JSON.stringify(prefs));
  } catch {
    /* ignore storage quota failures */
  }
}

export function EditorSettingsPanel({
  preferences,
  onChange,
  extraSection,
}: {
  preferences: EditorPreferences;
  onChange: (next: EditorPreferences) => void;
  extraSection?: React.ReactNode;
}) {
  const update = <K extends keyof EditorPreferences>(
    field: K,
    val: EditorPreferences[K],
  ) => onChange({ ...preferences, [field]: val });

  return (
    <div className="wb-ext-pane" aria-label="Editor settings" style={{ maxWidth: 620 }}>
      <h2 style={{ margin: 0, fontSize: 15 }}>Editor Settings</h2>
      <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>Font Size ({preferences.fontSize}px)</span>
        <input
          type="number"
          min={10}
          max={28}
          value={preferences.fontSize}
          onChange={(e) =>
            update("fontSize", Math.max(10, Math.min(28, Number(e.target.value) || 14)))
          }
          style={{ width: 72 }}
        />
      </label>
      <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>Default Tab Size</span>
        <select
          value={preferences.tabSize}
          onChange={(e) => update("tabSize", Number(e.target.value) || 4)}
        >
          <option value={2}>2 spaces</option>
          <option value={4}>4 spaces</option>
        </select>
      </label>
      <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span>Word Wrap</span>
        <select
          value={preferences.wordWrap}
          onChange={(e) =>
            update("wordWrap", e.target.value as EditorPreferences["wordWrap"])
          }
        >
          <option value="off">Off</option>
          <option value="on">On</option>
          <option value="bounded">Bounded</option>
        </select>
      </label>
      {(
        [
          ["minimap", "Minimap"],
          ["folding", "Code Folding"],
          ["stickyScroll", "Sticky Scroll"],
          ["inlayHints", "Inlay Type Hints"],
          ["spellcheck", "Comment Spellcheck"],
        ] as const
      ).map(([key, label]) => (
        <label
          key={key}
          style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
        >
          <span>{label}</span>
          <input
            type="checkbox"
            checked={Boolean(preferences[key])}
            onChange={(e) => update(key, e.target.checked)}
          />
        </label>
      ))}
      {extraSection}
    </div>
  );
}

export function createSettingsExtension(options: {
  getPreferences: () => EditorPreferences;
  onChangePreferences: (next: EditorPreferences) => void;
  renderExtraSection?: () => React.ReactNode;
}): WorkbenchExtension {
  return {
    id: "builtin.settings",
    name: "Editor Settings",
    activate(ctx) {
      const tabSub = ctx.ui.registerEditorTabType({
        type: "settings",
        title: "Settings",
        render: () => (
          <EditorSettingsPanel
            preferences={options.getPreferences()}
            onChange={options.onChangePreferences}
            extraSection={options.renderExtraSection?.()}
          />
        ),
      });
      const cmdSub = ctx.ui.registerCommand({
        id: "workbench.settings.open",
        title: "Open Editor Settings",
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
