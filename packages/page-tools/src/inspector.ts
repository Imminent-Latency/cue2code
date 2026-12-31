import {
  extractReactComponentPath,
  extractSyncSourceLocation,
  resolveElementSourceLocation,
  type LoadedSourceMap,
} from "./source-location";
import type {
  ElementSourceLocation,
  HighlightPercentBox,
  InspectedElement,
  InspectedRect,
  PageInspectorConfig,
  RedactableNode,
  RedactionOptions,
  RedactionRule,
  ViewportSize,
} from "./types";

export const DEFAULT_OVERLAY_SELECTOR = "[data-page-tool-overlay]";
export const DEFAULT_REDACTED_ATTRIBUTE = "data-page-tool-redacted";
export const DEFAULT_REDACTED_PLACEHOLDER = "[REDACTED REGION]";
export const DEFAULT_COMPONENT_ATTRIBUTES = [
  "data-page-tool-component",
  "data-report-region",
] as const;

const IGNORED_REACT_COMPONENTS = new Set([
  "Fragment",
  "Suspense",
  "Provider",
  "Consumer",
  "Context",
  "Portal",
  "Slot",
  "Box",
  "Polymorphic",
  "ForwardRef",
  "Memo",
  "Anonymous",
  "InnerLayoutRouter",
  "OuterLayoutRouter",
  "RenderFromTemplateContext",
  "ScrollAndFocusHandler",
  "RedirectBoundary",
  "NotFoundBoundary",
  "ErrorBoundary",
  "HotReload",
  "AppRouter",
  "Router",
  "FocusTrap",
  "Transition",
]);

const SVG_PRIMITIVE_TAGS = new Set([
  "path",
  "circle",
  "rect",
  "line",
  "polyline",
  "polygon",
  "ellipse",
  "g",
  "use",
  "defs",
  "symbol",
  "clippath",
  "mask",
]);

const SEMANTIC_COMPONENT_TAGS = new Set([
  "header",
  "nav",
  "aside",
  "main",
  "section",
  "article",
  "form",
  "footer",
  "dialog",
  "button",
  "a",
  "input",
  "textarea",
  "select",
  "table",
  "ul",
  "ol",
  "figure",
  "fieldset",
]);

const SENSITIVE_AUTOCOMPLETE_TOKENS = new Set([
  "current-password",
  "new-password",
  "one-time-code",
  "cc-number",
  "cc-csc",
]);

function isPasswordInput(node: RedactableNode): boolean {
  return (
    typeof node?.tagName === "string" &&
    node.tagName.toUpperCase() === "INPUT" &&
    String(node.getAttribute?.("type") ?? "").toLowerCase() === "password"
  );
}

function isSensitiveAutocompleteControl(node: RedactableNode): boolean {
  const tag = typeof node?.tagName === "string" ? node.tagName.toUpperCase() : "";
  if (tag !== "INPUT" && tag !== "TEXTAREA") return false;
  const raw = String(node.getAttribute?.("autocomplete") ?? "").toLowerCase();
  if (!raw.trim()) return false;
  return raw.trim().split(/\s+/).some((token) => SENSITIVE_AUTOCOMPLETE_TOKENS.has(token));
}

export const DEFAULT_REDACTION_RULES: readonly RedactionRule[] = [
  { selector: '[data-page-tool-redact="block"]' },
  {
    selector: 'input[type="password"]',
    candidateSelector: 'input[type="password"]',
    test: isPasswordInput,
  },
  {
    candidateSelector: "input[autocomplete], textarea[autocomplete]",
    test: isSensitiveAutocompleteControl,
  },
];

export function computeHighlightPercentBox(
  rect: InspectedRect,
  viewport: ViewportSize,
): HighlightPercentBox {
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const rawLeft = Math.max(0, Math.min(vw, rect.x));
  const rawTop = Math.max(0, Math.min(vh, rect.y));
  const rawRight = Math.max(rawLeft, Math.min(vw, rect.x + Math.max(0, rect.width)));
  const rawBottom = Math.max(rawTop, Math.min(vh, rect.y + Math.max(0, rect.height)));

  return {
    leftPct: Number(((rawLeft / vw) * 100).toFixed(2)),
    topPct: Number(((rawTop / vh) * 100).toFixed(2)),
    widthPct: Number((((rawRight - rawLeft) / vw) * 100).toFixed(2)),
    heightPct: Number((((rawBottom - rawTop) / vh) * 100).toFixed(2)),
  };
}

