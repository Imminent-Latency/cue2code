"use client";

import loader from "@monaco-editor/loader";
import { attachIntelliSensePlugin } from "@cue2code/intellisense/monaco";
import type * as Monaco from "monaco-editor";
import { useEffect, useMemo, useRef } from "react";
import { minimalTextChange } from "./diff-utils";
import { installSpelling } from "./editor-spelling";
import {
  DEFAULT_EDITOR_PREFERENCES,
  type CodeEditorHandle,
  type CoreCodeEditorProps,
  type EditorSelectionContext,
  type EditorThemeSpec,
} from "./types";

const C2C_DARK_THEME: EditorThemeSpec = {
  id: "c2c-dark",
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "858A8D" },
    { token: "keyword", foreground: "CBACF5" },
    { token: "string", foreground: "B8D7A7" },
    { token: "number", foreground: "E5B785" },
  ],
  colors: {
    "editor.background": "#131516",
    "editor.foreground": "#dcdfe0",
    "editorLineNumber.foreground": "#5f6366",
    "editorLineNumber.activeForeground": "#bbbec0",
    "editor.lineHighlightBackground": "#1a1d1f",
    "editor.selectionBackground": "#3a3e40",
    "editorCursor.foreground": "#b3edcf",
    "editorWidget.background": "#222526",
    "editorSuggestWidget.background": "#222526",
    "editorSuggestWidget.selectedBackground": "#333637",
    "editorHoverWidget.background": "#222526",
    "editorHoverWidget.foreground": "#dcdfe0",
    "editorHoverWidget.border": "#4a4e50",
    "editorHoverWidget.statusBarBackground": "#1a1d1f",
    "menu.background": "#222526",
    "menu.foreground": "#dcdfe0",
    "menu.selectionBackground": "#333637",
    "menu.selectionForeground": "#e6e8e9",
    "menu.border": "#4a4e50",
    "menu.separatorBackground": "#4a4e50",
  },
};

/** Theme names Monaco ships with. */
const BUILTIN_THEMES = new Set(["vs", "vs-dark", "hc-black", "hc-light"]);

/**
 * The theme name to give Monaco. Monaco shows its light theme, without an error, for a name it does not
 * know, and saved preferences can hold one: the default theme was "duo-dark" before it was renamed
 * "c2c-dark". A name that is not the default theme, a host theme or a Monaco built-in falls back to the
 * default.
 */
export function resolveEditorTheme(
  themeName: string | undefined,
  customThemes: EditorThemeSpec[] = [],
): string {
  if (
    themeName &&
    (themeName === C2C_DARK_THEME.id ||
      BUILTIN_THEMES.has(themeName) ||
      customThemes.some((spec) => spec.id === themeName))
  ) {
    return themeName;
  }
  return C2C_DARK_THEME.id;
}

const registeredThemes = new Set<string>();
let monacoLoaderConfigured = false;
let nextEditorInstanceId = 1;

