import { isElementTextProtected, isProtectedElement } from "@cue2code/page-tools";
import type { DraftChange, DraftElement, DraftPosition, PageDraft } from "./drafts";
import { EXT_OVERLAY_SELECTOR } from "./protocol";

const TARGET_ATTR = "data-pt-draft-target";
const ADDED_ATTR = "data-pt-draft-added";
const REFRESH_DELAY_MS = 120;
/** A page that keeps undoing a draft would otherwise be fought forever. */
const MAX_REFRESHES = 25;
const REFRESH_WINDOW_MS = 10_000;
const MAX_TARGETS = 500;
const MAX_IMAGE_SIDE = 2_048;
const HTML_NS = "http://www.w3.org/1999/xhtml";
const SVG_NS = "http://www.w3.org/2000/svg";
const MOVE_HTML_TAGS = new Set(
  "a abbr address article aside b bdi bdo blockquote br button caption cite code col colgroup data dd del dfn div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main mark meter nav ol optgroup option p picture pre progress q rp rt ruby s samp section select small span strong sub sup table tbody td textarea tfoot th thead time tr u ul var wbr".split(" "),
);
const MOVE_SVG_TAGS = new Set(
  "svg a circle clipPath defs desc ellipse g line linearGradient path polygon polyline radialGradient rect stop text textPath title tspan".split(" "),
);
const MOVE_ATTRS = new Set(
  "class dir hidden lang role title alt datetime reversed start colspan rowspan scope span width height placeholder disabled checked rows cols size min max".split(" "),
);
const MOVE_SVG_ATTRS = new Set(
  "viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry d points pathLength transform fill fill-opacity fill-rule stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity opacity vector-effect text-anchor dominant-baseline alignment-baseline dx dy rotate textLength lengthAdjust offset stop-color stop-opacity gradientUnits gradientTransform clip-path clip-rule filter mask marker-start marker-mid marker-end".split(" "),
);
const VISUAL_FUNCTIONS = new Set(
  "abs blur brightness calc circle clamp color color-mix conic-gradient contrast cubic-bezier drop-shadow ellipse fit-content grayscale hsl hsla hwb hue-rotate inset invert lab lch linear-gradient matrix matrix3d max min minmax oklab oklch opacity path perspective polygon radial-gradient rect repeat repeating-conic-gradient repeating-linear-gradient repeating-radial-gradient rgb rgba rotate rotate3d rotatex rotatey rotatez saturate scale scale3d scalex scaley scalez sepia skew skewx skewy steps translate translate3d translatex translatey translatez xywh".split(" "),
);

type Applied = {
  change: DraftChange;
  targets: Element[];
  added: Element[];
  /** What the change's selectors matched once the whole draft was applied. */
  matches: Element[];
};

const SAFE_MOVE_INPUT_TYPES = new Set([
  "text", "search", "email", "url", "tel", "number", "range", "color",
  "date", "time", "datetime-local", "month", "week", "checkbox", "radio", "button",
]);

function isEditableElement(element: Element): boolean {
  if (element instanceof HTMLElement && element.isContentEditable) return true;
  const doc = element.ownerDocument;
  if (doc && "designMode" in doc && doc.designMode === "on") return true;
  const host = element.closest("[contenteditable]");
  if (!host) return false;
  const attr = host.getAttribute("contenteditable")?.toLowerCase();
  return attr === "" || attr === "true" || attr === "plaintext-only";
}

type MoveView = { element: Element; incomplete: boolean };
type MovedCopy = { source: Element; index: number; insideForm: boolean; view: MoveView | null };

export type DraftResult = {
  /** Changes that could not be shown in full. */
  missed: number;
  gaveUp: boolean;
};

function selectorsOf(change: DraftChange): string[] {
  if (change.op === "insert") return [change.to];
  return change.op === "move" ? [change.selector, change.to] : [change.selector];
}

function isOwn(element: Element): boolean {
  return Boolean(element.closest(`${EXT_OVERLAY_SELECTOR}, [${ADDED_ATTR}]`));
}

/** Elements of the page itself. Nothing for a selector the browser cannot read. */
function find(selector: string): Element[] {
  try {
    return [...document.querySelectorAll(selector)]
      .filter((el) => !isOwn(el) && !/^(html|head|script|style|link|meta)$/i.test(el.tagName))
      .slice(0, MAX_TARGETS);
  } catch {
    return [];
  }
}

function setStyles(style: CSSStyleDeclaration, styles: Record<string, string>): void {
  for (const [property, value] of Object.entries(styles)) {
    style.setProperty(property, value, "important");
  }
}

