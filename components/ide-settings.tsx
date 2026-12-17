"use client";
import {
  AlertTriangle,
  Check,
  Clock3,
  Code2,
  Download,
  FlaskConical,
  ArrowRight,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button as MantineButton } from "@mantine/core";
import {
  getBuiltinThemeMeta,
  matchEditorFontPreset,
  resolveEditorPreferencesForLanguage,
  resolveEditorTheme,
  resolveEffectiveUiTheme,
} from "@cue2code/code-editor";
import { DEFAULT_RUNTIME_ASSETS } from "@cue2code/runtimes";
import {
  OfflineAssetManager,
  RUNTIME_CACHE_CHANGED_EVENT,
  usePwaStatus,
  type OfflineLanguageStatus,
} from "@cue2code/vfs/pwa";
import {
  EditorPreviewSnippet,
  useEditorPreferences,
} from "@cue2code/workbench/ext/settings";
import { Button, Panel } from "./ui";
import { EditorPreferencesControls } from "./editor-preferences-controls";
import { ConnectionLine } from "./connections-view";
import { ALL_LANGUAGE_IDS, languageConfig, type LanguageId } from "@/lib/languages";
import {
  classifyRuntimeInstall,
  classifyRuntimeWarmth,
  formatRuntimeSize,
  type RuntimeInstallInfo,
  type RuntimeWarmthInfo,
} from "@/lib/runtime-status";

const BROWSER_EXTRA_LANGUAGES: LanguageId[] = [
  "python",
  "javascript",
  "typescript",
  "rust",
  "csharp",
];

