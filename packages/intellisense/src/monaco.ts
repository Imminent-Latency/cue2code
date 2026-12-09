"use client";

import type * as Monaco from "monaco-editor";
import type { IntelliSenseRegistry } from "./registry";
import type { LanguageIntelligencePlugin } from "./types";

export type MonacoAttachmentContext = {
  monaco: typeof Monaco;
  editor: Monaco.editor.IStandaloneCodeEditor;
  plugin: LanguageIntelligencePlugin;
  registry: IntelliSenseRegistry;
  getState: () => {
    disableLsp: boolean;
    filePath?: string;
    workspaceFiles?: Record<string, string>;
    hostContext?: unknown;
  };
  onDiagnostics?: (count: number, status: string, detail?: string) => void;
};

/**
 * Language-agnostic Monaco provider & diagnostics binder.
 * Drives diagnostics, completions, hover, and code actions exclusively from plugin metadata.
 */
export function attachIntelliSensePlugin({
  monaco,
  editor,
  plugin,
  registry,
  getState,
  onDiagnostics,
}: MonacoAttachmentContext): {
  scheduleDiagnostics: () => void;
  retryDiagnostics: () => void;
  dispose: () => void;
} {
  const disposables: Array<{ dispose: () => void }> = [];
  const activeEngine = registry.getEngine(plugin.id);
  const hooks = registry.getHooks(plugin.id);
  plugin.configureMonaco?.(monaco, hooks.extraLibs ?? []);

  const markerOwner = plugin.markerOwner;
  const diagLabel = plugin.diagnosticsSource ?? plugin.shortLabel;
  const diagMethod = plugin.diagnosticsMethod ?? "diagnostics";

  const requestEngine = (
    method: string,
    data: Record<string, unknown>,
    cancellation?: Monaco.CancellationToken,
  ) => {
    const state = getState();
    const ac = new AbortController();
    const sub = cancellation?.onCancellationRequested(() => ac.abort());
    return activeEngine
      .request(
        method,
        {
          ...data,
          ...(state.hostContext !== undefined
            ? { supportContext: state.hostContext }
            : {}),
          ...(state.filePath ? { filePath: state.filePath } : {}),
          ...(state.workspaceFiles
            ? { workspaceFiles: state.workspaceFiles }
            : {}),
        },
        ac.signal,
      )
      .finally(() => {
        sub?.dispose();
      });
  };

  let disposed = false;
  let checking = false;
  let checkAgain = false;
  let diagnosticTimer: ReturnType<typeof setTimeout> | undefined;

  const toRange = (r: any) =>
    new monaco.Range(
      r.start.line + 1,
      r.start.character + 1,
      r.end.line + 1,
      r.end.character + 1,
    );

  const toLspRange = (r: Monaco.IRange) => ({
    start: { line: r.startLineNumber - 1, character: r.startColumn - 1 },
    end: { line: r.endLineNumber - 1, character: r.endColumn - 1 },
  });

  const reportBuiltInMarkers = () => {
    const model = editor.getModel();
    const state = getState();
    if (disposed || !model || model.isDisposed() || state.disableLsp) return;
    const markers = monaco.editor
      .getModelMarkers({ resource: model.uri })
      .filter((m) => m.severity === monaco.MarkerSeverity.Error);
    onDiagnostics?.(
      markers.length,
      markers.length
        ? `${markers.length} ${diagLabel} ${markers.length === 1 ? "error" : "errors"}`
        : `No ${diagLabel} errors`,
    );
  };

  if (plugin.usesBuiltInMonacoDiagnostics) {
    disposables.push(
      monaco.editor.onDidChangeMarkers((resources) => {
        const uri = editor.getModel()?.uri.toString();
        if (uri && resources.some((resource) => resource.toString() === uri)) {
          reportBuiltInMarkers();
        }
      }),
    );
  }

  const scheduleDiagnostics = () => {
    if (diagnosticTimer) clearTimeout(diagnosticTimer);
    const model = editor.getModel();
    if (
      !model ||
      (editor.getOption(monaco.editor.EditorOption.readOnly) && !onDiagnostics)
    ) {
      return;
    }
    const state = getState();
    if (state.disableLsp) {
      if (!plugin.usesBuiltInMonacoDiagnostics) {
        monaco.editor.setModelMarkers(model, markerOwner, []);
      }
      onDiagnostics?.(0, "Plain text");
      return;
    }
    if (plugin.usesBuiltInMonacoDiagnostics) {
      reportBuiltInMarkers();
      diagnosticTimer = setTimeout(reportBuiltInMarkers, 300);
      return;
    }
    if (checking) {
      checkAgain = true;
      return;
    }
    const version = model.getVersionId();
    onDiagnostics?.(0, `Checking ${diagLabel}…`);
    diagnosticTimer = setTimeout(async () => {
      checking = true;
      try {
        const diagnostics = await requestEngine(diagMethod, {
          text: model.getValue(),
        });
        if (
          disposed ||
          model.isDisposed() ||
          version !== model.getVersionId()
        ) {
          return;
        }
        const markers: Monaco.editor.IMarkerData[] = (
          Array.isArray(diagnostics) ? diagnostics : []
        ).map((d: any) => ({
          startLineNumber: d.range.start.line + 1,
          startColumn: d.range.start.character + 1,
          endLineNumber: d.range.end.line + 1,
          endColumn: d.range.end.character + 1,
          message: d.message,
          severity:
            d.severity === 1
              ? monaco.MarkerSeverity.Error
              : d.severity === 2
                ? monaco.MarkerSeverity.Warning
                : monaco.MarkerSeverity.Info,
          source: diagLabel,
          code: d.code === undefined ? undefined : String(d.code),
        }));
        monaco.editor.setModelMarkers(model, markerOwner, markers);
        const errors = markers.filter(
          (m) => m.severity === monaco.MarkerSeverity.Error,
        ).length;
        onDiagnostics?.(
          errors,
          errors
            ? `${errors} ${diagLabel} ${errors === 1 ? "error" : "errors"}`
            : `No ${diagLabel} errors`,
        );
      } catch (error) {
        if (
          !disposed &&
          !model.isDisposed() &&
          version === model.getVersionId()
        ) {
          onDiagnostics?.(
            0,
            `${diagLabel} checks unavailable`,
            error instanceof Error ? error.message : String(error),
          );
        }
      } finally {
        checking = false;
        if (!disposed && checkAgain) {
          checkAgain = false;
          scheduleDiagnostics();
        }
      }
    }, 450);
  };

  const retryDiagnostics = () => {
    void activeEngine
      .request("restart", {})
      .catch(() => {})
      .finally(() => {
        if (!disposed) scheduleDiagnostics();
      });
  };

  disposables.push(editor.onDidChangeModelContent(scheduleDiagnostics));
  disposables.push(
    editor.onDidChangeConfiguration((e) => {
      if (e.hasChanged(monaco.editor.EditorOption.readOnly)) {
        scheduleDiagnostics();
      }
    }),
  );

  // Quick Fix / Code Actions
  if (plugin.capabilities.codeActions) {
    disposables.push(
      monaco.languages.registerCodeActionProvider(plugin.monacoLanguage, {
        async provideCodeActions(model, selection, context, token) {
          const empty = { actions: [], dispose() {} };
          if (
            getState().disableLsp ||
            model !== editor.getModel() ||
            editor.getOption(monaco.editor.EditorOption.readOnly)
          ) {
            return empty;
          }
          const version = model.getVersionId();
          const source = model.getValue();
          const normalizedMarkers = context.markers.map((marker) => ({
            marker,
            code:
              typeof marker.code === "object"
                ? String(marker.code.value)
                : marker.code === undefined
                  ? undefined
                  : String(marker.code),
            source: marker.source,
          }));
          const relevant = plugin.filterCodeActionMarkers
            ? normalizedMarkers.filter((entry) =>
                plugin.filterCodeActionMarkers!([entry]),
              )
            : normalizedMarkers.filter((entry) => entry.source === diagLabel);
          if (!relevant.length) return empty;
          try {
            const raw = await requestEngine(
              "codeActions",
              {
                text: source,
                range: toLspRange(selection),
                diagnostics: relevant.map(({ marker, code }) => ({
                  range: toLspRange(marker),
                  code,
                  message: marker.message,
                  severity:
                    marker.severity === monaco.MarkerSeverity.Error ? 1 : 2,
                })),
              },
              token,
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId()
            ) {
              return empty;
            }
            const state = getState();
            const actions = plugin.transformCodeActions
              ? plugin.transformCodeActions(
                  source,
                  raw,
                  selection.startLineNumber - 1,
                  state.filePath,
                )
              : Array.isArray(raw)
                ? raw
                : [];
            return {
              actions: actions.map((action: any) => ({
                title: action.title,
                kind: "quickfix",
                diagnostics: relevant.map((r) => r.marker),
                edit: {
                  edits: (action.edits ?? []).map((e: any) => {
                    if (typeof e.offset === "number") {
                      const pos = model.getPositionAt(e.offset);
                      return {
                        resource: model.uri,
                        versionId: version,
                        textEdit: {
                          range: new monaco.Range(
                            pos.lineNumber,
                            pos.column,
                            pos.lineNumber,
                            pos.column,
                          ),
                          text: e.text ?? "",
                        },
                      };
                    }
                    return {
                      resource: model.uri,
                      versionId: version,
                      textEdit: {
                        range: toRange(e.range),
                        text: e.newText ?? "",
                      },
                    };
                  }),
                },
              })),
              dispose() {},
            };
          } catch {
            return empty;
          }
        },
      }),
    );
  }

  // Hover provider
  if (plugin.capabilities.hover) {
    disposables.push(
      monaco.languages.registerHoverProvider(plugin.monacoLanguage, {
        async provideHover(model, position, token) {
          if (getState().disableLsp || model !== editor.getModel()) return null;
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "inspect",
              {
                text: model.getValue(),
                position: {
                  line: position.lineNumber - 1,
                  character: position.column - 1,
                },
              },
              token,
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId()
            ) {
              return null;
            }
            const raw = res?.hover?.contents;
            if (!raw) return null;
            const contents = Array.isArray(raw)
              ? raw.map((c: any) =>
                  typeof c === "string"
                    ? { value: c }
                    : { value: String(c?.value ?? "") },
                )
              : typeof raw === "string"
                ? [{ value: raw }]
                : [{ value: String(raw.value ?? "") }];
            if (!contents.some((c: any) => c.value.trim().length > 0)) {
              return null;
            }
            return {
              range: res.hover.range ? toRange(res.hover.range) : undefined,
              contents,
            };
          } catch {
            return null;
          }
        },
      }),
    );
  }

  // Completion provider + snippets
  const kindsMap = [
    18, 18, 0, 1, 2, 3, 4, 5, 7, 8, 9, 12, 13, 15, 17, 28, 19, 20, 21, 23, 16,
    14, 6, 10, 11, 24,
  ];
  const mapCompletionItem = (
    rawItem: any,
    model: Monaco.editor.ITextModel,
    pos: Monaco.Position,
  ): Monaco.languages.CompletionItem => {
    const processed = plugin.postProcessCompletion
      ? plugin.postProcessCompletion(rawItem, {
          source: model.getValue(),
          line: pos.lineNumber - 1,
          filePath: getState().filePath,
        })
      : rawItem;
    const word = model.getWordUntilPosition(pos);
    const edit = processed.textEdit;
    const rawLabel = String(processed.label ?? "");
    const cleanLabel = plugin.normalizeCompletionLabel
      ? plugin.normalizeCompletionLabel(rawLabel)
      : rawLabel;
    const autoImport = processed._autoImport;
    const importPosition = autoImport
      ? model.getPositionAt(autoImport.offset)
      : undefined;

    return {
      label: cleanLabel,
      kind: kindsMap[processed.kind ?? 1] ?? 18,
      detail: processed.detail,
      documentation:
        typeof processed.documentation === "object"
          ? processed.documentation?.value
          : processed.documentation,
      insertText: edit?.newText ?? processed.insertText ?? cleanLabel,
      insertTextRules:
        processed.insertTextFormat === 2
          ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
          : undefined,
      range: edit?.range
        ? toRange(edit.range)
        : edit?.replace
          ? toRange(edit.replace)
          : new monaco.Range(
              pos.lineNumber,
              word.startColumn,
              pos.lineNumber,
              word.endColumn,
            ),
      sortText: processed.sortText,
      filterText: processed.filterText ?? cleanLabel,
      additionalTextEdits: [
        ...(processed.additionalTextEdits?.map((x: any) => ({
          range: toRange(x.range),
          text: x.newText,
        })) ?? []),
        ...(autoImport && importPosition
          ? [
              {
                range: new monaco.Range(
                  importPosition.lineNumber,
                  importPosition.column,
                  importPosition.lineNumber,
                  importPosition.column,
                ),
                text: autoImport.text,
              },
            ]
          : []),
      ],
      _autoImport: autoImport,
      _lsp: processed,
      _model: model,
      _version: model.getVersionId(),
      _position: pos,
    } as unknown as Monaco.languages.CompletionItem;
  };

  if (plugin.capabilities.completion || (plugin.snippets?.length ?? 0) > 0) {
    const activeSnippets = plugin.snippets ?? [];
    disposables.push(
      monaco.languages.registerCompletionItemProvider(plugin.monacoLanguage, {
        triggerCharacters: plugin.usesBuiltInMonacoCompletions
          ? []
          : plugin.triggerCharacters,
        provideCompletionItems: async (model, pos, _context, token) => {
          if (
            getState().disableLsp ||
            model !== editor.getModel() ||
            editor.getOption(monaco.editor.EditorOption.readOnly)
          ) {
            return { suggestions: [] };
          }
          const version = model.getVersionId();
          const word = model.getWordUntilPosition(pos);
          const linePrefix = model
            .getLineContent(pos.lineNumber)
            .slice(0, word.startColumn - 1);
          const allowSnippets = plugin.shouldOfferSnippets
            ? plugin.shouldOfferSnippets(linePrefix)
            : true;
          const snippets: Monaco.languages.CompletionItem[] = allowSnippets
            ? activeSnippets
                .filter(
                  (s) => word.word.length > 0 && s.label.startsWith(word.word),
                )
                .map((s) => ({
                  ...s,
                  kind: monaco.languages.CompletionItemKind.Snippet,
                  insertTextRules:
                    monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                  range: new monaco.Range(
                    pos.lineNumber,
                    word.startColumn,
                    pos.lineNumber,
                    word.endColumn,
                  ),
                  sortText: "0" + s.label,
                }))
            : [];

          if (plugin.usesBuiltInMonacoCompletions || !plugin.capabilities.completion) {
            return { suggestions: snippets };
          }

          try {
            const result = plugin.provideCompletions
              ? await plugin.provideCompletions(
                  (method, data) => requestEngine(method, data, token),
                  model.getValue(),
                  { line: pos.lineNumber - 1, character: pos.column - 1 },
                  () =>
                    token.isCancellationRequested ||
                    model.isDisposed() ||
                    version !== model.getVersionId(),
                )
              : await requestEngine(
                  "completion",
                  {
                    text: model.getValue(),
                    position: {
                      line: pos.lineNumber - 1,
                      character: pos.column - 1,
                    },
                  },
                  token,
                );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId()
            ) {
              return { suggestions: [] };
            }
            const items = Array.isArray(result) ? result : (result?.items ?? []);
            return {
              suggestions: [
                ...snippets,
                ...items.map((item: any) => mapCompletionItem(item, model, pos)),
              ],
              incomplete: Array.isArray(result)
                ? false
                : Boolean(result?.isIncomplete),
            };
          } catch {
            return { suggestions: snippets };
          }
        },
        resolveCompletionItem: plugin.capabilities.completionResolve
          ? async (item, token) => {
              const meta = item as any;
              if (!meta._lsp?.data) return item;
              try {
                const resolved = await activeEngine.request(
                  "resolve",
                  { item: meta._lsp },
                  (() => {
                    const ac = new AbortController();
                    token.onCancellationRequested(() => ac.abort());
                    return ac.signal;
                  })(),
                );
                if (
                  token.isCancellationRequested ||
                  meta._model.isDisposed() ||
                  meta._version !== meta._model.getVersionId()
                ) {
                  return item;
                }
                return mapCompletionItem(
                  { ...resolved, _autoImport: meta._autoImport },
                  meta._model,
                  meta._position,
                );
              } catch {
                return item;
              }
            }
          : undefined,
      }),
    );
  }

  return {
    scheduleDiagnostics,
    retryDiagnostics,
    dispose: () => {
      disposed = true;
      if (diagnosticTimer) clearTimeout(diagnosticTimer);
      for (const d of disposables) d.dispose();
    },
  };
}
