import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowUpRight,
  Check,
  Circle,
  Code2,
  Copy,
  Diamond,
  Highlighter,
  Minus,
  Pencil,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import {
  formatSourceLocation,
  pageKey,
  randomId,
  resolveAnnotationViewportPosition,
  type InspectedRect,
  type PageAnnotation,
  type PageInspector,
  type PageToolsController,
} from "@cue2code/page-tools";
import { ExtensionAgentDock, type DockToolMode } from "./agent-dock";
import { copyToClipboard } from "./clipboard";
import { useCommentSync } from "./comment-sync";
import { placeCommentPopover } from "./dock-layout";
import { DraftPage, describePage, findMarked, type DraftResult } from "./draft-page";
import type { PageScreenshot } from "./dock-send";
import type { PageDraft } from "./drafts";
import { usePageMarks, type PlacedStroke } from "./mark-sync";
import { trustedListener } from "./overlay-events";
import { PagePane } from "./page-pane";
import {
  anchorOffset,
  anchorPagePoint,
  isPointShown,
  translateRect,
  visibleMarkRect,
  type PageAnchor,
} from "./page-anchor";
import { EXT_OVERLAY_SELECTOR } from "./protocol";
import {
  collectComponentsInRect,
  findRegionAtPoint,
  normalizeRectFromPoints,
} from "./region-capture";
import type { CommentMark } from "./chat-state";
import { isUnsent, needsSending, siteOrigin } from "./saved-comments";
import type { PageRegion } from "./saved-marks";
import { SelectionPicture } from "./selection-picture";
import {
  elementCrop,
  readyShotId,
  regionCrop,
  useSelectionShots,
  type CaptureScreenshot,
  type MeasureShot,
} from "./selection-shots";
import {
  HIGHLIGHTER_OPACITY,
  SKETCH_COLORS,
  arrowHeadPoints,
  buildPenSvgPath,
  compositeAnnotatedScreenshot,
  constrainShapeEnd,
  diamondVertices,
  simplifyStrokePoints,
  strokeBounds,
  strokeToEllipse,
  strokeToRect,
  translateStroke,
  type SketchColor,
  type SketchPrimitive,
  type SketchStroke,
} from "./sketch";
import { TooltipLayer, tip } from "./tooltip";
import { useUiPrefs } from "./ui-prefs";

const DRAG_THRESHOLD_PX = 6;
const MIN_REGION_SIZE_PX = 8;

/** The mark being drawn. Its anchor says how far the page moved since it was started. */
type DraftStroke = { stroke: SketchStroke; anchor: PageAnchor };

type DraftText = {
  x: number;
  y: number;
  value: string;
  color: SketchColor;
  anchor: PageAnchor;
};

function isEditableNode(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const el = node as { tagName?: string; isContentEditable?: boolean };
  const tag = el.tagName?.toUpperCase();
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    Boolean(el.isContentEditable)
  );
}

function isEditableKeyboardEvent(e: KeyboardEvent, overlayRoot?: ShadowRoot): boolean {
  if (isEditableNode(e.target)) return true;
  if (overlayRoot && isEditableNode(overlayRoot.activeElement)) return true;
  if (typeof e.composedPath === "function") {
    for (const node of e.composedPath()) {
      if (isEditableNode(node)) return true;
    }
  }
  return false;
}

function isOverlayDomEvent(e: Event): boolean {
  if (typeof Element === "undefined") return false;
  if (e.target instanceof Element && e.target.closest(EXT_OVERLAY_SELECTOR)) {
    return true;
  }
  if (typeof e.composedPath === "function") {
    for (const node of e.composedPath()) {
      if (node instanceof Element && node.closest?.(EXT_OVERLAY_SELECTOR)) {
        return true;
      }
    }
  }
  return false;
}

/** Page changes can come in bursts, so marks are placed again at most this often. */
const PAGE_CHANGE_INTERVAL_MS = 100;

/** Measured when the capture runs, so it follows the page while waiting its turn. */
function measureRegion(rect: InspectedRect, anchor: PageAnchor): MeasureShot {
  return (viewport) => {
    const visible = visibleMarkRect(anchor, rect);
    const crop = visible && regionCrop(visible, viewport);
    return crop && { crop };
  };
}

function renderPlacedStroke({ stroke, anchor }: Pick<PlacedStroke, "stroke" | "anchor">) {
  if (stroke.kind === "text" || !anchor) return null;
  const offset = anchorOffset(anchor);
  return (
    <g key={stroke.id} transform={`translate(${offset.x} ${offset.y})`}>
      {renderStrokeSvg(stroke)}
    </g>
  );
}

