"use client";

import type * as Monaco from "monaco-editor";
import { applyFunctionCallCompletion } from "./completion-parens";
import type { IntelliSenseRegistry } from "./registry";
import type { LanguageIntelligencePlugin } from "./types";

export type MonacoAttachmentContext = {
  monaco: typeof Monaco;
  editor: Monaco.editor.IStandaloneCodeEditor;
  plugin: LanguageIntelligencePlugin;
  registry: IntelliSenseRegistry;
  getState: () => {
    disableLsp: boolean;
    completeFunctionCalls?: boolean;
    filePath?: string;
    workspaceFiles?: Record<string, string>;
    hostContext?: unknown;
  };
  onDiagnostics?: (count: number, status: string, detail?: string) => void;
};

/**
 * Resolves an LSP target URI against open Monaco models (or active buffer aliases)
 * without fabricating unbacked URIs that cause Monaco's InMemoryTextModelService
 * to throw `Model not found`.
 */
export function resolveBackedTargetUri(
  rawUri: string | undefined,
  fallback: Monaco.Uri,
  models: readonly Pick<Monaco.editor.ITextModel, "uri">[],
  activeFilePaths: readonly (string | undefined)[],
): Monaco.Uri | null {
  if (!rawUri) return fallback;
  const clean = rawUri.replace(/^file:\/+/, "/").replace(/^\/+/, "");
  const match = models.find((m) => {
    const p = m.uri.path.replace(/^\/+/, "");
    return (
      p === clean ||
      clean.endsWith("/" + p) ||
      p.endsWith("/" + clean) ||
      m.uri.toString() === rawUri
    );
  });
  if (match) return match.uri;
  if (fallback.toString() === rawUri) return fallback;
  for (const candidate of activeFilePaths) {
    const normalized = candidate?.replace(/\\/g, "/").replace(/^\/+/, "");
    if (
      normalized &&
      (clean === normalized || clean.endsWith("/" + normalized))
    ) {
      return fallback;
    }
  }
  return null;
}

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
              "hover",
              {
                text: model.getValue(),
                position: {
                  line: position.lineNumber - 1,
                  character: position.column - 1,
                },
              },
              token,
            ).catch(() =>
              requestEngine(
                "inspect",
                {
                  text: model.getValue(),
                  position: {
                    line: position.lineNumber - 1,
                    character: position.column - 1,
                  },
                },
                token,
              ),
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId()
            ) {
              return null;
            }
            const hoverPayload = res?.hover ?? (res?.contents ? res : null);
            const raw = hoverPayload?.contents;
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
              range: hoverPayload.range ? toRange(hoverPayload.range) : undefined,
              contents,
            };
          } catch {
            return null;
          }
        },
      }),
    );
  }

  const resolveTargetUri = (
    rawUri: string | undefined,
    fallback: Monaco.Uri,
  ): Monaco.Uri | null =>
    resolveBackedTargetUri(rawUri, fallback, monaco.editor.getModels(), [
      getState().filePath,
      plugin.defaultFilename,
    ]);

  const mapLocations = (raw: any, fallbackUri: Monaco.Uri): Monaco.languages.Location[] => {
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const out: Monaco.languages.Location[] = [];
    for (const loc of list) {
      const range = loc?.range ?? loc?.targetSelectionRange ?? loc?.targetRange;
      if (!range?.start) continue;
      const uri = resolveTargetUri(loc?.uri ?? loc?.targetUri, fallbackUri);
      if (!uri) continue;
      out.push({
        uri,
        range: toRange(range),
      });
    }
    return out;
  };

  // Signature help provider
  if (plugin.capabilities.signatureHelp) {
    disposables.push(
      monaco.languages.registerSignatureHelpProvider(plugin.monacoLanguage, {
        signatureHelpTriggerCharacters: ["(", ","],
        signatureHelpRetriggerCharacters: [","],
        async provideSignatureHelp(model, position, token) {
          if (getState().disableLsp || model !== editor.getModel()) return null;
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "signatureHelp",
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
              version !== model.getVersionId() ||
              !res ||
              !Array.isArray(res.signatures) ||
              res.signatures.length === 0
            ) {
              return null;
            }
            return {
              value: {
                signatures: res.signatures,
                activeSignature: Number(res.activeSignature ?? 0),
                activeParameter: Number(res.activeParameter ?? 0),
              },
              dispose() {},
            };
          } catch {
            return null;
          }
        },
      }),
    );
  }

  // Go-to-definition provider
  if (plugin.capabilities.definition) {
    disposables.push(
      monaco.languages.registerDefinitionProvider(plugin.monacoLanguage, {
        async provideDefinition(model, position, token) {
          if (getState().disableLsp || model !== editor.getModel()) return null;
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "definition",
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
            const locs = mapLocations(res?.definition ?? res, model.uri);
            return locs.length > 0 ? locs : null;
          } catch {
            return null;
          }
        },
      }),
    );
  }

  // Find references provider
  if (plugin.capabilities.references) {
    disposables.push(
      monaco.languages.registerReferenceProvider(plugin.monacoLanguage, {
        async provideReferences(model, position, context, token) {
          if (getState().disableLsp || model !== editor.getModel()) return [];
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "references",
              {
                text: model.getValue(),
                position: {
                  line: position.lineNumber - 1,
                  character: position.column - 1,
                },
                includeDeclaration: Boolean(context.includeDeclaration),
              },
              token,
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId()
            ) {
              return [];
            }
            return mapLocations(res, model.uri);
          } catch {
            return [];
          }
        },
      }),
    );
  }

  // Document symbol provider (Outline & Breadcrumbs)
  if (plugin.capabilities.documentSymbols) {
    const mapSymbol = (sym: any): Monaco.languages.DocumentSymbol | null => {
      const range = sym?.range ?? sym?.location?.range;
      const selRange = sym?.selectionRange ?? range;
      if (!sym?.name || !range?.start || !selRange?.start) return null;
      return {
        name: String(sym.name),
        detail: String(sym.detail ?? ""),
        kind: Number(sym.kind ?? 12),
        tags: [],
        range: toRange(range),
        selectionRange: toRange(selRange),
        children: Array.isArray(sym.children)
          ? sym.children
              .map(mapSymbol)
              .filter(Boolean) as Monaco.languages.DocumentSymbol[]
          : [],
      };
    };
    disposables.push(
      monaco.languages.registerDocumentSymbolProvider(plugin.monacoLanguage, {
        async provideDocumentSymbols(model, token) {
          if (getState().disableLsp || model !== editor.getModel()) return [];
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "documentSymbols",
              { text: model.getValue() },
              token,
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId() ||
              !Array.isArray(res)
            ) {
              return [];
            }
            return res
              .map(mapSymbol)
              .filter(Boolean) as Monaco.languages.DocumentSymbol[];
          } catch {
            return [];
          }
        },
      }),
    );
  }

  // Document formatting provider
  if (plugin.capabilities.format) {
    disposables.push(
      monaco.languages.registerDocumentFormattingEditProvider(plugin.monacoLanguage, {
        async provideDocumentFormattingEdits(model, options, token) {
          if (
            getState().disableLsp ||
            model !== editor.getModel() ||
            editor.getOption(monaco.editor.EditorOption.readOnly)
          ) {
            return [];
          }
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "format",
              {
                text: model.getValue(),
                options: {
                  tabSize: options.tabSize,
                  insertSpaces: options.insertSpaces,
                },
              },
              token,
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId() ||
              !Array.isArray(res)
            ) {
              return [];
            }
            return res
              .filter((e: any) => e?.range?.start)
              .map((e: any) => ({
                range: toRange(e.range),
                text: String(e.newText ?? ""),
              }));
          } catch {
            return [];
          }
        },
      }),
    );
  }

  // Inlay hints provider
  if (plugin.capabilities.inlayHints) {
    disposables.push(
      monaco.languages.registerInlayHintsProvider(plugin.monacoLanguage, {
        async provideInlayHints(model, range, token) {
          if (getState().disableLsp || model !== editor.getModel()) {
            return { hints: [], dispose() {} };
          }
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "inlayHints",
              {
                text: model.getValue(),
                range: toLspRange(range),
              },
              token,
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId() ||
              !Array.isArray(res)
            ) {
              return { hints: [], dispose() {} };
            }
            return {
              hints: res
                .filter((h: any) => h?.position && h?.label)
                .map((h: any) => ({
                  position: {
                    lineNumber: Number(h.position.line) + 1,
                    column: Number(h.position.character) + 1,
                  },
                  label: String(h.label),
                  kind: h.kind,
                })),
              dispose() {},
            };
          } catch {
            return { hints: [], dispose() {} };
          }
        },
      }),
    );
  }

  // Rename provider
  if (plugin.capabilities.rename) {
    disposables.push(
      monaco.languages.registerRenameProvider(plugin.monacoLanguage, {
        async provideRenameEdits(model, position, newName, token) {
          if (
            getState().disableLsp ||
            model !== editor.getModel() ||
            editor.getOption(monaco.editor.EditorOption.readOnly)
          ) {
            return { edits: [] };
          }
          const version = model.getVersionId();
          try {
            const res = await requestEngine(
              "rename",
              {
                text: model.getValue(),
                position: {
                  line: position.lineNumber - 1,
                  character: position.column - 1,
                },
                newName,
              },
              token,
            );
            if (
              token.isCancellationRequested ||
              model.isDisposed() ||
              version !== model.getVersionId() ||
              !res
            ) {
              return { edits: [] };
            }
            const edits: Monaco.languages.IWorkspaceTextEdit[] = [];
            if (Array.isArray(res.edits)) {
              for (const e of res.edits) {
                if (!e?.range?.start) continue;
                const targetUri = resolveTargetUri(e.uri, model.uri);
                if (!targetUri) continue;
                edits.push({
                  resource: targetUri,
                  versionId: targetUri.toString() === model.uri.toString() ? version : undefined,
                  textEdit: { range: toRange(e.range), text: String(e.newText ?? "") },
                });
              }
            } else if (res.changes && typeof res.changes === "object") {
              for (const [uri, list] of Object.entries(res.changes)) {
                if (!Array.isArray(list)) continue;
                const targetUri = resolveTargetUri(uri, model.uri);
                if (!targetUri) continue;
                for (const e of list as any[]) {
                  if (!e?.range?.start) continue;
                  edits.push({
                    resource: targetUri,
                    versionId: targetUri.toString() === model.uri.toString() ? version : undefined,
                    textEdit: { range: toRange(e.range), text: String(e.newText ?? "") },
                  });
                }
              }
            }
            return { edits };
          } catch (err) {
            return {
              edits: [],
              rejectReason: err instanceof Error ? err.message : "Rename unavailable",
            };
          }
        },
        async resolveRenameLocation(model, position, token) {
          const word = model.getWordAtPosition(position);
          const fallback: Monaco.languages.RenameLocation = word
            ? {
                range: new monaco.Range(
                  position.lineNumber,
                  word.startColumn,
                  position.lineNumber,
                  word.endColumn,
                ),
                text: word.word,
              }
            : {
                range: new monaco.Range(
                  position.lineNumber,
                  position.column,
                  position.lineNumber,
                  position.column,
                ),
                text: "",
              };
          if (getState().disableLsp || model !== editor.getModel()) {
            return fallback;
          }
          try {
            const res = await requestEngine(
              "prepareRename",
              {
                text: model.getValue(),
                position: {
                  line: position.lineNumber - 1,
                  character: position.column - 1,
                },
              },
              token,
            );
            if (!res?.range?.start) return fallback;
            const r = toRange(res.range);
            return {
              range: r,
              text: res.placeholder ?? model.getValueInRange(r),
            };
          } catch {
            return fallback;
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
    const replaceRange = edit?.range
      ? toRange(edit.range)
      : edit?.replace
        ? toRange(edit.replace)
        : new monaco.Range(
            pos.lineNumber,
            word.startColumn,
            pos.lineNumber,
            word.endColumn,
          );
    const lineContent = model.getLineContent(pos.lineNumber);
    const linePrefix = lineContent.slice(0, replaceRange.startColumn - 1);
    const lineSuffix = lineContent.slice(replaceRange.endColumn - 1);
    const rawInsertText = edit?.newText ?? processed.insertText ?? cleanLabel;
    const fnAdjusted = applyFunctionCallCompletion({
      language: plugin.id,
      kind: processed.kind,
      label: cleanLabel,
      insertText: rawInsertText,
      insertTextFormat: processed.insertTextFormat,
      detail: processed.detail,
      linePrefix,
      lineSuffix,
      enabled: Boolean(getState().completeFunctionCalls),
    });

    return {
      label: cleanLabel,
      kind: kindsMap[processed.kind ?? 1] ?? 18,
      detail: processed.detail,
      documentation:
        typeof processed.documentation === "object"
          ? processed.documentation?.value
          : processed.documentation,
      insertText: fnAdjusted.insertText,
      insertTextRules:
        fnAdjusted.insertTextFormat === 2
          ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet
          : undefined,
      ...(fnAdjusted.triggerParameterHints
        ? {
            command: {
              id: "editor.action.triggerParameterHints",
              title: "Trigger Parameter Hints",
            },
          }
        : {}),
      range: replaceRange,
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
        triggerCharacters: plugin.provideMonacoCompletions
          ? plugin.triggerCharacters
          : plugin.usesBuiltInMonacoCompletions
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

          if (
            (!plugin.provideMonacoCompletions &&
              plugin.usesBuiltInMonacoCompletions) ||
            !plugin.capabilities.completion
          ) {
            return { suggestions: snippets };
          }

          try {
            const result = plugin.provideMonacoCompletions
              ? await plugin.provideMonacoCompletions(monaco, model, pos, token)
              : plugin.provideCompletions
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
        resolveCompletionItem:
          plugin.capabilities.completionResolve ||
          Boolean(plugin.resolveMonacoCompletion)
            ? async (item, token) => {
                const meta = item as any;
                if (!meta._lsp?.data) return item;
                try {
                  const resolved = plugin.resolveMonacoCompletion
                    ? await plugin.resolveMonacoCompletion(
                        monaco,
                        meta._lsp,
                        meta._model,
                        meta._position,
                        token,
                      )
                    : await activeEngine.request(
                        "resolve",
                        { item: meta._lsp },
                        (() => {
                          const ac = new AbortController();
                          token.onCancellationRequested(() => ac.abort());
                          return ac.signal;
                        })(),
                      );
                  if (
                    !resolved ||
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