function build({ tag, text, styles, attributes, children }: DraftElement): HTMLElement {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) element.setAttribute(name, value);
  // Inside a page's form a plain button would submit it.
  if (element instanceof HTMLButtonElement) element.type = "button";
  if (styles) setStyles(element.style, styles);
  if (text) element.append(text);
  for (const child of children ?? []) element.append(build(child));
  return element;
}

function isVisualValue(value: string): boolean {
  if (value.includes("\\") || value.includes("/*")) return false;
  for (const [name] of value.matchAll(/[-\w]+(?=\()/g)) {
    if (!VISUAL_FUNCTIONS.has(name.toLowerCase())) return false;
  }
  return true;
}

function inlineStyle(element: Element): CSSStyleDeclaration | undefined {
  if (element instanceof HTMLElement || element instanceof SVGElement) return element.style;
}

/** Use the loaded pixels, since even the same image URL could fetch again. */
function imageView(image: HTMLImageElement): HTMLCanvasElement | null {
  const { naturalWidth, naturalHeight } = image;
  if (!image.complete || !naturalWidth || !naturalHeight) return null;
  const canvas = image.ownerDocument.createElement("canvas");
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(naturalWidth, naturalHeight));
  canvas.width = Math.max(1, Math.floor(naturalWidth * scale));
  canvas.height = Math.max(1, Math.floor(naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { width, height, alt } = image;
  if (width !== canvas.width) canvas.style.width = `${width}px`;
  if (height !== canvas.height) canvas.style.height = `${height}px`;
  if (alt) {
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", alt);
  }
  return canvas;
}

/** Build a new visual subtree. Cloning first could already construct a custom element. */
function copyOf(element: Element, index: number, insideForm = false): MoveView | null {
  let incomplete = false;
  const buildView = (source: Element, inForm: boolean): Element | null => {
    const { localName: tag, namespaceURI: ns, ownerDocument: doc } = source;
    const tags = ns === HTML_NS ? MOVE_HTML_TAGS : ns === SVG_NS ? MOVE_SVG_TAGS : null;
    if (!tags?.has(tag) || source.hasAttribute("is") || isProtectedElement(source)) return null;

    // Only known built-in names reach createElementNS, and no custom name is passed as "is".
    const image = source instanceof HTMLImageElement;
    if (source instanceof HTMLInputElement) {
      const inputType = source.type.toLowerCase();
      if (inputType === "hidden" || inputType === "file" || inputType === "image") return null;
    }
    const copyTag = tag === "form" && inForm ? "div" : tag;
    const copy = image ? imageView(source) : doc.createElementNS(ns, copyTag);
    if (!copy) return null;
    // Controls only keep their looks. Their names, values and actions stay with the original.
    if (tag === "button") copy.setAttribute("type", "button");
    if (source instanceof HTMLInputElement) {
      const inputType = source.type.toLowerCase();
      copy.setAttribute(
        "type",
        inputType === "submit" || inputType === "reset"
          ? "button"
          : SAFE_MOVE_INPUT_TYPES.has(inputType)
            ? inputType
            : "text",
      );
    }
    for (const { name, value, namespaceURI } of source.attributes) {
      if (namespaceURI !== null || (image && (name === "width" || name === "height"))) continue;
      if (MOVE_ATTRS.has(name) || /^aria-[a-z]+$/.test(name)) {
        copy.setAttribute(name, value);
      } else if (ns === SVG_NS && MOVE_SVG_ATTRS.has(name)) {
        if (isVisualValue(value)) copy.setAttribute(name, value);
        else incomplete = true;
      }
    }

    const styles = inlineStyle(source);
    const copyStyles = inlineStyle(copy);
    if (styles && copyStyles) {
      for (const property of styles) {
        const value = styles.getPropertyValue(property);
        if (isVisualValue(value)) copyStyles.setProperty(property, value, styles.getPropertyPriority(property));
        else incomplete = true;
      }
    }

    // Keep styles from other draft changes without copying this move's own hide rule.
    const places = source.getAttribute(TARGET_ATTR)?.split(" ").filter((place) => place !== String(index));
    if (places?.length) copy.setAttribute(TARGET_ATTR, places.join(" "));
    // A textarea's initial value and rich-text edits live in text nodes, not value attributes.
    if (tag === "textarea" || isEditableElement(source)) return copy;
    const childInForm = inForm || tag === "form";
    for (const child of source.childNodes) {
      if (child instanceof Text) copy.append(doc.createTextNode(child.data));
      if (!(child instanceof Element) || child.matches(EXT_OVERLAY_SELECTOR)) continue;
      const view = buildView(child, childInForm);
      if (view) copy.append(view);
      else incomplete = true;
    }
    return copy;
  };

  const view = buildView(element, insideForm);
  if (!view) return null;
  view.setAttribute("inert", "");
  return { element: view, incomplete };
}

function insert(element: Element, to: Element, position: DraftPosition): void {
  if (position === "before") to.before(element);
  else if (position === "after") to.after(element);
  else if (position === "start") to.prepend(element);
  else to.append(element);
}

/** The text a change replaces: an element's first own words. */
function textNodeOf(element: Element): Text | undefined {
  const own = [...element.childNodes].filter((node): node is Text => node instanceof Text);
  return own.find((node) => node.data.trim()) ?? own[0];
}

/** Shows one draft at a time on the open page, and takes it off without a trace. */
export class DraftPage {
  private draft: PageDraft | null = null;
  private applied: Applied[] = [];
  private undo: (() => void)[] = [];
  private copies: MovedCopy[] = [];
  /** What the draft wrote last, because two of its changes can touch the same thing. */
  private texts = new Map<Text, string>();
  private attributes = new Map<Element, Map<string, string>>();
  private sheet: CSSStyleSheet | null = null;
  private observer: MutationObserver | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private refreshes: number[] = [];
  /** Copies whose originals changed since they were made. */
  private stale = new Set<MovedCopy>();
  private gaveUp = false;

  constructor(private readonly onChange: (result: DraftResult) => void) {}

  get shown(): PageDraft | null {
    return this.draft;
  }

  show(draft: PageDraft | null): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.observer?.disconnect();
    this.revert();
    this.draft = draft;
    this.refreshes = [];
    this.gaveUp = false;
    if (!draft) return;
    this.apply(draft);
    this.observe();
    this.report();
  }

  /** Runs something with the page as it is without a draft. Nothing is painted meanwhile. */
  withoutDraft<T>(read: () => T): T {
    const { draft } = this;
    if (!draft || this.gaveUp) return read();
    this.observer?.disconnect();
    this.revert();
    try {
      return read();
    } finally {
      this.apply(draft);
      this.observe();
    }
  }

  private report(): void {
    const missed = new Set<number>();
    this.applied.forEach(({ targets }, index) => {
      if (targets.length === 0) missed.add(index);
    });
    for (const { index, view } of this.copies) {
      if (!view || view.incomplete) missed.add(index);
    }
    this.onChange({ missed: missed.size, gaveUp: this.gaveUp });
  }

  private apply({ changes }: PageDraft): void {
    const sheet = new CSSStyleSheet();
    // Everything is looked up first, because a change can move what a later selector counts on.
    const found = changes.map((change) => selectorsOf(change).map(find));
    const applied = new Map<number, Applied>();
    const isAdding = ({ op }: DraftChange) => op === "insert" || op === "move";
    const run = (change: DraftChange, index: number) => {
      const [first = [], second = []] = found[index] ?? [];
      const added: Element[] = [];
      let targets = first;
      if (change.op === "insert") {
        const [to] = first;
        if (to) {
          const element = build(change.element);
          this.add(element, to, change.position);
          this.undo.push(() => element.remove());
          added.push(element);
        }
      } else if (change.op === "move") {
        const [to] = second;
        targets = [];
        if (to) {
          const insideForm = Boolean(to.closest("form"));
          for (const source of first) {
            if (source.contains(to)) continue;
            const view = copyOf(source, index, insideForm);
            const moved: MovedCopy = { source, index, insideForm, view };
            this.copies.push(moved);
            if (!view) continue;
            this.add(view.element, to, change.position);
            this.undo.push(() => moved.view?.element.remove());
            targets.push(source);
            added.push(view.element);
          }
        }
        if (targets.length) this.style(sheet, targets, index, { display: "none" });
      } else if (change.op === "hide") {
        this.style(sheet, targets, index, { display: "none" });
      } else if (change.op === "style") {
        this.style(sheet, targets, index, change.styles);
      } else if (change.op === "text") {
        for (const el of targets) this.setText(el, change.text);
      } else {
        for (const el of targets) this.setAttribute(el, change.name, change.value);
      }
      applied.set(index, { change, targets, added, matches: [] });
    };
    // Copies are made last, so they have the draft's other changes to what they copy.
    changes.forEach((change, index) => !isAdding(change) && run(change, index));
    changes.forEach((change, index) => isAdding(change) && run(change, index));
    this.applied = changes.flatMap((_change, index) => applied.get(index) ?? []);
    for (const item of this.applied) item.matches = this.matchesOf(item.change);
    this.sheet = sheet;
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }

  private add(element: Element, to: Element, position: DraftPosition): void {
    element.setAttribute(ADDED_ATTR, "");
    insert(element, to, position);
  }

  /** Replace the view in place unless the source must be hidden or shown again. */
  private copyAgain(moved: MovedCopy): boolean {
    const before = moved.view?.element;
    const view = copyOf(moved.source, moved.index, moved.insideForm);
    if (!before || !view) return !before && !view;
    moved.view = view;
    view.element.setAttribute(ADDED_ATTR, "");
    before.replaceWith(view.element);
    const added = this.applied[moved.index]?.added;
    const slot = added?.indexOf(before) ?? -1;
    if (added && slot >= 0) added[slot] = view.element;
    return true;
  }

  private style(
    sheet: CSSStyleSheet,
    targets: readonly Element[],
    index: number,
    styles: Record<string, string>,
  ): void {
    for (const el of targets) {
      const before = el.getAttribute(TARGET_ATTR);
      el.setAttribute(TARGET_ATTR, [before, index].filter((v) => v !== null).join(" "));
      this.undo.push(() => {
        if (before === null) el.removeAttribute(TARGET_ATTR);
        else el.setAttribute(TARGET_ATTR, before);
      });
    }
    // The ids are never on a page. They make this win over the page's own important styles.
    sheet.insertRule(
      `:is([${TARGET_ATTR}~="${index}"], #pt-draft#pt-draft#pt-draft) {}`,
      sheet.cssRules.length,
    );
    const rule = sheet.cssRules[sheet.cssRules.length - 1];
    if (rule instanceof CSSStyleRule) setStyles(rule.style, styles);
  }

  private setText(element: Element, text: string): void {
    const node = textNodeOf(element);
    if (!node) {
      const created = document.createTextNode(text);
      element.append(created);
      this.texts.set(created, text);
      this.undo.push(() => {
        // Someone may have typed here since.
        if (created.data === text) created.remove();
      });
      return;
    }
    const before = node.data;
    node.data = text;
    this.texts.set(node, text);
    this.undo.push(() => {
      // The page may have written something newer.
      if (node.data === text) node.data = before;
    });
  }

  private setAttribute(element: Element, name: string, value: string): void {
    const before = element.getAttribute(name);
    element.setAttribute(name, value);
    const written = this.attributes.get(element) ?? new Map<string, string>();
    this.attributes.set(element, written.set(name, value));
    this.undo.push(() => {
      if (element.getAttribute(name) !== value) return;
      if (before === null) element.removeAttribute(name);
      else element.setAttribute(name, before);
    });
  }

  private revert(): void {
    for (const undo of this.undo.reverse()) undo();
    this.undo = [];
    this.applied = [];
    this.copies = [];
    this.stale.clear();
    this.texts.clear();
    this.attributes.clear();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== this.sheet);
    this.sheet = null;
  }

  private matchesOf(change: DraftChange): Element[] {
    return selectorsOf(change).flatMap(find);
  }

  /** Whether the page still shows what the draft changed. */
  private isIntact(): boolean {
    if (this.sheet && !document.adoptedStyleSheets.includes(this.sheet)) return false;
    for (const [node, text] of this.texts) {
      if (!node.isConnected || node.data !== text) return false;
    }
    for (const [element, written] of this.attributes) {
      for (const [name, value] of written) {
        if (element.getAttribute(name) !== value) return false;
      }
    }
    return this.applied.every(({ change, matches, targets, added }, index) => {
      if (![...targets, ...added].every((el) => el.isConnected)) return false;
      const now = this.matchesOf(change);
      if (now.length !== matches.length || now.some((el, i) => el !== matches[i])) return false;
      return (
        change.op === "insert" ||
        change.op === "text" ||
        change.op === "attribute" ||
        targets.every((el) => el.getAttribute(TARGET_ATTR)?.split(" ").includes(String(index)))
      );
    });
  }

  private observe(): void {
    this.observer ??= new MutationObserver((records) => {
      for (const moved of this.copies) {
        if (records.some(({ target }) => moved.source.contains(target))) this.stale.add(moved);
      }
      this.timer ??= setTimeout(() => {
        this.timer = undefined;
        this.refresh();
      }, REFRESH_DELAY_MS);
    });
    this.observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  }

  /** Puts the draft back after the page rendered over it. */
  private refresh(): void {
    const { draft } = this;
    const stale = [...this.stale];
    this.stale.clear();
    if (!draft) return;
    if (this.isIntact()) {
      if (stale.length === 0) return;
      this.observer?.disconnect();
      if (stale.every((moved) => this.copyAgain(moved))) {
        this.observe();
        this.report();
        return;
      }
    }
    const now = Date.now();
    this.refreshes = [...this.refreshes.filter((at) => now - at < REFRESH_WINDOW_MS), now];
    this.observer?.disconnect();
    this.revert();
    if (this.refreshes.length > MAX_REFRESHES) {
      this.gaveUp = true;
    } else {
      this.apply(draft);
      this.observe();
    }
    this.report();
  }
}