function renderStrokeSvg(stroke: SketchStroke) {
  if (stroke.kind === "text") {
    return null;
  }
  if (stroke.kind === "pen" || stroke.kind === "highlighter") {
    return (
      <path
        key={stroke.id}
        d={buildPenSvgPath(stroke.points)}
        fill="none"
        stroke={stroke.color}
        strokeOpacity={stroke.kind === "highlighter" ? HIGHLIGHTER_OPACITY : 1}
        strokeWidth={stroke.width}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  }
  if (stroke.kind === "rect") {
    const r = strokeToRect(stroke.start, stroke.end);
    return (
      <rect
        key={stroke.id}
        x={r.x}
        y={r.y}
        width={r.width}
        height={r.height}
        rx={4}
        fill="none"
        stroke={stroke.color}
        strokeWidth={stroke.width}
      />
    );
  }
  if (stroke.kind === "ellipse") {
    const el = strokeToEllipse(stroke.start, stroke.end);
    return (
      <ellipse
        key={stroke.id}
        cx={el.cx}
        cy={el.cy}
        rx={Math.max(0.5, el.rx)}
        ry={Math.max(0.5, el.ry)}
        fill="none"
        stroke={stroke.color}
        strokeWidth={stroke.width}
      />
    );
  }
  if (stroke.kind === "diamond") {
    const pts = diamondVertices(stroke.start, stroke.end)
      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    return (
      <polygon
        key={stroke.id}
        points={pts}
        fill="none"
        stroke={stroke.color}
        strokeWidth={stroke.width}
        strokeLinejoin="round"
      />
    );
  }
  if (stroke.kind === "line") {
    return (
      <line
        key={stroke.id}
        x1={stroke.start.x}
        y1={stroke.start.y}
        x2={stroke.end.x}
        y2={stroke.end.y}
        stroke={stroke.color}
        strokeWidth={stroke.width}
        strokeLinecap="round"
      />
    );
  }
  const [h1, h2] = arrowHeadPoints(stroke.start, stroke.end);
  return (
    <g
      key={stroke.id}
      stroke={stroke.color}
      strokeWidth={stroke.width}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    >
      <line
        x1={stroke.start.x}
        y1={stroke.start.y}
        x2={stroke.end.x}
        y2={stroke.end.y}
      />
      <path
        d={`M ${h1.x.toFixed(1)} ${h1.y.toFixed(1)} L ${stroke.end.x.toFixed(1)} ${stroke.end.y.toFixed(1)} L ${h2.x.toFixed(1)} ${h2.y.toFixed(1)}`}
      />
    </g>
  );
}

export function ExtensionOverlayApp({
  controller,
  inspector,
  overlayRoot,
  captureScreenshot,
  onExit,
  escapeHandlerRef,
}: {
  controller: PageToolsController<
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    Record<string, unknown>,
    void
  >;
  inspector: PageInspector<Record<string, unknown>, Record<string, unknown>>;
  overlayRoot: ShadowRoot;
  captureScreenshot: CaptureScreenshot;
  onExit: () => void;
  escapeHandlerRef: { current: () => boolean };
}) {
  const { prefs, savePrefs } = useUiPrefs();
  const autoPictures = Boolean(prefs && !prefs.manualPictures);
  const { shots, takeShot, removeShot, getShots, restoreShots, settleShots } =
    useSelectionShots(captureScreenshot);
  const { sync: commentSync, status: commentStatus } = useCommentSync(controller, shots, {
    get: getShots,
    restore: restoreShots,
  });
  const [sketchActive, setSketchActive] = useState(false);
  const [sketchTool, setSketchTool] = useState<SketchPrimitive>("pen");
  const [sketchColor, setSketchColor] = useState<SketchColor>("#b8eacb");
  const pageMarks = usePageMarks(shots, { get: getShots, restore: restoreShots });
  const { sync: markSync, regions, strokes, anchorOf } = pageMarks;
  const addStroke = useCallback(
    (stroke: SketchStroke, anchor: PageAnchor) =>
      markSync.add({ id: stroke.id, kind: "stroke", data: stroke, createdAt: Date.now() }, anchor),
    [markSync],
  );
  const strokeSummaries = useMemo(
    () => strokes.map(({ stroke, createdAt }) => ({ id: stroke.id, createdAt })),
    [strokes],
  );
  const undoStroke = useCallback(() => {
    const last = strokes.at(-1);
    if (last) markSync.remove([last.stroke.id]);
  }, [markSync, strokes]);
  const clearStrokes = () => markSync.remove(strokes.map(({ stroke }) => stroke.id));
  const [draftStroke, setDraftStroke] = useState<DraftStroke | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<InspectedRect | null>(null);

  const [draftResult, setDraftResult] = useState<DraftResult>({ missed: 0, gaveUp: false });
  const [draftPage] = useState(() => new DraftPage(setDraftResult));
  const [shownDraft, setShownDraft] = useState<PageDraft | null>(null);
  const showDraft = useCallback(
    (draft: PageDraft | null) => {
      draftPage.show(draft);
      setShownDraft(draft);
    },
    [draftPage],
  );
  useEffect(() => () => draftPage.show(null), [draftPage]);
  const [draftText, setDraftText] = useState<DraftText | null>(null);
  const draftTextRef = useRef<DraftText | null>(null);
  const draftTextInputRef = useRef<HTMLInputElement | null>(null);

  const updateDraftText = useCallback(
    (
      next: DraftText | null | ((prev: DraftText | null) => DraftText | null),
    ) => {
      const resolved =
        typeof next === "function" ? next(draftTextRef.current) : next;
      draftTextRef.current = resolved;
      setDraftText(resolved);
    },
    [],
  );

  const commitDraftText = useCallback(() => {
    const current = draftTextRef.current;
    if (!current) return;
    draftTextRef.current = null;
    setDraftText(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    addStroke(
      {
        id: `text-${randomId()}`,
        kind: "text",
        color: current.color,
        x: current.x,
        y: current.y,
        text: trimmed,
      },
      current.anchor,
    );
  }, [addStroke]);

  // Nothing half done may end up on the next page of an app that moves without a reload.
  const page = pageKey(window.location.href);
  useEffect(() => {
    draftTextRef.current = null;
    setDraftText(null);
    setDraftStroke(null);
    setMarqueeRect(null);
    showDraft(null);
  }, [page, showDraft]);

  const [regionArmed, setRegionArmed] = useState(false);
  /** The part of a region that shows. Nothing while its place is closed or scrolled away. */
  const placeRegion = useCallback(
    (region: PageRegion): PageRegion[] => {
      const anchor = anchorOf(region.id);
      const rect = anchor && visibleMarkRect(anchor, region.rect);
      return rect ? [{ ...region, rect }] : [];
    },
    [anchorOf],
  );
  const visibleStrokes = strokes.filter(
    ({ stroke, anchor }) => anchor && visibleMarkRect(anchor, strokeBounds(stroke)),
  );
  const [hoveredRegionId, setHoveredRegionId] = useState<string | null>(null);
  const [pointerHoveredRegionId, setPointerHoveredRegionId] = useState<
    string | null
  >(null);
  const [composerFocusSeq, setComposerFocusSeq] = useState(0);

  const removeRegionById = useCallback((id: string) => {
    markSync.remove([id]);
    removeShot(id);
    setHoveredRegionId((prev) => (prev === id ? null : prev));
    setPointerHoveredRegionId((prev) => (prev === id ? null : prev));
  }, [markSync, removeShot]);

  const [copiedSource, setCopiedSource] = useState<string | null>(null);
  const [, setViewportTick] = useState(0);
  // Pins, regions and drawings move with the page when the sidebar takes or gives room.
  const [pane] = useState(() => new PagePane(() => setViewportTick((n) => n + 1)));
  useEffect(() => () => pane.clear(), [pane]);
  const changePane = useCallback<PagePane["set"]>((side, width) => pane.set(side, width), [pane]);
  const panelEscapeRef = useRef<() => boolean>(() => false);
  /** Until when the click that ends a shortcut or a region drag is kept from the page. */
  const ownClickUntilRef = useRef(0);
  const marqueeDragRef = useRef<{
    startX: number;
    startY: number;
    anchor: PageAnchor;
    /** Where it started. On any other page the drag no longer does anything. */
    page: string;
    didDrag: boolean;
    armed: boolean;
  } | null>(null);

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const {
    phase,
    activeTool,
    snapshot,
    selectedElement,
    hoveredElement: hovered,
    pickNavigation,
    annotations,
    activeAnnotationId,
  } = state;

  const commentEditorRef = useRef<HTMLTextAreaElement>(null);
  const editingPin = phase === "workspace" && prefs ? activeAnnotationId : null;
  useLayoutEffect(() => {
    const editor = commentEditorRef.current;
    if (!editingPin || !editor) return;

    // Document focus traps see the shadow host as an outside control and move
    // focus back to the page. Only shield transitions into this editor.
    const onFocusIn = trustedListener((event: FocusEvent) => {
      if (event.target === overlayRoot.host && overlayRoot.activeElement === editor) {
        event.stopPropagation();
      }
    });
    window.addEventListener("focusin", onFocusIn, true);
    // Switching pins reuses the textarea, so mount-only autofocus isn't enough.
    editor.focus({ preventScroll: true });
    return () => window.removeEventListener("focusin", onFocusIn, true);
  }, [editingPin, overlayRoot]);

  /** Where a pin is now. It is not visible while its component is closed or scrolled away. */
  const locatePin = useCallback(
    (ann: PageAnnotation<Record<string, unknown>, Record<string, unknown>>) => {
      const anchor = controller.getAnnotationAnchor(ann.id);
      const pos = resolveAnnotationViewportPosition(ann, anchor);
      return {
        ...pos,
        visible: pos.visible && (!anchor || isPointShown(anchor.element, pos)),
      };
    },
    [controller],
  );

  const measurePin = useCallback(
    (
      ann: PageAnnotation<Record<string, unknown>, Record<string, unknown>>,
    ): MeasureShot =>
      (viewport) => {
        const anchor = controller.getAnnotationAnchor(ann.id);
        const point = resolveAnnotationViewportPosition(ann, anchor);
        // Other content may now be where a closed component was.
        if (anchor && !isPointShown(anchor.element, point)) return null;
        const box = anchor?.element?.getBoundingClientRect();
        const rect = box
          ? { x: box.x, y: box.y, width: box.width, height: box.height }
          : { x: point.x, y: point.y, width: 0, height: 0 };
        const crop = elementCrop(rect, point, viewport);
        return crop && { crop, ...(box ? { outline: rect } : {}) };
      },
    [controller],
  );

  // Picture each new comment as its pin appears, and drop pictures of deleted ones.
  const knownPinIdsRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const known = knownPinIdsRef.current;
    const current = new Set(annotations.map((a) => a.id));
    knownPinIdsRef.current = current;
    for (const id of known) {
      if (!current.has(id)) removeShot(id);
    }
    if (!autoPictures) return;
    for (const ann of annotations) {
      if (!known.has(ann.id) && !commentSync.isSaved(ann.id) && !getShots()[ann.id]) {
        takeShot(ann.id, measurePin(ann));
      }
    }
  }, [annotations, autoPictures, commentSync, getShots, measurePin, removeShot, takeShot]);

  const retakeShot = (selectionId: string) => {
    const region = regions.find((r) => r.id === selectionId);
    if (region) {
      const anchor = anchorOf(selectionId);
      takeShot(region.id, anchor ? measureRegion(region.rect, anchor) : () => null);
      return;
    }
    const ann = annotations.find((a) => a.id === selectionId);
    if (ann) takeShot(ann.id, measurePin(ann));
  };

  const dockMode: DockToolMode = sketchActive
    ? "sketch"
    : activeTool === "comment"
      ? "comment"
      : "interact";

  const selectDockMode = useCallback(
    (mode: DockToolMode) => {
      setRegionArmed(false);
      setMarqueeRect(null);
      marqueeDragRef.current = null;
      if (mode === "sketch") {
        controller.setWorkTool("browse");
        setSketchActive(true);
      } else if (mode === "comment") {
        commitDraftText();
        setDraftStroke(null);
        setSketchActive(false);
        controller.setWorkTool("comment");
      } else {
        commitDraftText();
        setDraftStroke(null);
        setSketchActive(false);
        controller.setWorkTool("browse");
      }
    },
    [commitDraftText, controller],
  );

  useEffect(() => {
    if (draftText) {
      draftTextInputRef.current?.focus();
    }
  }, [draftText?.x, draftText?.y]);

  // Keep sketch/region disarmed if controller switches to comment via keyboard shortcut
  useEffect(() => {
    if (activeTool === "comment") {
      setSketchActive(false);
      setRegionArmed(false);
    }
  }, [activeTool]);

  useEffect(() => {
    escapeHandlerRef.current = () => {
      if (marqueeDragRef.current || marqueeRect) {
        marqueeDragRef.current = null;
        setMarqueeRect(null);
        setRegionArmed(false);
        return true;
      }
      if (regionArmed) {
        setRegionArmed(false);
        return true;
      }
      if (panelEscapeRef.current()) {
        return true;
      }
      if (draftTextRef.current) {
        updateDraftText(null);
        return true;
      }
      if (sketchActive) {
        setDraftStroke(null);
        setSketchActive(false);
        return true;
      }
      return false;
    };
  }, [draftText, escapeHandlerRef, marqueeRect, regionArmed, sketchActive]);

  useEffect(() => {
    if (phase === "idle") {
      setSketchActive(false);
      setRegionArmed(false);
      onExit();
    }
  }, [phase, onExit]);

  // Reposition the dock on resize, and pins, regions and sketches on scroll/resize
  const hasMarks =
    annotations.length > 0 ||
    regions.length > 0 ||
    strokes.length > 0 ||
    draftStroke !== null ||
    draftText !== null;
  useEffect(() => {
    if (phase !== "workspace") return;
    let rafId = 0;
    const bump = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        setViewportTick((n) => n + 1);
      });
    };
    const onViewportChange = trustedListener(bump);
    window.addEventListener("resize", onViewportChange);
    if (!hasMarks) {
      return () => {
        window.removeEventListener("resize", onViewportChange);
        if (rafId) cancelAnimationFrame(rafId);
      };
    }

    // Components also open, close and move without any scrolling.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onPageChange = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        controller.reattachAnnotations();
        markSync.placeAgain();
        bump();
      }, PAGE_CHANGE_INTERVAL_MS);
    };
    const observer = new MutationObserver(onPageChange);
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    const onMotionEnd = trustedListener(onPageChange);
    window.addEventListener("scroll", onViewportChange, true);
    window.addEventListener("transitionend", onMotionEnd, true);
    window.addEventListener("animationend", onMotionEnd, true);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("transitionend", onMotionEnd, true);
      window.removeEventListener("animationend", onMotionEnd, true);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [phase, hasMarks, controller, markSync]);

  // Global shortcuts: 3/d -> Sketch, r -> one-shot Region, Cmd/Ctrl+Z -> Undo sketch
  useEffect(() => {
    if (phase !== "workspace") return;
    const onKeyDown = trustedListener((e: KeyboardEvent) => {
      if (isEditableKeyboardEvent(e, overlayRoot)) return;
      const key = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && key === "z") {
        if (sketchActive && strokes.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          undoStroke();
        }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (key === "1" || key === "v") {
        setSketchActive(false);
        setRegionArmed(false);
      } else if (key === "2" || key === "c") {
        setSketchActive(false);
        setRegionArmed(false);
      } else if (key === "3" || key === "d") {
        e.preventDefault();
        selectDockMode("sketch");
      } else if (key === "r") {
        e.preventDefault();
        setSketchActive(false);
        controller.setWorkTool("browse");
        setRegionArmed((prev) => !prev);
      }
    });
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [phase, overlayRoot, sketchActive, strokes.length, undoStroke, selectDockMode, controller]);

  // Cursor hint when region drag is armed or active
  useEffect(() => {
    const active = regionArmed || marqueeRect !== null;
    if (!active) return;
    document.body?.classList.add("pt-ext-picking");
    return () => {
      document.body?.classList.remove("pt-ext-picking");
    };
  }, [regionArmed, marqueeRect]);

  // In Interact, Cmd/Ctrl+Shift+Click comments on an element and Cmd/Ctrl+Shift+Drag selects a
  // region. When regionArmed, a plain drag does the latter. The page sees none of it.
  useEffect(() => {
    if (phase !== "workspace" || activeTool !== "browse" || sketchActive) {
      return;
    }

    const isOurs = (e: MouseEvent) =>
      e.button === 0 &&
      !isOverlayDomEvent(e) &&
      (regionArmed || ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey));

    // Menus of the page can open on these. Preventing them would also cancel the mouse events.
    const onPointerDown = trustedListener((e: PointerEvent) => {
      // A new press starts another click, which is not ours unless this one is.
      ownClickUntilRef.current = 0;
      if (isOurs(e)) e.stopPropagation();
    });
    const onPointerUp = trustedListener((e: PointerEvent) => {
      if (marqueeDragRef.current) e.stopPropagation();
    });

    const onMouseDown = trustedListener((e: MouseEvent) => {
      if (!isOurs(e)) return;
      e.preventDefault();
      e.stopPropagation();
      marqueeDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        anchor: anchorPagePoint(e.clientX, e.clientY),
        page: pageKey(window.location.href),
        didDrag: false,
        armed: regionArmed,
      };
    });

    // The start corner stays on the page if it scrolls during the drag.
    const dragStart = (drag: NonNullable<typeof marqueeDragRef.current>) =>
      translateRect({ x: drag.startX, y: drag.startY }, anchorOffset(drag.anchor));

    const onMouseMove = trustedListener((e: MouseEvent) => {
      const drag = marqueeDragRef.current;
      if (!drag || drag.page !== pageKey(window.location.href)) return;
      const start = dragStart(drag);
      const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (drag.didDrag || dist >= DRAG_THRESHOLD_PX) {
        drag.didDrag = true;
        e.preventDefault();
        setMarqueeRect(
          normalizeRectFromPoints(start.x, start.y, e.clientX, e.clientY),
        );
      }
    });

    const onMouseUp = trustedListener((e: MouseEvent) => {
      const drag = marqueeDragRef.current;
      if (!drag) return;
      marqueeDragRef.current = null;
      setMarqueeRect(null);
      ownClickUntilRef.current = Date.now() + 200;
      e.preventDefault();
      e.stopPropagation();
      if (drag.armed) setRegionArmed(false);
      // The new page never saw the press, so it does not get the release or the click either.
      if (drag.page !== pageKey(window.location.href)) return;
      if (!drag.didDrag) {
        if (!drag.armed) {
          controller.addAnnotationAtPoint(e.clientX, e.clientY, { mode: "deepest" });
        }
        return;
      }

      const start = dragStart(drag);
      const rect = normalizeRectFromPoints(
        start.x,
        start.y,
        e.clientX,
        e.clientY,
      );
      if (rect.width < MIN_REGION_SIZE_PX || rect.height < MIN_REGION_SIZE_PX) {
        return;
      }

      const regionId = `region-${randomId()}`;
      const anchor = anchorPagePoint(
        rect.x + rect.width / 2,
        rect.y + rect.height / 2,
      );
      if (autoPictures) takeShot(regionId, measureRegion(rect, anchor));
      const captureUrl = window.location.href;
      const scope = markSync.getScope();
      const viewport = {
        width: window.innerWidth,
        height: window.innerHeight,
      };

      void collectComponentsInRect(rect, inspector, document, viewport).then(
        (components) => {
          if (markSync.getScope() !== scope) {
            removeShot(regionId);
            return;
          }
          const createdAt = Date.now();
          markSync.add(
            {
              id: regionId,
              kind: "region",
              data: { id: regionId, number: 0, rect, url: captureUrl, components, createdAt },
              createdAt,
            },
            anchor,
          );
          setComposerFocusSeq((n) => n + 1);
        },
      );
    });

    const onClick = trustedListener((e: MouseEvent) => {
      if (Date.now() < ownClickUntilRef.current) {
        ownClickUntilRef.current = 0;
        e.preventDefault();
        e.stopPropagation();
        (e as MouseEvent & { stopImmediatePropagation?: () => void })
          .stopImmediatePropagation?.();
      }
    });

    // On a Mac, Ctrl+Click opens a menu instead, for example to delete the region there.
    const onContextMenu = trustedListener(() => {
      marqueeDragRef.current = null;
      setMarqueeRect(null);
    });

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("mouseup", onMouseUp, true);
    window.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("mousemove", onMouseMove, true);
      window.removeEventListener("mouseup", onMouseUp, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [
    phase,
    activeTool,
    sketchActive,
    regionArmed,
    controller,
    inspector,
    autoPictures,
    markSync,
    removeShot,
    takeShot,
  ]);

  // Passive region hover detection (keeps region boxes click-through) and
  // Cmd/Ctrl+Shift+Right-Click quick delete over any region box in Interact mode.
  const canInteractRegions =
    phase === "workspace" &&
    activeTool === "browse" &&
    !sketchActive &&
    !regionArmed &&
    marqueeRect === null;

  useEffect(() => {
    if (!canInteractRegions || regions.length === 0) {
      setPointerHoveredRegionId(null);
      return;
    }

    const onPointerMove = trustedListener((e: MouseEvent) => {
      if (isOverlayDomEvent(e)) {
        const shadowHit =
          typeof overlayRoot?.elementFromPoint === "function"
            ? overlayRoot.elementFromPoint(e.clientX, e.clientY)
            : null;
        const path =
          typeof e.composedPath === "function" ? e.composedPath() : [];
        const overRegionClose =
          Boolean(shadowHit?.closest?.(".pt-region-remove")) ||
          path.some(
            (node) =>
              node instanceof Element &&
              node.classList?.contains("pt-region-remove"),
          );
        if (!overRegionClose) {
          setPointerHoveredRegionId(null);
        }
        return;
      }
      const hit = findRegionAtPoint(
        regions.flatMap(placeRegion),
        e.clientX,
        e.clientY,
        12,
      );
      setPointerHoveredRegionId((prev) =>
        prev === (hit?.id ?? null) ? prev : (hit?.id ?? null),
      );
    });

    const onContextMenu = trustedListener((e: MouseEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey) return;
      if (isOverlayDomEvent(e)) return;
      const hit = findRegionAtPoint(
        regions.flatMap(placeRegion),
        e.clientX,
        e.clientY,
        0,
      );
      if (!hit) return;
      e.preventDefault();
      e.stopPropagation();
      removeRegionById(hit.id);
    });

    const onWindowLeave = trustedListener(() => {
      setPointerHoveredRegionId(null);
    });

    window.addEventListener("mousemove", onPointerMove, { passive: true });
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("blur", onWindowLeave);
    document.addEventListener("mouseleave", onWindowLeave);
    return () => {
      window.removeEventListener("mousemove", onPointerMove);
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("blur", onWindowLeave);
      document.removeEventListener("mouseleave", onWindowLeave);
    };
  }, [canInteractRegions, overlayRoot, placeRegion, regions, removeRegionById]);

  useEffect(() => {
    if (!copiedSource) return;
    const timer = setTimeout(() => setCopiedSource(null), 1600);
    return () => clearTimeout(timer);
  }, [copiedSource]);

  const captureAnnotatedScreenshot = useCallback(
    async (): Promise<PageScreenshot> => {
      const placeMarks = () => ({
        viewport: { width: window.innerWidth, height: window.innerHeight },
        // Like pins, only what this message is about.
        strokes: strokes.flatMap(({ stroke, anchor, createdAt }) => {
          if (!anchor || !isUnsent(createdAt, pageMarks.sent[stroke.id], undefined)) return [];
          const shown = visibleMarkRect(anchor, strokeBounds(stroke));
          const isOnScreen =
            shown &&
            shown.x < window.innerWidth &&
            shown.y < window.innerHeight &&
            shown.x + shown.width > 0 &&
            shown.y + shown.height > 0;
          return isOnScreen ? [translateStroke(stroke, anchorOffset(anchor))] : [];
        }),
        regions: regions
          .filter((r) =>
            isUnsent(r.createdAt, pageMarks.sent[r.id], readyShotId(shots[r.id])),
          )
          .flatMap(placeRegion),
        pins: annotations
          .filter((a) =>
            needsSending(a, commentStatus.sent[a.id], readyShotId(shots[a.id])),
          )
          .map((ann) => {
            const { x, y, visible } = locatePin(ann);
            return { number: ann.number, x, y, visible };
          })
          .filter((p) => p.visible),
        area: pane.area,
      });
      let marks = placeMarks();
      const base = await captureScreenshot(() => {
        marks = placeMarks();
      });

      if (
        marks.strokes.length === 0 &&
        marks.regions.length === 0 &&
        marks.pins.length === 0 &&
        !marks.area
      ) {
        return { dataUrl: base, strokeIds: [] };
      }
      try {
        const dataUrl = await compositeAnnotatedScreenshot(base, marks.viewport, marks);
        return { dataUrl, strokeIds: marks.strokes.map(({ id }) => id) };
      } catch {
        return { dataUrl: base, strokeIds: [] };
      }
    },
    [
      captureScreenshot,
      annotations,
      commentStatus.sent,
      locatePin,
      pageMarks.sent,
      pane,
      placeRegion,
      regions,
      shots,
      strokes,
    ],
  );

  // Sketch pointer handlers
  const handleSketchPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const pt = { x: e.clientX, y: e.clientY };
    const anchor = anchorPagePoint(pt.x, pt.y);

    if (sketchTool === "text") {
      commitDraftText();
      const clampedX = Math.max(12, Math.min(vw - 210, pt.x));
      const clampedY = Math.max(12, Math.min(vh - 90, pt.y - 14));
      updateDraftText({
        x: clampedX,
        y: clampedY,
        value: "",
        color: sketchColor,
        anchor,
      });
      return;
    }

    commitDraftText();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const id = `stroke-${randomId()}`;
    if (sketchTool === "pen" || sketchTool === "highlighter") {
      setDraftStroke({
        stroke: {
          id,
          kind: sketchTool,
          color: sketchColor,
          width: sketchTool === "highlighter" ? 14 : 3,
          points: [pt],
        },
        anchor,
      });
    } else {
      setDraftStroke({
        stroke: {
          id,
          kind: sketchTool,
          color: sketchColor,
          width: 2.5,
          start: pt,
          end: pt,
        },
        anchor,
      });
    }
  };

  const handleSketchPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!draftStroke) return;
    e.preventDefault();
    // Back to the coordinates the stroke started in, in case the page scrolled since.
    const offset = anchorOffset(draftStroke.anchor);
    const pt = { x: e.clientX - offset.x, y: e.clientY - offset.y };
    const constrain = e.shiftKey;
    setDraftStroke((prev) => {
      if (!prev || prev.stroke.kind === "text") return null;
      const { stroke, anchor } = prev;
      if (stroke.kind === "pen" || stroke.kind === "highlighter") {
        const last = stroke.points[stroke.points.length - 1];
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 2) return prev;
        return { stroke: { ...stroke, points: [...stroke.points, pt] }, anchor };
      }
      const nextEnd = constrain
        ? constrainShapeEnd(stroke.kind, stroke.start, pt)
        : pt;
      return { stroke: { ...stroke, end: nextEnd }, anchor };
    });
  };

  const commitDraftStroke = () => {
    if (!draftStroke || draftStroke.stroke.kind === "text") return;
    const { stroke, anchor } = draftStroke;
    const finalized =
      stroke.kind === "pen" || stroke.kind === "highlighter"
        ? { ...stroke, points: simplifyStrokePoints(stroke.points) }
        : stroke;
    const isTinyShape =
      finalized.kind !== "pen" &&
      finalized.kind !== "highlighter" &&
      Math.hypot(
        finalized.end.x - finalized.start.x,
        finalized.end.y - finalized.start.y,
      ) < 4;
    if (!isTinyShape) addStroke(finalized, anchor);
    setDraftStroke(null);
  };

  const describeForDrafts = () =>
    draftPage.withoutDraft(() =>
      describePage([
        ...annotations.flatMap(({ id }) => controller.getAnnotationAnchor(id)?.element ?? []),
        ...findMarked(regions.flatMap((r) => r.components.map((c) => c.selector))),
      ]),
    );

  const markSent = (marks: CommentMark[], store: boolean) => {
    const own = new Set([...regions, ...strokeSummaries].map(({ id }) => id));
    markSync.markSent(marks, store);
    commentSync.mark(marks.filter(({ id }) => !own.has(id)), store);
  };

  const saveFolder = useCallback(() => {
    commentSync.reloadFolder();
    markSync.reloadFolder();
  }, [commentSync, markSync]);

  if (phase !== "workspace" || !prefs) {
    return null;
  }

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const activeAnn = activeAnnotationId
    ? annotations.find((a) => a.id === activeAnnotationId)
    : undefined;
  const activePos = activeAnn ? locatePin(activeAnn) : null;
  const viewport = { width: vw, height: vh };
  const activeSource = formatSourceLocation(activeAnn?.element?.sourceLocation);
  const draftTextPos =
    draftText && translateRect(draftText, anchorOffset(draftText.anchor));

  const currentUrl =
    typeof window !== "undefined" ? window.location.href : (snapshot?.url ?? "");
  const currentOrigin =
    typeof window !== "undefined" ? (siteOrigin(window.location.href) ?? "") : "";

  const sketchToolItems: readonly {
    id: SketchPrimitive;
    label: string;
    title: string;
    icon: ReactNode;
  }[] = [
    { id: "pen", label: "Pen", title: "Draw freely.", icon: <Pencil size={14} /> },
    {
      id: "highlighter",
      label: "Highlighter",
      title: "Mark something without covering it.",
      icon: <Highlighter size={14} />,
    },
    {
      id: "rect",
      label: "Rectangle",
      title: "Drag to draw. Hold Shift for a square.",
      icon: <Square size={14} />,
    },
    {
      id: "ellipse",
      label: "Ellipse",
      title: "Drag to draw. Hold Shift for a circle.",
      icon: <Circle size={14} />,
    },
    {
      id: "diamond",
      label: "Diamond",
      title: "Drag to draw. Hold Shift for equal sides.",
      icon: <Diamond size={14} />,
    },
    {
      id: "line",
      label: "Line",
      title: "Drag to draw. Hold Shift to snap to 45°.",
      icon: <Minus size={14} />,
    },
    {
      id: "arrow",
      label: "Arrow",
      title: "Drag toward what you mean. Hold Shift to snap to 45°.",
      icon: <ArrowUpRight size={14} />,
    },
    {
      id: "text",
      label: "Text",
      title: "Click anywhere on the page and type.",
      icon: <Type size={14} />,
    },
  ];

  const topStatusSlot = sketchActive ? (
    <div className="pt-sub-bar" role="toolbar" aria-label="Sketch tools">
      <div className="pt-work-tools" role="group" aria-label="Sketch primitives">
        {sketchToolItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`pt-btn pt-sketch-tool-btn${
              sketchTool === item.id ? " is-active" : ""
            }`}
            aria-label={item.label}
            aria-pressed={sketchTool === item.id}
            {...tip(item.label, item.title)}
            onClick={() => {
              if (item.id !== "text") commitDraftText();
              setSketchTool(item.id);
            }}
          >
            {item.icon}
          </button>
        ))}
      </div>
      <span className="pt-sub-bar-sep" aria-hidden="true" />
      <div className="pt-color-swatches" role="group" aria-label="Ink color">
        {SKETCH_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`pt-swatch${sketchColor === c.id ? " is-active" : ""}`}
            style={{ backgroundColor: c.id }}
            aria-label={`${c.label} ink`}
            aria-pressed={sketchColor === c.id}
            {...tip(`${c.label} ink`)}
            onClick={() => {
              setSketchColor(c.id);
              updateDraftText((prev) =>
                prev ? { ...prev, color: c.id } : null,
              );
            }}
          />
        ))}
      </div>
      <span className="pt-sub-bar-sep" aria-hidden="true" />
      <button
        type="button"
        className="pt-btn is-subtle"
        disabled={strokes.length === 0}
        {...tip("Undo", "Removes the last mark you drew.", "⌘/Ctrl+Z")}
        onClick={undoStroke}
      >
        <Undo2 size={13} />
        <span>Undo</span>
      </button>
      <button
        type="button"
        className="pt-btn is-danger is-subtle"
        disabled={strokes.length === 0 && !draftText}
        onClick={() => {
          updateDraftText(null);
          clearStrokes();
        }}
        {...tip("Clear", "Removes every mark on this page.")}
      >
        <span>Clear</span>
      </button>
      <button
        type="button"
        className="pt-btn is-subtle"
        onClick={() => selectDockMode("interact")}
        {...tip("Done", "Stops drawing. Your marks stay on the page.", "Esc")}
      >
        <span>Done</span>
      </button>
    </div>
  ) : regionArmed ? (
    <div className="pt-sub-bar">
      <span className="pt-hint">
        Drag a bounding box anywhere on the page to capture components.
      </span>
      <button
        type="button"
        className="pt-btn is-subtle"
        onClick={() => setRegionArmed(false)}
      >
        <span>Cancel</span>
      </button>
    </div>
  ) : activeTool === "comment" ? (
    <div className="pt-sub-bar">
      <span className="pt-hint">
        {pickNavigation.canDrillIn
          ? "Shift+Click parent · ⌘/Ctrl+Click child"
          : "Click to comment · Shift+Click parent"}
      </span>
      {pickNavigation.canDrillIn && (
        <button
          type="button"
          className="pt-btn is-subtle"
          onClick={() => controller.resetPickScope()}
          {...tip("Reset target", "Picks the component under the pointer again instead of its parent.")}
        >
          <span>Reset target</span>
        </button>
      )}
    </div>
  ) : null;

  return (
    <div className="pt-root" data-pt-theme={prefs.theme}>
      {/* Persistent SVG layer for Sketch strokes (interactive only while Sketch mode is active) */}
      {(sketchActive || strokes.length > 0 || draftStroke !== null) && (
        <svg
          className={`pt-sketch-stage${sketchActive ? " is-drawing" : ""}${
            sketchActive && sketchTool === "text" ? " is-text-mode" : ""
          }`}
          viewBox={`0 0 ${vw} ${vh}`}
          width={vw}
          height={vh}
          onPointerDown={sketchActive ? handleSketchPointerDown : undefined}
          onPointerMove={sketchActive ? handleSketchPointerMove : undefined}
          onPointerUp={sketchActive ? commitDraftStroke : undefined}
          onPointerCancel={sketchActive ? commitDraftStroke : undefined}
        >
          {visibleStrokes.map(renderPlacedStroke)}
          {draftStroke && renderPlacedStroke(draftStroke)}
        </svg>
      )}

      {/* Committed Sketch text labels */}
      {visibleStrokes.map(({ stroke, anchor }) => {
        if (stroke.kind !== "text" || !anchor) return null;
        const pos = translateRect(stroke, anchorOffset(anchor));
        return (
          <div
            key={stroke.id}
            className="pt-sketch-text-pill"
            style={{
              left: `${pos.x}px`,
              top: `${pos.y}px`,
              borderColor: stroke.color,
              color: stroke.color,
            }}
          >
            {stroke.text}
          </div>
        );
      })}

      {/* Inline Sketch text label editor */}
      {draftText && draftTextPos && (
        <input
          ref={draftTextInputRef}
          type="text"
          className="pt-sketch-text-input"
          aria-label="Sketch text label"
          placeholder="Label..."
          value={draftText.value}
          style={{
            left: `${draftTextPos.x}px`,
            top: `${draftTextPos.y}px`,
            borderColor: draftText.color,
            color: draftText.color,
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            updateDraftText((prev) =>
              prev ? { ...prev, value: nextVal } : null,
            );
          }}
          onBlur={() => commitDraftText()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              commitDraftText();
            } else if (e.key === "Escape") {
              e.preventDefault();
              updateDraftText(null);
            }
          }}
        />
      )}

      {/* Saved Region bounding boxes */}
      {regions.flatMap(placeRegion).map((region) => {
        const isRegionHovered =
          hoveredRegionId === region.id ||
          pointerHoveredRegionId === region.id;
        const insetClose =
          region.rect.y < 14 || region.rect.x + region.rect.width > vw - 14;
        return (
          <div
            key={region.id}
            className={`pt-region-box${isRegionHovered ? " is-highlighted" : ""}`}
            style={{
              left: `${region.rect.x}px`,
              top: `${region.rect.y}px`,
              width: `${region.rect.width}px`,
              height: `${region.rect.height}px`,
            }}
          >
            <span
              className={`pt-region-tag${region.rect.y < 26 ? " is-below" : ""}`}
            >
              Region #{region.number} · {region.components.length}{" "}
              {region.components.length === 1 ? "component" : "components"}
            </span>
            {canInteractRegions && isRegionHovered && (
              <button
                type="button"
                className={`pt-region-remove${insetClose ? " is-inset" : ""}`}
                aria-label={`Delete Region #${region.number}`}
                {...tip("Delete region", undefined, "⌘/Ctrl+Shift+Right-click")}
                onMouseEnter={() => setPointerHoveredRegionId(region.id)}
                onMouseMove={(e) => {
                  e.stopPropagation();
                  setPointerHoveredRegionId(region.id);
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  removeRegionById(region.id);
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
        );
      })}

      {/* Live drag marquee */}
      {marqueeRect && (
        <div
          className="pt-marquee-box"
          style={{
            left: `${marqueeRect.x}px`,
            top: `${marqueeRect.y}px`,
            width: `${marqueeRect.width}px`,
            height: `${marqueeRect.height}px`,
          }}
        >
          <span
            className={`pt-region-tag${marqueeRect.y < 26 ? " is-below" : ""}`}
          >
            {marqueeRect.width}×{marqueeRect.height}
          </span>
        </div>
      )}

      {/* Comment outline. Without the hover preference it appears only after Shift+Click,
          where it is the only sign of which parent is picked. */}
      {!sketchActive &&
        activeTool === "comment" &&
        hovered &&
        (prefs.highlightOnHover || pickNavigation.canDrillIn) && (
        <div
          className="pt-picker-highlight"
          style={{
            left: `${hovered.rect.x}px`,
            top: `${hovered.rect.y}px`,
            width: `${hovered.rect.width}px`,
            height: `${hovered.rect.height}px`,
          }}
        >
          <span
            className={`pt-picker-tooltip${
              hovered.rect.y < 32 ? " is-below" : ""
            }`}
          >
            {pickNavigation.scopeTrail.length > 0
              ? `${pickNavigation.scopeTrail.join(" › ")} › `
              : ""}
            {hovered.label} · {hovered.rect.width}×{hovered.rect.height}
          </span>
        </div>
      )}

      {/* Numbered comment pin markers */}
      {annotations.map((ann) => {
        const pos = locatePin(ann);
        if (!pos.visible) return null;
        const isActive = ann.id === activeAnnotationId;
        return (
          <button
            key={ann.id}
            type="button"
            className={`pt-pin-marker${isActive ? " is-active" : ""}${
              needsSending(ann, commentStatus.sent[ann.id], readyShotId(shots[ann.id]))
                ? ""
                : " is-sent"
            }`}
            style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
            aria-label={`Comment #${ann.number}: ${ann.element?.label ?? "page note"}`}
            onClick={(e) => {
              e.stopPropagation();
              controller.setActiveAnnotation(isActive ? null : ann.id, {
                discardPreviousIfEmpty: true,
              });
            }}
          >
            {ann.number}
          </button>
        );
      })}

      {/* Open comment pin popover */}
      {activeAnn && activePos && (
        <div
          className="pt-pin-popover"
          style={placeCommentPopover(activePos, viewport, prefs)}
          role="dialog"
          aria-label={`Comment #${activeAnn.number}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="pt-pin-popover-head">
            <span className="pt-pin-badge">#{activeAnn.number}</span>
            <span className="pt-pin-title">
              {activeAnn.element?.label ?? "Page note"}
            </span>
            <button
              type="button"
              className="pt-icon-btn"
              aria-label="Close comment"
              {...tip("Close", "Your comment is kept.", "⌘/Ctrl+Enter")}
              onClick={() =>
                controller.setActiveAnnotation(null, {
                  discardPreviousIfEmpty: true,
                })
              }
            >
              <X size={14} />
            </button>
          </div>

          {!activePos.visible && (
            <div className="pt-muted" role="status">
              This component isn&apos;t showing on the page right now.
            </div>
          )}

          {activeAnn.element && (
            <div className="pt-pin-meta">
              {activeSource && (
                <button
                  type="button"
                  className="pt-pin-source-btn"
                  {...tip("Copy source path", "The file and line this component comes from.")}
                  onClick={async () => {
                    setCopiedSource(null);
                    if (await copyToClipboard(activeSource)) setCopiedSource(activeSource);
                  }}
                >
                  <Code2 size={13} />
                  <span>{activeSource}</span>
                  {copiedSource === activeSource ? (
                    <Check size={12} />
                  ) : (
                    <Copy size={12} />
                  )}
                </button>
              )}
              {activeAnn.element.componentPath &&
                activeAnn.element.componentPath.length > 0 && (
                  <div className="pt-pin-comp-path">
                    {activeAnn.element.componentPath.join(" › ")}
                  </div>
                )}
              <div
                className="pt-pin-selector"
                {...tip("CSS selector", activeAnn.element.selector)}
              >
                {activeAnn.element.selector}
              </div>
            </div>
          )}

          <textarea
            ref={commentEditorRef}
            rows={3}
            className="pt-textarea"
            onPointerDown={(e) => {
              e.stopPropagation();
              // A page may cancel mousedown, which would skip native focus.
              e.currentTarget.focus({ preventScroll: true });
            }}
            onMouseDown={(e) => e.stopPropagation()}
            placeholder="What should change here? (⌘/Ctrl+Enter to keep)"
            value={activeAnn.comment}
            onChange={(e) =>
              controller.updateAnnotationComment(activeAnn.id, e.target.value)
            }
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                controller.setActiveAnnotation(null, {
                  discardPreviousIfEmpty: true,
                });
              }
            }}
          />

          {commentStatus.notice && (
            <div className="pt-muted" role="status">
              {commentStatus.notice}
            </div>
          )}

          <SelectionPicture
            label={`Comment #${activeAnn.number}`}
            shot={shots[activeAnn.id]}
            onTake={() => retakeShot(activeAnn.id)}
            onRemove={() => removeShot(activeAnn.id)}
          />

          <div className="pt-pin-popover-foot">
            <button
              type="button"
              className="pt-btn is-danger is-subtle"
              onClick={() => controller.removeAnnotation(activeAnn.id)}
              {...tip("Delete", "Removes this comment and its picture for good.")}
            >
              <Trash2 size={13} />
              <span>Delete</span>
            </button>
            <button
              type="button"
              className="pt-btn"
              {...tip("Done", "Keeps the comment for your next message.", "⌘/Ctrl+Enter")}
              onClick={() =>
                controller.setActiveAnnotation(null, {
                  discardPreviousIfEmpty: true,
                })
              }
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Chat composer and toolbar, floating or docked as a sidebar */}
      <ExtensionAgentDock
        prefs={prefs}
        onSavePrefs={savePrefs}
        dockMode={dockMode}
        onSelectMode={selectDockMode}
        regionArmed={regionArmed}
        onToggleRegionArm={() => {
          setSketchActive(false);
          controller.setWorkTool("browse");
          setRegionArmed((prev) => !prev);
        }}
        url={currentUrl}
        origin={currentOrigin}
        pageTitle={document.title || snapshot?.pageTitle}
        viewport={viewport}
        onPaneChange={changePane}
        selectedElement={selectedElement}
        annotations={annotations}
        onFocusAnnotation={(id) =>
          controller.setActiveAnnotation(id, { discardPreviousIfEmpty: false })
        }
        onRemoveAnnotation={(id) => controller.removeAnnotation(id)}
        commentStatus={commentStatus}
        onFolderSaved={saveFolder}
        onFlushComments={commentSync.flush}
        marksLoading={pageMarks.isLoading}
        onMarkSent={markSent}
        loadUnsentElsewhere={commentSync.loadUnsentElsewhere}
        regions={regions}
        onRemoveRegion={removeRegionById}
        onHoverRegion={setHoveredRegionId}
        strokes={strokeSummaries}
        sentMarks={pageMarks.sent}
        onClearSketch={clearStrokes}
        shownDraft={shownDraft}
        draftResult={draftResult}
        onShowDraft={showDraft}
        describePage={describeForDrafts}
        shots={shots}
        onTakeShot={retakeShot}
        onRemoveShot={removeShot}
        settleShots={settleShots}
        captureScreenshot={captureAnnotatedScreenshot}
        onCloseOverlay={() => controller.cancel()}
        topStatusSlot={topStatusSlot}
        composerFocusSeq={composerFocusSeq}
        panelEscapeRef={panelEscapeRef}
      />
      <TooltipLayer root={overlayRoot} />
    </div>
  );
}
