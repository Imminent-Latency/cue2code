"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Download } from "lucide-react";
import type { BuiltinLanguageId } from "@cue2code/languages";
import { DEFAULT_RUNTIME_ASSETS } from "@cue2code/runtimes";
import {
  OfflineAssetManager,
  RUNTIME_CACHE_CHANGED_EVENT,
  type OfflineLanguageStatus,
} from "@cue2code/vfs/pwa";
import { formatLanguageName } from "@cue2code/workbench/ext/status-bar";

export type IdePwaStatusValue = {
  enabled: boolean;
  online: boolean;
  installable: boolean;
  installed: boolean;
  promptInstall: () => Promise<boolean>;
};

export const PwaStatusContext = createContext<IdePwaStatusValue>({
  enabled: true,
  online: true,
  installable: false,
  installed: false,
  promptInstall: async () => false,
});

function formatApproxSize(mb?: number): string {
  if (!mb || !Number.isFinite(mb) || mb <= 0) return "";
  return `~${Math.round(mb)} MB`;
}

export function IdeOfflineSettingsSection({
  languages,
}: {
  languages: readonly BuiltinLanguageId[];
}) {
  const pwa = useContext(PwaStatusContext);
  const assetManager = useMemo(() => new OfflineAssetManager(), []);
  const [cacheSupported, setCacheSupported] = useState(false);
  const [cacheStatuses, setCacheStatuses] = useState<
    Partial<Record<BuiltinLanguageId, OfflineLanguageStatus>>
  >({});
  const [installingByLang, setInstallingByLang] = useState<
    Partial<Record<BuiltinLanguageId, { completed: number; total: number }>>
  >({});
  const [installErrors, setInstallErrors] = useState<
    Partial<Record<BuiltinLanguageId, string>>
  >({});

  const refreshStatuses = useCallback(async () => {
    if (!assetManager.isSupported()) return;
    const rows = await assetManager.getCacheStatus([...languages]);
    const next: Partial<Record<BuiltinLanguageId, OfflineLanguageStatus>> = {};
    for (const row of rows) {
      next[row.language as BuiltinLanguageId] = row;
    }
    setCacheStatuses(next);
  }, [assetManager, languages]);

  useEffect(() => {
    const supported = assetManager.isSupported();
    setCacheSupported(supported);
    if (!supported) return;
    void refreshStatuses();
    if (typeof window === "undefined") return;
    const onChanged = () => {
      void refreshStatuses();
    };
    window.addEventListener(RUNTIME_CACHE_CHANGED_EVENT, onChanged);
    return () =>
      window.removeEventListener(RUNTIME_CACHE_CHANGED_EVENT, onChanged);
  }, [assetManager, refreshStatuses]);

  const handleInstallLanguage = async (langId: BuiltinLanguageId) => {
    const total = assetManager.urlsForLanguages([langId]).length;
    setInstallErrors((prev) => {
      const next = { ...prev };
      delete next[langId];
      return next;
    });
    setInstallingByLang((prev) => ({
      ...prev,
      [langId]: { completed: 0, total },
    }));
    try {
      const res = await assetManager.cacheLanguageAssets(langId, undefined, {
        onProgress: (progress) => {
          setInstallingByLang((prev) => ({
            ...prev,
            [langId]: {
              completed: progress.completed,
              total: progress.total,
            },
          }));
        },
      });
      if (res.failed.length > 0) {
        setInstallErrors((prev) => ({
          ...prev,
          [langId]: `${res.failed.length} asset${res.failed.length === 1 ? "" : "s"} failed to download`,
        }));
      }
      await refreshStatuses();
    } catch (err) {
      setInstallErrors((prev) => ({
        ...prev,
        [langId]: err instanceof Error ? err.message : "Install failed",
      }));
    } finally {
      setInstallingByLang((prev) => {
        const next = { ...prev };
        delete next[langId];
        return next;
      });
    }
  };

  const handleRemoveLanguage = async (langId: BuiltinLanguageId) => {
    setInstallErrors((prev) => {
      const next = { ...prev };
      delete next[langId];
      return next;
    });
    await assetManager.clearLanguageCache(langId);
    await refreshStatuses();
  };

  if (!pwa.enabled) return null;

  const installedCount = languages.filter(
    (id) => cacheStatuses[id]?.ready,
  ).length;

  return (
    <>
      <section className="wb-settings-section" aria-label="Offline app">
        <div className="wb-offline-head">
          <h3 className="wb-settings-section-label">Offline app</h3>
          {!pwa.online && (
            <span className="wb-offline-badge" data-tone="warn">
              Offline
            </span>
          )}
        </div>
        <div className="wb-offline-app-card">
          <div className="wb-offline-app-row">
            <span className="wb-offline-lang-name">Web IDE app</span>
            {pwa.installed ? (
              <span className="wb-offline-badge" data-tone="ok">
                Installed
              </span>
            ) : pwa.installable ? (
              <button
                type="button"
                className="wb-offline-btn"
                onClick={() => void pwa.promptInstall()}
              >
                <Download size={14} aria-hidden="true" />
                Install app
              </button>
            ) : null}
          </div>
          <p className="wb-offline-caption">
            {pwa.installed
              ? "Running as an installed app for offline access."
              : pwa.installable
                ? "Install as a standalone app for offline use."
                : "Use your browser\u2019s Install or Add to Dock menu to save for offline use."}
          </p>
        </div>
      </section>

      <section className="wb-settings-section" aria-label="Offline languages">
        <div className="wb-offline-head">
          <h3 className="wb-settings-section-label">Offline languages</h3>
          <span className="wb-offline-summary">
            {cacheSupported
              ? `${installedCount}/${languages.length} installed`
              : "Session only"}
          </span>
        </div>
        <ul className="wb-offline-lang-list">
          {languages.map((langId) => {
            const label = formatLanguageName(langId);
            const sizeLabel = formatApproxSize(
              DEFAULT_RUNTIME_ASSETS[langId]?.approxSizeMb,
            );
            const status = cacheStatuses[langId];
            const installing = installingByLang[langId];
            const error = installErrors[langId];
            return (
              <li key={langId} className="wb-offline-lang-row">
                <div className="wb-offline-lang-info">
                  <div className="wb-offline-lang-title">
                    <span className="wb-offline-lang-name">{label}</span>
                    {sizeLabel && (
                      <span className="wb-offline-lang-size">{sizeLabel}</span>
                    )}
                  </div>
                  {error && (
                    <span className="wb-offline-lang-error" title={error}>
                      {error}
                    </span>
                  )}
                </div>
                <div className="wb-offline-lang-actions">
                  {!cacheSupported ? (
                    <span className="wb-offline-badge">Session only</span>
                  ) : installing ? (
                    <button
                      type="button"
                      className="wb-offline-btn"
                      disabled
                      aria-label={`Installing ${label} offline`}
                    >
                      Installing {installing.completed}/{installing.total}
                    </button>
                  ) : status?.ready ? (
                    <>
                      <span className="wb-offline-badge" data-tone="ok">
                        Installed
                      </span>
                      <button
                        type="button"
                        className="wb-offline-btn quiet"
                        aria-label={`Remove ${label} offline cache`}
                        onClick={() => void handleRemoveLanguage(langId)}
                      >
                        Remove
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="wb-offline-btn"
                      aria-label={`Install ${label} offline`}
                      onClick={() => void handleInstallLanguage(langId)}
                    >
                      Install
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
