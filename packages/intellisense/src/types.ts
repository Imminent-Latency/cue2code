export type LspPosition = { line: number; character: number };
export type LspRange = { start: LspPosition; end: LspPosition };
export type LspTextEdit = { range: LspRange; newText: string };

export type LspDiagnostic = {
  range: LspRange;
  severity: number;
  message: string;
  code?: string | number;
  source?: string;
};

export type LspCompletionItem = {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: string | { value: string };
  insertText?: string;
  insertTextFormat?: number;
  textEdit?: LspTextEdit | { replace: LspRange; newText: string };
  additionalTextEdits?: LspTextEdit[];
  sortText?: string;
  filterText?: string;
  data?: Record<string, any>;
  _autoImport?: { offset: number; text: string };
  [key: string]: any;
};

export type LspHover = {
  contents: Array<{ value: string } | string> | { value: string } | string;
  range?: LspRange;
};

export type LspSignatureHelp = {
  signatures: Array<{
    label: string;
    documentation?: string | { value: string };
    parameters?: Array<{
      label: string | [number, number];
      documentation?: string | { value: string };
    }>;
  }>;
  activeSignature?: number;
  activeParameter?: number;
};

export type LspLocation = {
  uri?: string;
  range: LspRange;
};

export type LspDocumentSymbol = {
  name: string;
  detail?: string;
  kind: number;
  range: LspRange;
  selectionRange: LspRange;
  children?: LspDocumentSymbol[];
};

export type LspCodeAction = {
  title: string;
  kind?: string;
  edits?: LspTextEdit[];
};

export type LspInlayHint = {
  position: LspPosition;
  label: string;
  kind?: number;
};

export type IntelliSenseCapabilities = {
  diagnostics: boolean;
  completion: boolean;
  completionResolve: boolean;
  hover: boolean;
  signatureHelp: boolean;
  definition: boolean;
  references: boolean;
  documentSymbols: boolean;
  codeActions: boolean;
  format: boolean;
  inlayHints: boolean;
  rename: boolean;
  semanticTokens: boolean;
};

export type CoordinateMap = {
  toEnginePosition(pos: LspPosition): LspPosition;
  toUserPosition(pos: LspPosition): LspPosition;
  toEngineRange(range: LspRange): LspRange;
  toUserRange(range: LspRange): LspRange;
  isSyntheticLine(line: number): boolean;
};

export type DocumentTransformInput = {
  text: string;
  filePath?: string;
  workspaceFiles?: Record<string, string>;
  hostContext?: unknown;
};

export type DocumentTransformResult = {
  text: string;
  map: CoordinateMap;
  meta?: Record<string, unknown>;
};

export type DocumentTransform = {
  transform(input: DocumentTransformInput): DocumentTransformResult;
};

export type ExtraLib = {
  filePath: string;
  content: string;
};

export type SnippetDef = {
  label: string;
  detail: string;
  insertText: string;
};

export type RunnableTarget = {
  line: number;
  kind: "class" | "method";
  symbol: string;
  label: string;
};

export type SpellingWord = {
  word: string;
  offset: number;
  length: number;
};

export type FallbackLspTransport = (
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<any>;

export type LanguageLspEngine = {
  readonly state: string;
  readonly detail: string;
  readonly ready: boolean;
  readonly lastError?: string;
  readonly lastVerifiedAt?: number;
  readonly listeners: Set<() => void>;
  isError: () => boolean;
  isIdle: () => boolean;
  prepare: () => Promise<void>;
  verify: (opts?: { force?: boolean; maxAgeMs?: number }) => Promise<void>;
  cooldown: (minIdleMs?: number) => void | Promise<void>;
  stop: (error?: Error) => void;
  request: (
    method: string,
    data?: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<any>;
};

export type LanguageHostHooks = {
  documentTransform?: DocumentTransform;
  extraLibs?: ExtraLib[];
  fallbackTransport?: FallbackLspTransport;
  isWorkspaceMultiFile?: (files?: Record<string, string>, filePath?: string) => boolean;
};

export type LanguageIntelligencePlugin = {
  id: string;
  label: string;
  shortLabel: string;
  monacoLanguage: string;
  extensions: string[];
  defaultFilename: string;
  defaultTabSize: number;
  defaultRulerColumn?: number;
  defaultCompleteFunctionCalls?: boolean;
  triggerCharacters: string[];
  markerOwner: string;
  diagnosticsMethod?: string;
  diagnosticsSource?: string;
  usesBuiltInMonacoCompletions?: boolean;
  usesBuiltInMonacoDiagnostics?: boolean;
  capabilities: Partial<IntelliSenseCapabilities>;
  snippets?: SnippetDef[];
  shouldOfferSnippets?: (linePrefix: string) => boolean;
  commentWordScanner?: (source: string) => SpellingWord[];
  runnableDetector?: (source: string, filePath?: string) => RunnableTarget[];
  configureMonaco?: (monaco: any, extraLibs: ExtraLib[]) => void;
  normalizeCompletionLabel?: (label: string) => string;
  postProcessCompletion?: (
    item: LspCompletionItem,
    doc: { source: string; line: number; filePath?: string },
  ) => LspCompletionItem;
  filterCodeActionMarkers?: (markers: Array<{ code?: string; source?: string }>) => boolean;
  provideCompletions?: (
    request: (method: string, data: Record<string, unknown>) => Promise<any>,
    text: string,
    position: LspPosition,
    cancelled: () => boolean,
  ) => Promise<any>;
  provideMonacoCompletions?: (
    monaco: any,
    model: any,
    position: any,
    token: any,
  ) => Promise<{ items: LspCompletionItem[]; isIncomplete?: boolean } | null>;
  resolveMonacoCompletion?: (
    monaco: any,
    item: LspCompletionItem,
    model: any,
    position: any,
    token: any,
  ) => Promise<LspCompletionItem | null>;
  transformCodeActions?: (
    source: string,
    actions: unknown,
    line: number,
    filePath?: string,
  ) => Array<{ title: string; edits: Array<{ offset?: number; text?: string; range?: LspRange; newText?: string }> }>;
  createEngine(hooks: LanguageHostHooks): LanguageLspEngine;
};
