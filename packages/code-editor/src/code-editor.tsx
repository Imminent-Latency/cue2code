"use client";

import loader from "@monaco-editor/loader";
import { attachIntelliSensePlugin } from "@cue2code/intellisense/monaco";
import type * as Monaco from "monaco-editor";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { minimalTextChange } from "./diff-utils";
import { installSpelling } from "./editor-spelling";
import {
  detectFileLanguage,
  formatFileLanguageLabel,
  registerExtraMonacoLanguages,
} from "./file-languages";
import { ensureEditorFontLoaded } from "./fonts";
import { computeIndentRainbowDecorations } from "./indent-rainbow";
import {
  C2C_DARK_THEME,
  getComposedPreviewPalette,
  getIndentRainbowStyle,
  resolveComposedEditorTheme,
  resolveEditorTheme,
} from "./themes";
import {
  computeAdaptiveMinimapOptions,
  resolveEditorPreferencesForLanguage,
  resolveLineHeight,
  type CodeEditorHandle,
  type CoreCodeEditorProps,
  type EditorPreferences,
  type EditorSelectionContext,
  type EditorThemeSpec,
} from "./types";

export { resolveEditorTheme };

function measureTextMetrics(text: string): {
  lineCount: number;
  maxLineLength: number;
} {
  if (!text) return { lineCount: 1, maxLineLength: 0 };
  const lines = text.split(/\r?\n/);
  let maxLen = 0;
  const step = lines.length > 500 ? Math.ceil(lines.length / 500) : 1;
  for (let i = 0; i < lines.length; i += step) {
    if (lines[i]!.length > maxLen) maxLen = lines[i]!.length;
  }
  return { lineCount: lines.length, maxLineLength: maxLen };
}

function measureModelMetrics(model: Monaco.editor.ITextModel): {
  lineCount: number;
  maxLineLength: number;
} {
  const lineCount = Math.max(1, model.getLineCount());
  let maxLen = 0;
  const step = lineCount > 500 ? Math.ceil(lineCount / 500) : 1;
  for (let line = 1; line <= lineCount; line += step) {
    const len = model.getLineLength(line);
    if (len > maxLen) maxLen = len;
  }
  return { lineCount, maxLineLength: maxLen };
}

const registeredThemes = new Set<string>();
let monacoLoaderConfigured = false;
let nextEditorInstanceId = 1;

function deferDisposeModel(model: Monaco.editor.ITextModel) {
  setTimeout(() => {
    if (!model.isDisposed()) model.dispose();
  }, 0);
}

function ensureEditorTheme(
  monaco: typeof Monaco,
  themeName: string,
  syntaxTheme: string = "match",
  customThemes: EditorThemeSpec[] = [],
): string {
  const toDefine = [C2C_DARK_THEME, ...customThemes];
  for (const spec of toDefine) {
    if (!registeredThemes.has(spec.id)) {
      monaco.editor.defineTheme(spec.id, {
        base: spec.base,
        inherit: spec.inherit,
        rules: spec.rules,
        colors: spec.colors,
      });
      registeredThemes.add(spec.id);
    }
  }
  const composed = resolveComposedEditorTheme(themeName, syntaxTheme, customThemes);
  if (composed.spec && !registeredThemes.has(composed.spec.id)) {
    monaco.editor.defineTheme(composed.spec.id, {
      base: composed.spec.base,
      inherit: composed.spec.inherit,
      rules: composed.spec.rules,
      colors: composed.spec.colors,
    });
    registeredThemes.add(composed.spec.id);
  }
  monaco.editor.setTheme(composed.monacoThemeId);
  return composed.monacoThemeId;
}

const PLACEHOLDER_LINE_SPECS: ReadonlyArray<{ indent: number; widthPct: number }> = [
  { indent: 0, widthPct: 34 },
  { indent: 0, widthPct: 48 },
  { indent: 0, widthPct: 0 },
  { indent: 0, widthPct: 58 },
  { indent: 1, widthPct: 42 },
  { indent: 2, widthPct: 62 },
  { indent: 2, widthPct: 36 },
  { indent: 2, widthPct: 54 },
  { indent: 3, widthPct: 46 },
  { indent: 2, widthPct: 24 },
  { indent: 1, widthPct: 28 },
  { indent: 0, widthPct: 20 },
];

