import {
  DEFAULT_REDACTION_RULES,
  isProtectedElement,
  type InspectedRect,
  type ViewportSize,
} from "@cue2code/page-tools";
import { loadScreenshotImage } from "./sketch";

const PROTECTED = DEFAULT_REDACTION_RULES.map((rule) => rule.candidateSelector ?? rule.selector ?? "*").join(", ");
const TOP_LAYER = "dialog, [popover]";
const VIEW_TRANSITION = ":active-view-transition";
const REDACTION_COLOR = "#141618";
const REDACTION_ERROR = "The picture was skipped because protected content could not be hidden safely. Try again.";
const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

function computed(element: Element): CSSStyleDeclaration {
  const view = element.ownerDocument.defaultView;
  if (!view) throw new Error(REDACTION_ERROR);
  return view.getComputedStyle(element);
}

function composedParent(element: Element): Element | null {
  if (element.assignedSlot) return element.assignedSlot;
  if (element.parentElement) return element.parentElement;
  const root = element.getRootNode();
  const view = element.ownerDocument.defaultView;
  return view && root instanceof view.ShadowRoot ? root.host : null;
}

function isFrame(element: Element): element is HTMLIFrameElement {
  return element.localName === "iframe" && element.namespaceURI === HTML_NAMESPACE;
}

function intersect(a: InspectedRect, b: InspectedRect): InspectedRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function clipToScrollports(rect: InspectedRect, element: Element): InspectedRect | null {
  const doc = element.ownerDocument;
  for (let parent = composedParent(element); parent; parent = composedParent(parent)) {
    if (parent === doc.documentElement) break;
    const style = computed(parent);
    if (parent === doc.body && computed(doc.documentElement).overflowY === "visible") continue;
    const clipX = style.overflowX !== "visible";
    const clipY = style.overflowY !== "visible";
    if (!clipX && !clipY) continue;
    const bounds = parent.getBoundingClientRect();
    const clipped = intersect(rect, {
      x: clipX ? bounds.left + parent.clientLeft : rect.x,
      y: clipY ? bounds.top + parent.clientTop : rect.y,
      width: clipX ? parent.clientWidth : rect.width,
      height: clipY ? parent.clientHeight : rect.height,
    });
    if (!clipped) return null;
    rect = clipped;
  }
  return rect;
}

function frameRect(frame: HTMLIFrameElement): InspectedRect {
  // A rotated, scaled, or zoomed frame does not share its parent's CSS pixel grid.
  for (let element: Element | null = frame; element; element = composedParent(element)) {
    const style = computed(element);
    if (style.transform !== "none" || style.rotate !== "none" || style.scale !== "none" || (style.zoom && style.zoom !== "1")) {
      throw new Error(REDACTION_ERROR);
    }
  }
  const style = computed(frame);
  const rect = frame.getBoundingClientRect();
  const left = Number.parseFloat(style.paddingLeft);
  const top = Number.parseFloat(style.paddingTop);
  const right = Number.parseFloat(style.paddingRight);
  const bottom = Number.parseFloat(style.paddingBottom);
  return {
    x: rect.left + frame.clientLeft + left,
    y: rect.top + frame.clientTop + top,
    width: frame.clientWidth - left - right,
    height: frame.clientHeight - top - bottom,
  };
}

function discover(doc: Document, overlay: Element) {
  const roots: (Document | ShadowRoot)[] = [];
  const frames = new Map<HTMLIFrameElement, Document | null>();
  const targets = new Set<Element>();
  const topLayer: Element[] = [];
  const visit = (root: Document | ShadowRoot) => {
    roots.push(root);
    for (const element of root.querySelectorAll("*")) {
      if (element === overlay || overlay.contains(element)) continue;
      if (element.matches(PROTECTED) && isProtectedElement(element)) targets.add(element);
      if (element.matches(TOP_LAYER)) topLayer.push(element);
      if (element.shadowRoot) visit(element.shadowRoot);
      if (isFrame(element)) {
        const child = element.contentDocument;
        frames.set(element, child);
        if (child) visit(child);
        // A frame from another origin may contain its own protected content.
        else targets.add(element);
      }
    }
  };
  visit(doc);
  // A dialog or popover can escape a protected ancestor's opacity, including through a slot.
  const unsafeLayer = topLayer.some((element) => {
    for (let parent: Element | null = element; parent; parent = composedParent(parent)) {
      if (targets.has(parent)) return true;
    }
    return false;
  });
  return { roots, frames, targets, unsafeLayer };
}

/**
 * Pages change all the time, for example a clock or a streamed answer. Only a change that adds
 * or uncovers protected content spoils the picture. What is still there is found by a new scan,
 * so this is for content that comes and goes while Chrome takes the picture.
 */