const SNAPSHOT_LENGTH = 24_000;
const SNAPSHOT_TEXT_LENGTH = 90;
const SKIPPED = /^(script|style|noscript|template|link|meta|head|iframe|object|embed)$/i;
const SHOWN_ATTRIBUTES = [
  "id",
  "class",
  "role",
  "type",
  "aria-label",
  "data-testid",
  "placeholder",
] as const;
const SHOWN_STYLES = [
  "display",
  "gap",
  "padding",
  "margin",
  "font-size",
  "font-weight",
  "color",
  "background-color",
  "border",
  "border-radius",
] as const;

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function openTag(element: Element, withStyles: boolean): string {
  const attributes = SHOWN_ATTRIBUTES.flatMap((name) => {
    const value = element.getAttribute(name);
    return value ? [`${name}="${escapeText(value.slice(0, 300))}"`] : [];
  });
  if (withStyles) {
    const style = getComputedStyle(element);
    const values = SHOWN_STYLES.map((name) => `${name}: ${style.getPropertyValue(name)}`);
    attributes.push(`data-computed="${escapeText(values.join("; "))}"`);
  }
  return `<${[element.tagName.toLowerCase(), ...attributes].join(" ")}>`;
}

/**
 * The structure of the parts a draft is about, so the agent can write selectors for them.
 * Protected text stays out, like everywhere else, and so do the values of fields.
 */
