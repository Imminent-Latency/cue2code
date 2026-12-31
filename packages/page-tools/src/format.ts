import { isElementTextProtected } from "./inspector";
import type {
  ElementSourceLocation,
  InspectedElement,
  PageAnnotation,
  PageRegionSelection,
  ViewportSize,
} from "./types";

/** Whether a hash is a link to a place in this page. Without a page it is taken for one. */
function namesElement(name: string): boolean {
  if (typeof document === "undefined" || name === "top") return true;
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    // Not encoded, so it is the name itself.
  }
  return [name, decoded].some(
    (id) => document.getElementById(id) || document.getElementsByName(id).length > 0,
  );
}

/**
 * Identifies a page within its site. Many apps keep their page in the hash, such as
 * `#/settings`, `#component/Button` or `#tokens`. A hash that names an element is only a link
 * to that section, so it does not count.
 */
export function pageKey(url: string, isSection = namesElement): string {
  const { pathname, search, hash } = new URL(url);
  const isRoute = /^#!|[/?=]/.test(hash) || (hash.length > 1 && !isSection(hash.slice(1)));
  return `${pathname}${search}${isRoute ? hash : ""}`;
}

/**
 * The part of an address that may leave the browser. A query, a login and most hashes can
 * hold sign-in tokens, so only the path and a hash that names a page stay: a route such as
 * `#/settings`, or plain words such as `#design-tokens`.
 */
export function shareableUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url.split(/[?#]/, 1)[0]!;
  }
  // The path of a `data:` address is the page itself.
  if (!/^(?:https?|file):$/.test(parsed.protocol)) return parsed.protocol;
  const route = parsed.hash.split(/[?&=]/, 1)[0]!;
  const namesPage =
    route.includes("/") || (route === parsed.hash && /^#!?[a-z_-]{1,40}$/i.test(route));
  return `${parsed.protocol}//${parsed.host}${parsed.pathname}${namesPage ? route : ""}`;
}

function sharedUrlLine(url: string): string {
  // Without this an agent could take a page that needs its query for a broken one.
  const shared = shareableUrl(url);
  const cut =
    /\?|^\w+:\/\/[^/?#]*@/.test(url) || (url.includes("#") && !shared.includes("#"));
  return `${literal(shared)}${cut ? " (the rest of the address was left out)" : ""}`;
}

function isSamePage(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin && pageKey(a) === pageKey(b);
  } catch {
    return a === b;
  }
}

export function formatSourceLocation(
  loc?: ElementSourceLocation,
): string | undefined {
  if (!loc?.filePath) return undefined;
  if (loc.line && loc.line > 0) {
    return `${loc.filePath}:${loc.line}`;
  }
  return loc.filePath;
}

export type FormatAnnotationsForAgentOptions<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  url?: string;
  pageTitle?: string;
  viewport?: ViewportSize;
  /** Set when the page has only part of the viewport's width. */
  pageWidth?: number;
  summaryNote?: string;
  selectedElement?: InspectedElement<TSemantic, TExtra>;
  annotations?: readonly PageAnnotation<TSemantic, TExtra>[];
  regions?: readonly PageRegionSelection<TSemantic, TExtra>[];
  sketchStrokeCount?: number;
  /** Labels of the attached images, in attachment order. */
  pictureLabels?: readonly string[];
};