export default function IdeSettings({
  busy,
  javaStatus,
  javaDetail = "Java 25 · OpenJDK 25 javac WasmGC LSP (offline-capable)",
  cppStatus,
  cppDetail,
  engineStatuses,
  onWarmJava,
  onWarmCpp,
  onWarmEngine,
  onOpenDemo,
  initialCacheStatuses,
  cacheSupportedOverride,
}: {
  busy: boolean;
  javaStatus: string;
  javaDetail?: string;
  cppStatus: string;
  cppDetail: string;
  engineStatuses?: Partial<
    Record<LanguageId, { state: string; detail: string }>
  >;
  onWarmJava: () => void;
  onWarmCpp: () => void;
  onWarmEngine?: (lang: LanguageId) => void;
  onOpenDemo: () => void;
  initialCacheStatuses?: Partial<Record<LanguageId, OfflineLanguageStatus>>;
  cacheSupportedOverride?: boolean;
}) {
  const assetManager = useMemo(() => new OfflineAssetManager(), []);
  const [cacheSupported, setCacheSupported] = useState<boolean>(
    () => cacheSupportedOverride ?? Boolean(initialCacheStatuses),
  );
  const [cacheStatuses, setCacheStatuses] = useState<
    Partial<Record<LanguageId, OfflineLanguageStatus>>
  >(() => initialCacheStatuses ?? {});
  const [cacheChecked, setCacheChecked] = useState<boolean>(
    () => cacheSupportedOverride === false || Boolean(initialCacheStatuses),
  );
  const [installingByLang, setInstallingByLang] = useState<
    Partial<Record<LanguageId, { completed: number; total: number }>>
  >({});
  const [installErrors, setInstallErrors] = useState<
    Partial<Record<LanguageId, string>>
  >({});

  const refreshCacheStatuses = useCallback(async () => {
    if (!assetManager.isSupported()) {
      setCacheChecked(true);
      return;
    }
    try {
      const rows = await assetManager.getCacheStatus([...ALL_LANGUAGE_IDS]);
      const next: Partial<Record<LanguageId, OfflineLanguageStatus>> = {};
      for (const row of rows) {
        next[row.language as LanguageId] = row;
      }
      setCacheStatuses(next);
    } finally {
      setCacheChecked(true);
    }
  }, [assetManager]);

  const engineReadySignature = [
    javaStatus,
    cppStatus,
    ...BROWSER_EXTRA_LANGUAGES.map((id) => engineStatuses?.[id]?.state ?? ""),
  ].join("|");

  useEffect(() => {
    const supported =
      cacheSupportedOverride !== undefined
        ? cacheSupportedOverride
        : assetManager.isSupported();
    setCacheSupported(supported);
    if (!supported) setCacheChecked(true);
  }, [assetManager, cacheSupportedOverride]);

  useEffect(() => {
    if (!cacheSupported || initialCacheStatuses) return;
    void refreshCacheStatuses();
  }, [
    cacheSupported,
    initialCacheStatuses,
    engineReadySignature,
    refreshCacheStatuses,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChanged = () => {
      void refreshCacheStatuses();
    };
    window.addEventListener(RUNTIME_CACHE_CHANGED_EVENT, onChanged);
    return () =>
      window.removeEventListener(RUNTIME_CACHE_CHANGED_EVENT, onChanged);
  }, [refreshCacheStatuses]);

  const handleInstallLanguage = async (langId: LanguageId) => {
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
            [langId]: { completed: progress.completed, total: progress.total },
          }));
        },
      });
      if (res.failed.length > 0) {
        setInstallErrors((prev) => ({
          ...prev,
          [langId]: `${res.failed.length} asset${res.failed.length === 1 ? "" : "s"} failed to download`,
        }));
      }
      await refreshCacheStatuses();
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

  const handleRemoveLanguage = async (langId: LanguageId) => {
    setInstallErrors((prev) => {
      const next = { ...prev };
      delete next[langId];
      return next;
    });
    await assetManager.clearLanguageCache(langId);
    await refreshCacheStatuses();
  };

  // Every editor language in one list: each row surfaces both its persistent
  // offline cache state (Installed / Not installed) and its ephemeral
  // in-memory warmth state (Built-in / Warmed up / Sleeping / Cold).
  const rawEngines: {
    id: LanguageId;
    name: string;
    rawStatus: string;
    detail: string;
    onWarm?: () => void;
  }[] = [
    {
      id: "java",
      name: languageConfig("java").label,
      rawStatus: javaStatus,
      detail: javaDetail,
      onWarm: onWarmJava,
    },
    {
      id: "cpp",
      name: languageConfig("cpp").label,
      rawStatus: cppStatus,
      detail: cppDetail,
      onWarm: onWarmCpp,
    },
    ...BROWSER_EXTRA_LANGUAGES.map((langId) => {
      const cfg = languageConfig(langId);
      const entry = engineStatuses?.[langId];
      return {
        id: langId,
        name: cfg.label,
        rawStatus: entry?.state || "Not loaded",
        detail: entry?.detail || cfg.profileLabel,
        onWarm: onWarmEngine ? () => onWarmEngine(langId) : undefined,
      };
    }),
  ];

  const runtimeRows: {
    id: LanguageId;
    name: string;
    detail: string;
    sizeLabel: string;
    warmth: RuntimeWarmthInfo;
    install: RuntimeInstallInfo;
    installError?: string;
    onWarm?: () => void;
  }[] = rawEngines.map((row) => {
    const assetSpec = DEFAULT_RUNTIME_ASSETS[row.id];
    const install = classifyRuntimeInstall({
      status: cacheStatuses[row.id],
      installing: installingByLang[row.id],
      cacheSupported,
      checking: cacheSupported && !cacheChecked,
      approxSizeMb: assetSpec?.approxSizeMb,
    });
    return {
      id: row.id,
      name: row.name,
      detail: row.detail,
      sizeLabel: formatRuntimeSize(assetSpec?.approxSizeMb),
      warmth: classifyRuntimeWarmth(row.id, row.rawStatus),
      install,
      installError: installErrors[row.id],
      onWarm: row.onWarm,
    };
  });

  const installedCount = runtimeRows.filter(
    (r) => r.install.kind === "installed",
  ).length;
  const warmCount = runtimeRows.filter(
    (r) => r.warmth.kind === "warm" || r.warmth.kind === "built-in",
  ).length;
  const cachePending = cacheSupported && !cacheChecked;
  const pwaStatus = usePwaStatus({ enabled: true });
  const [prefs, setPrefs, resetPrefs] = useEditorPreferences();
  const [scopeLang, setScopeLang] = useState<string>("__all__");
  const isLangScope = scopeLang !== "__all__";
  const scopedPrefs = useMemo(
    () =>
      isLangScope
        ? resolveEditorPreferencesForLanguage(prefs, scopeLang)
        : prefs,
    [isLangScope, prefs, scopeLang],
  );
  const displayTabSize = isLangScope ? scopedPrefs.tabSize : prefs.tabSize;
  const displayShowRuler = isLangScope ? scopedPrefs.showRuler : prefs.showRuler;
  const displayRulerColumn = isLangScope
    ? scopedPrefs.rulerColumn
    : prefs.rulerColumn;

  const matchedFont = matchEditorFontPreset(prefs.fontFamily);
  const editorThemeId = resolveEditorTheme(prefs.theme);
  const uiThemeId = resolveEffectiveUiTheme(prefs);
  const activeThemeLabel =
    getBuiltinThemeMeta(editorThemeId)?.label ?? prefs.theme;
  const activeUiThemeLabel =
    getBuiltinThemeMeta(uiThemeId)?.label ?? uiThemeId;
  const activeFontLabel = matchedFont?.label ?? "Custom";
  const tabLabel =
    displayTabSize === 1 ? "1 space" : `${displayTabSize} spaces`;
  const rulerLabel = !displayShowRuler
    ? "Guide off"
    : displayRulerColumn === null
      ? "Language guide"
      : `Column ${displayRulerColumn}`;

  const runtimeFailing = runtimeRows.filter((r) => r.warmth.tone === "warn");
  const installErrorList = runtimeRows.filter((r) => Boolean(r.installError));
  const summaryLabel = cachePending
    ? `Checking offline storage… · ${warmCount} of ${runtimeRows.length} warmed up`
    : cacheSupported
      ? `${installedCount} of ${runtimeRows.length} installed · ${warmCount} of ${runtimeRows.length} warmed up`
      : `${warmCount} of ${runtimeRows.length} warmed up`;
  const summaryTone =
    runtimeFailing.length > 0 || installErrorList.length > 0
      ? "warn"
      : warmCount === runtimeRows.length &&
          (!cacheSupported || installedCount === runtimeRows.length)
        ? "ok"
        : "pending";
  const summaryDetail =
    runtimeFailing.length > 0
      ? runtimeFailing.map((r) => r.warmth.label).join(" · ")
      : installErrorList.length > 0
        ? installErrorList.map((r) => `${r.name}: ${r.installError}`).join(" · ")
        : summaryTone === "ok"
          ? "Every toolchain is installed offline and warmed up in memory."
          : warmCount === runtimeRows.length
            ? "Every editor engine is warm in this tab. Install any language for offline reloads."
            : "Installed toolchains persist offline; warmed-up engines stay in memory for this tab and sleep when idle.";
  const warmAllRuntimes = () => {
    onWarmJava();
    onWarmCpp();
    if (onWarmEngine)
      for (const langId of BROWSER_EXTRA_LANGUAGES) onWarmEngine(langId);
  };
  return (
    <div className="settings-subpage connections-page">
      <div className="connections-list">
        <Panel
          className="panel connection-card ide-editor-card"
          aria-label="Editor preferences"
        >
          <span className="connection-icon" aria-hidden="true">
            <SlidersHorizontal size={16} />
          </span>
          <div className="connection-main">
            <h2>Editor preferences</h2>
            <p>
              Editor, dashboard, and syntax themes, monospace font,
              indentation, and page-edge guide.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              {prefs.uiTheme !== "match" && uiThemeId !== editorThemeId
                ? `${activeThemeLabel} · UI ${activeUiThemeLabel}`
                : activeThemeLabel}{" "}
              · {activeFontLabel} · {tabLabel} · {rulerLabel}
            </p>
          </div>
          <div className="connection-actions">
            <Button
              type="button"
              className="button secondary"
              onClick={resetPrefs}
            >
              Reset defaults <RotateCcw size={16} />
            </Button>
          </div>
          <div className="connection-setup ide-editor-setup">
            <EditorPreferencesControls
              prefs={prefs}
              setPrefs={setPrefs}
              scopeLang={scopeLang}
              onScopeLangChange={setScopeLang}
            />
            <div className="ide-editor-preview-col">
              <EditorPreviewSnippet
                preferences={prefs}
                activeLanguage={isLangScope ? scopeLang : undefined}
                className="ide-editor-preview"
              />
              <p className="ide-editor-attribution">
                Language guides: Python 88, Rust 100, others 120. Atelier and
                Base2Tone color schemes by Bram de Haan, MIT license.
              </p>
            </div>
          </div>
        </Panel>
        <Panel className="panel connection-card runtime-card">
          <span className="connection-icon" aria-hidden="true">
            <Code2 size={16} />
          </span>
          <div className="connection-main">
            <h2>Editor languages</h2>
            <p>
              Install browser toolchains for offline use, or warm up a language
              engine in memory before you start coding.
            </p>
          </div>
          <div className="connection-status">
            <ConnectionLine
              ok={summaryTone === "ok"}
              tone={summaryTone}
              label={summaryLabel}
              detail={summaryDetail}
            />
          </div>
          <div className="connection-actions">
            <Button className="button secondary" onClick={warmAllRuntimes}>
              Warm up all <RotateCcw size={16} />
            </Button>
          </div>
          <div className="connection-setup connection-runtimes">
            <ul
              className="connection-runtime-list"
              aria-label="Editor language runtimes"
            >
              <li className="connection-runtime-head" aria-hidden="true">
                <span />
                <span>Language</span>
                <span>Offline</span>
                <span>Memory</span>
                <span />
              </li>
              {runtimeRows.map((row) => (
                <li
                  key={row.id}
                  className="connection-runtime-row"
                  data-tone={row.warmth.tone}
                >
                  <span
                    className={
                      row.warmth.tone === "ok"
                        ? "connection-check"
                        : `connection-check ${row.warmth.tone}`
                    }
                    aria-hidden="true"
                  >
                    {row.warmth.tone === "ok" ? (
                      <Check size={14} />
                    ) : row.warmth.tone === "warn" ? (
                      <AlertTriangle size={14} />
                    ) : (
                      <Clock3 size={14} />
                    )}
                  </span>
                  <div className="connection-runtime-info">
                    <div className="connection-runtime-title">
                      <strong className="connection-runtime-name">
                        {row.name}
                      </strong>
                      {row.sizeLabel && (
                        <span className="connection-runtime-size">
                          {row.sizeLabel}
                        </span>
                      )}
                    </div>
                    {(row.installError || row.warmth.kind === "error") && (
                      <span
                        className="connection-runtime-detail connection-runtime-error"
                        title={row.installError ?? row.detail}
                      >
                        {row.installError ?? row.detail}
                      </span>
                    )}
                  </div>
                  <span
                    className="connection-runtime-pill"
                    data-label="Offline"
                    data-tone={row.installError ? "warn" : row.install.tone}
                    data-kind={row.install.kind}
                    title={row.installError ?? row.install.description}
                  >
                    {row.install.label}
                  </span>
                  <span
                    className="connection-runtime-pill"
                    data-label="Memory"
                    data-tone={row.warmth.tone}
                    data-kind={row.warmth.kind}
                    title={row.warmth.description}
                  >
                    {row.warmth.label}
                  </span>
                  <div className="connection-runtime-actions">
                    {cacheSupported &&
                      (row.install.kind === "installing" ? (
                        <Button
                          className="button secondary compact connection-runtime-btn"
                          disabled
                          aria-label={`Installing ${row.name} offline`}
                        >
                          Installing…
                        </Button>
                      ) : row.install.canInstall ? (
                        <Button
                          className="button secondary compact connection-runtime-btn"
                          aria-label={`Install ${row.name} offline`}
                          onClick={() => void handleInstallLanguage(row.id)}
                        >
                          Install
                        </Button>
                      ) : row.install.canRemove ? (
                        <Button
                          className="button quiet compact connection-runtime-btn"
                          aria-label={`Remove ${row.name} offline cache`}
                          onClick={() => void handleRemoveLanguage(row.id)}
                        >
                          Remove
                        </Button>
                      ) : null)}
                    {row.onWarm && row.warmth.canWarm && (
                      <Button
                        className="button secondary compact connection-runtime-btn connection-runtime-warm"
                        aria-label={`Warm up ${row.name}`}
                        onClick={row.onWarm}
                      >
                        Warm up
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <details className="connection-runtime-about">
              <summary>About these runtimes</summary>
              <ul>
                <li>
                  <strong>Installed vs. warmed up</strong>: <em>Install</em>{" "}
                  saves a language&rsquo;s WASM toolchain into browser offline
                  storage so it persists across reloads. <em>Warm up</em> boots
                  its editor worker in this tab&rsquo;s memory; engines load on
                  first use and sleep after inactivity without clearing cached
                  files.
                </li>
                <li>
                  <strong>Java</strong>: completion, hover signatures and
                  diagnostics from OpenJDK 25 javac in a browser TeaVM WasmGC
                  worker (offline-capable once installed).
                </li>
                <li>
                  <strong>C++23</strong>: completion, hover signatures and
                  diagnostics from browser clangd-wasm with YoWASP Clang
                  (offline once installed), or local clangd (or C2C_CLANGD_BIN)
                  as the fallback, using &minus;std=c++23.
                </li>
                <li>
                  <strong>Python, JS, TypeScript and Rust</strong>:
                  zero-companion WASM runtimes (Pyodide 3.14 + ty/ruff,
                  QuickJS-NG, @tsrs/wasm TS 7, clean-room MIT Rust LSP). JS
                  editor intelligence is built into Monaco; installing caches
                  execution and LSP bundles offline.
                </li>
                <li>
                  <strong>C# 14 (.NET 10)</strong>: zero-companion .NET 10
                  browser WASM runtime paired with Roslyn C# 14 compilation,
                  diagnostics, completions, hover, and definitions (MIT, offline-capable
                  once installed).
                </li>
              </ul>
              <p>
                <a
                  href="/runtimes/THIRD-PARTY-NOTICES.md"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Third-party runtime notices
                </a>
              </p>
            </details>
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Download size={16} />
          </span>
          <div className="connection-main">
            <h2>Offline app</h2>
            <p>
              Install Cue2Code Web IDE as a standalone app to code offline with
              your installed languages.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              {pwaStatus.installed
                ? "Installed and running as an app."
                : pwaStatus.installable
                  ? "Ready to install in this browser."
                  : "Open the Web IDE to install from your browser’s app menu."}
            </p>
          </div>
          <div className="connection-actions">
            {pwaStatus.installable && !pwaStatus.installed ? (
              <Button
                type="button"
                className="button secondary"
                onClick={() => void pwaStatus.promptInstall()}
              >
                Install app <Download size={16} />
              </Button>
            ) : (
              <MantineButton
                component="a"
                href="/ide"
                variant="default"
                size="sm"
                className="button secondary"
              >
                Open Web IDE <ArrowRight size={16} />
              </MantineButton>
            )}
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <FlaskConical size={16} />
          </span>
          <div className="connection-main">
            <h2>Demo exercise</h2>
            <p>
              Try an original exercise with the editor, timer, and review flow.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              Run and submit in your browser. Demo sessions are excluded from
              progress.
            </p>
          </div>
          <div className="connection-actions">
            <Button
              className="button secondary"
              disabled={busy}
              onClick={onOpenDemo}
            >
              Try demo exercise <ArrowRight size={16} />
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
