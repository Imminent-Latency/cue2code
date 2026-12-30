import type { SidebarSide } from "./dock-layout";
import { trustedListener } from "./overlay-events";

const STYLE_ID = "__page_tools_ext_pane_css__";
const MOVED_ATTR = "data-pt-ext-pane";
const PANE = "var(--pt-ext-pane, 0px)";
/** Matches everything and outranks the page's own `!important` rules. */
const STRONG = ":not(#pt-1#pt-2#pt-3)";
const SCAN_INTERVAL_MS = 250;
/** A slow scan of a large page waits longer for the next one, so it stays under 5% of the time. */
const SCAN_REST_FACTOR = 20;

/** Set while version pictures are taken, which show the page at its full width. */
export const FULL_WIDTH_CSS = ":root { --pt-ext-pane: 0px !important; }";

type StyledElement = HTMLElement | SVGElement;
/** What the tools' stylesheet says about one element, which has `id` in its attribute. */
type Moved = { id: number; css: Map<string, string> };

/**
 * Makes the page narrower while the sidebar is docked, so both are next to each other.
 *
 * A margin on the root moves everything except elements fixed to the window, such as headers
 * and chat buttons. Those are found and moved one by one. The window itself keeps its width,
 * so media queries and `100vw` still see all of it.
 *
 * Everything is in one stylesheet and never in inline styles. Those belong to the page, which
 * can change them, or remove an element and put it back after the sidebar closed.
 */
export class PagePane {
  private side: SidebarSide = "right";
  private width = 0;
  private style: HTMLStyleElement | null = null;
  private readonly moved = new Map<StyledElement, Moved>();
  private lastId = 0;
  private readonly observer = new MutationObserver(() => this.scanSoon());
  private timer: ReturnType<typeof setTimeout> | undefined;
  private nextScanAt = 0;
  /** The room changed, so elements that were moved by a fixed distance are placed again. */
  private isStale = false;

  constructor(private readonly onMove: () => void) {}

  /** The part of the window the page has, or null when it has all of it. */
  get area(): { x: number; width: number } | null {
    if (!this.width) return null;
    return {
      x: this.side === "left" ? this.width : 0,
      width: window.innerWidth - this.width,
    };
  }

  /** A width of 0 gives the page the whole window again. */
  set(side: SidebarSide, width: number): void {
    if (side === this.side && width === this.width) return;
    if (!width) {
      this.clear();
      return;
    }
    if (side !== this.side) this.moveAllBack();
    const isNew = !this.width;
    this.side = side;
    this.width = width;
    this.writeStyles();
    if (isNew) this.watch();
    this.isStale = true;
    this.scanSoon();
    this.onMove();
  }

  clear(): void {
    if (!this.width) return;
    this.width = 0;
    this.observer.disconnect();
    clearTimeout(this.timer);
    this.timer = undefined;
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("transitionend", this.onMotionEnd, true);
    window.removeEventListener("animationend", this.onMotionEnd, true);
    this.moveAllBack();
    this.style?.remove();
    this.style = null;
    this.onMove();
  }

  private readonly onResize = trustedListener(() => {
    this.isStale = true;
    this.scanSoon();
  });

  private readonly onMotionEnd = trustedListener(() => this.scanSoon());