export function escapeCssIdent(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, (ch) => `\\${ch}`);
}

function readRect(el: Element): InspectedRect {
  const r = el.getBoundingClientRect() as Partial<DOMRect>;
  const x = typeof r.left === "number" ? r.left : typeof r.x === "number" ? r.x : 0;
  const y = typeof r.top === "number" ? r.top : typeof r.y === "number" ? r.y : 0;
  const width = typeof r.width === "number" ? r.width : 0;
  const height = typeof r.height === "number" ? r.height : 0;
  return { x, y, width, height };
}

function sameBox(a: InspectedRect, b: InspectedRect, tolerance: number): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  );
}

function filterElementClasses(
  element: Element,
  ignoreClassPrefixes: readonly string[],
): string[] {
  if (typeof element.className !== "string") return [];
  return element.className
    .trim()
    .split(/\s+/)
    .filter((cls) => cls && !ignoreClassPrefixes.some((p) => cls.startsWith(p)))
    .slice(0, 2);
}

function extractFiberComponentName(type: unknown): string | undefined {
  if (!type) return undefined;
  if (typeof type === "function") {
    const fn = type as { displayName?: unknown; name?: unknown };
    const name =
      typeof fn.displayName === "string"
        ? fn.displayName
        : typeof fn.name === "string"
          ? fn.name
          : undefined;
    return name || undefined;
  }
  if (typeof type === "object") {
    const obj = type as {
      displayName?: unknown;
      render?: unknown;
      type?: unknown;
    };
    if (typeof obj.displayName === "string" && obj.displayName) {
      return obj.displayName;
    }
    if (obj.render) {
      return extractFiberComponentName(obj.render);
    }
    if (obj.type) {
      return extractFiberComponentName(obj.type);
    }
  }
  return undefined;
}

function isUsefulComponentName(name: string | undefined): name is string {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length <= 2) return false;
  if (trimmed.startsWith("_") || trimmed.startsWith("$")) return false;
  if (IGNORED_REACT_COMPONENTS.has(trimmed)) return false;
  return true;
}

/**
 * Best-effort read-only detection of a React component name owning `element`
 * as its root DOM node. Does not cross an intermediate host-element fiber.
 */