/** Shape-matched loading skeleton rendered while Monaco initializes or code chunks load. */
export function EditorLoadingPlaceholder({
  label = "Loading editor",
}: {
  label?: string;
} = {}) {
  return (
    <div
      className="editor-loading-placeholder"
      role="status"
      aria-label={label}
      aria-busy="true"
    >
      <div className="editor-loading-gutter" aria-hidden="true">
        {PLACEHOLDER_LINE_SPECS.map((_, idx) => (
          <span key={idx} className="editor-loading-gutter-num">
            {idx + 1}
          </span>
        ))}
      </div>
      <div className="editor-loading-lines" aria-hidden="true">
        {PLACEHOLDER_LINE_SPECS.map((spec, idx) => (
          <div key={idx} className="editor-loading-row">
            {spec.widthPct > 0 && (
              <span
                className="editor-loading-line"
                style={{
                  marginLeft: `${spec.indent * 18}px`,
                  width: `${spec.widthPct}%`,
                }}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Serialize `hostContext` by value so inline object literals with identical contents do not re-trigger diagnostics. */
export function serializeHostContextKey(hostContext: unknown): string {
  if (hostContext === undefined) return "";
  try {
    return JSON.stringify(hostContext) ?? "";
  } catch {
    return String(hostContext);
  }
}

export function CoreCodeEditor({
  registry,
  value,
  language,
  filePath,
  workspaceFiles,
  workspaceRevision,
  monacoLanguage: customMonacoLanguage,
  disableLsp = false,
  readOnly = false,
  preferences,
  customThemes = [],
  actions = [],
  monacoVsPath = "/monaco/vs",
  spellWorkerUrl = "/spell/worker.js",
  onEdit,
  diffFrom,
  label,
  revealLine,
  onDiagnostics,
  diagnosticsRetry,
  onSelectionContext,
  onRunTarget,
  runBusy = false,
  selectionResetKey,
  hostContext,
  editorRef,
  dataAttributes,
}: CoreCodeEditorProps) {
  const monacoLoader = (loader as any)?.default ?? loader;
  if (!monacoLoaderConfigured && typeof monacoLoader?.config === "function") {
    monacoLoader.config({ paths: { vs: monacoVsPath } });
    monacoLoaderConfigured = true;
  }

  const plugin = registry.get(language);
  const detectedFromPath = filePath
    ? detectFileLanguage(filePath, value)
    : undefined;
  const resolvedMonacoLanguage =
    customMonacoLanguage ??
    (detectedFromPath &&
    (detectedFromPath.monacoLanguage !== "plaintext" ||
      /\.(txt|log|csv|tsv|in|out|dat)$/i.test(filePath ?? "") ||
      /(?:^|\/)(?:license|copying|authors|changelog)$/i.test(filePath ?? ""))
      ? detectedFromPath.monacoLanguage
      : (plugin?.monacoLanguage ?? language));
  const samePluginLanguage = Boolean(
    plugin && resolvedMonacoLanguage === plugin.monacoLanguage,
  );
  const defaultFilename = plugin?.defaultFilename ?? `file.${language}`;
  const resolvedLabel = label ?? filePath ?? defaultFilename;
  const effectiveLanguage = resolvedMonacoLanguage || language;
  const { effectiveRulerColumn, effectiveCompleteFunctionCalls, ...resolvedPrefs } =
    resolveEditorPreferencesForLanguage(preferences, effectiveLanguage, {
      defaultTabSize: samePluginLanguage ? plugin?.defaultTabSize : undefined,
      defaultRulerColumn: samePluginLanguage
        ? plugin?.defaultRulerColumn
        : undefined,
      defaultCompleteFunctionCalls: samePluginLanguage
        ? plugin?.defaultCompleteFunctionCalls
        : undefined,
    });
  const effectiveLineHeight = resolveLineHeight(
    resolvedPrefs.fontSize,
    resolvedPrefs.lineHeight,
  );

  const contextRef = useRef({ onSelectionContext, actions });
  contextRef.current = { onSelectionContext, actions };
  const runRef = useRef({ onRunTarget, runBusy });
  runRef.current = { onRunTarget, runBusy };
  const hostRef = useRef(hostContext);
  hostRef.current = hostContext;
  const workspaceRef = useRef({
    filePath,
    workspaceFiles,
    disableLsp,
    completeFunctionCalls: effectiveCompleteFunctionCalls,
  });
  workspaceRef.current = {
    filePath,
    workspaceFiles,
    disableLsp,
    completeFunctionCalls: effectiveCompleteFunctionCalls,
  };
  const prefsRef = useRef(resolvedPrefs);
  prefsRef.current = resolvedPrefs;
  const lineHeightRef = useRef(effectiveLineHeight);
  lineHeightRef.current = effectiveLineHeight;

  const refreshSelectionContext = useRef<(() => void) | undefined>(undefined);
  const refreshRunGlyphs = useRef<(() => void) | undefined>(undefined);
  const triggerDiagnostics = useRef<(() => void) | undefined>(undefined);
  const syncWorkspaceModels = useRef<(() => void) | undefined>(undefined);
  const syncAdaptiveMinimapRef = useRef<((force?: boolean) => void) | undefined>(
    undefined,
  );
  const syncIndentRainbowRef = useRef<(() => void) | undefined>(undefined);
  const lastMinimapRef = useRef<{
    enabled: boolean;
    maxColumn?: number;
    overviewRulerLanes: number;
  } | null>(null);
  const indentRainbowStyle = useMemo(
    () =>
      getIndentRainbowStyle(
        getComposedPreviewPalette(
          resolvedPrefs.theme,
          resolvedPrefs.syntaxTheme,
          customThemes,
        ),
      ),
    [resolvedPrefs.theme, resolvedPrefs.syntaxTheme, customThemes],
  );
  const editorInstanceId = useRef(nextEditorInstanceId++);
  const diagnosticCallback = useRef(onDiagnostics);
  diagnosticCallback.current = onDiagnostics;
  const retryDiagnostics = useRef<(() => void) | undefined>(undefined);
  const editCallback = useRef(onEdit);
  editCallback.current = onEdit;
  const container = useRef<HTMLDivElement>(null);
  const monacoRef = useRef<typeof Monaco | undefined>(undefined);
  const standaloneEditorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(
    null,
  );
  const [spellingMountTick, setSpellingMountTick] = useState(0);
  const [editorReady, setEditorReady] = useState(false);
  const current = useRef<
    | Monaco.editor.IStandaloneCodeEditor
    | Monaco.editor.IStandaloneDiffEditor
    | undefined
  >(undefined);
  const decorationIdsRef = useRef(new Map<string, string[]>());
  const applying = useRef(false);

  const latest = useRef({
    value,
    readOnly,
    diffFrom,
    revealLine,
    language,
    defaultFilename,
    filePath,
    monacoLanguage: resolvedMonacoLanguage,
  });
  latest.current = {
    value,
    readOnly,
    diffFrom,
    revealLine,
    language,
    defaultFilename,
    filePath,
    monacoLanguage: resolvedMonacoLanguage,
  };

  const buildSelectionContext = (
    editor: Monaco.editor.IStandaloneCodeEditor,
  ): EditorSelectionContext | undefined => {
    const model = editor.getModel();
    const cursor = editor.getPosition();
    const selection = editor.getSelection();
    if (!model || model.isDisposed() || !cursor) return undefined;
    return {
      file: latest.current.filePath ?? latest.current.defaultFilename,
      cursor: {
        line: cursor.lineNumber,
        column: cursor.column,
        lineText: model.getLineContent(cursor.lineNumber),
      },
      selection:
        selection && !selection.isEmpty()
          ? {
              startLine: selection.startLineNumber,
              startColumn: selection.startColumn,
              endLine: selection.endLineNumber,
              endColumn: selection.endColumn,
              text: model.getValueInRange(selection),
            }
          : undefined,
    };
  };

  const mountSelectionAndActions = (
    editor: Monaco.editor.IStandaloneCodeEditor,
    monaco: typeof Monaco,
    disposables: { dispose: () => void }[],
  ) => {
    const update = () => {
      const ctx = buildSelectionContext(editor);
      const model = editor.getModel();
      if (ctx && model) {
        contextRef.current.onSelectionContext?.(ctx, model.getValue());
      }
    };
    refreshSelectionContext.current = update;
    disposables.push(
      editor.onDidChangeCursorSelection(update),
      editor.onDidChangeModelContent(update),
      editor.onDidLayoutChange(() => syncAdaptiveMinimapRef.current?.()),
    );
    for (const action of contextRef.current.actions) {
      disposables.push(
        editor.addAction({
          id: action.id,
          label: action.label,
          keybindings:
            typeof action.keybindings === "function"
              ? action.keybindings(monaco)
              : action.keybindings,
          contextMenuGroupId: action.contextMenuGroupId,
          contextMenuOrder: action.contextMenuOrder,
          precondition: action.precondition,
          run: () => {
            const latestAction =
              contextRef.current.actions.find((a) => a.id === action.id) ??
              action;
            if (latestAction.disabled) return;
            const ctx = buildSelectionContext(editor);
            if (ctx) latestAction.run(ctx);
          },
        }),
      );
    }
    disposables.push({
      dispose: () => {
        refreshSelectionContext.current = undefined;
      },
    });
    update();
  };

  const mountRunGlyphs = (
    editor: Monaco.editor.IStandaloneCodeEditor,
    monaco: typeof Monaco,
    disposables: { dispose: () => void }[],
  ) => {
    let activeWidgets: Array<{
      widget: Monaco.editor.IGlyphMarginWidget;
      button: HTMLButtonElement;
      wrapper: HTMLDivElement;
    }> = [];
    let lastSignature = "";

    const buildPlaySvg = () => {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("width", "12");
      svg.setAttribute("height", "12");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("fill", "none");
      const polygon = document.createElementNS(ns, "polygon");
      polygon.setAttribute("points", "6 3 20 12 6 21 6 3");
      polygon.setAttribute("fill", "currentColor");
      polygon.setAttribute("stroke", "currentColor");
      polygon.setAttribute("stroke-width", "1.75");
      polygon.setAttribute("stroke-linejoin", "round");
      svg.appendChild(polygon);
      return svg;
    };

    const clearWidgets = () => {
      for (const item of activeWidgets) {
        editor.removeGlyphMarginWidget(item.widget);
        item.wrapper.remove();
      }
      activeWidgets = [];
    };

    const syncRunGlyphs = () => {
      const model = editor.getModel();
      if (!model || model.isDisposed()) return;

      const hasRunner = Boolean(runRef.current.onRunTarget);
      const activePlugin = registry.get(latest.current.language);
      const targets =
        hasRunner && activePlugin?.runnableDetector
          ? activePlugin.runnableDetector(
              model.getValue(),
              latest.current.filePath,
            )
          : [];
      editor.updateOptions({ glyphMargin: hasRunner && targets.length > 0 });
      const busy = Boolean(runRef.current.runBusy);
      const signature = targets
        .map((t) => `${t.line}:${t.kind}:${t.label}`)
        .join("|");

      if (signature === lastSignature) {
        for (const item of activeWidgets) item.button.disabled = busy;
        return;
      }

      clearWidgets();
      lastSignature = signature;

      for (const target of targets) {
        const wrapper = document.createElement("div");
        wrapper.className = "editor-run-glyph";
        const inner = document.createElement("span");
        inner.className = "editor-run-glyph-inner";
        const button = document.createElement("button");
        button.type = "button";
        button.disabled = busy;
        button.setAttribute("aria-label", target.label);
        button.title = target.label;
        button.dataset.runKind = target.kind;
        button.dataset.runLine = String(target.line);
        button.appendChild(buildPlaySvg());
        button.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        button.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (runRef.current.runBusy) return;
          const activePath =
            latest.current.filePath ?? latest.current.defaultFilename;
          runRef.current.onRunTarget?.({
            filePath: activePath,
            line: target.line,
            kind: target.kind,
            label: target.label,
          });
        });
        inner.appendChild(button);
        wrapper.appendChild(inner);

        const widgetId = `wb.run.${editor.getId()}.${target.kind}.${target.line}`;
        const widget: Monaco.editor.IGlyphMarginWidget = {
          getId: () => widgetId,
          getDomNode: () => wrapper,
          getPosition: () => ({
            lane: monaco.editor.GlyphMarginLane.Left,
            zIndex: 20,
            range: new monaco.Range(target.line, 1, target.line, 1),
          }),
        };
        editor.addGlyphMarginWidget(widget);
        activeWidgets.push({ widget, button, wrapper });
      }
    };

    refreshRunGlyphs.current = syncRunGlyphs;
    disposables.push(editor.onDidChangeModelContent(syncRunGlyphs), {
      dispose: () => {
        refreshRunGlyphs.current = undefined;
        clearWidgets();
      },
    });
    syncRunGlyphs();
  };

  const mountLanguageServices = (
    editor: Monaco.editor.IStandaloneCodeEditor,
    monaco: typeof Monaco,
    disposables: { dispose: () => void }[],
  ) => {
    disposables.push(
      monaco.editor.addKeybindingRule({
        keybinding: monaco.KeyMod.CtrlCmd | monaco.KeyCode.Period,
        command: "-editor.action.quickFix",
      }),
    );

    const activePlugin = registry.get(language);
    if (workspaceRef.current.disableLsp) {
      diagnosticCallback.current?.(
        0,
        formatFileLanguageLabel(resolvedMonacoLanguage),
      );
    } else if (activePlugin) {
      const attached = attachIntelliSensePlugin({
        monaco,
        editor,
        plugin: activePlugin,
        registry,
        getState: () => ({
          disableLsp: workspaceRef.current.disableLsp,
          completeFunctionCalls: workspaceRef.current.completeFunctionCalls,
          filePath: workspaceRef.current.filePath,
          workspaceFiles: workspaceRef.current.workspaceFiles,
          hostContext: hostRef.current,
        }),
        onDiagnostics: onDiagnostics
          ? (count, status, detail) => {
              diagnosticCallback.current?.(count, status, detail);
            }
          : undefined,
      });
      triggerDiagnostics.current = attached.scheduleDiagnostics;
      retryDiagnostics.current = attached.retryDiagnostics;
      disposables.push({
        dispose: () => {
          triggerDiagnostics.current = undefined;
          retryDiagnostics.current = undefined;
          attached.dispose();
        },
      });
      attached.scheduleDiagnostics();
    } else {
      diagnosticCallback.current?.(
        0,
        formatFileLanguageLabel(resolvedMonacoLanguage),
      );
    }

    const onDiagnostic = editor.createContextKey<boolean>(
      "duo.onDiagnostic",
      false,
    );
    const updateDiagnosticContext = () => {
      const model = editor.getModel();
      const selection = editor.getSelection();
      onDiagnostic.set(
        Boolean(
          model &&
            selection &&
            monaco.editor
              .getModelMarkers({ resource: model.uri })
              .some((marker) =>
                monaco.Range.areIntersectingOrTouching(marker, selection),
              ),
        ),
      );
    };
    disposables.push(
      editor.onDidChangeCursorSelection(updateDiagnosticContext),
      monaco.editor.onDidChangeMarkers((resources) => {
        const uri = editor.getModel()?.uri.toString();
        if (uri && resources.some((resource) => resource.toString() === uri)) {
          updateDiagnosticContext();
        }
      }),
      editor.addAction({
        id: "duo.quick-fix",
        label: "Quick fix…",
        precondition: "!editorReadonly && duo.onDiagnostic",
        contextMenuGroupId: "1_modification",
        contextMenuOrder: 0,
        run: () =>
          editor.trigger("duo.quick-fix", "editor.action.codeAction", {
            kind: "quickfix",
            apply: "never",
          }),
      }),
      { dispose: () => onDiagnostic.reset() },
    );
    updateDiagnosticContext();

    standaloneEditorRef.current = editor;
    setSpellingMountTick((n) => n + 1);
    disposables.push({
      dispose: () => {
        if (standaloneEditorRef.current === editor) {
          standaloneEditorRef.current = null;
        }
      },
    });

    let pasted = false;
    const dom = editor.getDomNode();
    const paste = () => {
      pasted = true;
      setTimeout(() => {
        pasted = false;
      }, 0);
    };
    dom?.addEventListener("paste", paste, true);
    disposables.push({
      dispose: () => dom?.removeEventListener("paste", paste, true),
    });

    disposables.push(
      editor.onDidChangeModelContent((e) => {
        syncAdaptiveMinimapRef.current?.();
        if (
          !applying.current &&
          !editor.getOption(monaco.editor.EditorOption.readOnly)
        ) {
          editCallback.current?.(
            editor.getValue(),
            e.changes.map((c) => ({
              offset: c.rangeOffset,
              length: c.rangeLength,
              text: c.text,
            })),
            e.isUndoing
              ? "undo"
              : e.isRedoing
                ? "redo"
                : pasted
                  ? "paste"
                  : "editor",
          );
        }
      }),
    );
  };

  const initialMetrics = measureTextMetrics(latest.current.value);
  const initialScrollable = initialMetrics.lineCount > 28;
  const initialMinimap = computeAdaptiveMinimapOptions({
    enabled: resolvedPrefs.minimap,
    lineCount: initialMetrics.lineCount,
    maxLineLength: initialMetrics.maxLineLength,
    viewportLines: 28,
  });

  const options: Monaco.editor.IStandaloneEditorConstructionOptions = {
    readOnly,
    occurrencesHighlight: readOnly ? "off" : "singleFile",
    glyphMargin: false,
    lineNumbersMinChars: 3,
    lineDecorationsWidth: resolvedPrefs.folding ? 16 : 6,
    folding: resolvedPrefs.folding,
    stickyScroll: { enabled: resolvedPrefs.stickyScroll },
    inlayHints: { enabled: resolvedPrefs.inlayHints ? "on" : "off" },
    wordWrap: resolvedPrefs.wordWrap,
    wordWrapColumn: effectiveRulerColumn,
    editContext: false,
    minimap: initialMinimap,
    hideCursorInOverviewRuler: true,
    overviewRulerBorder: false,
    overviewRulerLanes: initialScrollable ? 2 : 0,
    fontSize: resolvedPrefs.fontSize,
    fontFamily: resolvedPrefs.fontFamily,
    fontLigatures: resolvedPrefs.fontLigatures,
    lineHeight: effectiveLineHeight,
    padding: { top: 22, bottom: 20 },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    tabSize: resolvedPrefs.tabSize,
    insertSpaces: true,
    rulers: resolvedPrefs.showRuler ? [effectiveRulerColumn] : [],
    tabCompletion: "on",
    acceptSuggestionOnEnter: "on",
    quickSuggestions: { other: true, comments: false, strings: false },
    wordBasedSuggestions: "off",
    renderValidationDecorations: "on",
    snippetSuggestions: "top",
    suggest: { showWords: false },
    fixedOverflowWidgets: true,
    hover: { enabled: "on", sticky: true, delay: 300 },
    useShadowDOM: false,
    ariaLabel: resolvedLabel,
    renderLineHighlight: "line",
    bracketPairColorization: {
      enabled: resolvedPrefs.bracketPairColorization,
    },
    guides: {
      bracketPairs: resolvedPrefs.bracketPairGuides ? "active" : false,
      highlightActiveBracketPair: resolvedPrefs.bracketPairGuides,
      indentation: !resolvedPrefs.indentRainbow,
    },
  };

  const registerHandle = (
    target: Monaco.editor.IStandaloneCodeEditor,
    monaco: typeof Monaco,
  ): CodeEditorHandle => ({
    getValue: () => target.getModel()?.getValue() ?? "",
    getSelectionContext: () => buildSelectionContext(target),
    revealRange: (r) => {
      const mRange = new monaco.Range(
        r.startLine,
        r.startColumn,
        r.endLine ?? r.startLine,
        r.endColumn ?? r.startColumn,
      );
      target.revealRangeInCenterIfOutsideViewport(mRange);
      target.setSelection(mRange);
      target.focus();
    },
    applyEdits: (edits) => {
      const model = target.getModel();
      if (!model || model.isDisposed()) return;
      target.pushUndoStop();
      model.pushEditOperations(
        [],
        edits.map((e) => ({
          range: new monaco.Range(
            e.startLine,
            e.startColumn,
            e.endLine,
            e.endColumn,
          ),
          text: e.text,
        })),
        () => null,
      );
      target.pushUndoStop();
    },
    setDecorations: (owner, decorations) => {
      const prev = decorationIdsRef.current.get(owner) ?? [];
      const next = target.deltaDecorations(
        prev,
        decorations.map((d) => ({
          range: new monaco.Range(
            d.range.startLine,
            d.range.startColumn,
            d.range.endLine,
            d.range.endColumn,
          ),
          options: {
            isWholeLine: d.isWholeLine,
            className: d.className,
            inlineClassName: d.inlineClassName,
            hoverMessage: d.hoverMessage ? { value: d.hoverMessage } : undefined,
          },
        })),
      );
      decorationIdsRef.current.set(owner, next);
    },
    formatDocument: async () => {
      await target.getAction("editor.action.formatDocument")?.run();
    },
    focus: () => target.focus(),
  });

  useEffect(() => {
    let cancelled = false;
    setEditorReady(false);
    const disposables: { dispose: () => void }[] = [];
    void monacoLoader.init().then((monaco: typeof Monaco) => {
      if (cancelled || !container.current) return;
      monacoRef.current = monaco;
      registerExtraMonacoLanguages(monaco);
      const theme = ensureEditorTheme(
        monaco,
        prefsRef.current.theme,
        prefsRef.current.syntaxTheme,
        customThemes,
      );
      void ensureEditorFontLoaded(prefsRef.current.fontFamily).then((loaded) => {
        if (loaded && !cancelled) {
          monaco.editor.remeasureFonts();
        }
      });
      const activePlugin = registry.get(language);
      const useUriModels =
        !workspaceRef.current.disableLsp &&
        Boolean(activePlugin?.usesBuiltInMonacoCompletions);

      const mountIndentRainbow = (
        targetEditor: Monaco.editor.IStandaloneCodeEditor,
      ) => {
        const collection = targetEditor.createDecorationsCollection();
        let timer: ReturnType<typeof setTimeout> | undefined;

        const applyIndentRainbow = () => {
          if (cancelled) return;
          if (!prefsRef.current.indentRainbow) {
            collection.clear();
            return;
          }
          const model = targetEditor.getModel();
          if (!model || model.isDisposed()) {
            collection.clear();
            return;
          }
          const items = computeIndentRainbowDecorations(
            model.getLinesContent(),
            prefsRef.current.tabSize,
          );
          collection.set(
            items.map((d) => ({
              range: new monaco.Range(
                d.lineNumber,
                d.startColumn,
                d.lineNumber,
                d.endColumn,
              ),
              options: {
                className: d.misaligned
                  ? "c2c-indent-rainbow-err"
                  : `c2c-indent-rainbow-${d.level}`,
                stickiness:
                  monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
              },
            })),
          );
        };

        const scheduleIndentRainbow = () => {
          if (timer) clearTimeout(timer);
          if (!prefsRef.current.indentRainbow) {
            collection.clear();
            return;
          }
          timer = setTimeout(applyIndentRainbow, 60);
        };

        syncIndentRainbowRef.current = applyIndentRainbow;
        applyIndentRainbow();

        disposables.push(
          targetEditor.onDidChangeModelContent(scheduleIndentRainbow),
          targetEditor.onDidChangeModel(applyIndentRainbow),
          {
            dispose: () => {
              if (timer) clearTimeout(timer);
              syncIndentRainbowRef.current = undefined;
              collection.clear();
            },
          },
        );
      };

      const syncAdaptiveMinimap = (force = false) => {
        const ed = current.current;
        if (!ed) return;
        const targetEditor =
          "getModifiedEditor" in ed ? ed.getModifiedEditor() : ed;
        const model = targetEditor.getModel();
        const p = prefsRef.current;
        const lh = Math.max(12, lineHeightRef.current || 24);
        const layoutHeight = targetEditor.getLayoutInfo().height;
        const usableHeight = Math.max(lh, layoutHeight - 42);
        const viewportLines =
          layoutHeight > 0 ? Math.max(1, Math.floor(usableHeight / lh)) : 28;
        const metrics =
          model && !model.isDisposed()
            ? measureModelMetrics(model)
            : measureTextMetrics(latest.current.value);
        const next = computeAdaptiveMinimapOptions({
          enabled: p.minimap,
          lineCount: metrics.lineCount,
          maxLineLength: metrics.maxLineLength,
          viewportLines,
        });
        const overviewRulerLanes = metrics.lineCount > viewportLines ? 2 : 0;
        const prev = lastMinimapRef.current;
        if (
          !force &&
          prev &&
          prev.enabled === next.enabled &&
          prev.maxColumn === next.maxColumn &&
          prev.overviewRulerLanes === overviewRulerLanes
        ) {
          return;
        }
        lastMinimapRef.current = {
          enabled: next.enabled,
          maxColumn: next.maxColumn,
          overviewRulerLanes,
        };
        if ("getOriginalEditor" in ed) {
          ed.getOriginalEditor().updateOptions({
            minimap: next,
            overviewRulerLanes,
          });
          ed.getModifiedEditor().updateOptions({
            minimap: next,
            overviewRulerLanes,
          });
        } else {
          ed.updateOptions({
            minimap: next,
            overviewRulerLanes,
          });
        }
      };
      syncAdaptiveMinimapRef.current = syncAdaptiveMinimap;
      lastMinimapRef.current = {
        enabled: initialMinimap.enabled,
        maxColumn: initialMinimap.maxColumn,
        overviewRulerLanes: initialScrollable ? 2 : 0,
      };

      if (latest.current.diffFrom !== undefined) {
        const original = monaco.editor.createModel(
          latest.current.diffFrom,
          latest.current.monacoLanguage,
        );
        const modified = monaco.editor.createModel(
          latest.current.value,
          latest.current.monacoLanguage,
        );
        const editor = monaco.editor.createDiffEditor(container.current, {
          ...options,
          theme,
          readOnly: true,
          renderSideBySide: false,
          originalEditable: false,
        });
        editor.setModel({ original, modified });
        current.current = editor;
        if (editorRef) {
          editorRef.current = registerHandle(editor.getModifiedEditor(), monaco);
        }
        mountSelectionAndActions(editor.getModifiedEditor(), monaco, disposables);
        disposables.push(
          {
            dispose: () => {
              try {
                editor.getOriginalEditor().setModel(null);
                editor.getModifiedEditor().setModel(null);
              } catch {}
            },
          },
          editor,
          { dispose: () => deferDisposeModel(original) },
          { dispose: () => deferDisposeModel(modified) },
        );
      } else if (useUriModels) {
        activePlugin?.configureMonaco?.(monaco, registry.getHooks(language).extraLibs ?? []);
        const uriModels = new Map<string, Monaco.editor.ITextModel>();
        const uriForPath = (rawPath?: string) => {
          const clean = (rawPath ?? latest.current.defaultFilename)
            .replace(/\\/g, "/")
            .replace(/^\/+/, "");
          return monaco.Uri.file(
            `/cue2code-${editorInstanceId.current}/${clean || latest.current.defaultFilename}`,
          );
        };
        const getOrCreateModel = (
          uri: Monaco.Uri,
          content: string,
          modelLang: string,
        ) => {
          const key = uri.toString();
          let m = uriModels.get(key) ?? monaco.editor.getModel(uri) ?? undefined;
          if (!m) {
            m = monaco.editor.createModel(content, modelLang, uri);
          } else if (m.getValue() !== content) {
            m.setValue(content);
          }
          m.updateOptions({
            tabSize: prefsRef.current.tabSize,
            indentSize: prefsRef.current.tabSize,
            bracketColorizationOptions: {
              enabled: prefsRef.current.bracketPairColorization,
              independentColorPoolPerBracketType: false,
            },
          });
          uriModels.set(key, m);
          return m;
        };
        const initialUri = uriForPath(latest.current.filePath);
        const initialModel = getOrCreateModel(
          initialUri,
          latest.current.value,
          latest.current.monacoLanguage,
        );
        const editor = monaco.editor.create(container.current, {
          ...options,
          readOnly: latest.current.readOnly,
          model: initialModel,
          theme,
        });
        const syncModels = () => {
          if (cancelled || editor.getModel() === null) return;
          const ws = workspaceRef.current;
          const activeUri = uriForPath(ws.filePath);
          const activeKey = activeUri.toString();
          const keepKeys = new Set<string>([activeKey]);
          if (ws.workspaceFiles) {
            for (const [relPath, fileContent] of Object.entries(ws.workspaceFiles)) {
              const extMatch = registry.getByExtension(relPath);
              if (!extMatch?.usesBuiltInMonacoCompletions) continue;
              const uri = uriForPath(relPath);
              const key = uri.toString();
              keepKeys.add(key);
              if (key !== activeKey) {
                getOrCreateModel(uri, fileContent, extMatch.monacoLanguage);
              }
            }
          }
          const currentActive = editor.getModel();
          if (!currentActive || currentActive.uri.toString() !== activeKey) {
            const nextModel = getOrCreateModel(
              activeUri,
              latest.current.value,
              latest.current.monacoLanguage,
            );
            applying.current = true;
            try {
              editor.setModel(nextModel);
            } finally {
              applying.current = false;
            }
            triggerDiagnostics.current?.();
            refreshRunGlyphs.current?.();
            refreshSelectionContext.current?.();
            syncAdaptiveMinimapRef.current?.();
          }
          for (const [key, m] of uriModels.entries()) {
            if (!keepKeys.has(key)) {
              uriModels.delete(key);
              if (!m.isDisposed() && editor.getModel() !== m) {
                deferDisposeModel(m);
              }
            }
          }
        };
        syncWorkspaceModels.current = syncModels;
        syncModels();
        current.current = editor;
        if (editorRef) editorRef.current = registerHandle(editor, monaco);
        mountLanguageServices(editor, monaco, disposables);
        mountSelectionAndActions(editor, monaco, disposables);
        mountRunGlyphs(editor, monaco, disposables);
        mountIndentRainbow(editor);
        disposables.push(
          {
            dispose: () => {
              try {
                editor.setModel(null);
              } catch {}
            },
          },
          editor,
          {
            dispose: () => {
              syncWorkspaceModels.current = undefined;
              for (const m of uriModels.values()) {
                deferDisposeModel(m);
              }
              uriModels.clear();
            },
          },
        );
      } else {
        const model = monaco.editor.createModel(
          latest.current.value,
          latest.current.monacoLanguage,
        );
        model.updateOptions({
          tabSize: prefsRef.current.tabSize,
          indentSize: prefsRef.current.tabSize,
          bracketColorizationOptions: {
            enabled: prefsRef.current.bracketPairColorization,
            independentColorPoolPerBracketType: false,
          },
        });
        const editor = monaco.editor.create(container.current, {
          ...options,
          readOnly: latest.current.readOnly,
          model,
          theme,
        });
        current.current = editor;
        if (editorRef) editorRef.current = registerHandle(editor, monaco);
        mountLanguageServices(editor, monaco, disposables);
        mountSelectionAndActions(editor, monaco, disposables);
        mountRunGlyphs(editor, monaco, disposables);
        mountIndentRainbow(editor);
        disposables.push(
          {
            dispose: () => {
              try {
                editor.setModel(null);
              } catch {}
            },
          },
          editor,
          { dispose: () => deferDisposeModel(model) },
        );
      }

      const editor = current.current;
      if (editor) {
        syncAdaptiveMinimapRef.current?.(true);
      }
      if (editor && latest.current.revealLine) {
        const target =
          "getModifiedEditor" in editor ? editor.getModifiedEditor() : editor;
        target.revealLineInCenterIfOutsideViewport(latest.current.revealLine);
      }
      if (!cancelled) {
        setEditorReady(true);
      }
    });
    return () => {
      cancelled = true;
      monacoRef.current = undefined;
      current.current = undefined;
      syncAdaptiveMinimapRef.current = undefined;
      lastMinimapRef.current = null;
      if (editorRef) editorRef.current = null;
      decorationIdsRef.current.clear();
      for (const disposable of disposables) disposable.dispose();
    };
  }, [
    diffFrom !== undefined,
    language,
    resolvedMonacoLanguage,
    disableLsp,
    Boolean(onDiagnostics),
  ]);

  useEffect(() => {
    const editor = standaloneEditorRef.current;
    const monaco = monacoRef.current;
    if (
      !editor ||
      !monaco ||
      !resolvedPrefs.spellcheck ||
      disableLsp ||
      !samePluginLanguage
    ) {
      return;
    }
    const activePlugin = registry.get(language);
    const disposable = installSpelling(editor, monaco, {
      languageId: language,
      monacoLanguage: resolvedMonacoLanguage,
      workerUrl: spellWorkerUrl,
      commentWordScanner: activePlugin?.commentWordScanner,
    });
    return () => {
      disposable.dispose();
    };
  }, [
    spellingMountTick,
    resolvedPrefs.spellcheck,
    disableLsp,
    samePluginLanguage,
    language,
    resolvedMonacoLanguage,
    spellWorkerUrl,
    registry,
  ]);

  useEffect(() => {
    syncWorkspaceModels.current?.();
  }, [filePath, workspaceFiles, workspaceRevision, language, diffFrom !== undefined]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (monaco) {
      ensureEditorTheme(
        monaco,
        resolvedPrefs.theme,
        resolvedPrefs.syntaxTheme,
        customThemes,
      );
      void ensureEditorFontLoaded(resolvedPrefs.fontFamily).then((loaded) => {
        if (loaded && monacoRef.current === monaco) {
          monaco.editor.remeasureFonts();
        }
      });
    }
    const editor = current.current;
    if (!editor) return;
    const editorOptions: Monaco.editor.IEditorOptions &
      Monaco.editor.IGlobalEditorOptions = {
      occurrencesHighlight: readOnly ? "off" : "singleFile",
      fontSize: resolvedPrefs.fontSize,
      fontFamily: resolvedPrefs.fontFamily,
      fontLigatures: resolvedPrefs.fontLigatures,
      lineHeight: effectiveLineHeight,
      tabSize: resolvedPrefs.tabSize,
      wordWrap: resolvedPrefs.wordWrap,
      wordWrapColumn: effectiveRulerColumn,
      lineDecorationsWidth: resolvedPrefs.folding ? 16 : 6,
      folding: resolvedPrefs.folding,
      stickyScroll: { enabled: resolvedPrefs.stickyScroll },
      inlayHints: { enabled: resolvedPrefs.inlayHints ? "on" : "off" },
      rulers: resolvedPrefs.showRuler ? [effectiveRulerColumn] : [],
      bracketPairColorization: {
        enabled: resolvedPrefs.bracketPairColorization,
      },
      guides: {
        bracketPairs: resolvedPrefs.bracketPairGuides ? "active" : false,
        highlightActiveBracketPair: resolvedPrefs.bracketPairGuides,
        indentation: !resolvedPrefs.indentRainbow,
      },
    };
    if ("getOriginalEditor" in editor) {
      editor.getOriginalEditor().updateOptions(editorOptions);
      editor.getModifiedEditor().updateOptions(editorOptions);
      const modelOpts = {
        tabSize: resolvedPrefs.tabSize,
        indentSize: resolvedPrefs.tabSize,
        bracketColorizationOptions: {
          enabled: resolvedPrefs.bracketPairColorization,
          independentColorPoolPerBracketType: false,
        },
      };
      editor.getOriginalEditor().getModel()?.updateOptions(modelOpts);
      editor.getModifiedEditor().getModel()?.updateOptions(modelOpts);
    } else {
      editor.updateOptions(editorOptions);
      editor.getModel()?.updateOptions({
        tabSize: resolvedPrefs.tabSize,
        indentSize: resolvedPrefs.tabSize,
        bracketColorizationOptions: {
          enabled: resolvedPrefs.bracketPairColorization,
          independentColorPoolPerBracketType: false,
        },
      });
    }
    syncAdaptiveMinimapRef.current?.(true);
    syncIndentRainbowRef.current?.();
  }, [
    resolvedPrefs.theme,
    resolvedPrefs.syntaxTheme,
    customThemes,
    resolvedPrefs.fontSize,
    resolvedPrefs.fontFamily,
    resolvedPrefs.fontLigatures,
    effectiveLineHeight,
    resolvedPrefs.tabSize,
    resolvedPrefs.showRuler,
    effectiveRulerColumn,
    resolvedPrefs.wordWrap,
    resolvedPrefs.minimap,
    resolvedPrefs.folding,
    resolvedPrefs.stickyScroll,
    resolvedPrefs.inlayHints,
    resolvedPrefs.bracketPairColorization,
    resolvedPrefs.bracketPairGuides,
    resolvedPrefs.indentRainbow,
    readOnly,
  ]);

  useEffect(() => {
    if (diagnosticsRetry) retryDiagnostics.current?.();
  }, [diagnosticsRetry]);

  const hostContextKey = useMemo(
    () => serializeHostContextKey(hostContext),
    [hostContext],
  );

  useEffect(() => {
    triggerDiagnostics.current?.();
  }, [hostContextKey, workspaceRevision, filePath]);

  const hasRunner = Boolean(onRunTarget);
  useEffect(() => {
    refreshRunGlyphs.current?.();
  }, [filePath, runBusy, language, hasRunner]);

  useEffect(() => {
    if (selectionResetKey === undefined) return;
    const editor = current.current;
    if (!editor) return;
    const target =
      "getModifiedEditor" in editor ? editor.getModifiedEditor() : editor;
    const selection = target.getSelection();
    const position = target.getPosition();
    if (selection && !selection.isEmpty() && position) {
      target.setPosition(position);
    }
  }, [selectionResetKey]);

  useEffect(() => {
    const editor = current.current;
    if (!editor) return;
    const target =
      "getModifiedEditor" in editor ? editor.getModifiedEditor() : editor;
    const scrollTop = target.getScrollTop();
    const scrollLeft = target.getScrollLeft();
    const applyModelValue = (
      model: Monaco.editor.ITextModel,
      nextValue: string,
    ) => {
      const prevValue = model.getValue();
      if (prevValue === nextValue) return false;
      const change = minimalTextChange(prevValue, nextValue);
      if (!change) return false;
      const start = model.getPositionAt(change.startOffset);
      const end = model.getPositionAt(change.endOffset);
      model.applyEdits([
        {
          range: {
            startLineNumber: start.lineNumber,
            startColumn: start.column,
            endLineNumber: end.lineNumber,
            endColumn: end.column,
          },
          text: change.text,
        },
      ]);
      return true;
    };
    let synced = false;
    applying.current = true;
    try {
      if ("getOriginalEditor" in editor) {
        const models = editor.getModel();
        if (models && applyModelValue(models.original, diffFrom ?? "")) {
          synced = true;
        }
        if (models && applyModelValue(models.modified, value)) {
          synced = true;
        }
      } else {
        editor.updateOptions({ readOnly });
        if (editor.getValue() !== value) {
          const model = editor.getModel();
          if (readOnly && model) {
            if (applyModelValue(model, value)) synced = true;
          } else {
            editor.setValue(value);
            synced = true;
          }
        }
      }
      if (revealLine) {
        target.revealLineInCenterIfOutsideViewport(revealLine);
      } else if (synced && (readOnly || "getOriginalEditor" in editor)) {
        target.setScrollPosition({ scrollTop, scrollLeft });
      }
    } finally {
      applying.current = false;
    }
    if (synced) {
      refreshSelectionContext.current?.();
      refreshRunGlyphs.current?.();
      syncAdaptiveMinimapRef.current?.();
    }
  }, [value, readOnly, diffFrom, revealLine]);

  return (
    <div
      className="editor-review-wrap"
      aria-busy={!editorReady || undefined}
      style={indentRainbowStyle as CSSProperties}
      {...dataAttributes}
    >
      <div className="editor-inner" ref={container} />
      {!editorReady && <EditorLoadingPlaceholder />}
    </div>
  );
}