function touchesProtected({ type, attributeName, target, addedNodes }: MutationRecord): boolean {
  // Elements in a same-origin frame have that frame's prototype, not this window's.
  if (type === "attributes") {
    // A field can become protected and lose its marker again before this callback.
    if (attributeName === "type") return target.nodeName === "INPUT";
    if (attributeName === "autocomplete") {
      return target.nodeName === "INPUT" || target.nodeName === "TEXTAREA";
    }
    return true;
  }
  for (const node of addedNodes) {
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const element = node as Element;
    if (isProtectedElement(element) || element.querySelector(PROTECTED)) return true;
    // A transient subtree may contain a separate document or shadow tree.
    if (isFrame(element) || element.shadowRoot) return true;
    for (const child of element.querySelectorAll("*")) {
      if (isFrame(child) || child.shadowRoot) return true;
    }
  }
  return false;
}

function hide(element: Element): () => void {
  if (!("style" in element) || (element.namespaceURI !== HTML_NAMESPACE && element.namespaceURI !== SVG_NAMESPACE)) {
    throw new Error(REDACTION_ERROR);
  }
  const { style } = element;
  const view = element.ownerDocument.defaultView;
  const display = computed(element).display;
  // Important styles inside a shadow root can override a host or slotted element's inline style.
  if (
    !view || !(style instanceof view.CSSStyleDeclaration) || display === "contents" ||
    element === element.ownerDocument.body || element === element.ownerDocument.documentElement ||
    element.assignedSlot || element.shadowRoot ||
    (element.namespaceURI === SVG_NAMESPACE && element.localName !== "svg")
  ) throw new Error(REDACTION_ERROR);
  const originalStyle = element.getAttribute("style");
  const overrides = { "transition-property": "none", opacity: "0", display };
  const original = Object.entries(overrides).map(([name, hidden]) => ({
    name,
    hidden,
    value: style.getPropertyValue(name),
    priority: style.getPropertyPriority(name),
  }));
  for (const { name, hidden } of original) style.setProperty(name, hidden, "important");
  const captureStyle = element.getAttribute("style");
  return () => {
    if (element.getAttribute("style") === captureStyle) {
      if (originalStyle === null) element.removeAttribute("style");
      else element.setAttribute("style", originalStyle);
      return;
    }
    for (const { name, hidden, value, priority } of original) {
      if (style.getPropertyValue(name) === hidden && style.getPropertyPriority(name) === "important") {
        if (value) style.setProperty(name, value, priority);
        else style.removeProperty(name);
      }
    }
    if (originalStyle === null && !style.length) element.removeAttribute("style");
  };
}

function measureMasks(targets: ReadonlySet<Element>, doc: Document, viewport: ViewportSize): InspectedRect[] {
  const boxes: InspectedRect[] = [];
  const bounds = { x: 0, y: 0, ...viewport };
  for (const target of targets) {
    if (computed(target).visibility !== "visible") continue;
    for (const box of target.getClientRects()) {
      let element = target;
      let rect: InspectedRect | null = { x: box.left, y: box.top, width: box.width, height: box.height };
      while (rect) {
        rect = clipToScrollports(rect, element);
        if (!rect) break;
        if (element.ownerDocument === doc) {
          const visible = intersect(rect, bounds);
          if (visible) boxes.push(visible);
          break;
        }
        const frame = element.ownerDocument.defaultView?.frameElement;
        if (!frame || !isFrame(frame)) throw new Error(REDACTION_ERROR);
        const area = frameRect(frame);
        rect = intersect({ ...rect, x: rect.x + area.x, y: rect.y + area.y }, area);
        element = frame;
      }
    }
  }
  return boxes;
}

async function paintMasks(doc: Document, dataUrl: string, viewport: ViewportSize, boxes: readonly InspectedRect[]): Promise<string> {
  if (!boxes.length) return dataUrl;
  const img = await loadScreenshotImage(dataUrl);
  const canvas = doc.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.width || !canvas.height) throw new Error(REDACTION_ERROR);
  ctx.drawImage(img, 0, 0);
  const sx = canvas.width / viewport.width;
  const sy = canvas.height / viewport.height;
  ctx.fillStyle = REDACTION_COLOR;
  for (const box of boxes) {
    const left = Math.floor(box.x * sx);
    const top = Math.floor(box.y * sy);
    ctx.fillRect(left, top, Math.ceil((box.x + box.width) * sx) - left, Math.ceil((box.y + box.height) * sy) - top);
  }
  const masked = canvas.toDataURL("image/jpeg", 0.85);
  if (masked === "data:,") throw new Error(REDACTION_ERROR);
  return masked;
}