  private watch(): void {
    this.observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "style", "open", "hidden"],
    });
    window.addEventListener("resize", this.onResize);
    window.addEventListener("transitionend", this.onMotionEnd, true);
    window.addEventListener("animationend", this.onMotionEnd, true);
  }

  /** The first change is handled before the browser paints it, more of them after a pause. */
  private scanSoon(): void {
    if (this.timer !== undefined) return;
    const wait = this.nextScanAt - performance.now();
    if (wait <= 0) this.scan();
    else {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.scan();
      }, wait);
    }
  }

  private scan(): void {
    const startedAt = performance.now();
    if (!this.style?.isConnected) this.writeStyles();
    const { body } = document;
    // The tools are outside the body.
    const all = body ? [body, ...body.querySelectorAll<StyledElement>("*")] : [];
    const fixed = all.filter((element) => getComputedStyle(element).position === "fixed");
    for (const element of fixed) {
      const isMoved = this.moved.has(element);
      if ((isMoved && this.isStale) || this.isCovered(element.getBoundingClientRect())) {
        this.fit(element);
      }
    }
    const stillFixed = new Set<StyledElement>(fixed);
    const gone = [...this.moved.keys()].filter((element) => !stillFixed.has(element));
    for (const element of gone) this.forget(element);
    if (gone.length > 0) this.writeStyles();
    this.isStale = false;
    // Its own changes need no other scan.
    this.observer.takeRecords();
    const now = performance.now();
    this.nextScanAt = now + Math.max(SCAN_INTERVAL_MS, (now - startedAt) * SCAN_REST_FACTOR);
  }

  /** Whether an element that is in the window reaches under the sidebar. */
  private isCovered(rect: DOMRect): boolean {
    if (!rect.width || !rect.height) return false;
    const windowWidth = document.documentElement.clientWidth;
    return this.side === "right"
      ? rect.right > windowWidth - this.width + 0.5 && rect.left < windowWidth
      : rect.left < this.width - 0.5 && rect.right > 0;
  }

  /** Moves a fixed element out from under the sidebar, or makes it narrower. */
  private fit(element: StyledElement): void {
    const id = this.moved.get(element)?.id ?? (this.lastId += 1);
    const css = new Map<string, string>();
    this.moved.set(element, { id, css });
    element.setAttribute(MOVED_ATTR, String(id));
    const write = () => {
      this.writeStyles();
      this.skipTransitions(element);
    };
    const change = (name: string, to: string) => {
      css.set(name, to);
      write();
    };
    write();

    const before = element.getBoundingClientRect();
    if (this.isCovered(before)) {
      const windowWidth = document.documentElement.clientWidth;
      const { side } = this;
      const far = side === "right" ? "left" : "right";
      const { width, marginLeft, marginRight } = getComputedStyle(element);
      const margins = { left: parseFloat(marginLeft) || 0, right: parseFloat(marginRight) || 0 };
      const gaps = (rect: DOMRect) =>
        side === "right"
          ? { near: windowWidth - rect.right, far: rect.left }
          : { near: rect.left, far: windowWidth - rect.right };
      // `max-width` does not count the padding of a content box.
      const extra = Math.max(0, before.width - (parseFloat(width) || before.width));
      const limitWidth = (gap: number) =>
        change("max-width", `calc(100% - ${PANE} - ${gap + extra}px)`);

      // Enough for anything placed from this side, or stretched between both.
      change(`margin-${side}`, `calc(${PANE} + ${margins[side]}px)`);
      const moved = element.getBoundingClientRect();
      const farGap = Math.max(0, gaps(before).far);
      if (this.isCovered(moved)) {
        css.delete(`margin-${side}`);
        const isStretched = Math.abs(gaps(before).near) <= 1;
        if (isStretched && farGap < windowWidth - this.width) limitWidth(farGap);
        else {
          // A menu or tooltip placed from the other side. It keeps its size.
          const covered = this.width - gaps(before).near;
          change(`margin-${far}`, `${margins[far] - Math.min(covered, farGap)}px`);
        }
      } else if (gaps(moved).far < Math.min(0, gaps(before).far) - 0.5) {
        limitWidth(farGap);
      }
    }
    if (css.size === 0) this.forget(element);
  }

  /** Otherwise the page's `transition: all` animates the move, and it is measured on its way. */
  private skipTransitions(element: StyledElement): void {
    for (const animation of element.getAnimations()) {
      if (
        animation instanceof CSSTransition &&
        /^(margin-|max-width)/.test(animation.transitionProperty)
      ) {
        animation.cancel();
      }
    }
  }

  /** Without its rule, an attribute left on a copy the page made has no effect. */
  private forget(element: StyledElement): void {
    this.moved.delete(element);
    element.removeAttribute(MOVED_ATTR);
  }

  private moveAllBack(): void {
    const elements = [...this.moved.keys()];
    for (const element of elements) this.forget(element);
    this.writeStyles();
    for (const element of elements) this.skipTransitions(element);
    this.observer.takeRecords();
  }

  private writeStyles(): void {
    const { side, width } = this;
    const rules = [...this.moved.values()].map(({ id, css }) => {
      const declarations = [...css].map(([name, value]) => `${name}: ${value} !important;`);
      return `  [${MOVED_ATTR}="${id}"]${STRONG} { ${declarations.join(" ")} }`;
    });
    if (width) {
      rules.unshift(`  :root${STRONG} {
    --pt-ext-pane: ${width}px;
    margin-${side}: ${PANE} !important;
    max-width: calc(100% - ${PANE}) !important;
  }`);
    }
    this.style ??= document.createElement("style");
    this.style.id = STYLE_ID;
    this.style.textContent = `@media screen {\n${rules.join("\n")}\n}`;
    if (!this.style.isConnected) (document.head ?? document.documentElement).append(this.style);
  }
}
