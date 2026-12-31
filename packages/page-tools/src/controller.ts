import { createErrorCollector, type ErrorCollector } from "./capture";
import { ContextRegistry, type ContextGetter } from "./context-registry";
import {
  createAnnotationAnchor,
  findReplacementElement,
  matchesAnchorIdentifiers,
  restoreAnnotationAnchor,
  saveAnnotationAnchor,
  type AnnotationAnchor,
  type SavedAnnotationAnchor,
} from "./format";
import { randomId } from "./id";
import { createPageInspector, type PageInspector } from "./inspector";
import { PageToolModeRegistry } from "./modes";
import type {
  InspectedElement,
  PageAnnotation,
  PageSnapshot,
  PageToolMode,
  PageToolsState,
  PageToolsTransport,
  PageToolSubmission,
  PageWorkTool,
  PickNavigationState,
  ScreenshotAdapter,
  ViewportSize,
} from "./types";

export type PageToolsControllerOptions<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TPart = Record<string, unknown>,
  TContext = TPart,
  TMeta = Record<string, unknown>,
  TResult = unknown,
> = {
  inspector?: PageInspector<TSemantic, TExtra>;
  screenshot?: ScreenshotAdapter;
  modes?: readonly PageToolMode<TSemantic, TExtra, TContext>[];
  mergeContext?: (parts: readonly TPart[]) => TContext;
  transport: PageToolsTransport<
    PageToolSubmission<TSemantic, TExtra, TContext, TMeta>,
    TResult
  >;
  pickingBodyClass?: string;
  commentBodyClass?: string;
  overlayRoot?: ShadowRoot | null;
  onElementPicked?: (
    element: InspectedElement<TSemantic, TExtra> | undefined,
    snapshot: PageSnapshot<TContext> | null,
    activeModeId: string | null,
  ) => void;
  onEscape?: () => boolean;
  generateId?: () => string;
  defaultTitle?: string;
};

type StateListener = () => void;

type ResolvedTarget = {
  target: Element;
  index: number;
  chain: Element[];
  defaultIndex: number;
  activeScope: Element | null;
};

const EMPTY_PICK_NAVIGATION: PickNavigationState = {
  depth: 0,
  canDrillIn: false,
  canAscend: false,
  scopeTrail: [],
};

function isEditableTarget(
  eventOrTarget: Event | EventTarget | null,
  overlayRoot?: ShadowRoot | null,
): boolean {
  if (typeof HTMLElement === "undefined" || !eventOrTarget) {
    return false;
  }
  const checkNode = (node: unknown): boolean => {
    if (!(node instanceof HTMLElement)) return false;
    const tag = node.tagName.toUpperCase();
    return (
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      node.isContentEditable
    );
  };
  if (overlayRoot?.activeElement && checkNode(overlayRoot.activeElement)) {
    return true;
  }
  if (
    typeof (eventOrTarget as Event).composedPath === "function"
  ) {
    const path = (eventOrTarget as Event).composedPath();
    if (path.length > 0 && checkNode(path[0])) return true;
    return checkNode((eventOrTarget as Event).target);
  }
  return checkNode(eventOrTarget);
}

function renumberAnnotations<TSemantic, TExtra>(
  items: readonly PageAnnotation<TSemantic, TExtra>[],
): PageAnnotation<TSemantic, TExtra>[] {
  return items.map((item, idx) =>
    item.number === idx + 1 ? item : { ...item, number: idx + 1 },
  );
}

export class PageToolsController<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
  TPart = Record<string, unknown>,
  TContext = TPart,
  TMeta = Record<string, unknown>,
  TResult = unknown,