/** Hide in the renderer before requesting pixels. The rectangles only paint the placeholders. */
export async function captureRedactedScreenshot(
  overlay: Element,
  waitForPaint: () => Promise<void>,
  capture: () => Promise<string>,
  beforeCapture?: () => void,
): Promise<string> {
  const doc = overlay.ownerDocument;
  const view = doc.defaultView;
  if (!view) throw new Error(REDACTION_ERROR);
  const initial = discover(doc, overlay);
  if (initial.unsafeLayer) throw new Error(REDACTION_ERROR);
  const restore: (() => void)[] = [];
  let changed = false;
  const noteChange = () => { changed = true; };
  const readChanges = (records: MutationRecord[]) => {
    if (records.some(touchesProtected)) noteChange();
  };
  const changes = new MutationObserver(readChanges);
  const verify = () => {
    readChanges(changes.takeRecords());
    if (changed) throw new Error(REDACTION_ERROR);
    // Attaching a shadow root or navigating an iframe need not change the parent DOM.
    const current = discover(doc, overlay);
    if (current.targets.size !== initial.targets.size || current.unsafeLayer) {
      throw new Error(REDACTION_ERROR);
    }
    if (current.roots.length !== initial.roots.length || current.frames.size !== initial.frames.size) {
      throw new Error(REDACTION_ERROR);
    }
    for (const [frame, child] of current.frames) {
      if (initial.frames.get(frame) !== child) {
        throw new Error(REDACTION_ERROR);
      }
    }
    for (const [index, root] of current.roots.entries()) {
      if (initial.roots[index] !== root) throw new Error(REDACTION_ERROR);
      if (!("documentElement" in root)) continue;
      // View transitions can display an earlier frame over the masked DOM.
      const activeTransition = root.defaultView?.CSS.supports(`selector(${VIEW_TRANSITION})`)
        ? root.documentElement.matches(VIEW_TRANSITION)
        : root.getAnimations().some(({ effect }) =>
          effect && "pseudoElement" in effect && typeof effect.pseudoElement === "string" &&
          effect.pseudoElement.startsWith("::view-transition"),
        );
      if (root.fullscreenElement || activeTransition) throw new Error(REDACTION_ERROR);
    }
    for (const target of current.targets) {
      if (!initial.targets.has(target)) throw new Error(REDACTION_ERROR);
      const style = computed(target);
      if (style.opacity !== "0" || style.display === "contents") throw new Error(REDACTION_ERROR);
    }
  };

  let boxes: InspectedRect[];
  let dataUrl: string;
  let viewport: ViewportSize;
  try {
    for (const target of initial.targets) restore.push(hide(target));
    for (const root of initial.roots) {
      changes.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-page-tool-redact", "type", "autocomplete", "popover", "slot"],
      });
      root.addEventListener("fullscreenchange", noteChange, true);
    }
    for (const target of initial.targets) changes.observe(target, { attributes: true, attributeFilter: ["style"] });
    doc.addEventListener("visibilitychange", noteChange);
    // Frames of other sites cannot be read at all, and ads in them reload often.
    for (const [frame, child] of initial.frames) {
      if (child) frame.addEventListener("load", noteChange);
    }
    await waitForPaint();
    beforeCapture?.();
    verify();
    viewport = { width: view.innerWidth, height: view.innerHeight };
    if (initial.targets.size && view.visualViewport && view.visualViewport.scale !== 1) throw new Error(REDACTION_ERROR);
    boxes = measureMasks(initial.targets, doc, viewport);
    dataUrl = await capture();
    verify();
    if (viewport.width !== view.innerWidth || viewport.height !== view.innerHeight ||
        (initial.targets.size && view.visualViewport && view.visualViewport.scale !== 1)) {
      throw new Error(REDACTION_ERROR);
    }
    const after = measureMasks(initial.targets, doc, viewport);
    if (after.length !== boxes.length || after.some((box, i) => {
      const previous = boxes[i];
      return box.x !== previous.x || box.y !== previous.y || box.width !== previous.width || box.height !== previous.height;
    })) throw new Error(REDACTION_ERROR);
  } finally {
    changes.disconnect();
    doc.removeEventListener("visibilitychange", noteChange);
    for (const root of initial.roots) root.removeEventListener("fullscreenchange", noteChange, true);
    for (const frame of initial.frames.keys()) frame.removeEventListener("load", noteChange);
    for (const unhide of restore) unhide();
  }
  return paintMasks(doc, dataUrl, viewport, boxes);
}