function ensureEditorTheme(
  monaco: typeof Monaco,
  themeName: string,
  customThemes: EditorThemeSpec[] = [],
): string {
  const all = [C2C_DARK_THEME, ...customThemes];
  for (const spec of all) {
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
  const resolved = resolveEditorTheme(themeName, customThemes);
  monaco.editor.setTheme(resolved);
  return resolved;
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
  const resolvedMonacoLanguage =
    customMonacoLanguage ?? plugin?.monacoLanguage ?? language;
  const defaultFilename = plugin?.defaultFilename ?? `file.${language}`;
  const resolvedLabel = label ?? filePath ?? defaultFilename;
  const resolvedPrefs = {
    ...DEFAULT_EDITOR_PREFERENCES,
    ...(preferences ?? {}),
    tabSize:
      preferences?.perLanguageTabSize?.[language] ??
      preferences?.tabSize ??
      plugin?.defaultTabSize ??
      DEFAULT_EDITOR_PREFERENCES.tabSize,
  };

  const contextRef = useRef({ onSelectionContext, actions });
  contextRef.current = { onSelectionContext, actions };
  const runRef = useRef({ onRunTarget, runBusy });
  runRef.current = { onRunTarget, runBusy };
  const hostRef = useRef(hostContext);
  hostRef.current = hostContext;
  const workspaceRef = useRef({ filePath, workspaceFiles, disableLsp });
  workspaceRef.current = { filePath, workspaceFiles, disableLsp };
  const prefsRef = useRef(resolvedPrefs);
  prefsRef.current = resolvedPrefs;

  const refreshSelectionContext = useRef<(() => void) | undefined>(undefined);
  const refreshRunGlyphs = useRef<(() => void) | undefined>(undefined);
  const triggerDiagnostics = useRef<(() => void) | undefined>(undefined);
  const syncWorkspaceModels = useRef<(() => void) | undefined>(undefined);
  const editorInstanceId = useRef(nextEditorInstanceId++);
  const diagnosticCallback = useRef(onDiagnostics);
  diagnosticCallback.current = onDiagnostics;
  const retryDiagnostics = useRef<(() => void) | undefined>(undefined);
  const editCallback = useRef(onEdit);
  editCallback.current = onEdit;
  const container = useRef<HTMLDivElement>(null);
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
    if (activePlugin) {
      const attached = attachIntelliSensePlugin({
        monaco,
        editor,
        plugin: activePlugin,
        registry,
        getState: () => ({
          disableLsp: workspaceRef.current.disableLsp,
          filePath: workspaceRef.current.filePath,
          workspaceFiles: workspaceRef.current.workspaceFiles,
          hostContext: hostRef.current,
        }),
        onDiagnostics: (count, status, detail) => {
          diagnosticCallback.current?.(count, status, detail);
        },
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

    if (prefsRef.current.spellcheck) {
      disposables.push(
        installSpelling(editor, monaco, {
          languageId: language,
          monacoLanguage: resolvedMonacoLanguage,
          workerUrl: spellWorkerUrl,
          commentWordScanner: activePlugin?.commentWordScanner,
        }),
      );
    }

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

  const options: Monaco.editor.IStandaloneEditorConstructionOptions = {
    readOnly,
    glyphMargin: false,
    lineNumbersMinChars: 3,
    lineDecorationsWidth: 6,
    folding: resolvedPrefs.folding,
    stickyScroll: { enabled: resolvedPrefs.stickyScroll },
    inlayHints: { enabled: resolvedPrefs.inlayHints ? "on" : "off" },
    wordWrap: resolvedPrefs.wordWrap,
    editContext: false,
    minimap: { enabled: resolvedPrefs.minimap },
    fontSize: resolvedPrefs.fontSize,
    fontFamily: resolvedPrefs.fontFamily,
    lineHeight: resolvedPrefs.lineHeight,
    padding: { top: 22, bottom: 20 },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    tabSize: resolvedPrefs.tabSize,
    insertSpaces: true,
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
    bracketPairColorization: { enabled: true },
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
    const disposables: { dispose: () => void }[] = [];
    void monacoLoader.init().then((monaco: typeof Monaco) => {
      if (cancelled || !container.current) return;
      const theme = ensureEditorTheme(
        monaco,
        prefsRef.current.theme,
        customThemes,
      );
      const activePlugin = registry.get(language);
      const useUriModels = Boolean(activePlugin?.usesBuiltInMonacoCompletions);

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
        disposables.push(editor, original, modified);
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
          }
          for (const [key, m] of uriModels.entries()) {
            if (!keepKeys.has(key)) {
              uriModels.delete(key);
              if (!m.isDisposed() && editor.getModel() !== m) {
                m.dispose();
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
        disposables.push(editor, {
          dispose: () => {
            syncWorkspaceModels.current = undefined;
            for (const m of uriModels.values()) {
              if (!m.isDisposed()) m.dispose();
            }
            uriModels.clear();
          },
        });
      } else {
        const model = monaco.editor.createModel(
          latest.current.value,
          latest.current.monacoLanguage,
        );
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
        disposables.push(editor, model);
      }

      const editor = current.current;
      if (editor && latest.current.revealLine) {
        const target =
          "getModifiedEditor" in editor ? editor.getModifiedEditor() : editor;
        target.revealLineInCenterIfOutsideViewport(latest.current.revealLine);
      }
    });
    return () => {
      cancelled = true;
      current.current = undefined;
      if (editorRef) editorRef.current = null;
      decorationIdsRef.current.clear();
      for (const disposable of disposables) disposable.dispose();
    };
  }, [diffFrom !== undefined, language, resolvedMonacoLanguage]);

  useEffect(() => {
    syncWorkspaceModels.current?.();
  }, [filePath, workspaceFiles, workspaceRevision, language, diffFrom !== undefined]);

  useEffect(() => {
    const editor = current.current;
    if (!editor || "getOriginalEditor" in editor) return;
    editor.updateOptions({
      fontSize: resolvedPrefs.fontSize,
      fontFamily: resolvedPrefs.fontFamily,
      lineHeight: resolvedPrefs.lineHeight,
      tabSize: resolvedPrefs.tabSize,
      wordWrap: resolvedPrefs.wordWrap,
      minimap: { enabled: resolvedPrefs.minimap },
      folding: resolvedPrefs.folding,
      stickyScroll: { enabled: resolvedPrefs.stickyScroll },
      inlayHints: { enabled: resolvedPrefs.inlayHints ? "on" : "off" },
    });
  }, [
    resolvedPrefs.fontSize,
    resolvedPrefs.fontFamily,
    resolvedPrefs.lineHeight,
    resolvedPrefs.tabSize,
    resolvedPrefs.wordWrap,
    resolvedPrefs.minimap,
    resolvedPrefs.folding,
    resolvedPrefs.stickyScroll,
    resolvedPrefs.inlayHints,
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
    }
  }, [value, readOnly, diffFrom, revealLine]);

  return (
    <div className="editor-review-wrap" {...dataAttributes}>
      <div className="editor-inner" ref={container} />
    </div>
  );
}
