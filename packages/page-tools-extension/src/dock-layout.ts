import type { ViewportSize } from "@cue2code/page-tools";
import { DEFAULT_THEME_ID, isThemeId, type ThemeId } from "./themes";

export type DockLayout = "floating" | "sidebar";
export type SidebarSide = "left" | "right";

/**
 * Composer position, anchored to its nearest horizontal viewport edge. Panels
 * open away from that edge, so the composer stays put as panels and text grow.
 */
export type FloatingPosition = {
  x: number;
  edge: "top" | "bottom";
  offset: number;
};

export type UiPreferences = {
  theme: ThemeId;
  layout: DockLayout;
  sidebarSide: SidebarSide;
  sidebarWidth: number;
  /** `null` keeps the dock at bottom-center. */
  floatingPos: FloatingPosition | null;
  /** Set when regions and comments get a picture only on request. */
  manualPictures?: boolean;
  /** Set when Comment outlines the element under the pointer. */
  highlightOnHover?: boolean;
  /** Provider id of the local agent new chats use. Unset means the first one installed. */
  defaultAgent?: string;
};

export const DEFAULT_UI_PREFS: UiPreferences = {
  theme: DEFAULT_THEME_ID,
  layout: "floating",
  sidebarSide: "right",
  sidebarWidth: 400,
  floatingPos: null,
};

export const SIDEBAR_MIN_WIDTH = 340;
export const SIDEBAR_MAX_WIDTH = 720;
/** With less room than this next to the sidebar, the page keeps its width and is covered. */
const PAGE_MIN_WIDTH = 320;
/** Horizontal pull away from the docked edge that turns the sidebar back into a floating dock. */
export const SIDEBAR_DETACH_PX = 48;

const DOCK_MAX_WIDTH = 820;
const DOCK_MARGIN = 12;
const DOCK_DEFAULT_OFFSET = 16;
const DOCK_GAP = 8;
const SUB_BAR_HEIGHT = 44;
const PANEL_MAX_HEIGHT = 440;
/** Narrower than the grip's inset in a flush-left dock, so parking there does not snap. */
const EDGE_SNAP_PX = 20;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseFloatingPosition(raw: unknown): FloatingPosition | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return undefined;
  const pos = raw as Partial<FloatingPosition>;
  if (
    !isFiniteNumber(pos.x) ||
    !isFiniteNumber(pos.offset) ||
    (pos.edge !== "top" && pos.edge !== "bottom")
  ) {
    return undefined;
  }
  return { x: pos.x, edge: pos.edge, offset: pos.offset };
}

/** Takes each valid field from `raw`; missing or invalid ones come from `fallback`. */
export function sanitizeUiPreferences(
  raw: unknown,
  fallback: UiPreferences = DEFAULT_UI_PREFS,
): UiPreferences {
  if (!raw || typeof raw !== "object") return fallback;
  const input = raw as Record<string, unknown>;
  const floatingPos = parseFloatingPosition(input.floatingPos);
  const manualPictures =
    typeof input.manualPictures === "boolean"
      ? input.manualPictures
      : fallback.manualPictures;
  const highlightOnHover =
    typeof input.highlightOnHover === "boolean"
      ? input.highlightOnHover
      : fallback.highlightOnHover;
  // An empty string clears the choice.
  const defaultAgent =
    typeof input.defaultAgent === "string" ? input.defaultAgent : fallback.defaultAgent;
  return {
    theme: isThemeId(input.theme) ? input.theme : fallback.theme,
    layout:
      input.layout === "floating" || input.layout === "sidebar"
        ? input.layout
        : fallback.layout,
    sidebarSide:
      input.sidebarSide === "left" || input.sidebarSide === "right"
        ? input.sidebarSide
        : fallback.sidebarSide,
    sidebarWidth: isFiniteNumber(input.sidebarWidth)
      ? clamp(Math.round(input.sidebarWidth), SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH)
      : fallback.sidebarWidth,
    floatingPos: floatingPos === undefined ? fallback.floatingPos : floatingPos,
    ...(manualPictures ? { manualPictures } : {}),
    ...(highlightOnHover ? { highlightOnHover } : {}),
    ...(defaultAgent ? { defaultAgent } : {}),
  };
}

export function clampSidebarWidth(width: number, viewportWidth: number): number {
  const max = clamp(
    Math.round(viewportWidth / 2),
    SIDEBAR_MIN_WIDTH,
    SIDEBAR_MAX_WIDTH,
  );
  return Math.min(clamp(Math.round(width), SIDEBAR_MIN_WIDTH, max), viewportWidth);
}

/** The width the page gives up for a sidebar, or 0 when the window is too narrow to share. */
export function sidebarPaneWidth(sidebarWidth: number, viewportWidth: number): number {
  return viewportWidth - sidebarWidth >= PAGE_MIN_WIDTH ? sidebarWidth : 0;
}

