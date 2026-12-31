import {
  buildElementSelector,
  createAnnotationAnchor,
  findReplacementElement,
  matchesAnchorIdentifiers,
  restoreAnnotationAnchor,
  saveAnnotationAnchor,
  type InspectedRect,
} from "@cue2code/page-tools";
import { EXT_OVERLAY_SELECTOR } from "./protocol";
import type { SavedMarkAnchor } from "./saved-marks";

type Offset = { x: number; y: number };

/** `box` is null for a restored mark, because only the element's own place was saved. */
type AnchorLink = { element: Element; origin: Offset; box: DOMRect | null };

/**
 * Where a mark was made on the page: the element under it, then its ancestors up to the
 * root, each with its content origin and box at that moment. The ancestors take over when
 * a re-render removes the element.
 */
export type PageAnchor = readonly AnchorLink[];

/** Viewport position of an element's content, which moves when the element itself scrolls. */
function contentOrigin(element: Element): Offset {
  const rect = element.getBoundingClientRect();
  // The root's box already moves with the page scroll.
  return element === element.ownerDocument.scrollingElement
    ? { x: rect.left, y: rect.top }
    : { x: rect.left - element.scrollLeft, y: rect.top - element.scrollTop };
}

export function anchorElement(target: Element): PageAnchor {
  const anchor: AnchorLink[] = [];
  for (let el: Element | null = target; el; el = el.parentElement) {
    anchor.push({
      element: el,
      origin: contentOrigin(el),
      box: el.getBoundingClientRect(),
    });
  }
  return anchor;
}

function isRendered(element: Element): boolean {
  return element.isConnected && element.getClientRects().length > 0;
}

function isVisible(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  return view?.getComputedStyle(element).visibility !== "hidden";
}

/** The element and ancestors that cut off its content, such as scroll areas. */
function clippingElements(target: Element): Element[] {
  const view = target.ownerDocument.defaultView;
  const { body, documentElement: root } = target.ownerDocument;
  if (!view) return [];
  const clipping: Element[] = [];
  let skipStatic = false;
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    const style = view.getComputedStyle(el);
    // An absolutely positioned element is only cut off from its containing block up.
    if (skipStatic && style.position === "static" && style.transform === "none") {
      continue;
    }
    // The browser applies the body's overflow to the viewport unless the root sets its own.
    const appliesToViewport =
      el === body && view.getComputedStyle(root).overflowY === "visible";
    if (
      !appliesToViewport &&
      (style.overflowX !== "visible" || style.overflowY !== "visible")
    ) {
      clipping.push(el);
    }
    if (style.position === "fixed") break;
    skipStatic = style.position === "absolute";
  }
  return clipping;
}

function intersectRects(a: InspectedRect, b: InspectedRect): InspectedRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/**
 * Current position of a marked area, reduced to what its scroll areas still show, or
 * `null` when it is hidden. Pictures must use this: the pixels at a hidden mark belong to
 * something the user did not select.
 */
export function visibleMarkRect(
  anchor: PageAnchor,
  rect: InspectedRect,
): InspectedRect | null {
  const target = anchor[0]?.element;
  if (target?.isConnected && !isRendered(target)) return null;
  const live = anchor.find(({ element }) => isRendered(element));
  if (!live || !isVisible(live.element)) return null;

  const offset = anchorOffset(anchor);
  let visible: InspectedRect | null = translateRect(rect, offset);
  for (const element of clippingElements(live.element)) {
    if (!visible) return null;
    const box = element.getBoundingClientRect();
    const before = anchor.find((link) => link.element === element)?.box;
    // Until the content moves within it, everything selected across its edge still holds.
    const unchanged =
      before &&
      Math.abs(box.x - before.x - offset.x) < 1 &&
      Math.abs(box.y - before.y - offset.y) < 1 &&
      Math.abs(box.width - before.width) < 1 &&
      Math.abs(box.height - before.height) < 1;
    if (!unchanged) visible = intersectRects(visible, box);
  }
  return visible;
}

/** Whether a point on an element is on show rather than hidden or cut off by a scroll area. */
export function isPointShown(element: Element | null, point: Offset): boolean {
  if (!element) return false;
  return (
    isRendered(element) &&
    isVisible(element) &&
    clippingElements(element).every((el) => {
      const box = el.getBoundingClientRect();
      return (
        point.x >= box.left &&
        point.x <= box.right &&
        point.y >= box.top &&
        point.y <= box.bottom
      );
    })
  );
}

export function anchorPagePoint(x: number, y: number): PageAnchor {
  return anchorElement(
    document
      .elementsFromPoint(x, y)
      .find((el) => !el.closest(EXT_OVERLAY_SELECTOR)) ?? document.documentElement,
  );
}

/** The part of an anchor that finds the same place after a reload. */
export function saveMarkAnchor(anchor: PageAnchor): SavedMarkAnchor {
  const [target] = anchor;
  const root = anchor.at(-1);
  if (!target || !root) return { origin: { x: 0, y: 0 } };
  const { element, origin } = target;
  if (/^(html|body)$/i.test(element.tagName)) return { origin: root.origin };
  return {
    element: saveAnnotationAnchor(createAnnotationAnchor(element, 0, 0)),
    selector: buildElementSelector(element),
    origin,
  };
}

/** Text this long belongs to a container, whose content can change without it moving. */
const CONTAINER_TEXT_LENGTH = 200;

function findMarkedElement({ element: saved, selector }: SavedMarkAnchor): Element | undefined {
  if (!saved) return document.documentElement;
  const same = findReplacementElement(restoreAnnotationAnchor(saved), selector, document);
  if (same || !selector || saved.identity.text.length < CONTAINER_TEXT_LENGTH) return same;
  try {
    const found = document.querySelectorAll(selector);
    const [container] = found;
    return found.length === 1 && container && matchesAnchorIdentifiers(container, saved.identity)
      ? container
      : undefined;
  } catch {
    // Long selectors are cut off and may not parse.
    return undefined;
  }
}

/** Finds a saved mark's place on the page, or null while its element is not there. */
export function restoreMarkAnchor(saved: SavedMarkAnchor): PageAnchor | null {
  const element = findMarkedElement(saved);
  if (!element) return null;
  const now = contentOrigin(element);
  const moved = { x: now.x - saved.origin.x, y: now.y - saved.origin.y };
  // As if every link had been measured when the mark was made.
  return anchorElement(element).map(({ element: el, origin }) => ({
    element: el,
    origin: { x: origin.x - moved.x, y: origin.y - moved.y },
    box: null,
  }));
}

/** How far the page content under a mark has moved since the mark was made. */
export function anchorOffset(anchor: PageAnchor): Offset {
  const live = anchor.find(({ element }) => isRendered(element));
  if (!live) return { x: 0, y: 0 };
  const now = contentOrigin(live.element);
  return { x: now.x - live.origin.x, y: now.y - live.origin.y };
}

export function translateRect<T extends Offset>(rect: T, offset: Offset): T {
  return { ...rect, x: rect.x + offset.x, y: rect.y + offset.y };
}
