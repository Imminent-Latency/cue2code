export type InspectedRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type HighlightPercentBox = {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
};

export type ViewportSize = {
  width: number;
  height: number;
};

export type ElementSourceLocation = {
  filePath: string;
  line?: number;
  column?: number;
  componentName?: string;
};

export type InspectedElement<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  label: string;
  selector: string;
  tagName: string;
  rect: InspectedRect;
  componentName?: string;
  componentPath?: string[];
  sourceLocation?: ElementSourceLocation;
  textSnippet?: string;
  semantic?: TSemantic;
  extra?: TExtra;
};

export type PageWorkTool = "browse" | "cursor" | "comment";

export type PageAnnotationPoint = {
  clientX: number;
  clientY: number;
  pageX: number;
  pageY: number;
  xPct: number;
  yPct: number;
};

export type PageAnnotation<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  id: string;
  number: number;
  point: PageAnnotationPoint;
  url: string;
  element?: InspectedElement<TSemantic, TExtra>;
  comment: string;
  createdAt: number;
  updatedAt: number;
};

export type PageRegionSelection<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  id: string;
  number: number;
  rect: InspectedRect;
  url: string;
  components: InspectedElement<TSemantic, TExtra>[];
  createdAt: number;
};

export type PickNavigationState = {
  /** Number of drilled-in container levels (> 0 when drilled into a component). */
  depth: number;
  /** Whether Cmd/Ctrl+Click can drill deeper from the currently hovered component. */
  canDrillIn: boolean;
  /** Whether Shift+Click can step up from the currently hovered component. */
  canAscend: boolean;
  /** Labels of drilled-in ancestor scope containers from outermost to innermost. */
  scopeTrail: string[];
};

/**
 * Structural node contract covering real DOM elements and lightweight test mocks.
 */
export type RedactableNode = {
  tagName?: string;
  value?: unknown;
  textContent?: string | null;
  style?: Record<string, string> | CSSStyleDeclaration;
  parentElement?: RedactableNode | null;
  children?: ArrayLike<RedactableNode> | RedactableNode[];
  getAttribute?: (name: string) => string | null;
  setAttribute?: (name: string, value: string) => void;
  matches?: (selector: string) => boolean;
  closest?: (selector: string) => unknown;
  querySelectorAll?: (selector: string) => ArrayLike<RedactableNode>;
};

/**
 * Declarative redaction rule applied during capture cloning and element inspection.
 * - If `test` is omitted, `selector` is matched via `matches()` / `closest()`.
 * - If `test` is provided, `candidateSelector ?? selector` prefilters candidates during
 *   root-level `querySelectorAll`, and `test(node)` determines whether a candidate is masked.
 */
export type RedactionRule = {
  selector?: string;
  candidateSelector?: string;
  test?: (node: RedactableNode) => boolean;
};

export type RedactionOptions = {
  rules?: readonly RedactionRule[];
  redactedAttribute?: string;
  placeholderText?: string;
};

export type FrameworkInspectorHooks = {
  detectComponentName?: (element: Element) => string | undefined;
  extractComponentPath?: (element: Element) => string[];
  extractSyncSourceLocation?: (element: Element) => ElementSourceLocation | undefined;
  resolveSourceLocation?: (
    element: Element,
    options?: { fetchImpl?: typeof fetch },
  ) => Promise<ElementSourceLocation | undefined>;
};

export type PageInspectorConfig<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  overlaySelector?: string;
  labelAttributes?: readonly string[];
  componentAttributes?: readonly string[];
  ignoreClassPrefixes?: readonly string[];
  detectFrameworkComponents?: boolean;
  frameworkInspector?: FrameworkInspectorHooks;
  maxHighLevelAreaRatio?: number;
  sameBoxTolerancePx?: number;
  redactionRules?: readonly RedactionRule[];
  redactedAttribute?: string;
  placeholderText?: string;
  extractSemantic?: (element: Element | null) => TSemantic | undefined;
  enrichElement?: (element: Element) => TExtra | undefined;
};

export type ScreenshotResult = {
  dataUrl?: string;
  note?: string;
};

export type ScreenshotCaptureOptions = {
  viewport: ViewportSize;
  overlaySelector?: string;
  redactionRules?: readonly RedactionRule[];
  redactedAttribute?: string;
  placeholderText?: string;
  ignoreClassNames?: readonly string[];
  backgroundColor?: string;
  scale?: number;
  quality?: number;
  libraryTimeoutMs?: number;
  timeoutMs?: number;
  maxDataUrlLength?: number;
};

export type ScreenshotAdapter = (
  options: ScreenshotCaptureOptions,
) => Promise<ScreenshotResult>;

export type PageSnapshot<TContext = Record<string, unknown>> = {
  url: string;
  pageTitle: string;
  viewport: ViewportSize;
  capturedAt: number;
  context: TContext;
  recentErrors: string[];
  screenshotDataUrl?: string;
  screenshotNote?: string;
};

export type PageToolMode<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TContext = Record<string, unknown>,
> = {
  id: string;
  label: string;
  description?: string;
  initialStep: "pick" | "compose" | "workspace";
  defaultTool?: PageWorkTool;
  /** Ordered work-mode tools enabled for this mode (also binds number keys 1..N). */
  tools?: readonly PageWorkTool[];
  defaultAttachScreenshot: boolean;
  onElementPicked?: (
    element: InspectedElement<TSemantic, TExtra> | undefined,
    snapshot: PageSnapshot<TContext> | null,
  ) => void;
};

export type PageToolSubmission<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TContext = Record<string, unknown>,
  TMeta = Record<string, unknown>,
> = {
  id: string;
  modeId: string;
  note: string;
  attachScreenshot: boolean;
  snapshot: PageSnapshot<TContext>;
  selectedElement?: InspectedElement<TSemantic, TExtra>;
  annotations: PageAnnotation<TSemantic, TExtra>[];
  meta: TMeta;
};

export type PageToolsTransport<TSubmission, TResult> = {
  id: string;
  submit: (payload: TSubmission) => Promise<TResult>;
};

export type PageToolPhase =
  | "idle"
  | "capturing"
  | "picking"
  | "workspace"
  | "composing"
  | "submitting";

export type PageToolsState<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TContext = Record<string, unknown>,
  TResult = unknown,
> = {
  phase: PageToolPhase;
  originPhase: "pick" | "compose" | "workspace" | null;
  activeModeId: string | null;
  activeTool: PageWorkTool;
  draftId?: string;
  snapshot: PageSnapshot<TContext> | null;
  selectedElement?: InspectedElement<TSemantic, TExtra>;
  hoveredElement: InspectedElement<TSemantic, TExtra> | null;
  hoveredScope: InspectedElement<TSemantic, TExtra> | null;
  pickNavigation: PickNavigationState;
  annotations: PageAnnotation<TSemantic, TExtra>[];
  activeAnnotationId: string | null;
  attachScreenshot: boolean;
  note: string;
  submitError: string;
  lastResult?: TResult;
};
