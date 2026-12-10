import type { IntelliSenseRegistry } from "@cue2code/intellisense";

export type EditOp = { offset: number; length: number; text: string };

export type TextSelectionRange = {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
};

export type EditorSelectionContext = {
  file: string;
  cursor: { line: number; column: number; lineText: string };
  selection?: TextSelectionRange;
};

export type EditorPreferences = {
  theme: string;
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  tabSize: number;
  perLanguageTabSize: Record<string, number>;
  wordWrap: "off" | "on" | "wordWrapColumn" | "bounded";
  minimap: boolean;
  folding: boolean;
  stickyScroll: boolean;
  inlayHints: boolean;
  spellcheck: boolean;
  formatOnSave: boolean;
};

export const DEFAULT_EDITOR_PREFERENCES: EditorPreferences = {
  theme: "c2c-dark",
  fontSize: 14,
  fontFamily: '"SFMono-Regular",Consolas,"Liberation Mono",monospace',
  lineHeight: 24,
  tabSize: 4,
  perLanguageTabSize: { javascript: 2, typescript: 2 },
  wordWrap: "off",
  minimap: false,
  folding: false,
  stickyScroll: false,
  inlayHints: true,
  spellcheck: true,
  formatOnSave: false,
};

export type EditorThemeSpec = {
  id: string;
  base: "vs" | "vs-dark" | "hc-black";
  inherit: boolean;
  rules: Array<{ token: string; foreground?: string; background?: string; fontStyle?: string }>;
  colors: Record<string, string>;
};

export type EditorActionSpec = {
  id: string;
  label: string;
  keybindings?: number[] | ((monaco: any) => number[]);
  contextMenuGroupId?: string;
  contextMenuOrder?: number;
  precondition?: string;
  disabled?: boolean;
  run: (ctx: EditorSelectionContext) => void;
};

export type EditorDecorationSpec = {
  range: {
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
  };
  className?: string;
  isWholeLine?: boolean;
  hoverMessage?: string;
  inlineClassName?: string;
};

export type CodeEditorHandle = {
  getValue: () => string;
  getSelectionContext: () => EditorSelectionContext | undefined;
  revealRange: (range: {
    startLine: number;
    startColumn: number;
    endLine?: number;
    endColumn?: number;
  }) => void;
  applyEdits: (edits: Array<{
    startLine: number;
    startColumn: number;
    endLine: number;
    endColumn: number;
    text: string;
  }>) => void;
  setDecorations: (owner: string, decorations: EditorDecorationSpec[]) => void;
  formatDocument: () => Promise<void>;
  focus: () => void;
};

export type RunTargetRequest = {
  filePath: string;
  line: number;
  kind: "class" | "method";
  label: string;
};

export type CoreCodeEditorProps = {
  registry: IntelliSenseRegistry;
  value: string;
  language: string;
  filePath?: string;
  workspaceFiles?: Record<string, string>;
  workspaceRevision?: number;
  monacoLanguage?: string;
  disableLsp?: boolean;
  readOnly?: boolean;
  preferences?: Partial<EditorPreferences>;
  customThemes?: EditorThemeSpec[];
  actions?: EditorActionSpec[];
  monacoVsPath?: string;
  spellWorkerUrl?: string;
  onEdit?: (value: string, edits: EditOp[], origin: string) => void;
  diffFrom?: string;
  label?: string;
  revealLine?: number;
  onDiagnostics?: (count: number, status: string, detail?: string) => void;
  diagnosticsRetry?: number;
  onSelectionContext?: (context: EditorSelectionContext, source?: string) => void;
  onRunTarget?: (target: RunTargetRequest) => void;
  runBusy?: boolean;
  selectionResetKey?: number;
  hostContext?: unknown;
  editorRef?: { current: CodeEditorHandle | null };
  dataAttributes?: Record<string, string | undefined>;
};