/** Keep the editor beside the sidebar if it fits, otherwise let it cover the sidebar. */
export function placeCommentPopover(
  pin: { x: number; y: number },
  viewport: ViewportSize,
  prefs: Pick<UiPreferences, "layout" | "sidebarSide" | "sidebarWidth">,
) {
  const width = Math.min(332, viewport.width - 2 * DOCK_MARGIN);
  const sidebar =
    prefs.layout === "sidebar" ? clampSidebarWidth(prefs.sidebarWidth, viewport.width) : 0;
  const aboveSidebar = viewport.width - sidebar < width + 2 * DOCK_MARGIN;
  const inset = aboveSidebar ? 0 : sidebar;
  const minLeft = DOCK_MARGIN + (prefs.sidebarSide === "left" ? inset : 0);
  const maxLeft =
    viewport.width - width - DOCK_MARGIN - (prefs.sidebarSide === "right" ? inset : 0);
  const left = pin.x + 20 <= maxLeft ? pin.x + 20 : pin.x - width - 20;
  const top = clamp(pin.y - 24, DOCK_MARGIN, viewport.height - 400);
  return {
    left: clamp(left, minLeft, maxLeft),
    top,
    maxHeight: viewport.height - top - DOCK_MARGIN,
    overflowY: "auto" as const,
    zIndex: aboveSidebar ? 2147483646 : undefined,
  };
}

export function floatingDockWidth(viewportWidth: number): number {
  return Math.min(DOCK_MAX_WIDTH, viewportWidth - DOCK_MARGIN * 2);
}

/** Converts a dragged composer rectangle into a clamped, edge-anchored position. */
export function anchorFloatingDock(
  point: { left: number; top: number },
  dock: ViewportSize,
  viewport: ViewportSize,
): FloatingPosition {
  const x = clamp(
    Math.round(point.left),
    DOCK_MARGIN,
    viewport.width - dock.width - DOCK_MARGIN,
  );
  const top = clamp(
    Math.round(point.top),
    DOCK_MARGIN,
    viewport.height - dock.height - DOCK_MARGIN,
  );
  return top + dock.height / 2 < viewport.height / 2
    ? { x, edge: "top", offset: top }
    : {
        x,
        edge: "bottom",
        offset: Math.round(viewport.height - top - dock.height),
      };
}

export type ResolvedFloatingDock = {
  left: number;
  edge: FloatingPosition["edge"];
  offset: number;
  panelMaxHeight: number;
};

/**
 * Fits a saved position into the current viewport, which may differ from the one it was
 * saved in. The edge is chosen again, so panels always open into the larger free side.
 */
export function resolveFloatingDock(
  position: FloatingPosition | null,
  dock: ViewportSize,
  viewport: ViewportSize,
  hasSubBar: boolean,
  /** Of the bars between the dock and its panel. */
  barsHeight = 0,
): ResolvedFloatingDock {
  const savedOffset = position?.offset ?? DOCK_DEFAULT_OFFSET;
  const { x, edge, offset } = anchorFloatingDock(
    {
      left: position?.x ?? (viewport.width - dock.width) / 2,
      top:
        position?.edge === "top"
          ? savedOffset
          : viewport.height - dock.height - savedOffset,
    },
    dock,
    viewport,
  );
  const reserved =
    (hasSubBar ? SUB_BAR_HEIGHT + DOCK_GAP : 0) + (barsHeight > 0 ? barsHeight + DOCK_GAP : 0);
  return {
    left: x,
    edge,
    offset,
    panelMaxHeight: clamp(
      viewport.height - offset - dock.height - DOCK_GAP - DOCK_MARGIN - reserved,
      0,
      PANEL_MAX_HEIGHT,
    ),
  };
}

/**
 * Puts a tooltip above its control, or below when there is no room. The items of a menu get
 * it beside them, where it covers no other item.
 */
export function placeTooltip(
  target: { left: number; top: number; right: number; bottom: number },
  size: ViewportSize,
  viewport: ViewportSize,
  beside: boolean,
): { left: number; top: number } {
  const fit = (value: number, length: number, room: number) =>
    clamp(value, DOCK_GAP, Math.max(DOCK_GAP, room - length - DOCK_GAP));
  const middle = (target.left + target.right - size.width) / 2;
  if (beside) {
    const before = target.left - size.width - DOCK_GAP;
    const after = target.right + DOCK_GAP;
    const hasRoom = before >= DOCK_GAP || after + size.width <= viewport.width - DOCK_GAP;
    if (hasRoom) {
      const top = (target.top + target.bottom - size.height) / 2;
      return {
        left: before >= DOCK_GAP ? before : after,
        top: fit(top, size.height, viewport.height),
      };
    }
  }
  const above = target.top - size.height - DOCK_GAP;
  return {
    left: fit(middle, size.width, viewport.width),
    top: above >= DOCK_GAP ? above : fit(target.bottom + DOCK_GAP, size.height, viewport.height),
  };
}

export function detectEdgeSnap(
  pointerX: number,
  viewportWidth: number,
): SidebarSide | null {
  if (pointerX <= EDGE_SNAP_PX) return "left";
  if (pointerX >= viewportWidth - EDGE_SNAP_PX) return "right";
  return null;
}