export function describePage(marked: readonly Element[]): string {
  const main = document.querySelector("main") ?? document.body;
  const parts = marked.filter(
    (el) => el.isConnected && !marked.some((other) => other !== el && other.contains(el)),
  );
  const lines: string[] = [];
  let left = SNAPSHOT_LENGTH;
  const push = (line: string) => {
    left -= line.length + 1;
    if (left >= 0) lines.push(line);
    return left >= 0;
  };
  const write = (element: Element, depth: number, stylesFor: number) => {
    if (SKIPPED.test(element.tagName) || isOwn(element)) return;
    // A wrapper without a box of its own can still have visible children.
    const isShown =
      element.checkVisibility() || getComputedStyle(element).display === "contents";
    if (!isShown) return;
    const indent = "  ".repeat(Math.min(depth, 12));
    const tag = element.tagName.toLowerCase();
    if (isProtectedElement(element)) {
      push(`${indent}<${tag}>[protected]</${tag}>`);
      return;
    }
    if (tag === "svg") {
      push(`${indent}${openTag(element, false)}…</svg>`);
      return;
    }
    const text = [...element.childNodes]
      .flatMap((node) => (node instanceof Text ? [node.data] : []))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const shown = escapeText(
      text.length > SNAPSHOT_TEXT_LENGTH ? `${text.slice(0, SNAPSHOT_TEXT_LENGTH)}…` : text,
    );
    const isField =
      tag === "input" || tag === "textarea" || tag === "select" || isEditableElement(element);
    const open = `${indent}${openTag(element, stylesFor > 0)}${isField ? "" : shown}`;
    if (isField || element.childElementCount === 0) {
      push(`${open}</${tag}>`);
      return;
    }
    if (!push(open)) return;
    for (const child of element.children) {
      if (left <= 0) break;
      write(child, depth + 1, stylesFor - 1);
    }
    push(`${indent}</${tag}>`);
  };

  if (parts.length === 0) {
    write(main, 0, 1);
  } else {
    for (const part of parts) {
      const path: string[] = [];
      for (let el = part.parentElement; el && el !== document.documentElement; el = el.parentElement) {
        path.unshift(
          isProtectedElement(el) ? `<${el.tagName.toLowerCase()}>` : openTag(el, false),
        );
      }
      push(`<!-- Marked by the user. Inside: ${path.slice(-4).join(" ")} -->`);
      write(part.parentElement && part.childElementCount === 0 ? part.parentElement : part, 0, 3);
    }
  }
  if (left < 0) lines.push("<!-- The rest is left out. -->");
  return lines.join("\n");
}

/** The page's own elements for selectors from comments and regions. */
export function findMarked(selectors: readonly string[]): Element[] {
  return selectors.flatMap((selector) => {
    const found = find(selector).filter((el) => !isElementTextProtected(el) || el.childElementCount > 0);
    return found.length === 1 ? found : [];
  });
}