export function detectReactComponentName(element: Element): string | undefined {
  try {
    const record = element as unknown as Record<string, unknown>;
    let fiberKey: string | undefined;
    for (const key of Object.keys(record)) {
      if (key.startsWith("__reactFiber$")) {
        fiberKey = key;
        break;
      }
    }
    if (!fiberKey) return undefined;
    let cur = (record[fiberKey] as { return?: unknown } | null)?.return as
      | { type?: unknown; return?: unknown }
      | null
      | undefined;

    let steps = 0;
    while (cur && steps < 24) {
      if (typeof cur.type === "string") {
        // Crossed another HostComponent boundary; this DOM node is not the owner's root.
        return undefined;
      }
      const rawName = extractFiberComponentName(cur.type);
      if (isUsefulComponentName(rawName)) {
        return rawName.trim();
      }
      cur = cur.return as { type?: unknown; return?: unknown } | null | undefined;
      steps++;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function describeInspectedElement(
  element: Element,
  options: {
    labelAttributes?: readonly string[];
    ignoreClassPrefixes?: readonly string[];
    componentName?: string;
  } = {},
): string {
  const labelAttrs = options.labelAttributes ?? ["data-page-tool-label"];
  const ignorePrefixes = options.ignoreClassPrefixes ?? [];

  for (const attr of labelAttrs) {
    const val = element.getAttribute(attr)?.trim();
    if (val) return val.slice(0, 120);
  }

  const aria = element.getAttribute("aria-label")?.trim();
  if (aria) return aria.slice(0, 120);

  if (options.componentName) {
    return `<${options.componentName}>`.slice(0, 120);
  }

  const heading = element.querySelector("h1, h2, h3, strong")?.textContent?.trim();
  const tag = element.tagName.toLowerCase();
  if (heading && heading.length <= 64) {
    return `${tag} · ${heading}`;
  }

  const classes = filterElementClasses(element, ignorePrefixes);
  if (classes.length > 0) {
    return `${tag}.${classes.join(".")}`.slice(0, 120);
  }

  const text = element.textContent?.replace(/\s+/g, " ").trim();
  if (text) return `${tag} · "${text.slice(0, 48)}${text.length > 48 ? "…" : ""}"`;
  return tag;
}

export function buildElementSelector(
  element: Element,
  options: {
    ignoreClassPrefixes?: readonly string[];
    maxDepth?: number;
    maxLength?: number;
  } = {},
): string {
  const ignorePrefixes = options.ignoreClassPrefixes ?? [];
  const maxDepth = options.maxDepth ?? 5;
  const maxLength = options.maxLength ?? 300;
  const parts: string[] = [];
  let cur: Element | null = element;
  let depth = 0;

  while (
    cur &&
    depth < maxDepth &&
    cur.tagName.toLowerCase() !== "html" &&
    cur.tagName.toLowerCase() !== "body"
  ) {
    const tag = cur.tagName.toLowerCase();
    if (cur.id) {
      parts.unshift(`#${escapeCssIdent(cur.id)}`);
      break;
    }
    const classes = filterElementClasses(cur, ignorePrefixes)
      .map((c) => `.${escapeCssIdent(c)}`)
      .join("");
    let segment = `${tag}${classes}`;
    if (cur.parentElement) {
      const sameTagSiblings = Array.from(cur.parentElement.children).filter(
        (child) => child.tagName === cur!.tagName,
      );
      if (sameTagSiblings.length > 1) {
        const index = sameTagSiblings.indexOf(cur) + 1;
        segment += `:nth-of-type(${index})`;
      }
    }
    parts.unshift(segment);
    cur = cur.parentElement;
    depth++;
  }

  return parts.join(" > ").slice(0, maxLength);
}

function hasAnyAttribute(element: Element, attrs: readonly string[]): boolean {
  for (const attr of attrs) {
    if (element.getAttribute(attr)?.trim()) return true;
  }
  return false;
}

const EXPLICIT_COMPONENT_PRIORITY = 6;

function componentPriority(
  el: Element,
  componentAttrs: readonly string[],
  labelAttrs: readonly string[],
  ignoreClassPrefixes: readonly string[],
  componentName: string | undefined,
): number {
  if (hasAnyAttribute(el, componentAttrs)) {
    return EXPLICIT_COMPONENT_PRIORITY;
  }
  if (hasAnyAttribute(el, labelAttrs)) {
    return 5;
  }
  if (componentName) {
    return 4;
  }
  const tag = el.tagName.toLowerCase();
  if (SEMANTIC_COMPONENT_TAGS.has(tag) || el.getAttribute("role")?.trim()) {
    return 3;
  }
  if (el.id || filterElementClasses(el, ignoreClassPrefixes).length > 0) {
    return 2;
  }
  return 1;
}

export type BuildComponentChainOptions = {
  overlaySelector?: string;
  labelAttributes?: readonly string[];
  componentAttributes?: readonly string[];
  ignoreClassPrefixes?: readonly string[];
  detectFrameworkComponents?: boolean;
  detectComponentName?: (element: Element) => string | undefined;
  maxHighLevelAreaRatio?: number;
  sameBoxTolerancePx?: number;
  viewport?: ViewportSize;
};

export type ComponentChainResult = {
  chain: Element[];
  defaultIndex: number;
};

export function buildComponentChain(
  leaf: Element,
  options: BuildComponentChainOptions = {},
): ComponentChainResult {
  const overlaySelector = options.overlaySelector ?? DEFAULT_OVERLAY_SELECTOR;
  const labelAttrs = options.labelAttributes ?? ["data-page-tool-label"];
  const componentAttrs = options.componentAttributes ?? DEFAULT_COMPONENT_ATTRIBUTES;
  const ignoreClassPrefixes = options.ignoreClassPrefixes ?? [];
  const detectFramework = options.detectFrameworkComponents ?? true;
  const detectCompName = options.detectComponentName ?? detectReactComponentName;
  const maxHighLevelAreaRatio = options.maxHighLevelAreaRatio ?? 0.72;
  const tolerance = options.sameBoxTolerancePx ?? 4;

  const viewport: ViewportSize =
    options.viewport ??
    (typeof window !== "undefined"
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 });
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const viewportArea = vw * vh;

  const raw: Array<{ el: Element; rect: InspectedRect }> = [];
  let cur: Element | null = leaf;
  const docEl = typeof document !== "undefined" ? document.documentElement : null;
  const bodyEl = typeof document !== "undefined" ? document.body : null;

  while (cur && cur !== docEl && cur !== bodyEl) {
    if (!(overlaySelector && typeof cur.closest === "function" && cur.closest(overlaySelector))) {
      const rect = readRect(cur);
      if (rect.width >= 2 && rect.height >= 2) {
        raw.push({ el: cur, rect });
      }
    }
    cur = cur.parentElement;
  }

  raw.reverse();
  if (raw.length === 0) {
    return { chain: [leaf], defaultIndex: 0 };
  }

  const normalizedLeaf = raw[raw.length - 1]!.el;

  type Candidate = {
    el: Element;
    rect: InspectedRect;
    prio: number;
  };
  const chainEntries: Candidate[] = [];

  let groupStart = 0;
  while (groupStart < raw.length) {
    const anchorRect = raw[groupStart]!.rect;
    let groupEnd = groupStart + 1;
    while (groupEnd < raw.length && sameBox(anchorRect, raw[groupEnd]!.rect, tolerance)) {
      groupEnd++;
    }

    let best: Candidate | null = null;
    for (let i = groupStart; i < groupEnd; i++) {
      const entry = raw[i]!;
      const compName = detectFramework ? detectCompName(entry.el) : undefined;
      const prio = componentPriority(
        entry.el,
        componentAttrs,
        labelAttrs,
        ignoreClassPrefixes,
        compName,
      );
      if (
        !best ||
        prio > best.prio ||
        (prio === best.prio &&
          (prio === EXPLICIT_COMPONENT_PRIORITY ||
            (prio === 1 && entry.el === normalizedLeaf)))
      ) {
        best = { el: entry.el, rect: entry.rect, prio };
      }
    }

    if (best) {
      chainEntries.push(best);
    }
    groupStart = groupEnd;
  }

  // A container's size alone doesn't say whether it's a component or the page layout.
  // Start at the hit unless a component boundary was explicitly marked.
  let defaultIndex = chainEntries.length - 1;
  for (let i = defaultIndex; i >= 0; i--) {
    const { prio, rect } = chainEntries[i]!;
    if (prio !== EXPLICIT_COMPONENT_PRIORITY) continue;
    if (rect.width >= vw * 0.92 && rect.height >= vh * 0.92) continue;
    if ((rect.width * rect.height) / viewportArea >= maxHighLevelAreaRatio) continue;
    defaultIndex = i;
    break;
  }

  return {
    chain: chainEntries.map((c) => c.el),
    defaultIndex,
  };
}

function resolveHitElement(
  x: number,
  y: number,
  skipSelector: string,
): Element | null {
  if (typeof document === "undefined") return null;
  const elements = document.elementsFromPoint(x, y);
  for (let el of elements) {
    if (
      (typeof el.closest === "function" && skipSelector && el.closest(skipSelector)) ||
      el === document.documentElement ||
      el === document.body
    ) {
      continue;
    }
    if (SVG_PRIMITIVE_TAGS.has(el.tagName.toLowerCase())) {
      const svgParent =
        typeof el.closest === "function" ? el.closest("svg") : null;
      if (svgParent) {
        el = svgParent;
      }
    }
    const r = readRect(el);
    if (r.width < 2 || r.height < 2) continue;
    return el;
  }
  return null;
}

function mergeRules(
  customRules?: readonly RedactionRule[],
): readonly RedactionRule[] {
  if (!customRules || customRules.length === 0) return DEFAULT_REDACTION_RULES;
  return [...DEFAULT_REDACTION_RULES, ...customRules];
}

function collectCandidateSelector(rules: readonly RedactionRule[]): string {
  const parts: string[] = [];
  for (const rule of rules) {
    const candidate = rule.candidateSelector ?? rule.selector;
    if (candidate && candidate.trim()) {
      parts.push(candidate.trim());
    }
  }
  return parts.join(", ");
}

function matchesAnyRule(
  node: RedactableNode,
  rules: readonly RedactionRule[],
  mode: "matches-or-closest" | "closest",
): boolean {
  for (const rule of rules) {
    if (rule.test) {
      if (rule.test(node)) return true;
      if (mode === "closest") {
        for (let parent = node.parentElement; parent; parent = parent.parentElement) {
          if (rule.test(parent)) return true;
        }
      }
      continue;
    }
    if (!rule.selector) continue;
    if (mode === "matches-or-closest" && typeof node.matches === "function") {
      if (node.matches(rule.selector)) return true;
    } else if (typeof node.closest === "function") {
      if (node.closest(rule.selector)) return true;
    }
  }
  return false;
}

export function isProtectedElement(
  element: RedactableNode,
  customRules?: readonly RedactionRule[],
): boolean {
  return matchesAnyRule(element, mergeRules(customRules), "closest");
}

/** Text from a container also includes the text of any protected descendants. */
export function isElementTextProtected(
  element: Element,
  rules: readonly RedactionRule[] = DEFAULT_REDACTION_RULES,
): boolean {
  if (matchesAnyRule(element as unknown as RedactableNode, rules, "closest")) {
    return true;
  }
  if (element.childElementCount === 0) return false;
  const selectorOnlyParts: string[] = [];
  for (const rule of rules) {
    if (!rule.test && rule.selector?.trim()) {
      selectorOnlyParts.push(rule.selector.trim());
    }
  }
  if (
    selectorOnlyParts.length > 0 &&
    typeof element.querySelector === "function" &&
    element.querySelector(selectorOnlyParts.join(", "))
  ) {
    return true;
  }

  for (const rule of rules) {
    if (!rule.test) continue;
    const candidate = rule.candidateSelector ?? rule.selector ?? "*";
    if (typeof element.querySelectorAll === "function") {
      for (const node of element.querySelectorAll(candidate)) {
        if (rule.test(node as unknown as RedactableNode)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Replaces protected UI regions inside a cloned DOM tree with opaque
 * placeholder blocks before screenshot rasterization.
 * Uses a single root-level `querySelectorAll` to stay O(N) on large DOM trees.
 */
export function redactCaptureClone(
  root: unknown,
  options: RedactionOptions = {},
): void {
  if (!root || typeof root !== "object") return;
  const rootAny = root as RedactableNode;
  const rules = mergeRules(options.rules);
  const redactedAttribute = options.redactedAttribute ?? DEFAULT_REDACTED_ATTRIBUTE;
  const placeholderText = options.placeholderText ?? DEFAULT_REDACTED_PLACEHOLDER;
  const targets: RedactableNode[] = [];

  if (matchesAnyRule(rootAny, rules, "closest")) {
    targets.push(rootAny);
  } else if (typeof rootAny.querySelectorAll === "function") {
    const candidateSelector = collectCandidateSelector(rules);
    if (candidateSelector) {
      const candidates = Array.from(rootAny.querySelectorAll(candidateSelector));
      const seen = new Set<RedactableNode>();
      for (const match of candidates) {
        if (!match || seen.has(match)) continue;
        if (!matchesAnyRule(match, rules, "matches-or-closest")) continue;

        let ancestor = match.parentElement;
        let covered = false;
        while (ancestor && ancestor !== rootAny) {
          if (seen.has(ancestor)) {
            covered = true;
            break;
          }
          ancestor = ancestor.parentElement;
        }
        if (!covered) {
          seen.add(match);
          targets.push(match);
        }
      }
    }
  } else {
    const seen = new Set<RedactableNode>();
    const collect = (node: RedactableNode | null | undefined) => {
      if (!node || typeof node !== "object" || seen.has(node)) return;
      seen.add(node);
      if (matchesAnyRule(node, rules, "closest")) {
        targets.push(node);
        return;
      }
      const children = node.children ? Array.from(node.children) : [];
      for (const child of children) {
        collect(child);
      }
    };
    collect(rootAny);
  }

  for (const el of targets) {
    const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA") {
      if ("value" in el) el.value = "";
      if (tag === "INPUT") el.setAttribute?.("value", "");
    }
    el.textContent = placeholderText;
    el.setAttribute?.(redactedAttribute, "true");
    if (el.style && typeof el.style === "object") {
      const style = el.style as Record<string, string>;
      style.background = "#141618";
      style.backgroundColor = "#141618";
      style.color = "#9aa0a6";
      style.borderRadius = "6px";
      style.padding = "8px";
    }
  }
}

export type PageInspector<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  readonly config: {
    overlaySelector: string;
    labelAttributes: readonly string[];
    componentAttributes: readonly string[];
    ignoreClassPrefixes: readonly string[];
    detectFrameworkComponents: boolean;
    maxHighLevelAreaRatio: number;
    sameBoxTolerancePx: number;
    redactionRules: readonly RedactionRule[];
    redactedAttribute: string;
    placeholderText: string;
  };
  computeHighlightPercentBox: (
    rect: InspectedRect,
    viewport: ViewportSize,
  ) => HighlightPercentBox;
  buildElementSelector: (element: Element) => string;
  describeInspectedElement: (element: Element) => string;
  isProtectedElement: (element: RedactableNode) => boolean;
  isTextProtected: (element: Element) => boolean;
  redactCaptureClone: (root: unknown) => void;
  inspectElement: (element: Element) => InspectedElement<TSemantic, TExtra>;
  resolveSourceLocation: (
    element: Element,
    options?: { fetchImpl?: typeof fetch },
  ) => Promise<ElementSourceLocation | undefined>;
  getComponentChainAtPoint: (
    x: number,
    y: number,
    skipSelector?: string,
    viewport?: ViewportSize,
  ) => ComponentChainResult | null;
  inspectElementAtPoint: (
    x: number,
    y: number,
    skipSelector?: string,
  ) => { target: Element; info: InspectedElement<TSemantic, TExtra> } | null;
};

export function createPageInspector<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
>(
  config: PageInspectorConfig<TSemantic, TExtra> = {},
): PageInspector<TSemantic, TExtra> {
  const overlaySelector = config.overlaySelector ?? DEFAULT_OVERLAY_SELECTOR;
  const labelAttributes = config.labelAttributes ?? ["data-page-tool-label"];
  const componentAttributes =
    config.componentAttributes ?? DEFAULT_COMPONENT_ATTRIBUTES;
  const ignoreClassPrefixes = config.ignoreClassPrefixes ?? [];
  const detectFrameworkComponents = config.detectFrameworkComponents ?? true;
  const maxHighLevelAreaRatio = config.maxHighLevelAreaRatio ?? 0.72;
  const sameBoxTolerancePx = config.sameBoxTolerancePx ?? 4;
  const redactionRules = config.redactionRules ?? [];
  const mergedRules = mergeRules(redactionRules);
  const redactedAttribute = config.redactedAttribute ?? DEFAULT_REDACTED_ATTRIBUTE;
  const placeholderText = config.placeholderText ?? DEFAULT_REDACTED_PLACEHOLDER;

  const buildSelector = (element: Element) =>
    buildElementSelector(element, { ignoreClassPrefixes });
  const describe = (element: Element, componentName?: string) =>
    describeInspectedElement(element, {
      labelAttributes,
      ignoreClassPrefixes,
      componentName,
    });
  const isProtected = (element: RedactableNode) =>
    matchesAnyRule(element, mergedRules, "closest");
  const isTextProtected = (element: Element) =>
    isElementTextProtected(element, mergedRules);
  const redactClone = (root: unknown) =>
    redactCaptureClone(root, {
      rules: redactionRules,
      redactedAttribute,
      placeholderText,
    });

  const sourceMapCache = new Map<string, Promise<LoadedSourceMap | null>>();
  const detectCompName =
    config.frameworkInspector?.detectComponentName ?? detectReactComponentName;
  const extractCompPath =
    config.frameworkInspector?.extractComponentPath ?? extractReactComponentPath;
  const extractSyncSource =
    config.frameworkInspector?.extractSyncSourceLocation ??
    extractSyncSourceLocation;
  const resolveAsyncSource = config.frameworkInspector?.resolveSourceLocation;

  const inspectElement = (el: Element): InspectedElement<TSemantic, TExtra> => {
    const r = readRect(el);
    const protectedText = isTextProtected(el);
    const componentName =
      protectedText || !detectFrameworkComponents
        ? undefined
        : detectCompName(el);
    const componentPath =
      protectedText || !detectFrameworkComponents
        ? []
        : extractCompPath(el);
    const sourceLocation =
      protectedText || !detectFrameworkComponents
        ? undefined
        : extractSyncSource(el);
    const rawText = protectedText
      ? ""
      : typeof HTMLElement !== "undefined" && el instanceof HTMLElement
        ? el.innerText
        : (el.textContent ?? "");
    const cleanText = rawText.replace(/\s+/g, " ").trim().slice(0, 280);
    const semantic = config.extractSemantic?.(el);
    const extra = protectedText ? undefined : config.enrichElement?.(el);

    return {
      label: protectedText ? el.tagName.toLowerCase() : describe(el, componentName),
      selector: buildSelector(el),
      tagName: el.tagName.toLowerCase(),
      rect: {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
      ...(componentName ? { componentName } : {}),
      ...(componentPath.length > 0 ? { componentPath } : {}),
      ...(sourceLocation ? { sourceLocation } : {}),
      ...(cleanText ? { textSnippet: cleanText } : {}),
      ...(semantic !== undefined ? { semantic } : {}),
      ...(extra !== undefined ? { extra } : {}),
    };
  };

  const resolveSourceLocation = async (
    el: Element,
    options: { fetchImpl?: typeof fetch } = {},
  ): Promise<ElementSourceLocation | undefined> => {
    if (!detectFrameworkComponents) return undefined;
    if (isTextProtected(el)) return undefined;
    if (resolveAsyncSource) {
      return resolveAsyncSource(el, options);
    }
    return resolveElementSourceLocation(el, {
      fetchImpl: options.fetchImpl,
      cache: sourceMapCache,
    });
  };

  const getComponentChainAtPoint = (
    x: number,
    y: number,
    skipSelector = overlaySelector,
    viewport?: ViewportSize,
  ): ComponentChainResult | null => {
    const leaf = resolveHitElement(x, y, skipSelector);
    if (!leaf) return null;
    return buildComponentChain(leaf, {
      overlaySelector: skipSelector,
      labelAttributes,
      componentAttributes,
      ignoreClassPrefixes,
      detectFrameworkComponents,
      detectComponentName: detectCompName,
      maxHighLevelAreaRatio,
      sameBoxTolerancePx,
      viewport,
    });
  };

  const inspectElementAtPoint = (
    x: number,
    y: number,
    skipSelector = overlaySelector,
  ): { target: Element; info: InspectedElement<TSemantic, TExtra> } | null => {
    const el = resolveHitElement(x, y, skipSelector);
    if (!el) return null;
    return {
      target: el,
      info: inspectElement(el),
    };
  };

  return {
    config: {
      overlaySelector,
      labelAttributes,
      componentAttributes,
      ignoreClassPrefixes,
      detectFrameworkComponents,
      maxHighLevelAreaRatio,
      sameBoxTolerancePx,
      redactionRules,
      redactedAttribute,
      placeholderText,
    },
    computeHighlightPercentBox,
    buildElementSelector: buildSelector,
    describeInspectedElement: (el) => describe(el),
    isProtectedElement: isProtected,
    isTextProtected,
    redactCaptureClone: redactClone,
    inspectElement,
    resolveSourceLocation,
    getComponentChainAtPoint,
    inspectElementAtPoint,
  };
}
