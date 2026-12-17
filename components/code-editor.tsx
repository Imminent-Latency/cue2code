"use client";

import { useMemo, useRef } from "react";
import {
  CoreCodeEditor,
  type CodeEditorHandle,
  type EditorActionSpec,
  type EditorPreferences,
} from "@cue2code/code-editor";
import { useEditorPreferences } from "@cue2code/workbench/ext/settings";
import { cue2codeIntelliSenseRegistry } from "@/lib/cue2code-intellisense";
import { languageConfig, type LanguageId } from "@/lib/languages";
import type { SupportContext } from "@/lib/leetcode-support";
import type { Edit, EditorContextDraft } from "@/lib/types";
import { useRegisterReportContext } from "./report-problem";

type Props = {
  value: string;
  language?: LanguageId;
  filePath?: string;
  workspaceFiles?: Record<string, string>;
  workspaceRevision?: number;
  monacoLanguage?: string;
  disableLsp?: boolean;
  readOnly?: boolean;
  onEdit?: (value: string, edits: Edit[], origin: string) => void;
  diffFrom?: string;
  label?: string;
  revealLine?: number;
  onDiagnostics?: (count: number, status: string, detail?: string) => void;
  diagnosticsRetry?: number;
  onContextChange?: (context: EditorContextDraft, source?: string) => void;
  onAskHelp?: (context: EditorContextDraft) => void;
  helpDisabled?: boolean;
  onRunFile?: (target: {
    filePath: string;
    line: number;
    kind: "class" | "method";
    label: string;
  }) => void;
  runBusy?: boolean;
  selectionResetKey?: number;
  preferences?: Partial<EditorPreferences>;
  supportContext?: SupportContext;
  reviewTarget?: {
    attemptId: string;
    source: "recording" | "coached";
    seq?: number;
  };
};

export default function CodeEditor({
  value,
  language = "java",
  filePath,
  workspaceFiles,
  workspaceRevision,
  monacoLanguage,
  disableLsp = false,
  readOnly = false,
  onEdit,
  diffFrom,
  label,
  revealLine,
  onDiagnostics,
  diagnosticsRetry,
  onContextChange,
  onAskHelp,
  helpDisabled = false,
  onRunFile,
  runBusy = false,
  selectionResetKey,
  preferences,
  supportContext,
  reviewTarget,
}: Props) {
  const [storedPreferences] = useEditorPreferences();
  const resolvedPreferences = useMemo(
    () =>
      preferences ? { ...storedPreferences, ...preferences } : storedPreferences,
    [storedPreferences, preferences],
  );
  const lang = languageConfig(language);
  const resolvedLabel = label ?? filePath ?? lang.filename;
  const resolvedFile = filePath ?? lang.filename;
  const editorRef = useRef<CodeEditorHandle | null>(null);
  const registry = useMemo(() => cue2codeIntelliSenseRegistry(), []);

  useRegisterReportContext(`code-editor:${lang.id}`, () => {
    const handle = editorRef.current;
    const selCtx = handle?.getSelectionContext();
    const sourceText = handle ? handle.getValue() : value;
    return {
      ...(reviewTarget?.attemptId ? { attemptId: reviewTarget.attemptId } : {}),
      codeSnapshot: {
        source: sourceText,
        language: lang.id,
        filePath: resolvedFile,
        ...(selCtx?.cursor
          ? {
              cursorLine: selCtx.cursor.line,
              cursorColumn: selCtx.cursor.column,
            }
          : {}),
        ...(selCtx?.selection?.text
          ? { selectionText: selCtx.selection.text }
          : {}),
      },
    };
  });

  const actions = useMemo<EditorActionSpec[]>(() => {
    if (!onAskHelp) return [];
    return [
      {
        id: "duo.ask-help",
        label: "Ask Cue about this code",
        keybindings: (monaco) => [
          monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyH,
        ],
        contextMenuGroupId: "navigation",
        contextMenuOrder: 1.5,
        disabled: helpDisabled,
        run: (ctx) => onAskHelp(ctx as EditorContextDraft),
      },
    ];
  }, [onAskHelp, helpDisabled]);

  return (
    <CoreCodeEditor
      registry={registry}
      value={value}
      language={lang.id}
      filePath={resolvedFile}
      workspaceFiles={workspaceFiles}
      workspaceRevision={workspaceRevision}
      monacoLanguage={monacoLanguage}
      disableLsp={disableLsp}
      readOnly={readOnly}
      actions={actions}
      onEdit={onEdit}
      diffFrom={diffFrom}
      label={resolvedLabel}
      revealLine={revealLine}
      onDiagnostics={onDiagnostics}
      diagnosticsRetry={diagnosticsRetry}
      onSelectionContext={
        onContextChange
          ? (ctx, source) => onContextChange(ctx as EditorContextDraft, source)
          : undefined
      }
      onRunTarget={onRunFile}
      runBusy={runBusy}
      selectionResetKey={selectionResetKey}
      hostContext={supportContext}
      preferences={resolvedPreferences}
      editorRef={editorRef}
      dataAttributes={{
        "data-report-region": "editor",
        "data-report-label": `Code editor (${resolvedLabel})`,
        "data-report-file": resolvedFile,
        "data-report-attempt-id": reviewTarget?.attemptId,
        ...((/(?:^|\/)(?:input\.txt|\.aoc-input)$/i.test(resolvedFile))
          ? { "data-report-redact": "block" }
          : {}),
      }}
    />
  );
}