> {
  readonly inspector: PageInspector<TSemantic, TExtra>;
  readonly modes: PageToolModeRegistry<TSemantic, TExtra, TContext>;
  readonly contexts: ContextRegistry<TPart, TContext>;
  readonly errors: ErrorCollector;

  private readonly screenshot?: ScreenshotAdapter;
  private readonly transport: PageToolsTransport<
    PageToolSubmission<TSemantic, TExtra, TContext, TMeta>,
    TResult
  >;
  private readonly pickingBodyClass: string;
  private readonly commentBodyClass: string;
  private readonly overlayRoot?: ShadowRoot | null;
  private readonly onElementPicked?: PageToolsControllerOptions<
    TSemantic,
    TExtra,
    TPart,
    TContext,
    TMeta,
    TResult
  >["onElementPicked"];
  private readonly onEscape?: () => boolean;
  private readonly generateId: () => string;
  private readonly defaultTitle: string;

  private readonly listeners = new Set<StateListener>();
  private state: PageToolsState<TSemantic, TExtra, TContext, TResult> = {
    phase: "idle",
    originPhase: null,
    activeModeId: null,
    activeTool: "cursor",
    draftId: undefined,
    snapshot: null,
    selectedElement: undefined,
    hoveredElement: null,
    hoveredScope: null,
    pickNavigation: EMPTY_PICK_NAVIGATION,
    annotations: [],
    activeAnnotationId: null,
    attachScreenshot: false,
    note: "",
    submitError: "",
    lastResult: undefined,
  };

  private captureSeq = 0;
  private attachedWin: Window | null = null;
  private attachedDoc: Document | null = null;
  private detachErrors: (() => void) | null = null;
  private detachPicker: (() => void) | null = null;

  private scopeStack: Element[] = [];
  private ascendTarget: Element | null = null;
  private lastPointer: { x: number; y: number } | null = null;
  private lastContextMenuDrillAt = 0;
  private annotationAnchors = new Map<string, AnnotationAnchor>();

  constructor(
    options: PageToolsControllerOptions<
      TSemantic,
      TExtra,
      TPart,
      TContext,
      TMeta,
      TResult
    >,
  ) {
    this.inspector = options.inspector ?? createPageInspector<TSemantic, TExtra>();
    this.modes = new PageToolModeRegistry(options.modes ?? []);
    this.contexts = new ContextRegistry<TPart, TContext>(options.mergeContext);
    this.errors = createErrorCollector();
    this.screenshot = options.screenshot;
    this.transport = options.transport;
    this.pickingBodyClass = options.pickingBodyClass ?? "page-tool-picking-active";
    this.commentBodyClass = options.commentBodyClass ?? "page-tool-comment-active";
    this.overlayRoot = options.overlayRoot;
    this.onElementPicked = options.onElementPicked;
    this.onEscape = options.onEscape;
    this.generateId = options.generateId ?? randomId;
    this.defaultTitle = options.defaultTitle ?? "";
  }

  getState = (): PageToolsState<TSemantic, TExtra, TContext, TResult> => {
    return this.state;
  };

  subscribe = (listener: StateListener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(
    patch:
      | Partial<PageToolsState<TSemantic, TExtra, TContext, TResult>>
      | ((
          prev: PageToolsState<TSemantic, TExtra, TContext, TResult>,
        ) => Partial<PageToolsState<TSemantic, TExtra, TContext, TResult>>),
  ): void {
    const partial = typeof patch === "function" ? patch(this.state) : patch;
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private resetPickNavigation(): void {
    this.scopeStack = [];
    this.ascendTarget = null;
    this.lastPointer = null;
  }

  private clearAnnotations(): void {
    this.annotationAnchors.clear();
  }

  private currentViewport(): ViewportSize {
    const win = this.attachedWin ?? (typeof window !== "undefined" ? window : null);
    if (win) {
      return { width: win.innerWidth, height: win.innerHeight };
    }
    if (this.state.snapshot?.viewport) {
      return this.state.snapshot.viewport;
    }
    return { width: 1280, height: 800 };
  }

  private resolveTargetAtPoint(
    x: number,
    y: number,
    baseOverride?: "deepest" | "high-level",
  ): ResolvedTarget | null {
    const result = this.inspector.getComponentChainAtPoint(
      x,
      y,
      undefined,
      this.currentViewport(),
    );
    if (!result || result.chain.length === 0) return null;
    const { chain, defaultIndex } = result;
    const baseMode =
      baseOverride ??
      (this.state.phase === "workspace" && this.state.activeTool === "comment"
        ? "deepest"
        : "high-level");
    const baseIndex = baseMode === "deepest" ? chain.length - 1 : defaultIndex;

    if (this.ascendTarget) {
      const ascendIdx = chain.indexOf(this.ascendTarget);
      if (ascendIdx >= 0) {
        return {
          target: chain[ascendIdx]!,
          index: ascendIdx,
          chain,
          defaultIndex: baseIndex,
          activeScope: null,
        };
      }
      this.ascendTarget = null;
    }

    if (this.scopeStack.length > 0) {
      for (let i = this.scopeStack.length - 1; i >= 0; i--) {
        const scopeEl = this.scopeStack[i]!;
        const scopeIdx = chain.indexOf(scopeEl);
        if (scopeIdx >= 0) {
          const targetIdx = Math.min(scopeIdx + 1, chain.length - 1);
          return {
            target: chain[targetIdx]!,
            index: targetIdx,
            chain,
            defaultIndex: baseIndex,
            activeScope: scopeEl,
          };
        }
      }
      const fallbackScope = this.scopeStack[this.scopeStack.length - 1] ?? null;
      return {
        target: chain[baseIndex]!,
        index: baseIndex,
        chain,
        defaultIndex: baseIndex,
        activeScope: fallbackScope,
      };
    }

    return {
      target: chain[baseIndex]!,
      index: baseIndex,
      chain,
      defaultIndex: baseIndex,
      activeScope: null,
    };
  }

  private buildScopeTrail(): string[] {
    return this.scopeStack.map((el) => this.inspector.inspectElement(el).label);
  }

  private syncHoverAtPoint(x: number, y: number): void {
    const resolved = this.resolveTargetAtPoint(x, y);
    const hoveredElement = resolved
      ? this.inspector.inspectElement(resolved.target)
      : null;
    const activeScope =
      this.scopeStack.length > 0
        ? (resolved?.activeScope ?? this.scopeStack[this.scopeStack.length - 1] ?? null)
        : null;
    const hoveredScope = activeScope
      ? this.inspector.inspectElement(activeScope)
      : null;
    const pickNavigation: PickNavigationState = {
      depth: this.scopeStack.length,
      canDrillIn: Boolean(resolved && resolved.index < resolved.chain.length - 1),
      canAscend: Boolean(
        this.scopeStack.length > 0 || (resolved && resolved.index > 0),
      ),
      scopeTrail: this.scopeStack.length > 0 ? this.buildScopeTrail() : [],
    };

    this.setState({ hoveredElement, hoveredScope, pickNavigation });
  }

  drillIntoPoint = (x: number, y: number): boolean => {
    this.lastPointer = { x, y };
    const resolved = this.resolveTargetAtPoint(x, y);
    if (!resolved || resolved.index >= resolved.chain.length - 1) {
      return false;
    }

    if (
      this.state.phase === "workspace" &&
      this.state.activeTool === "comment"
    ) {
      const nextIdx = resolved.index + 1;
      this.ascendTarget =
        nextIdx >= resolved.chain.length - 1 ? null : resolved.chain[nextIdx]!;
      this.syncHoverAtPoint(x, y);
      return true;
    }

    this.ascendTarget = null;
    const top = this.scopeStack[this.scopeStack.length - 1];
    if (top !== resolved.target) {
      let parentPos = -1;
      for (let i = this.scopeStack.length - 1; i >= 0; i--) {
        const idxInChain = resolved.chain.indexOf(this.scopeStack[i]!);
        if (idxInChain >= 0 && idxInChain < resolved.index) {
          parentPos = i;
          break;
        }
      }
      if (parentPos >= 0) {
        this.scopeStack = [...this.scopeStack.slice(0, parentPos + 1), resolved.target];
      } else {
        this.scopeStack = [resolved.target];
      }
    }

    this.syncHoverAtPoint(x, y);
    return true;
  };

  ascendAtPoint = (x?: number, y?: number): boolean => {
    const px = x ?? this.lastPointer?.x;
    const py = y ?? this.lastPointer?.y;
    if (px !== undefined && py !== undefined) {
      this.lastPointer = { x: px, y: py };
    }

    if (this.scopeStack.length > 0) {
      this.scopeStack = this.scopeStack.slice(0, -1);
      this.ascendTarget = null;
      if (px !== undefined && py !== undefined) {
        this.syncHoverAtPoint(px, py);
      } else {
        const activeScope =
          this.scopeStack.length > 0
            ? this.scopeStack[this.scopeStack.length - 1]!
            : null;
        this.setState({
          hoveredScope: activeScope
            ? this.inspector.inspectElement(activeScope)
            : null,
          pickNavigation: {
            depth: this.scopeStack.length,
            canDrillIn: false,
            canAscend: this.scopeStack.length > 0,
            scopeTrail: this.scopeStack.length > 0 ? this.buildScopeTrail() : [],
          },
        });
      }
      return true;
    }

    if (px !== undefined && py !== undefined) {
      const resolved = this.resolveTargetAtPoint(px, py);
      if (resolved && resolved.index > 0) {
        this.ascendTarget = resolved.chain[resolved.index - 1]!;
        this.syncHoverAtPoint(px, py);
        return true;
      }
    }

    return false;
  };

  resetPickScope = (): void => {
    this.scopeStack = [];
    this.ascendTarget = null;
    if (this.lastPointer) {
      this.syncHoverAtPoint(this.lastPointer.x, this.lastPointer.y);
      return;
    }
    this.setState({
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
    });
  };

  private closeActiveAnnotation(discardIfEmpty = true): void {
    const activeId = this.state.activeAnnotationId;
    if (!activeId) return;
    const existing = this.state.annotations.find((a) => a.id === activeId);
    if (discardIfEmpty && existing && !existing.comment.trim()) {
      this.annotationAnchors.delete(activeId);
      const remaining = renumberAnnotations(
        this.state.annotations.filter((a) => a.id !== activeId),
      );
      this.setState({ annotations: remaining, activeAnnotationId: null });
      return;
    }
    this.setState({ activeAnnotationId: null });
  }

  getAnnotationAnchor = (id: string): AnnotationAnchor | undefined => {
    return this.annotationAnchors.get(id);
  };

  getSavedAnchor = (id: string): SavedAnnotationAnchor | undefined => {
    const anchor = this.annotationAnchors.get(id);
    return anchor && saveAnnotationAnchor(anchor);
  };

  /**
   * Replaces the pins with stored ones. A pin already on the page keeps its live element,
   * and the open pin stays open if it is still in the list.
   */
  restoreAnnotations = (
    items: readonly {
      annotation: PageAnnotation<TSemantic, TExtra>;
      anchor?: SavedAnnotationAnchor;
    }[],
  ): void => {
    const annotations = renumberAnnotations(items.map((item) => item.annotation));
    const ids = new Set(annotations.map((a) => a.id));
    for (const id of [...this.annotationAnchors.keys()]) {
      if (!ids.has(id)) this.annotationAnchors.delete(id);
    }
    for (const { annotation, anchor } of items) {
      if (anchor && !this.annotationAnchors.has(annotation.id)) {
        this.annotationAnchors.set(
          annotation.id,
          restoreAnnotationAnchor(anchor, this.inspector.isTextProtected),
        );
      }
    }
    this.reattachAnnotations(annotations);
    this.setState((prev) => ({
      annotations,
      activeAnnotationId:
        prev.activeAnnotationId && ids.has(prev.activeAnnotationId)
          ? prev.activeAnnotationId
          : null,
    }));
  };

  /** Frameworks can reuse a connected node for a different control. */
  reattachAnnotations = (
    annotations: readonly PageAnnotation<TSemantic, TExtra>[] = this.state.annotations,
  ): void => {
    for (const annotation of annotations) {
      const anchor = this.annotationAnchors.get(annotation.id);
      if (!anchor) continue;
      if (anchor.element?.isConnected && matchesAnchorIdentifiers(anchor.element, anchor.identity)) {
        continue;
      }
      const element = findReplacementElement(
        anchor,
        annotation.element?.selector,
        anchor.element?.ownerDocument ?? this.attachedDoc ?? undefined,
      );
      if (element) {
        this.annotationAnchors.set(
          annotation.id,
          createAnnotationAnchor(
            element,
            anchor.offsetXRatio,
            anchor.offsetYRatio,
            this.inspector.isTextProtected,
          ),
        );
      } else if (anchor.element?.isConnected) {
        anchor.element = null;
      }
    }
  };

  setActiveAnnotation = (
    id: string | null,
    opts: { discardPreviousIfEmpty?: boolean } = {},
  ): void => {
    const discard = opts.discardPreviousIfEmpty ?? true;
    const prevId = this.state.activeAnnotationId;
    if (prevId && prevId !== id) {
      const existing = this.state.annotations.find((a) => a.id === prevId);
      if (discard && existing && !existing.comment.trim()) {
        this.annotationAnchors.delete(prevId);
        const remaining = renumberAnnotations(
          this.state.annotations.filter((a) => a.id !== prevId),
        );
        this.setState({
          annotations: remaining,
          activeAnnotationId: remaining.some((a) => a.id === id) ? id : null,
        });
        return;
      }
    }
    this.setState({ activeAnnotationId: id });
  };

  addAnnotationAtPoint = (
    x: number,
    y: number,
    opts: { mode?: "deepest" | "hierarchical" } = {},
  ): PageAnnotation<TSemantic, TExtra> => {
    this.closeActiveAnnotation(true);

    const win = this.attachedWin ?? (typeof window !== "undefined" ? window : null);
    const scrollX = win ? win.scrollX || 0 : 0;
    const scrollY = win ? win.scrollY || 0 : 0;
    const viewport = this.currentViewport();
    const vw = Math.max(1, viewport.width);
    const vh = Math.max(1, viewport.height);

    const mode =
      opts.mode ?? (this.state.activeTool === "comment" ? "deepest" : "hierarchical");
    let target: Element | undefined;
    let element: InspectedElement<TSemantic, TExtra> | undefined;
    if (mode === "deepest") {
      const resolved = this.resolveTargetAtPoint(x, y, "deepest");
      if (resolved) {
        target = resolved.target;
        element = this.inspector.inspectElement(target);
      } else {
        const hit = this.inspector.inspectElementAtPoint(x, y);
        target = hit?.target;
        element = hit?.info;
      }
    } else {
      const resolved = this.resolveTargetAtPoint(x, y, "high-level");
      target = resolved?.target;
      element = target ? this.inspector.inspectElement(target) : undefined;
    }
    const id = this.generateId();
    const now = Date.now();

    if (target) {
      try {
        const r = target.getBoundingClientRect() as Partial<DOMRect>;
        const left = typeof r.left === "number" ? r.left : (r.x ?? 0);
        const top = typeof r.top === "number" ? r.top : (r.y ?? 0);
        const w = typeof r.width === "number" ? r.width : 0;
        const h = typeof r.height === "number" ? r.height : 0;
        if (w > 0 && h > 0) {
          this.annotationAnchors.set(
            id,
            createAnnotationAnchor(
              target,
              Math.max(0, Math.min(1, (x - left) / w)),
              Math.max(0, Math.min(1, (y - top) / h)),
              this.inspector.isTextProtected,
            ),
          );
        }
      } catch {
        /* Skip anchor if element rect cannot be read. */
      }
    }

    const annotation: PageAnnotation<TSemantic, TExtra> = {
      id,
      number: this.state.annotations.length + 1,
      point: {
        clientX: Math.round(x),
        clientY: Math.round(y),
        pageX: Math.round(x + scrollX),
        pageY: Math.round(y + scrollY),
        xPct: Number(((Math.max(0, Math.min(vw, x)) / vw) * 100).toFixed(2)),
        yPct: Number(((Math.max(0, Math.min(vh, y)) / vh) * 100).toFixed(2)),
      },
      url: win ? win.location.href : (this.state.snapshot?.url ?? ""),
      ...(element ? { element } : {}),
      comment: "",
      createdAt: now,
      updatedAt: now,
    };

    this.setState((prev) => ({
      annotations: [...prev.annotations, annotation],
      activeAnnotationId: id,
    }));

    if (target) {
      void this.inspector.resolveSourceLocation(target).then((sourceLocation) => {
        if (!sourceLocation) return;
        this.setState((prev) => {
          const idx = prev.annotations.findIndex((a) => a.id === id);
          if (idx === -1) return {};
          const current = prev.annotations[idx]!;
          if (!current.element) return {};
          const updated = [...prev.annotations];
          updated[idx] = {
            ...current,
            element: {
              ...current.element,
              sourceLocation,
            },
          };
          return { annotations: updated };
        });
      });
    }

    return annotation;
  };

  updateAnnotationComment = (id: string, comment: string): void => {
    const now = Date.now();
    this.setState((prev) => {
      const idx = prev.annotations.findIndex((a) => a.id === id);
      if (idx === -1) return {};
      const updated = [...prev.annotations];
      updated[idx] = { ...prev.annotations[idx]!, comment, updatedAt: now };
      return { annotations: updated };
    });
  };

  removeAnnotation = (id: string): void => {
    this.annotationAnchors.delete(id);
    this.setState((prev) => {
      const remaining = renumberAnnotations(
        prev.annotations.filter((a) => a.id !== id),
      );
      return {
        annotations: remaining,
        activeAnnotationId:
          prev.activeAnnotationId === id ? null : prev.activeAnnotationId,
      };
    });
  };

  setWorkTool = (tool: PageWorkTool): void => {
    const modeTools = this.state.activeModeId
      ? this.modes.get(this.state.activeModeId)?.tools
      : undefined;
    if (modeTools && !modeTools.includes(tool)) {
      return;
    }
    if (this.state.phase !== "workspace") {
      this.setState({ activeTool: tool });
      return;
    }
    if (this.state.activeTool === tool) {
      return;
    }
    this.resetPickNavigation();
    this.setState({
      activeTool: tool,
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
    });
    this.bindWorkspaceListeners();
  };

  proceedToComposeFromWorkspace = (): void => {
    if (this.state.phase !== "workspace") return;
    this.closeActiveAnnotation(true);
    this.unbindPickerListeners();
    const hasPins = this.state.annotations.length > 0;
    const baseSnapshot = this.state.snapshot ?? this.collectSnapshot();

    if (this.screenshot && !baseSnapshot.screenshotDataUrl) {
      const seq = ++this.captureSeq;
      this.setState({
        phase: "capturing",
        originPhase: "workspace",
        snapshot: baseSnapshot,
        hoveredElement: null,
        hoveredScope: null,
        pickNavigation: EMPTY_PICK_NAVIGATION,
        attachScreenshot: hasPins,
      });
      void this.runScreenshotCapture(baseSnapshot, seq, "composing", hasPins);
      return;
    }

    this.setState({
      phase: "composing",
      originPhase: "workspace",
      snapshot: baseSnapshot,
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
      attachScreenshot: hasPins && Boolean(baseSnapshot.screenshotDataUrl),
    });
  };

  returnToWorkspaceFromComposing = (): void => {
    if (this.state.phase !== "composing") return;
    this.resetPickNavigation();
    this.setState({
      phase: "workspace",
      originPhase: "workspace",
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
      submitError: "",
    });
    this.bindWorkspaceListeners();
  };

  attachWindow(win?: Window, doc?: Document): () => void {
    const resolvedWin = win ?? (typeof window !== "undefined" ? window : null);
    const resolvedDoc = doc ?? (typeof document !== "undefined" ? document : null);
    if (this.attachedWin || this.detachPicker) this.detachWindowOnly();
    this.attachedWin = resolvedWin;
    this.attachedDoc = resolvedDoc;
    if (resolvedWin) {
      this.detachErrors = this.errors.attach(resolvedWin);
      if (this.state.phase === "picking") {
        this.bindPickerListeners();
      } else if (this.state.phase === "workspace") {
        this.bindWorkspaceListeners();
      }
    }
    return () => {
      if (this.attachedWin === resolvedWin) {
        this.detachWindowOnly();
      }
    };
  }

  private detachWindowOnly(): void {
    this.captureSeq++;
    this.unbindPickerListeners();
    this.detachErrors?.();
    this.detachErrors = null;
    this.attachedWin = null;
    this.attachedDoc = null;
    if (this.state.phase === "capturing") {
      // Keep the draft usable if the controller is mounted again.
      this.setState({ phase: "composing", attachScreenshot: false });
    }
  }

  private bindPointerInterceptors(
    onPlainClick: (e: MouseEvent) => void,
    bodyClass: string,
    onKeyDown: (e: KeyboardEvent) => void,
  ): void {
    this.unbindPickerListeners();
    const win = this.attachedWin ?? (typeof window !== "undefined" ? window : null);
    const doc = this.attachedDoc ?? (typeof document !== "undefined" ? document : null);
    if (!win || !doc) return;

    const overlaySelector = this.inspector.config.overlaySelector;
    const ignorePointerEvent = (e: Event): boolean => {
      if (e.isTrusted === false) return true;
      if (!overlaySelector || typeof Element === "undefined") return false;
      const target = e.target;
      if (target instanceof Element && target.closest(overlaySelector)) {
        return true;
      }
      if (typeof e.composedPath === "function") {
        for (const node of e.composedPath()) {
          if (node instanceof Element && node.closest?.(overlaySelector)) {
            return true;
          }
        }
      }
      return false;
    };

    const onMove = (e: MouseEvent) => {
      if (ignorePointerEvent(e)) return;
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.syncHoverAtPoint(e.clientX, e.clientY);
    };

    const onPress = (e: MouseEvent) => {
      if (ignorePointerEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };

    const onContextMenu = (e: MouseEvent) => {
      if (ignorePointerEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.ctrlKey && !e.metaKey && !e.shiftKey) {
        this.lastContextMenuDrillAt = Date.now();
        this.drillIntoPoint(e.clientX, e.clientY);
      }
    };

    const onClick = (e: MouseEvent) => {
      if (ignorePointerEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
      (e as MouseEvent & { stopImmediatePropagation?: () => void })
        .stopImmediatePropagation?.();

      if (e.ctrlKey && Date.now() - this.lastContextMenuDrillAt < 80) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
        this.drillIntoPoint(e.clientX, e.clientY);
        return;
      }
      if (e.shiftKey && !e.metaKey && !e.ctrlKey) {
        this.ascendAtPoint(e.clientX, e.clientY);
        return;
      }
      onPlainClick(e);
    };

    doc.body?.classList.remove(this.pickingBodyClass, this.commentBodyClass);
    if (bodyClass) doc.body?.classList.add(bodyClass);
    win.addEventListener("pointermove", onMove, true);
    win.addEventListener("mouseover", onMove, true);
    // Page editors can grab focus on pointerdown before a pin is placed.
    if (this.state.activeTool === "comment") {
      win.addEventListener("pointerdown", onPress, true);
      // Some menus act on the release, even when they never saw the press.
      win.addEventListener("pointerup", onPress, true);
    }
    win.addEventListener("mousedown", onPress, true);
    win.addEventListener("mouseup", onPress, true);
    win.addEventListener("contextmenu", onContextMenu, true);
    win.addEventListener("click", onClick, true);
    win.addEventListener("keydown", onKeyDown, true);

    this.detachPicker = () => {
      doc.body?.classList.remove(this.pickingBodyClass, this.commentBodyClass);
      win.removeEventListener("pointermove", onMove, true);
      win.removeEventListener("mouseover", onMove, true);
      win.removeEventListener("pointerdown", onPress, true);
      win.removeEventListener("pointerup", onPress, true);
      win.removeEventListener("mousedown", onPress, true);
      win.removeEventListener("mouseup", onPress, true);
      win.removeEventListener("contextmenu", onContextMenu, true);
      win.removeEventListener("click", onClick, true);
      win.removeEventListener("keydown", onKeyDown, true);
    };
  }

  private bindPickerListeners(): void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isTrusted === false) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.cancel();
      }
    };

    this.bindPointerInterceptors(
      (e) => {
        const resolved = this.resolveTargetAtPoint(e.clientX, e.clientY);
        const target = resolved?.target;
        const picked = target ? this.inspector.inspectElement(target) : undefined;
        const modeId = this.state.activeModeId;
        const snapshot = this.state.snapshot;
        const selectionSeq = ++this.captureSeq;
        this.resetPickNavigation();
        this.unbindPickerListeners();
        this.setState({
          selectedElement: picked,
          hoveredElement: null,
          hoveredScope: null,
          pickNavigation: EMPTY_PICK_NAVIGATION,
          phase: "composing",
        });
        if (modeId) {
          this.modes.get(modeId)?.onElementPicked?.(picked, snapshot);
        }
        this.onElementPicked?.(picked, snapshot, modeId);
        if (target) {
          void this.inspector.resolveSourceLocation(target).then((sourceLocation) => {
            if (!sourceLocation || this.captureSeq !== selectionSeq) return;
            this.setState((prev) => {
              if (!prev.selectedElement) return {};
              return {
                selectedElement: {
                  ...prev.selectedElement,
                  sourceLocation,
                },
              };
            });
          });
        }
      },
      this.pickingBodyClass,
      onKeyDown,
    );
  }

  /** What Escape does, for hosts whose text boxes keep their keys to themselves. */
  escapeWorkspace = (): void => {
    if (this.onEscape?.()) return;
    if (this.state.activeAnnotationId) {
      this.setActiveAnnotation(null, { discardPreviousIfEmpty: true });
    } else {
      this.cancel();
    }
  };

  private bindWorkspaceListeners(): void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isTrusted === false) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.escapeWorkspace();
        return;
      }
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        isEditableTarget(e, this.overlayRoot)
      ) {
        return;
      }
      const modeTools: readonly PageWorkTool[] =
        (this.state.activeModeId
          ? this.modes.get(this.state.activeModeId)?.tools
          : undefined) ?? ["browse", "cursor", "comment"];
      const key = e.key.toLowerCase();
      if (key >= "1" && key <= "9") {
        const indexedTool = modeTools[Number(key) - 1];
        if (indexedTool) {
          e.preventDefault();
          this.setWorkTool(indexedTool);
        }
        return;
      }
      const letterTool: PageWorkTool | undefined =
        key === "v"
          ? "browse"
          : key === "s"
            ? "cursor"
            : key === "c"
              ? "comment"
              : undefined;
      if (letterTool && modeTools.includes(letterTool)) {
        e.preventDefault();
        this.setWorkTool(letterTool);
      }
    };

    if (this.state.activeTool === "browse") {
      this.unbindPickerListeners();
      const win = this.attachedWin ?? (typeof window !== "undefined" ? window : null);
      const doc = this.attachedDoc ?? (typeof document !== "undefined" ? document : null);
      if (!win || !doc) return;
      doc.body?.classList.remove(this.pickingBodyClass, this.commentBodyClass);
      win.addEventListener("keydown", onKeyDown, true);
      this.detachPicker = () => {
        doc.body?.classList.remove(this.pickingBodyClass, this.commentBodyClass);
        win.removeEventListener("keydown", onKeyDown, true);
      };
      return;
    }

    if (this.state.activeTool === "comment") {
      this.bindPointerInterceptors(
        (e) => {
          this.addAnnotationAtPoint(e.clientX, e.clientY, { mode: "deepest" });
          this.ascendTarget = null;
          this.setState({
            hoveredElement: null,
            hoveredScope: null,
            pickNavigation: EMPTY_PICK_NAVIGATION,
          });
        },
        this.commentBodyClass,
        onKeyDown,
      );
      return;
    }

    this.bindPointerInterceptors(
      (e) => {
        this.addAnnotationAtPoint(e.clientX, e.clientY, { mode: "hierarchical" });
      },
      this.pickingBodyClass,
      onKeyDown,
    );
  }

  private unbindPickerListeners(): void {
    this.detachPicker?.();
    this.detachPicker = null;
  }

  registerContext = (id: string, getter: ContextGetter<TPart>): (() => void) => {
    return this.contexts.register(id, getter);
  };

  registerMode = (mode: PageToolMode<TSemantic, TExtra, TContext>): (() => void) => {
    return this.modes.register(mode);
  };

  unregisterMode = (id: string): boolean => {
    return this.modes.unregister(id);
  };

  listModes = (): PageToolMode<TSemantic, TExtra, TContext>[] => {
    return this.modes.list();
  };

  collectSnapshot = (): PageSnapshot<TContext> => {
    const win = this.attachedWin ?? (typeof window !== "undefined" ? window : undefined);
    const doc = this.attachedDoc ?? (typeof document !== "undefined" ? document : undefined);
    return {
      url: win ? win.location.href : "",
      pageTitle: doc ? doc.title || this.defaultTitle : this.defaultTitle,
      viewport: {
        width: win ? win.innerWidth : 1280,
        height: win ? win.innerHeight : 800,
      },
      capturedAt: Date.now(),
      context: this.contexts.collect(),
      recentErrors: this.errors.list(),
    };
  };

  private async runScreenshotCapture(
    snapshot: PageSnapshot<TContext>,
    seq: number,
    nextPhase: "picking" | "composing" = "picking",
    attachScreenshotOverride?: boolean,
  ): Promise<void> {
    const shot = this.screenshot
      ? await this.screenshot({
          viewport: snapshot.viewport,
          overlaySelector: this.inspector.config.overlaySelector,
          redactionRules: this.inspector.config.redactionRules,
          redactedAttribute: this.inspector.config.redactedAttribute,
          placeholderText: this.inspector.config.placeholderText,
        })
      : { note: "Screenshot capture not configured." };

    if (seq !== this.captureSeq) return;

    this.resetPickNavigation();
    this.setState((prev) => ({
      snapshot: prev.snapshot
        ? {
            ...prev.snapshot,
            ...(shot.dataUrl ? { screenshotDataUrl: shot.dataUrl } : {}),
            ...(shot.note ? { screenshotNote: shot.note } : {}),
          }
        : null,
      phase: nextPhase,
      ...(attachScreenshotOverride !== undefined
        ? { attachScreenshot: attachScreenshotOverride && Boolean(shot.dataUrl) }
        : {}),
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
    }));
    if (nextPhase === "picking" && seq === this.captureSeq) {
      this.bindPickerListeners();
    }
  }

  private resolveModeTool(
    mode: PageToolMode<TSemantic, TExtra, TContext>,
    preferred?: PageWorkTool,
    fallback: PageWorkTool = "cursor",
  ): PageWorkTool {
    const allowed = mode.tools;
    const candidates = [preferred, mode.defaultTool, fallback];
    if (!allowed || allowed.length === 0) {
      return candidates.find((t): t is PageWorkTool => Boolean(t)) ?? "cursor";
    }
    for (const candidate of candidates) {
      if (candidate && allowed.includes(candidate)) {
        return candidate;
      }
    }
    return allowed[0]!;
  }

  startMode = (modeId: string): void => {
    if (this.state.phase !== "idle") return;
    const mode = this.modes.get(modeId);
    if (!mode) return;

    const baseSnapshot = this.collectSnapshot();
    const draftId = this.generateId();
    const seq = ++this.captureSeq;
    const initialTool = this.resolveModeTool(mode);
    this.resetPickNavigation();
    this.clearAnnotations();

    if (mode.initialStep === "pick") {
      this.setState({
        phase: "capturing",
        originPhase: "pick",
        activeModeId: mode.id,
        activeTool: initialTool,
        draftId,
        snapshot: baseSnapshot,
        selectedElement: undefined,
        hoveredElement: null,
        hoveredScope: null,
        pickNavigation: EMPTY_PICK_NAVIGATION,
        annotations: [],
        activeAnnotationId: null,
        attachScreenshot: mode.defaultAttachScreenshot,
        note: "",
        submitError: "",
      });
      void this.runScreenshotCapture(baseSnapshot, seq, "picking");
      return;
    }

    if (mode.initialStep === "workspace") {
      this.setState({
        phase: "workspace",
        originPhase: "workspace",
        activeModeId: mode.id,
        activeTool: initialTool,
        draftId,
        snapshot: baseSnapshot,
        selectedElement: undefined,
        hoveredElement: null,
        hoveredScope: null,
        pickNavigation: EMPTY_PICK_NAVIGATION,
        annotations: [],
        activeAnnotationId: null,
        attachScreenshot: mode.defaultAttachScreenshot,
        note: "",
        submitError: "",
      });
      this.bindWorkspaceListeners();
      return;
    }

    this.setState({
      phase: "composing",
      originPhase: "compose",
      activeModeId: mode.id,
      activeTool: initialTool,
      draftId,
      snapshot: baseSnapshot,
      selectedElement: undefined,
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
      annotations: [],
      activeAnnotationId: null,
      attachScreenshot: mode.defaultAttachScreenshot,
      note: "",
      submitError: "",
    });
  };

  pickElementFromComposing = (): void => {
    if (this.state.phase === "submitting" || !this.state.snapshot) return;
    const snapshot = this.state.snapshot;
    this.resetPickNavigation();
    if (snapshot.screenshotDataUrl) {
      this.setState({
        hoveredElement: null,
        hoveredScope: null,
        pickNavigation: EMPTY_PICK_NAVIGATION,
        attachScreenshot: true,
        phase: "picking",
      });
      this.bindPickerListeners();
      return;
    }

    const seq = ++this.captureSeq;
    this.setState({
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
      attachScreenshot: true,
      phase: "capturing",
    });
    void this.runScreenshotCapture(snapshot, seq, "picking");
  };

  selectWholePage = (): void => {
    if (this.state.phase === "submitting") return;
    this.captureSeq++;
    this.resetPickNavigation();
    this.unbindPickerListeners();
    this.setState({
      selectedElement: undefined,
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
      phase: "composing",
    });
  };

  switchMode = (
    modeId: string,
    opts: {
      clearSelection?: boolean;
      attachScreenshot?: boolean;
      phase?: "picking" | "workspace" | "composing";
      tool?: PageWorkTool;
    } = {},
  ): void => {
    if (this.state.phase === "submitting") return;
    const mode = this.modes.get(modeId);
    if (!mode) return;

    const nextPhase = opts.phase ?? this.state.phase;
    const nextTool = this.resolveModeTool(
      mode,
      opts.tool,
      this.state.activeTool,
    );
    if (nextPhase !== "picking" && nextPhase !== "workspace") {
      this.captureSeq++;
      this.resetPickNavigation();
      this.unbindPickerListeners();
    } else if (nextPhase === "workspace") {
      this.captureSeq++;
      this.resetPickNavigation();
    }

    this.setState((prev) => ({
      activeModeId: mode.id,
      activeTool: nextTool,
      originPhase:
        nextPhase === "workspace"
          ? "workspace"
          : nextPhase === "picking"
            ? "pick"
            : prev.originPhase,
      selectedElement: opts.clearSelection ? undefined : prev.selectedElement,
      hoveredElement: null,
      hoveredScope: nextPhase === "picking" ? prev.hoveredScope : null,
      pickNavigation:
        nextPhase === "picking" ? prev.pickNavigation : EMPTY_PICK_NAVIGATION,
      attachScreenshot:
        opts.attachScreenshot !== undefined
          ? opts.attachScreenshot
          : prev.attachScreenshot,
      phase: nextPhase,
    }));
    if (nextPhase === "picking") {
      this.bindPickerListeners();
    } else if (nextPhase === "workspace") {
      this.bindWorkspaceListeners();
    }
  };

  setNote = (note: string): void => {
    this.setState({ note });
  };

  setAttachScreenshot = (attachScreenshot: boolean): void => {
    this.setState({ attachScreenshot });
  };

  clearSelectedElement = (): void => {
    this.setState({ selectedElement: undefined });
  };

  regenerateDraftId = (): string => {
    const next = this.generateId();
    this.setState({ draftId: next });
    return next;
  };

  clearLastResult = (): void => {
    this.setState({ lastResult: undefined });
  };

  cancel = (): void => {
    if (this.state.phase === "submitting") return;
    this.captureSeq++;
    this.resetPickNavigation();
    this.clearAnnotations();
    this.unbindPickerListeners();
    this.setState({
      phase: "idle",
      originPhase: null,
      activeModeId: null,
      activeTool: "cursor",
      draftId: undefined,
      snapshot: null,
      selectedElement: undefined,
      hoveredElement: null,
      hoveredScope: null,
      pickNavigation: EMPTY_PICK_NAVIGATION,
      annotations: [],
      activeAnnotationId: null,
      submitError: "",
      note: "",
    });
  };

  submit = async (meta: TMeta): Promise<TResult | undefined> => {
    const current = this.state;
    if (!current.snapshot || current.phase === "submitting" || !current.activeModeId) {
      return undefined;
    }

    const idForSubmission = current.draftId ?? this.generateId();
    const cleanedAnnotations = renumberAnnotations(
      current.annotations.filter(
        (a) => a.comment.trim().length > 0 || current.annotations.length === 1,
      ),
    );
    this.setState({
      phase: "submitting",
      submitError: "",
      draftId: idForSubmission,
    });

    try {
      const result = await this.transport.submit({
        id: idForSubmission,
        modeId: current.activeModeId,
        note: current.note,
        attachScreenshot:
          current.attachScreenshot && Boolean(current.snapshot.screenshotDataUrl),
        snapshot: current.snapshot,
        ...(current.selectedElement
          ? { selectedElement: current.selectedElement }
          : {}),
        annotations: cleanedAnnotations,
        meta,
      });

      this.resetPickNavigation();
      this.clearAnnotations();
      this.unbindPickerListeners();
      this.setState({
        phase: "idle",
        originPhase: null,
        activeModeId: null,
        activeTool: "cursor",
        draftId: undefined,
        snapshot: null,
        selectedElement: undefined,
        hoveredElement: null,
        hoveredScope: null,
        pickNavigation: EMPTY_PICK_NAVIGATION,
        annotations: [],
        activeAnnotationId: null,
        note: "",
        submitError: "",
        lastResult: result,
      });
      return result;
    } catch (err) {
      this.setState({
        phase: "composing",
        submitError: err instanceof Error ? err.message : String(err),
      });
      return undefined;
    }
  };

  dispose = (): void => {
    this.listeners.clear();
    this.resetPickNavigation();
    this.clearAnnotations();
    this.detachWindowOnly();
  };
}
