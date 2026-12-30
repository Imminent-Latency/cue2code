import { useCallback, useEffect, useRef, useState } from "react";
import { sendBg } from "./bg-client";
import { getChromeApi, type ChromeStorageChanges } from "./chrome-types";
import {
  DEFAULT_UI_PREFS,
  sanitizeUiPreferences,
  type UiPreferences,
} from "./dock-layout";
import { STORAGE_KEY_UI_PREFS, type ExtensionStorageState } from "./protocol";

export type UiPrefsHandle = {
  /** `null` until the saved preferences load, so callers can avoid a flash of defaults. */
  prefs: UiPreferences | null;
  savePrefs: (patch: Partial<UiPreferences>) => void;
};

/** Saved appearance and layout, kept in sync with every open tab and the Options page. */
export function useUiPrefs(): UiPrefsHandle {
  const [prefs, setPrefs] = useState<UiPreferences | null>(null);
  const pendingSavesRef = useRef(0);

  useEffect(() => {
    let disposed = false;
    const applyInitial = (initial: UiPreferences) => {
      if (!disposed) setPrefs((prev) => prev ?? initial);
    };
    sendBg<ExtensionStorageState>({ type: "get_storage_state" }).then(
      (state) => applyInitial(state.uiPrefs),
      () => applyInitial(DEFAULT_UI_PREFS),
    );

    const onChanged = (changes: ChromeStorageChanges, areaName: string) => {
      const change = changes[STORAGE_KEY_UI_PREFS];
      // While our own saves are in flight, their echoes are older than local state.
      if (areaName !== "local" || !change || pendingSavesRef.current > 0) return;
      setPrefs(sanitizeUiPreferences(change.newValue));
    };
    const storageEvents = getChromeApi().storage.onChanged;
    storageEvents?.addListener(onChanged);
    return () => {
      disposed = true;
      storageEvents?.removeListener(onChanged);
    };
  }, []);

  const savePrefs = useCallback((patch: Partial<UiPreferences>) => {
    setPrefs((prev) => ({ ...(prev ?? DEFAULT_UI_PREFS), ...patch }));
    pendingSavesRef.current += 1;
    sendBg<UiPreferences>({ type: "save_ui_prefs", prefs: patch }).then(
      (saved) => {
        pendingSavesRef.current -= 1;
        if (pendingSavesRef.current === 0) setPrefs(saved);
      },
      () => {
        // Keep the choice for this tab when the extension worker is unreachable.
        pendingSavesRef.current -= 1;
      },
    );
  }, []);

  return { prefs, savePrefs };
}