/** Page data must stay inside its field, even when it contains Markdown. */
function literal(value: string, code = false): string {
  const text = value.replace(/[\r\n\u0085\u2028\u2029]+/g, " ").trim();
  if (!code) {
    // Intraword underscores in URLs and names do not start emphasis.
    return text.replace(/[\\`*[\]<>~]|(?<!\w)_|_(?!\w)|#(?=#)|^#(?=\s|$)/g, "\\$&");
  }

  // Backslash escapes do not work inside a Markdown code span.
  let fence = "`";
  for (const [run] of text.matchAll(/`+/g)) {
    if (run.length >= fence.length) fence = run + "`";
  }
  if (!text) return "` `";
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function indentContinuation(value: string, indent: string): string {
  return value.replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, `$&${indent}`);
}

function pushElementDetails(
  lines: string[],
  el: InspectedElement<unknown, unknown>,
  indent: string,
  regionComponent = false,
): void {
  const source = formatSourceLocation(el.sourceLocation);
  if (regionComponent) {
    const location = source ? ` (${literal(source, true)})` : "";
    lines.push(`${indent}- **${literal(el.label)}**${location}`);
    indent += "  ";
  } else if (source) {
    lines.push(`${indent}- Source: ${literal(source, true)}`);
  }
  if (el.componentPath?.length) {
    lines.push(`${indent}- Component path: ${literal(el.componentPath.join(" > "), true)}`);
  }
  lines.push(`${indent}- Selector: ${literal(el.selector, true)}`);
  lines.push(
    `${indent}- Rect: ${el.rect.width}×${el.rect.height} at (${el.rect.x}, ${el.rect.y})`,
  );
}

/**
 * Formats pinned page comments and component metadata as concise Markdown
 * ready to paste into a coding agent prompt.
 */
export function formatAnnotationsForAgent<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
>(options: FormatAnnotationsForAgentOptions<TSemantic, TExtra>): string {
  const lines: string[] = ["## UI Feedback"];
  if (options.url) {
    lines.push(`- URL: ${sharedUrlLine(options.url)}`);
    if (options.viewport) {
      const { width, height } = options.viewport;
      lines.push(
        `- Viewport: ${width}×${height}${
          options.pageWidth
            ? ` (a docked tool sidebar leaves the page ${options.pageWidth}px of the width; media queries still see ${width}px)`
            : ""
        }`,
      );
    }
  }
  if (options.summaryNote?.trim()) {
    lines.push(`- Summary: ${indentContinuation(options.summaryNote, "  ")}`);
  }
  if (options.sketchStrokeCount && options.sketchStrokeCount > 0) {
    lines.push(
      `- Sketch markup: ${options.sketchStrokeCount} ${options.sketchStrokeCount === 1 ? "stroke" : "strokes"} drawn on the attached screenshot`,
    );
  }

  const regions = options.regions ?? [];
  if (regions.length > 0) {
    lines.push("", "### Selected Regions");
    for (const region of regions) {
      const compCount = region.components.length;
      lines.push(
        `${region.number}. **Region #${region.number}** (${region.rect.width}×${region.rect.height} at ${region.rect.x}, ${region.rect.y}) — ${compCount} ${compCount === 1 ? "component" : "components"}`,
      );
      const indent = " ".repeat(`${region.number}. `.length);
      if (compCount === 0) {
        lines.push(`${indent}- (no matching components inside region)`);
      } else {
        for (const comp of region.components) {
          pushElementDetails(lines, comp, indent, true);
        }
      }
    }
  }

  const annotations = options.annotations ?? [];
  if (annotations.length > 0) {
    lines.push("", "### Pinned Comments");
    for (const ann of annotations) {
      const label = ann.element?.label ?? `Point (${ann.point.xPct}%, ${ann.point.yPct}%)`;
      const marker = `${ann.number}. `;
      const indent = " ".repeat(marker.length);
      const comment = ann.comment.trim() ? ann.comment : "(no comment text)";
      lines.push(`${marker}**${literal(label)}** — ${indentContinuation(comment, indent)}`);
      if (options.url && ann.url && !isSamePage(ann.url, options.url)) {
        lines.push(`${indent}- Page: ${sharedUrlLine(ann.url)}`);
      }
      if (ann.element) pushElementDetails(lines, ann.element, indent);
    }
  } else if (options.selectedElement) {
    lines.push("", `### Selected Component: ${literal(options.selectedElement.label)}`);
    pushElementDetails(lines, options.selectedElement, "");
  }

  const pictureLabels = options.pictureLabels ?? [];
  if (pictureLabels.length > 0) {
    lines.push("", "### Attached Pictures (in order)");
    pictureLabels.forEach((label, idx) => lines.push(`${idx + 1}. ${literal(label)}`));
  }

  return lines.join("\n");
}

const IDENTITY_ATTRIBUTES = ["id", "aria-label", "name", "data-testid", "href"] as const;
type IdentityAttribute = (typeof IDENTITY_ATTRIBUTES)[number];

/** What tells an element apart from look-alikes once the original node is gone. */
export type ElementIdentity = Partial<Record<IdentityAttribute, string>> & {
  tagName: string;
  childCount: number;
  text: string;
  context: string;
  redacted?: boolean;
  /** Containers up to the page body, so a dialog's row differs from the same row behind it. */
  scope: string;
};

/** The part of an anchor that can be stored and used to find the element again later. */
export type SavedAnnotationAnchor = {
  offsetXRatio: number;
  offsetYRatio: number;
  identity: ElementIdentity;
  hadLookalikes: boolean;
};

export type AnnotationAnchor = SavedAnnotationAnchor & {
  /** `null` for a restored pin whose element has not been found on the page yet. */
  element: Element | null;
  /** Elements with the same identity that were already there, so cannot be a replacement. */
  lookalikes: WeakSet<Element>;
  isTextProtected: (element: Element) => boolean;
};

/** Text at least this long identifies an element without its surroundings. */
const DISTINCTIVE_TEXT_LENGTH = 40;
const MAX_IDENTITY_TEXT_LENGTH = 500;

/** Keeps stored identities small when a pin sits on a large container. */
function identityText(text: string): string {
  return text.length > MAX_IDENTITY_TEXT_LENGTH
    ? `${text.slice(0, MAX_IDENTITY_TEXT_LENGTH)}…${text.length}`
    : text;
}

function elementText(element: Element): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Ancestors from the parent up to, but not including, the page body. */
function containersOf(element: Element): Element[] {
  const containers: Element[] = [];
  for (
    let el = element.parentElement;
    el && el.tagName !== "BODY" && el.tagName !== "HTML";
    el = el.parentElement
  ) {
    containers.push(el);
  }
  return containers;
}

/** Text of the closest ancestor that says more than the element, such as a button's row. */
function surroundingText(
  element: Element,
  text: string,
  isTextProtected: (element: Element) => boolean,
): string {
  if (text.length >= DISTINCTIVE_TEXT_LENGTH) return text;
  for (const el of containersOf(element)) {
    if (isTextProtected(el)) break;
    const context = elementText(el);
    if (context !== text) return context;
  }
  return text;
}

// Generated ids, such as React's ":r5:", change each time a component mounts.
const GENERATED_ID = /[\d:«»]/;

function containerScope(element: Element): string {
  return containersOf(element)
    .map((el) => {
      const id = el.getAttribute("id") ?? "";
      return [
        el.tagName,
        GENERATED_ID.test(id) ? "*" : id,
        el.getAttribute("role") ?? "",
        el.getAttribute("class") ?? "",
      ].join("|");
    })
    .join("\n");
}

function readElementIdentity(
  element: Element,
  isTextProtected: (element: Element) => boolean,
): ElementIdentity {
  const identity: ElementIdentity = {
    tagName: element.tagName,
    childCount: element.childElementCount,
    text: "",
    context: "",
    scope: containerScope(element),
  };
  if (isTextProtected(element)) {
    identity.redacted = true;
    return identity;
  }
  const text = elementText(element);
  identity.text = identityText(text);
  identity.context = identityText(surroundingText(element, text, isTextProtected));
  for (const attr of IDENTITY_ATTRIBUTES) {
    const value = element.getAttribute?.(attr);
    if (value && !(attr === "id" && GENERATED_ID.test(value))) {
      identity[attr] = value;
    }
  }
  return identity;
}

/** Older pins have no attributes to compare. */
export function matchesAnchorIdentifiers(element: Element, identity: ElementIdentity): boolean {
  for (const attr of IDENTITY_ATTRIBUTES) {
    if (identity[attr] !== undefined && element.getAttribute?.(attr) !== identity[attr]) {
      return false;
    }
  }
  return true;
}

function findMatchingElements(
  doc: Document,
  identity: ElementIdentity,
  isTextProtected: (element: Element) => boolean,
): Element[] {
  return Array.from(doc.getElementsByTagName(identity.tagName)).filter((el) => {
    if (el.childElementCount !== identity.childCount || !matchesAnchorIdentifiers(el, identity)) {
      return false;
    }
    if (isTextProtected(el)) return identity.redacted && containerScope(el) === identity.scope;
    if (identity.redacted) return false;
    const text = elementText(el);
    return (
      identityText(text) === identity.text &&
      containerScope(el) === identity.scope &&
      identityText(surroundingText(el, text, isTextProtected)) === identity.context
    );
  });
}

export function createAnnotationAnchor(
  element: Element,
  offsetXRatio: number,
  offsetYRatio: number,
  isTextProtected: (element: Element) => boolean = isElementTextProtected,
): AnnotationAnchor {
  const identity = readElementIdentity(element, isTextProtected);
  const others = findMatchingElements(element.ownerDocument, identity, isTextProtected).filter(
    (el) => el !== element,
  );
  return {
    element,
    offsetXRatio,
    offsetYRatio,
    identity,
    isTextProtected,
    hadLookalikes: others.length > 0,
    lookalikes: new WeakSet(others),
  };
}

export function saveAnnotationAnchor(anchor: AnnotationAnchor): SavedAnnotationAnchor {
  const { offsetXRatio, offsetYRatio, identity, hadLookalikes } = anchor;
  return { offsetXRatio, offsetYRatio, identity, hadLookalikes };
}

export function restoreAnnotationAnchor(
  saved: SavedAnnotationAnchor,
  isTextProtected: (element: Element) => boolean = isElementTextProtected,
): AnnotationAnchor {
  return { ...saved, element: null, lookalikes: new WeakSet(), isTextProtected };
}

/**
 * Finds the element that replaced a removed anchor, for example after a dialog reopened.
 * Returns nothing when several elements fit equally well: no pin is better than a pin on
 * the wrong element.
 */
export function findReplacementElement(
  { element, identity, lookalikes, hadLookalikes, isTextProtected }: AnnotationAnchor,
  selector?: string,
  doc: Document = element?.ownerDocument ?? document,
): Element | undefined {
  const matches = findMatchingElements(doc, identity, isTextProtected)
    .filter((el) => !lookalikes.has(el));
  // A restored pin no longer knows which elements were look-alikes, only that there were some.
  const certain = matches.length === 1 && (element !== null || !hadLookalikes);
  if (certain) return matches[0];
  if (matches.length === 0 || !selector) return undefined;
  try {
    const selected = matches.filter((el) => el.matches(selector));
    return selected.length === 1 ? selected[0] : undefined;
  } catch {
    // Long selectors are cut off and may not parse.
    return undefined;
  }
}

/**
 * Resolves a pinned annotation's current viewport coordinates from its live anchor
 * element. While that element is removed or hidden the pin is not visible, and the
 * coordinates are where it was placed on the page.
 */
export function resolveAnnotationViewportPosition(
  annotation: Pick<PageAnnotation<unknown, unknown>, "point">,
  anchor?: AnnotationAnchor,
  win?: {
    scrollX?: number;
    scrollY?: number;
    innerWidth?: number;
    innerHeight?: number;
  },
): { x: number; y: number; visible: boolean } {
  const scrollX =
    win?.scrollX ?? (typeof window !== "undefined" ? window.scrollX || 0 : 0);
  const scrollY =
    win?.scrollY ?? (typeof window !== "undefined" ? window.scrollY || 0 : 0);
  const vw =
    win?.innerWidth ?? (typeof window !== "undefined" ? window.innerWidth : 1280);
  const vh =
    win?.innerHeight ?? (typeof window !== "undefined" ? window.innerHeight : 800);

  let x = annotation.point.pageX - scrollX;
  let y = annotation.point.pageY - scrollY;
  let present = true;

  if (anchor) {
    const r = anchor.element?.getBoundingClientRect();
    present = Boolean(anchor.element?.isConnected && r && (r.width > 0 || r.height > 0));
    if (r && present) {
      x = r.left + anchor.offsetXRatio * r.width;
      y = r.top + anchor.offsetYRatio * r.height;
    }
  }

  const visible =
    present && x >= -24 && y >= -24 && x <= vw + 24 && y <= vh + 24;
  return { x: Math.round(x), y: Math.round(y), visible };
}
