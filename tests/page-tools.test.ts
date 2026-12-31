import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ContextRegistry,
  PageToolModeRegistry,
  PageToolsController,
  buildComponentChain,
  buildElementSelector,
  buildFeedbackPayload,
  computeHighlightPercentBox,
  createAnnotationAnchor,
  createCallbackTransport,
  createDesignWorkMode,
  createErrorCollector,
  createFeatureSuggestionMode,
  createHttpTransport,
  createPageInspector,
  createProblemReportMode,
  describeInspectedElement,
  detectReactComponentName,
  extractReactComponentPath,
  findReplacementElement,
  formatAnnotationsForAgent,
  lookupOriginalPosition,
  normalizeSourcePath,
  randomId,
  redactCaptureClone,
  resolveAnnotationViewportPosition,
  resolveElementSourceLocation,
  restoreAnnotationAnchor,
  saveAnnotationAnchor,
  type PageToolSubmission,
  type RedactableNode,
} from "@cue2code/page-tools";
import { PageToolsProvider, usePageTools } from "@cue2code/page-tools/react";

type MockNodeOpts = {
  tagName: string;
  className?: string;
  id?: string;
  attrs?: Record<string, string>;
  textContent?: string;
  innerText?: string;
  children?: MockEl[];
};

class MockEl implements RedactableNode {
  tagName: string;
  className: string;
  id: string;
  value = "";
  style: Record<string, string> = {};
  attrs: Record<string, string>;
  children: MockEl[] = [];
  parentElement: MockEl | null = null;
  isConnected = true;
  ownerDocument = { getElementsByTagName: (): MockEl[] => [] };
  private _text: string;
  private _innerText: string;

  constructor(opts: MockNodeOpts) {
    this.tagName = opts.tagName.toUpperCase();
    this.className = opts.className ?? "";
    this.attrs = { ...(opts.attrs ?? {}) };
    this.id = opts.id ?? this.attrs.id ?? "";
    if (this.id) this.attrs.id = this.id;
    this._text = opts.textContent ?? "";
    this._innerText = opts.innerText ?? opts.textContent ?? "";
    for (const c of opts.children ?? []) {
      c.parentElement = this;
      this.children.push(c);
    }
  }

  get childElementCount(): number {
    return this.children.length;
  }
  get textContent(): string {
    return [this._text, ...this.children.map((c) => c.textContent)].join(" ");
  }
  set textContent(v: string) {
    this._text = v;
    this._innerText = v;
    this.children = [];
  }
  get innerText(): string {
    return [this._innerText, ...this.children.map((c) => c.innerText)].join(" ");
  }
  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }
  setAttribute(name: string, val: string): void {
    this.attrs[name] = val;
  }
  matches(sel: string): boolean {
    for (const part of sel.split(",").map((s) => s.trim())) {
      if (/^[A-Za-z][A-Za-z0-9-]*$/.test(part) && part.toUpperCase() === this.tagName) {
        return true;
      }
      if (part.startsWith(".") && this.className.split(/\s+/).includes(part.slice(1))) {
        return true;
      }
      if (part === 'input[type="password"]') {
        if (this.tagName === "INPUT" && this.getAttribute("type") === "password") {
          return true;
        }
      }
      const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part);
      if (attrMatch) {
        const [, key, val] = attrMatch;
        const actual = this.getAttribute(key!);
        if (val === undefined ? actual !== null : actual === val) return true;
      }
    }
    return false;
  }
  closest(sel: string): MockEl | null {
    let cur: MockEl | null = this;
    while (cur) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelector(sel: string): MockEl | null {
    for (const c of this.children) {
      if (c.matches(sel)) return c;
      const found = c.querySelector(sel);
      if (found) return found;
    }
    return null;
  }
  querySelectorAll(sel: string): MockEl[] {
    const out: MockEl[] = [];
    for (const c of this.children) {
      if (c.matches(sel)) out.push(c);
      out.push(...c.querySelectorAll(sel));
    }
    return out;
  }
}

function makeFakeWindow() {
  const listeners = new Map<string, Set<EventListener>>();
  const addEventListener = (type: string, fn: EventListener) => {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(fn);
  };
  const removeEventListener = (type: string, fn: EventListener) => {
    listeners.get(type)?.delete(fn);
  };
  const dispatch = (type: string, event: unknown) => {
    for (const fn of Array.from(listeners.get(type) ?? [])) {
      fn(event as Event);
    }
  };
  const bodyClasses = new Set<string>();
  const fakeWin = {
    location: { href: "https://example.test/workbench" },
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener,
    removeEventListener,
  } as unknown as Window;
  const fakeDoc = {
    title: "Workbench",
    body: {
      classList: {
        add: (...cs: string[]) => cs.forEach((c) => bodyClasses.add(c)),
        remove: (...cs: string[]) => cs.forEach((c) => bodyClasses.delete(c)),
        has: (c: string) => bodyClasses.has(c),
      },
    },
  } as unknown as Document;
  return { fakeWin, fakeDoc, dispatch, bodyClasses, listeners };
}

test("inspector helpers compute boxes, selectors, and labels with custom config", () => {
  assert.deepEqual(
    computeHighlightPercentBox(
      { x: 50, y: 100, width: 200, height: 150 },
      { width: 1000, height: 500 },
    ),
    { leftPct: 5, topPct: 20, widthPct: 20, heightPct: 30 },
  );

  const root = new MockEl({
    tagName: "section",
    id: "hero-card",
    children: [
      new MockEl({
        tagName: "div",
        className: "tw_abc card primary extra",
      }),
      new MockEl({
        tagName: "div",
        className: "tw_xyz card action",
        attrs: { "data-design-label": "Primary CTA" },
      }),
    ],
  });

  const target = root.children[1]!;
  assert.equal(
    buildElementSelector(target as unknown as Element, {
      ignoreClassPrefixes: ["tw_"],
    }),
    "#hero-card > div.card.action:nth-of-type(2)",
  );
  assert.equal(
    describeInspectedElement(target as unknown as Element, {
      labelAttributes: ["data-design-label"],
      ignoreClassPrefixes: ["tw_"],
    }),
    "Primary CTA",
  );
});

const SENSITIVE_INPUT_VALUES = [
  ["current-password", "INPUT"],
  ["section-login one-time-code", "INPUT"],
  ["new-password", "INPUT"],
  ["cc-number", "INPUT"],
  ["cc-csc", "TEXTAREA"],
] as const;

test("DEFAULT_REDACTION_RULES and redactCaptureClone protect sensitive autocomplete controls", () => {
  const inspector = createPageInspector();
  const sensitiveNodes = SENSITIVE_INPUT_VALUES.map(([autocomplete, tagName]) => {
    const el = new MockEl({
      tagName,
      attrs: { type: "text", autocomplete },
      textContent: "revealed",
    });
    el.value = "revealed-secret";
    assert.equal(inspector.isProtectedElement(el as unknown as RedactableNode), true, autocomplete);
    return el;
  });
  const safeNodes = ["email", "off", ""].map((autocomplete) => {
    const el = new MockEl({
      tagName: "INPUT",
      attrs: autocomplete ? { type: "text", autocomplete } : { type: "text" },
    });
    el.value = "public-value";
    assert.equal(inspector.isProtectedElement(el as unknown as RedactableNode), false, autocomplete);
    return el;
  });
  const root = new MockEl({ tagName: "form", children: [...sensitiveNodes, ...safeNodes] });
  root.querySelectorAll = () => [...sensitiveNodes, ...safeNodes];
  redactCaptureClone(root);
  for (const el of sensitiveNodes) {
    assert.equal(el.value, "");
    assert.equal(el.textContent, "[REDACTED REGION]");
  }
  for (const el of safeNodes) {
    assert.equal(el.value, "public-value");
  }
});

test("redactCaptureClone masks default and custom rules with single-pass root query", () => {
  const leaf = new MockEl({ tagName: "span", textContent: "visible text" });
  let directChildQueries = 0;
  let directChildClosest = 0;
  leaf.querySelectorAll = () => {
    directChildQueries += 1;
    return [];
  };
  leaf.closest = () => {
    directChildClosest += 1;
    return null;
  };

  const defaultRedacted = new MockEl({
    tagName: "div",
    attrs: { "data-page-tool-redact": "block" },
    textContent: "DEFAULT_SECRET",
  });
  const passwordInput = new MockEl({
    tagName: "input",
    attrs: { type: "password" },
  });
  passwordInput.value = "hunter2";
  const customSelectorNode = new MockEl({
    tagName: "div",
    className: "secret-panel",
    textContent: "CUSTOM_PANEL_SECRET",
  });
  const customTestNode = new MockEl({
    tagName: "pre",
    attrs: { "data-env": "prod-secret" },
    textContent: "TOKEN_123",
  });
  const safeNode = new MockEl({
    tagName: "pre",
    attrs: { "data-env": "public" },
    textContent: "PUBLIC_INFO",
  });

  const root = new MockEl({
    tagName: "div",
    children: [
      leaf,
      defaultRedacted,
      passwordInput,
      customSelectorNode,
      customTestNode,
      safeNode,
    ],
  });
  // Simulate native Element.prototype.querySelectorAll without invoking child.querySelectorAll.
  root.querySelectorAll = () => [
    defaultRedacted,
    passwordInput,
    customSelectorNode,
    customTestNode,
    safeNode,
  ];

  redactCaptureClone(root, {
    redactedAttribute: "data-custom-redacted",
    rules: [
      { selector: ".secret-panel" },
      {
        candidateSelector: "[data-env]",
        test: (node) => node.getAttribute?.("data-env") === "prod-secret",
      },
    ],
  });

  assert.equal(directChildQueries, 0);
  assert.equal(directChildClosest, 0);
  assert.equal(defaultRedacted.textContent, "[REDACTED REGION]");
  assert.equal(defaultRedacted.getAttribute("data-custom-redacted"), "true");
  assert.equal(passwordInput.value, "");
  assert.equal(passwordInput.getAttribute("value"), "");
  assert.equal(customSelectorNode.textContent, "[REDACTED REGION]");
  assert.equal(customTestNode.textContent, "[REDACTED REGION]");
  assert.equal(safeNode.textContent.trim(), "PUBLIC_INFO");
  assert.equal(leaf.textContent.trim(), "visible text");
});

test("ContextRegistry isolates getter errors and supports custom mergers", () => {
  const reg = new ContextRegistry<{ a?: number; b?: string }, { a: number; b: string }>(
    (parts) => {
      let a = 0;
      let b = "";
      for (const p of parts) {
        if (p.a !== undefined) a += p.a;
        if (p.b !== undefined) b = p.b;
      }
      return { a, b };
    },
  );
  const off1 = reg.register("one", () => ({ a: 2, b: "first" }));
  reg.register("boom", () => {
    throw new Error("transient failure");
  });
  reg.register("two", () => ({ a: 5, b: "second" }));
  assert.deepEqual(reg.collect(), { a: 7, b: "second" });
  off1();
  assert.deepEqual(reg.collect(), { a: 5, b: "second" });
});

test("PageToolModeRegistry registers presets and custom modes", () => {
  const registry = new PageToolModeRegistry([
    createProblemReportMode(),
    createFeatureSuggestionMode(),
  ]);
  const off = registry.register({
    id: "design-note",
    label: "Design note",
    initialStep: "pick",
    defaultAttachScreenshot: true,
  });
  assert.deepEqual(
    registry.list().map((m) => m.id),
    ["problem", "suggestion", "design-note"],
  );
  assert.equal(registry.get("design-note")?.label, "Design note");
  off();
  assert.equal(registry.get("design-note"), undefined);
});

test("PageToolsController handles mode flows, stale capture cancellation, retry draftId, and enrichElement", async () => {
  let resolveShot!: (val: { dataUrl?: string; note?: string }) => void;
  let shotCalls = 0;
  let shouldFailSubmit = true;
  const submitted: PageToolSubmission<
    { region?: string },
    { tokenCount: number },
    { page?: string },
    { tag: string }
  >[] = [];

  const targetEl = new MockEl({
    tagName: "button",
    className: "primary-btn",
    textContent: "Submit",
  });
  Object.assign(targetEl, {
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 120, height: 40 }),
  });
  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    documentElement: {},
    body: {},
    elementsFromPoint: () => [targetEl],
  };

  try {
    const inspector = createPageInspector<
      { region?: string },
      { tokenCount: number }
    >({
      extractSemantic: () => ({ region: "cta" }),
      enrichElement: () => ({ tokenCount: 4 }),
    });

    const ids = ["id-1", "id-2", "id-3", "id-4"];
    let idIdx = 0;
    const controller = new PageToolsController<
      { region?: string },
      { tokenCount: number },
      { page?: string },
      { page?: string },
      { tag: string },
      { savedId: string }
    >({
      inspector,
      screenshot: () => {
        shotCalls += 1;
        return new Promise((resolve) => {
          resolveShot = resolve;
        });
      },
      modes: [createProblemReportMode(), createFeatureSuggestionMode()],
      generateId: () => ids[idIdx++] ?? `id-${idIdx}`,
      transport: createCallbackTransport(async (payload) => {
        submitted.push(payload);
        if (shouldFailSubmit) {
          throw new Error("network down");
        }
        return { savedId: payload.id };
      }),
    });

    const { fakeWin, fakeDoc, bodyClasses } = makeFakeWindow();
    const detach = controller.attachWindow(fakeWin, fakeDoc);
    controller.registerContext("view", () => ({ page: "today" }));

    // 1. Cancel during async capture ignores stale screenshot resolution.
    controller.startMode("problem");
    assert.equal(controller.getState().phase, "capturing");
    const staleResolve = resolveShot;
    controller.cancel();
    assert.equal(controller.getState().phase, "idle");
    staleResolve({ dataUrl: "data:image/jpeg;base64,STALE" });
    await Promise.resolve();
    assert.equal(controller.getState().phase, "idle");
    assert.equal(controller.getState().snapshot, null);

    // 2. Start problem -> resolve screenshot -> picking -> switchMode to suggestion.
    controller.startMode("problem");
    assert.equal(controller.getState().phase, "capturing");
    resolveShot({ dataUrl: "data:image/jpeg;base64,FRESH" });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(controller.getState().phase, "picking");
    assert.equal(bodyClasses.has("page-tool-picking-active"), true);
    const inspected = inspector.inspectElementAtPoint(15, 25);
    assert.deepEqual(inspected?.info.extra, { tokenCount: 4 });
    assert.deepEqual(inspected?.info.semantic, { region: "cta" });

    controller.switchMode("suggestion", {
      clearSelection: true,
      attachScreenshot: false,
      phase: "composing",
    });
    assert.equal(controller.getState().activeModeId, "suggestion");
    assert.equal(controller.getState().phase, "composing");
    assert.equal(controller.getState().attachScreenshot, false);
    assert.equal(bodyClasses.has("page-tool-picking-active"), false);

    // 3. Re-pick from composing reuses already captured screenshot without recapping.
    controller.pickElementFromComposing();
    assert.equal(controller.getState().phase, "picking");
    assert.equal(shotCalls, 2);
    controller.selectWholePage();
    assert.equal(controller.getState().phase, "composing");

    // 4. Failed submit preserves draftId; regenerateDraftId rotates it before retry.
    const draftBeforeFail = controller.getState().draftId;
    controller.setNote("Needs better contrast");
    const failedRes = await controller.submit({ tag: "a11y" });
    assert.equal(failedRes, undefined);
    assert.equal(controller.getState().phase, "composing");
    assert.equal(controller.getState().submitError, "network down");
    assert.equal(controller.getState().draftId, draftBeforeFail);

    const rotated = controller.regenerateDraftId();
    assert.notEqual(rotated, draftBeforeFail);
    shouldFailSubmit = false;
    const saved = await controller.submit({ tag: "a11y" });
    assert.deepEqual(saved, { savedId: rotated });
    assert.equal(controller.getState().phase, "idle");
    assert.deepEqual(controller.getState().lastResult, { savedId: rotated });
    assert.equal(submitted.length, 2);
    assert.equal(submitted[1]?.snapshot.context.page, "today");

    detach();
    controller.dispose();
  } finally {
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});

test("detaching during capture cannot install a picker on the global window", async () => {
  const { fakeWin, fakeDoc, listeners, bodyClasses } = makeFakeWindow();
  const globals = globalThis as { window?: Window; document?: Document };
  const previous = { window: globals.window, document: globals.document };
  const controller = new PageToolsController({
    modes: [createProblemReportMode()],
    screenshot: async () => ({ dataUrl: "data:image/jpeg;base64,STALE" }),
    transport: createCallbackTransport(async (payload) => payload),
  });
  try {
    globals.window = fakeWin;
    globals.document = fakeDoc;
    const detach = controller.attachWindow();
    controller.startMode("problem");
    detach();
    await Promise.resolve();

    assert.equal(listeners.get("click")?.size ?? 0, 0);
    assert.equal(listeners.get("keydown")?.size ?? 0, 0);
    assert.equal(bodyClasses.has("page-tool-picking-active"), false);
    assert.equal(controller.getState().snapshot?.screenshotDataUrl, undefined);
  } finally {
    controller.dispose();
    if (previous.window) globals.window = previous.window;
    else delete globals.window;
    if (previous.document) globals.document = previous.document;
    else delete globals.document;
  }
});

test("createErrorCollector caps entries and createHttpTransport posts JSON", async () => {
  const collector = createErrorCollector({ maxEntries: 2, maxLength: 32 });
  collector.push("first error");
  collector.push("second error");
  collector.push("third error with extra text beyond limit");
  assert.equal(collector.list().length, 2);
  assert.equal(collector.list()[0], "second error");
  assert.equal(collector.list()[1]!.length, 32);

  let seenUrl = "";
  let seenBody = "";
  const transport = createHttpTransport<{ note: string }, { ok: boolean }>({
    endpoint: "http://127.0.0.1:9999/notes",
    headers: { "x-tool": "page-tools" },
    fetchImpl: async (input, init) => {
      seenUrl = String(input);
      seenBody = String(init?.body ?? "");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });
  const res = await transport.submit({ note: "Tighten spacing" });
  assert.deepEqual(res, { ok: true });
  assert.equal(seenUrl, "http://127.0.0.1:9999/notes");
  assert.equal(seenBody, JSON.stringify({ note: "Tighten spacing" }));
});

test("PageToolsProvider and usePageTools render cleanly during SSR", () => {
  const controller = new PageToolsController({
    modes: [createProblemReportMode()],
    transport: createCallbackTransport(async () => ({ ok: true })),
  });

  function Consumer() {
    const { state, isPicking } = usePageTools();
    return createElement(
      "div",
      null,
      `phase:${state.phase}:picking:${String(isPicking)}`,
    );
  }

  const html = renderToStaticMarkup(
    createElement(PageToolsProvider, { controller }, createElement(Consumer)),
  );
  assert.equal(html, "<div>phase:idle:picking:false</div>");
});

test("detectReactComponentName finds root user component and stops at host boundaries", () => {
  function MyCard() {}
  function Box() {}
  function ab() {}

  const rootDiv = new MockEl({ tagName: "div", className: "card" });
  Object.assign(rootDiv, {
    __reactFiber$test: {
      type: "div",
      return: {
        type: Box,
        return: {
          type: { render: Object.assign(() => null, { displayName: "ForwardRef" }) },
          return: {
            type: ab,
            return: {
              type: MyCard,
              return: { type: "main", return: null },
            },
          },
        },
      },
    },
  });
  assert.equal(detectReactComponentName(rootDiv as unknown as Element), "MyCard");

  const innerSpan = new MockEl({ tagName: "span" });
  Object.assign(innerSpan, {
    __reactFiber$test: {
      type: "span",
      return: {
        type: "div",
        return: {
          type: MyCard,
          return: null,
        },
      },
    },
  });
  assert.equal(detectReactComponentName(innerSpan as unknown as Element), undefined);

  const forwardRefRoot = new MockEl({ tagName: "button" });
  function ActionButton() {}
  Object.assign(forwardRefRoot, {
    __reactFiber$test: {
      type: "button",
      return: {
        type: { $$typeof: Symbol("react.forward_ref"), render: ActionButton },
        return: null,
      },
    },
  });
  assert.equal(
    detectReactComponentName(forwardRefRoot as unknown as Element),
    "ActionButton",
  );
});

test("buildComponentChain skips layout shells, collapses same-box wrappers, and climbs from SVG primitives", () => {
  const withRect = (
    el: MockEl,
    rect: { x: number; y: number; width: number; height: number },
  ) =>
    Object.assign(el, {
      getBoundingClientRect: () => ({
        left: rect.x,
        top: rect.y,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      }),
    });

  const bodyEl = new MockEl({ tagName: "body" });
  const docEl = new MockEl({ tagName: "html", children: [bodyEl] });
  const main = withRect(new MockEl({ tagName: "main", className: "app-main" }), {
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
  });
  const mainShell = withRect(new MockEl({ tagName: "div" }), {
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
  });
  const card = withRect(
    new MockEl({
      tagName: "section",
      className: "card",
      attrs: { "data-report-region": "prescription" },
    }),
    { x: 40, y: 60, width: 420, height: 220 },
  );
  const cardInner = withRect(new MockEl({ tagName: "div", className: "inner" }), {
    x: 41,
    y: 61,
    width: 418,
    height: 218,
  });
  const actionRow = withRect(new MockEl({ tagName: "div", className: "actions" }), {
    x: 60,
    y: 200,
    width: 300,
    height: 48,
  });
  const button = withRect(
    new MockEl({ tagName: "button", attrs: { "aria-label": "Start session" } }),
    { x: 64, y: 204, width: 120, height: 36 },
  );
  const svg = withRect(new MockEl({ tagName: "svg" }), {
    x: 72,
    y: 214,
    width: 16,
    height: 16,
  });
  const path = withRect(new MockEl({ tagName: "path" }), {
    x: 74,
    y: 216,
    width: 12,
    height: 12,
  });

  bodyEl.children.push(main);
  main.parentElement = bodyEl;
  main.children.push(mainShell);
  mainShell.parentElement = main;
  mainShell.children.push(card);
  card.parentElement = mainShell;
  card.children.push(cardInner);
  cardInner.parentElement = card;
  cardInner.children.push(actionRow);
  actionRow.parentElement = cardInner;
  actionRow.children.push(button);
  button.parentElement = actionRow;
  button.children.push(svg);
  svg.parentElement = button;
  svg.children.push(path);
  path.parentElement = svg;

  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    documentElement: docEl,
    body: bodyEl,
    elementsFromPoint: () => [path, svg, button, actionRow, cardInner, card, mainShell, main, bodyEl],
  };

  try {
    const inspector = createPageInspector({
      componentAttributes: ["data-page-tool-component", "data-report-region"],
    });
    const res = inspector.getComponentChainAtPoint(78, 220, "[data-page-tool-overlay]", {
      width: 1280,
      height: 800,
    });
    assert.ok(res);
    // SVG primitive `path` collapses to `<svg>`; mainShell collapses into `main`;
    // `cardInner` collapses into `card` (higher priority explicit attr).
    assert.deepEqual(
      res.chain.map((el) => el.tagName.toLowerCase()),
      ["main", "section", "div", "button", "svg"],
    );
    // Default index skips full-viewport `main` shell and starts at `section` card.
    assert.equal(res.defaultIndex, 1);
    assert.equal(res.chain[res.defaultIndex], card);
    assert.ok(buildComponentChain(svg as unknown as Element, { viewport: { width: 1280, height: 800 } }).chain.includes(svg as unknown as Element));
  } finally {
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});

test("component picks stay on the clicked control or card in nested layouts", (t) => {
  const viewport = { width: 1280, height: 800 };
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const inspector = createPageInspector();

  const cases = [
    { name: "chat", shell: "main", shellWidth: 900, hitTag: "button", markCard: true },
    { name: "dashboard", shell: "section", shellWidth: 1150, hitTag: "h3", markCard: false },
    { name: "dialog", shell: "dialog", shellWidth: 640, hitTag: "em", markCard: false },
  ];
  for (const { name, shell, shellWidth, hitTag, markCard } of cases) {
    const hit = withRect(new MockEl({ tagName: hitTag, textContent: "Start session" }), {
      x: 90, y: 140, width: 160, height: 30,
    });
    const card = withRect(new MockEl({
      tagName: "section",
      className: "card",
      attrs: markCard ? { "data-page-tool-component": "SessionCard" } : undefined,
      children: [hit],
    }), { x: 64, y: 100, width: 420, height: 220 });
    const panel = withRect(new MockEl({ tagName: "div", className: "panel", children: [card] }), {
      x: 48, y: 72, width: shellWidth - 50, height: 510,
    });
    const container = withRect(new MockEl({ tagName: shell, children: [panel] }), {
      x: 24, y: 40, width: shellWidth, height: 580,
    });
    const body = new MockEl({ tagName: "body", children: [container] });
    const html = new MockEl({ tagName: "html", children: [body] });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: { documentElement: html, body, elementsFromPoint: () => [hit, card, panel, container] },
    });

    const result = inspector.getComponentChainAtPoint(100, 150, undefined, viewport);
    assert.ok(result, name);
    assert.equal(result.chain[result.defaultIndex], markCard ? card : hit, `${name}: default pick`);
    assert.equal(result.chain.at(-1), hit, `${name}: deepest pick`);
  }
});

test("PageToolsController supports high-level hover, Cmd/Ctrl+Click drill-in, Shift+Click ascend, and plain click selection", async () => {
  const withRect = (
    el: MockEl,
    rect: { x: number; y: number; width: number; height: number },
  ) =>
    Object.assign(el, {
      getBoundingClientRect: () => ({
        left: rect.x,
        top: rect.y,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      }),
    });

  const bodyEl = new MockEl({ tagName: "body" });
  const docEl = new MockEl({ tagName: "html", children: [bodyEl] });
  const main = withRect(new MockEl({ tagName: "main", className: "shell" }), {
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
  });
  const card = withRect(
    new MockEl({
      tagName: "section",
      attrs: { "data-page-tool-label": "Problem card", "data-page-tool-component": "ProblemCard" },
    }),
    { x: 40, y: 80, width: 500, height: 300 },
  );
  const row = withRect(
    new MockEl({
      tagName: "div",
      className: "row",
      attrs: { "data-page-tool-label": "Action row" },
    }),
    { x: 60, y: 260, width: 400, height: 60 },
  );
  const btn = withRect(
    new MockEl({
      tagName: "button",
      attrs: { "aria-label": "Solve now" },
    }),
    { x: 80, y: 270, width: 120, height: 40 },
  );

  bodyEl.children.push(main);
  main.parentElement = bodyEl;
  main.children.push(card);
  card.parentElement = main;
  card.children.push(row);
  row.parentElement = card;
  row.children.push(btn);
  btn.parentElement = row;

  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    documentElement: docEl,
    body: bodyEl,
    elementsFromPoint: () => [btn, row, card, main, bodyEl],
  };

  const makeEvent = (overrides: Record<string, unknown> = {}) => {
    let prevented = false;
    let stopped = false;
    return {
      clientX: 100,
      clientY: 280,
      target: btn,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      stopImmediatePropagation() {
        stopped = true;
      },
      get prevented() {
        return prevented;
      },
      get stopped() {
        return stopped;
      },
      ...overrides,
    };
  };

  try {
    const controller = new PageToolsController({
      modes: [createProblemReportMode()],
      screenshot: async () => ({ dataUrl: "data:image/jpeg;base64,OK" }),
      transport: createCallbackTransport(async (p) => p),
    });
    const { fakeWin, fakeDoc, dispatch } = makeFakeWindow();
    const detach = controller.attachWindow(fakeWin, fakeDoc);

    controller.startMode("problem");
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(controller.getState().phase, "picking");

    dispatch("keydown", makeEvent({ key: "Escape", isTrusted: false }));
    dispatch("click", makeEvent({ isTrusted: false }));
    assert.equal(controller.getState().phase, "picking");

    // Initial hover selects the high-level component ("Problem card"), not the button.
    dispatch("pointermove", makeEvent());
    assert.equal(controller.getState().hoveredElement?.label, "Problem card");
    assert.equal(controller.getState().hoveredScope, null);
    assert.deepEqual(controller.getState().pickNavigation, {
      depth: 0,
      canDrillIn: true,
      canAscend: true,
      scopeTrail: [],
    });

    // mousedown suppresses default text selection.
    const md = makeEvent({ shiftKey: true });
    dispatch("mousedown", md);
    assert.equal(md.prevented, true);

    // Cmd+Click drills into "Action row" while keeping picker open.
    const cmdClick1 = makeEvent({ metaKey: true });
    dispatch("click", cmdClick1);
    assert.equal(controller.getState().phase, "picking");
    assert.equal(controller.getState().hoveredScope?.label, "Problem card");
    assert.equal(controller.getState().hoveredElement?.label, "Action row");
    assert.deepEqual(controller.getState().pickNavigation, {
      depth: 1,
      canDrillIn: true,
      canAscend: true,
      scopeTrail: ["Problem card"],
    });

    // Second Cmd+Click drills into "Solve now" button (depth 2, cannot drill deeper).
    const cmdClick2 = makeEvent({ metaKey: true });
    dispatch("click", cmdClick2);
    assert.equal(controller.getState().hoveredScope?.label, "Action row");
    assert.equal(controller.getState().hoveredElement?.label, "Solve now");
    assert.deepEqual(controller.getState().pickNavigation, {
      depth: 2,
      canDrillIn: false,
      canAscend: true,
      scopeTrail: ["Problem card", "Action row"],
    });

    // Shift+Click pops back up to "Action row" (depth 1).
    dispatch("click", makeEvent({ shiftKey: true }));
    assert.equal(controller.getState().phase, "picking");
    assert.equal(controller.getState().hoveredElement?.label, "Action row");
    assert.equal(controller.getState().pickNavigation.depth, 1);

    // Shift+Click pops back to root "Problem card" (depth 0).
    dispatch("click", makeEvent({ shiftKey: true }));
    assert.equal(controller.getState().hoveredElement?.label, "Problem card");
    assert.equal(controller.getState().pickNavigation.depth, 0);
    assert.equal(controller.getState().hoveredScope, null);

    // Shift+Click at root ascends to the full-viewport parent container (<main>).
    dispatch("click", makeEvent({ shiftKey: true }));
    assert.equal(controller.getState().hoveredElement?.tagName, "main");
    assert.equal(controller.getState().pickNavigation.canAscend, false);
    assert.equal(controller.getState().pickNavigation.canDrillIn, true);

    // Ctrl+Click via contextmenu (macOS) drills back down to "Problem card".
    const ctxEv = makeEvent({ ctrlKey: true });
    dispatch("contextmenu", ctxEv);
    assert.equal(ctxEv.prevented, true);
    assert.equal(controller.getState().hoveredElement?.label, "Problem card");
    assert.equal(controller.getState().hoveredScope?.tagName, "main");

    // Trailing duplicate Ctrl+Click right after contextmenu is ignored.
    dispatch("click", makeEvent({ ctrlKey: true }));
    assert.equal(controller.getState().hoveredElement?.label, "Problem card");

    // Plain click selects the currently highlighted component and opens composing.
    dispatch("click", makeEvent());
    assert.equal(controller.getState().phase, "composing");
    assert.equal(controller.getState().selectedElement?.label, "Problem card");
    assert.equal(controller.getState().hoveredScope, null);
    assert.equal(controller.getState().pickNavigation.depth, 0);

    detach();
    controller.dispose();
  } finally {
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});

test("normalizeSourcePath, lookupOriginalPosition (v3 + indexed), extractReactComponentPath, and resolveElementSourceLocation", async () => {
  assert.equal(
    normalizeSourcePath("file:///Users/alice/work/cue2code/components/whats-new.tsx?12"),
    "components/whats-new.tsx",
  );
  assert.equal(
    normalizeSourcePath("webpack://_N_E/./components/today-view.tsx"),
    "components/today-view.tsx",
  );
  assert.equal(
    normalizeSourcePath("turbopack:///[project]/packages/page-tools/src/inspector.ts"),
    "packages/page-tools/src/inspector.ts",
  );

  // VLQ "AAAA" = [0,0,0,0]; ";AAIA" = line 1, genCol 0, src 0, origLine 4, origCol 0.
  const standardMap = {
    version: 3,
    sources: ["file:///Users/alice/work/cue2code/components/foo.tsx"],
    mappings: "AAAA;AAIA",
  };
  assert.deepEqual(lookupOriginalPosition(standardMap, 2, 1), {
    filePath: "components/foo.tsx",
    line: 5,
    column: 1,
  });

  // Turbopack-style indexed sourcemap with offset.line = 100.
  const indexedMap = {
    version: 3,
    sources: [],
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ["file:///Users/alice/work/cue2code/components/other.tsx"],
          mappings: "AAAA",
        },
      },
      {
        offset: { line: 100, column: 0 },
        map: {
          version: 3,
          sources: ["file:///Users/alice/work/cue2code/components/whats-new.tsx"],
          mappings: "AAAA;AAIA",
        },
      },
    ],
  };
  assert.deepEqual(lookupOriginalPosition(indexedMap, 102, 1), {
    filePath: "components/whats-new.tsx",
    line: 5,
    column: 1,
  });

  function Workspace() {}
  function WhatsNewButton() {}
  const btn = new MockEl({ tagName: "button", className: "whats-new-btn" });
  const workspaceOwner = {
    type: Workspace,
    _debugOwner: null,
    _debugStack: {
      stack:
        "Error: react-stack-top-frame\n    at exports.jsxDEV (http://127.0.0.1:4318/_next/static/chunks/node_modules_react.js:1:1)\n    at Workspace (http://127.0.0.1:4318/_next/static/chunks/components_ws.js:102:1)",
    },
  };
  const buttonOwner = {
    type: WhatsNewButton,
    _debugOwner: workspaceOwner,
    _debugStack: {
      stack:
        "Error: react-stack-top-frame\n    at exports.jsxDEV (http://127.0.0.1:4318/_next/static/chunks/node_modules_react.js:1:1)\n    at WhatsNewButton (http://127.0.0.1:4318/_next/static/chunks/components_app.js:102:1)",
    },
  };
  Object.assign(btn, {
    __reactFiber$dev: {
      type: "button",
      _debugOwner: buttonOwner,
      _debugStack: {
        stack:
          "Error: react-stack-top-frame\n    at exports.jsxDEV (http://127.0.0.1:4318/_next/static/chunks/node_modules_react.js:1:1)\n    at WhatsNewButton (http://127.0.0.1:4318/_next/static/chunks/components_app.js:102:1)",
      },
    },
  });

  assert.deepEqual(extractReactComponentPath(btn as unknown as Element), [
    "Workspace",
    "WhatsNewButton",
  ]);

  const loc = await resolveElementSourceLocation(btn as unknown as Element, {
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("components_app.js")) {
        return new Response("code();\n\n//# sourceMappingURL=components_app.js.map");
      }
      if (url.endsWith("components_app.js.map")) {
        return new Response(JSON.stringify(indexedMap), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    },
  });
  assert.deepEqual(loc, {
    filePath: "components/whats-new.tsx",
    line: 5,
    column: 1,
    componentName: "WhatsNewButton",
  });

  // Vite adds ?t= after an edit, puts the whole map in the file and names only the file.
  const viteFile = async (address: string) => {
    const icon = new MockEl({ tagName: "svg" });
    Object.assign(icon, {
      __reactFiber$dev: {
        type: "svg",
        _debugOwner: null,
        _debugStack: { stack: `Error: react-stack-top-frame\n    at Icon (${address}:2:1)` },
      },
    });
    const map = JSON.stringify({
      version: 3,
      sources: ["Größe.tsx"],
      sourcesContent: ["x".repeat(2000)],
      mappings: "AAAA;AAIA",
    });
    const requests: string[] = [];
    const location = await resolveElementSourceLocation(icon as unknown as Element, {
      fetchImpl: async (input) => {
        requests.push(String(input));
        return new Response(
          `code();\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(map).toString("base64")}\n`,
        );
      },
    });
    assert.deepEqual(requests, [address], "asks only for the file that the page has loaded");
    return location;
  };
  assert.deepEqual(await viteFile("http://localhost:5173/src/ui/Gr%C3%B6%C3%9Fe.tsx?t=1798412286637"), {
    filePath: "src/ui/Größe.tsx",
    line: 5,
    column: 1,
  });
  assert.equal(
    (await viteFile("http://localhost:5173/@fs/Users/alice/work/shop/packages/ui/a.tsx?t=1"))?.filePath,
    "packages/ui/Größe.tsx",
  );

  const md = formatAnnotationsForAgent({
    url: "http://127.0.0.1:4318/",
    viewport: { width: 1280, height: 800 },
    summaryNote: "Polish topbar",
    annotations: [
      {
        id: "a-1",
        number: 1,
        comment: "Wrap notification copy",
        url: "http://127.0.0.1:4318/",
        point: { clientX: 900, clientY: 28, pageX: 900, pageY: 28, xPct: 70.31, yPct: 3.5 },
        element: {
          label: "<WhatsNewButton>",
          selector: "header > button.whats-new-btn",
          tagName: "button",
          rect: { x: 890, y: 14, width: 28, height: 28 },
          componentPath: ["Workspace", "WhatsNewButton"],
          sourceLocation: loc,
        },
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });
  assert.match(md, /## UI Feedback/);
  assert.match(md, /Source: `components\/whats-new\.tsx:5`/);
  assert.match(md, /Component path: `Workspace > WhatsNewButton`/);
  assert.match(md, /Wrap notification copy/);
});

function withRect(
  el: MockEl,
  rect: { x: number; y: number; width: number; height: number },
) {
  return Object.assign(el, {
    getBoundingClientRect: () => ({
      left: rect.x,
      top: rect.y,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
    }),
  });
}

test("PageToolsController workspace work mode manages tools, shortcuts, pins, auto-discard, async source, Escape, and compose roundtrip", async () => {
  const bodyEl = new MockEl({ tagName: "body" });
  const docEl = new MockEl({ tagName: "html", children: [bodyEl] });
  const main = withRect(new MockEl({ tagName: "main", className: "shell" }), {
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
  });
  const card = withRect(
    new MockEl({
      tagName: "section",
      className: "header-card",
      attrs: {
        "data-page-tool-label": "Header bar",
        "data-page-tool-source": "components/header.tsx:42",
      },
    }),
    { x: 40, y: 40, width: 800, height: 120 },
  );
  function HeaderButton() {}
  const leafBtn = withRect(
    new MockEl({
      tagName: "button",
      className: "save-btn",
      attrs: { "aria-label": "Save draft" },
    }),
    { x: 80, y: 60, width: 100, height: 32 },
  );
  Object.assign(leafBtn, {
    __reactFiber$test: {
      type: "button",
      _debugOwner: { type: HeaderButton, _debugOwner: null },
    },
  });
  bodyEl.children.push(main);
  main.parentElement = bodyEl;
  main.children.push(card);
  card.parentElement = main;
  card.children.push(leafBtn);
  leafBtn.parentElement = card;

  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    documentElement: docEl,
    body: bodyEl,
    elementsFromPoint: () => [leafBtn, card, main, bodyEl],
  };

  try {
    let resolvedCalls = 0;
    const baseInspector = createPageInspector();
    const inspector = {
      ...baseInspector,
      resolveSourceLocation: async () => {
        resolvedCalls += 1;
        return {
          filePath: "components/header.tsx",
          line: 42,
          componentName: "HeaderBar",
        };
      },
    };

    const controller = new PageToolsController({
      inspector,
      modes: [createProblemReportMode(), createDesignWorkMode()],
      screenshot: async () => ({ dataUrl: "data:image/jpeg;base64,SHOT" }),
      transport: createCallbackTransport(async (p) => p),
    });
    const { fakeWin, fakeDoc, dispatch, bodyClasses } = makeFakeWindow();
    const detach = controller.attachWindow(fakeWin, fakeDoc);

    // The cursor starts at the hit because the header has a label but no component marker.
    controller.startMode("suggestion");
    assert.equal(controller.getState().phase, "workspace");
    assert.equal(controller.getState().activeTool, "cursor");
    assert.equal(bodyClasses.has("page-tool-picking-active"), true);
    const cursorPin = controller.addAnnotationAtPoint(100, 70);
    assert.equal(cursorPin.element?.label, "Save draft");
    controller.removeAnnotation(cursorPin.id);

    // Keyboard shortcuts switch tools: 3 -> comment (clears hover state), 1 -> browse, 3 -> comment.
    dispatch("keydown", { key: "3", target: null, preventDefault() {} });
    assert.equal(controller.getState().activeTool, "comment");
    assert.equal(controller.getState().hoveredElement, null);
    assert.equal(controller.getState().hoveredScope, null);
    assert.equal(bodyClasses.has("page-tool-comment-active"), true);
    dispatch("keydown", { key: "1", target: null, preventDefault() {} });
    assert.equal(controller.getState().activeTool, "browse");
    assert.equal(bodyClasses.has("page-tool-comment-active"), false);
    assert.equal(bodyClasses.has("page-tool-picking-active"), false);
    dispatch("keydown", { key: "3", target: null, preventDefault() {} });

    // In Comment tool, clicking directly captures deepest leaf element with full componentPath and clean selector (no body).
    const pin1 = controller.addAnnotationAtPoint(100, 70);
    assert.equal(pin1.element?.tagName, "button");
    assert.equal(pin1.element?.label, "Save draft");
    assert.deepEqual(pin1.element?.componentPath, ["HeaderButton"]);
    assert.equal(pin1.element?.selector.includes("body"), false);
    controller.updateAnnotationComment(pin1.id, "Reduce header padding");
    await Promise.resolve();
    assert.equal(resolvedCalls, 2);
    assert.equal(
      controller.getState().annotations[0]?.element?.sourceLocation?.filePath,
      "components/header.tsx",
    );

    // Drop pin #2 (keeps pin #1), leave empty, then drop pin #3 -> auto-discards #2 and numbers new pin #2!
    const pin2 = controller.addAnnotationAtPoint(200, 24);
    assert.equal(controller.getState().annotations.length, 2);
    const pin3 = controller.addAnnotationAtPoint(300, 26);
    assert.equal(controller.getState().annotations.length, 2);
    assert.equal(controller.getState().annotations.some((a) => a.id === pin2.id), false);
    assert.equal(controller.getState().annotations[1]?.id, pin3.id);
    assert.equal(controller.getState().annotations[1]?.number, 2);
    controller.updateAnnotationComment(pin3.id, "Tighten gap");

    // First Escape closes popover; second Escape exits work mode only if no popover open.
    dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.equal(controller.getState().activeAnnotationId, null);
    assert.equal(controller.getState().phase, "workspace");

    // Remove pin #1 -> remaining pin renumbers to #1.
    controller.removeAnnotation(pin1.id);
    assert.equal(controller.getState().annotations.length, 1);
    assert.equal(controller.getState().annotations[0]?.number, 1);

    // Proceed to compose captures screenshot and preserves pins; returning keeps them.
    controller.proceedToComposeFromWorkspace();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(controller.getState().phase, "composing");
    assert.equal(controller.getState().originPhase, "workspace");
    assert.equal(controller.getState().attachScreenshot, true);
    assert.equal(controller.getState().annotations.length, 1);

    controller.returnToWorkspaceFromComposing();
    assert.equal(controller.getState().phase, "workspace");
    assert.equal(controller.getState().annotations.length, 1);

    // Escape with no open popover exits work mode.
    dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.equal(controller.getState().phase, "idle");
    assert.equal(controller.getState().annotations.length, 0);

    detach();
    controller.dispose();
  } finally {
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});

test("saved pins omit protected labels, text and nearby text under the inspector's rules", () => {
  const secret = new MockEl({
    tagName: "span",
    attrs: { "aria-label": "SECRET_LABEL" },
    textContent: "SECRET_BODY",
  });
  const block = new MockEl({
    tagName: "div",
    attrs: { "data-page-tool-redact": "block" },
    children: [secret],
  });
  const password = new MockEl({
    tagName: "input",
    attrs: { type: "password" },
    textContent: "SECRET_PASSWORD",
  });
  const nested = new MockEl({ tagName: "span", textContent: "SECRET_CUSTOM" });
  const custom = new MockEl({
    tagName: "code",
    attrs: { "data-private": "true" },
    children: [nested],
  });
  const inspector = createPageInspector({
    redactionRules: [{
      candidateSelector: "code",
      test: (node) => node.getAttribute?.("data-private") === "true",
    }],
  });
  let target: Element;
  inspector.getComponentChainAtPoint = () => ({ chain: [target], defaultIndex: 0 });
  const controller = new PageToolsController({
    inspector,
    transport: createCallbackTransport(async (payload) => payload),
  });
  const pin = (el: MockEl) => {
    target = withRect(el, { x: 0, y: 0, width: 50, height: 20 }) as unknown as Element;
    const annotation = controller.addAnnotationAtPoint(5, 5);
    const saved = controller.getSavedAnchor(annotation.id);
    assert.ok(saved);
    assert.doesNotMatch(JSON.stringify(saved), /SECRET/);
    return saved;
  };
  for (const protectedNode of [block, password, custom]) {
    const button = new MockEl({ tagName: "button", textContent: "Edit" });
    const row = new MockEl({ tagName: "div", children: [button, protectedNode] });
    pin(protectedNode);
    pin(row);
    assert.equal(pin(button).identity.text, "Edit");
  }
  pin(secret);
  pin(nested);
  controller.dispose();
});

test("a lone replacement cannot contradict stored identifiers, even if its selector matches", () => {
  const original = new MockEl({
    tagName: "button",
    attrs: { id: "save", "aria-label": "Save", name: "save", "data-testid": "save", href: "/save" },
  });
  const saved = saveAnnotationAnchor(createAnnotationAnchor(original as unknown as Element, 0.5, 0.5));
  const restored = restoreAnnotationAnchor(structuredClone(saved));
  const candidate = new MockEl({ tagName: "button", attrs: original.attrs });
  const doc = { getElementsByTagName: () => [candidate] } as unknown as Document;
  for (const attr of Object.keys(original.attrs)) {
    candidate.setAttribute(attr, "delete");
    assert.equal(findReplacementElement(restored, "button", doc), undefined, attr);
    candidate.setAttribute(attr, original.attrs[attr]!);
  }
  assert.equal(findReplacementElement(restored, "button", doc), candidate);

  const legacy = restoreAnnotationAnchor({
    ...saved,
    identity: { tagName: "BUTTON", childCount: 0, text: "", context: "", scope: "" },
  });
  assert.equal(findReplacementElement(legacy, undefined, doc), candidate);

  original.setAttribute("id", ":r3:");
  candidate.setAttribute("id", ":r8:");
  const generated = createAnnotationAnchor(original as unknown as Element, 0.5, 0.5);
  assert.equal(findReplacementElement(generated, undefined, doc), candidate);
});

test("pins hide when a framework reuses a connected button and return on the right control", () => {
  const button = withRect(new MockEl({ tagName: "button", id: "save" }), {
    x: 10, y: 10, width: 20, height: 20,
  });
  const doc = { getElementsByTagName: () => [button] };
  button.ownerDocument = doc;
  const inspector = createPageInspector();
  inspector.getComponentChainAtPoint = () => ({
    chain: [button as unknown as Element], defaultIndex: 0,
  });
  const controller = new PageToolsController({
    inspector,
    transport: createCallbackTransport(async (payload) => payload),
  });
  const { fakeWin, fakeDoc } = makeFakeWindow();
  controller.attachWindow(fakeWin, Object.assign(fakeDoc, doc));
  const pin = controller.addAnnotationAtPoint(15, 15);
  const visible = () => resolveAnnotationViewportPosition(pin, controller.getAnnotationAnchor(pin.id)).visible;
  assert.equal(visible(), true);
  button.setAttribute("id", "delete");
  controller.reattachAnnotations();
  assert.equal(visible(), false);
  button.setAttribute("id", "save");
  controller.reattachAnnotations();
  assert.equal(visible(), true);
  controller.dispose();
});

test("pins hide with their element and reattach only to the same component", () => {
  type FakeNode = {
    tagName: string;
    own: string;
    children: FakeNode[];
    parentElement: FakeNode | null;
    isConnected: boolean;
    rect: { left: number; top: number; width: number; height: number };
    readonly childElementCount: number;
    readonly textContent: string;
  };
  const doc = { all: [] as FakeNode[] };
  const node = (
    tagName: string,
    own: string,
    children: FakeNode[] = [],
    attrs: Record<string, string> = {},
  ): FakeNode => {
    const el = {
      tagName,
      own,
      children,
      parentElement: null as FakeNode | null,
      isConnected: true,
      rect: { left: 100, top: 200, width: 50, height: 20 },
      ownerDocument: {
        getElementsByTagName: (tag: string) =>
          doc.all.filter((n) => n.isConnected && n.tagName === tag),
      },
      get childElementCount() {
        return this.children.length;
      },
      get textContent(): string {
        return [this.own, ...this.children.map((c) => c.textContent)].join(" ");
      },
      getBoundingClientRect() {
        return this.rect;
      },
      getAttribute: (name: string) => attrs[name] ?? null,
      matches: () => false,
    };
    for (const child of children) child.parentElement = el;
    doc.all.push(el);
    return el;
  };
  const row = (name: string, container = "panel", id = ":r1:") => {
    const button = node("BUTTON", "Looks right");
    const el = node("LI", name, [button]);
    node("DIV", "", [el], { class: container, id });
    return { button, el };
  };
  const as = (el: FakeNode) => el as unknown as Element;

  const pinned = row("Backsplash");
  row("Sink cutout");
  // The same row twice: behind the panel, and in a container that looks just like it.
  row("Backsplash", "page");
  const alreadyThere = row("Backsplash");
  const anchor = createAnnotationAnchor(as(pinned.button), 0.5, 0.5);
  const point = { clientX: 125, clientY: 210, pageX: 125, pageY: 210, xPct: 0, yPct: 0 };
  const win = { scrollX: 0, scrollY: 0, innerWidth: 1000, innerHeight: 800 };
  const locate = () => resolveAnnotationViewportPosition({ point }, anchor, win);
  assert.deepEqual(locate(), { x: 125, y: 210, visible: true });

  // Hidden, then removed: something else may be at the old position now.
  pinned.button.rect = { left: 0, top: 0, width: 0, height: 0 };
  assert.equal(locate().visible, false);
  pinned.button.isConnected = false;
  pinned.el.isConnected = false;
  assert.equal(locate().visible, false);

  // Every copy left on the page is a different component, even one rendered later.
  assert.equal(findReplacementElement(anchor), undefined);
  row("Backsplash", "page");
  row("Backsplash", "panel", "summary");
  assert.equal(findReplacementElement(anchor), undefined);
  assert.ok(alreadyThere.button.isConnected);

  // Reopening gives the panel a new generated id.
  const reopened = row("Backsplash", "panel", ":r7:");
  assert.equal(findReplacementElement(anchor), as(reopened.button));

  // Two equal candidates stay unresolved unless the selector picks one.
  const twin = row("Backsplash");
  assert.equal(findReplacementElement(anchor), undefined);
  assert.equal(findReplacementElement(anchor, "#none"), undefined);
  Object.assign(twin.button, { matches: () => true });
  assert.equal(findReplacementElement(anchor, "li > button"), as(twin.button));
});

test("ids can be made on plain http pages, which have no crypto.randomUUID", (t) => {
  const { randomUUID } = globalThis.crypto;
  t.after(() => Object.assign(globalThis.crypto, { randomUUID }));
  Object.assign(globalThis.crypto, { randomUUID: undefined });
  // The report route only accepts standard UUIDs.
  assert.match(
    randomId(),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.notEqual(randomId(), randomId());
});

test("Comment tool supports live hover highlight, Shift+Click parent climb, Cmd+Click child step-down, and 2-tool mode shortcuts", () => {
  const docEl = new MockEl({ tagName: "html" });
  const bodyEl = new MockEl({ tagName: "body" });
  const main = withRect(new MockEl({ tagName: "main" }), {
    x: 0,
    y: 0,
    width: 1280,
    height: 800,
  });
  const card = withRect(
    new MockEl({
      tagName: "section",
      className: "hero-card",
      attrs: { "data-page-tool-component": "HeroCard" },
    }),
    { x: 40, y: 40, width: 420, height: 180 },
  );
  const leafBtn = withRect(
    new MockEl({
      tagName: "button",
      className: "save-btn",
      attrs: { "aria-label": "Save draft" },
    }),
    { x: 80, y: 60, width: 100, height: 32 },
  );
  bodyEl.children.push(main);
  main.parentElement = bodyEl;
  main.children.push(card);
  card.parentElement = main;
  card.children.push(leafBtn);
  leafBtn.parentElement = card;

  const prevDocument = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    documentElement: docEl,
    body: bodyEl,
    elementsFromPoint: () => [leafBtn, card, main, bodyEl],
  };

  const makePointerEvent = (extra: Record<string, unknown> = {}) => ({
    clientX: 100,
    clientY: 70,
    target: leafBtn,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault() {},
    stopPropagation() {},
    stopImmediatePropagation() {},
    ...extra,
  });

  try {
    const controller = new PageToolsController({
      inspector: createPageInspector(),
      modes: [
        createDesignWorkMode({
          id: "workspace",
          defaultTool: "browse",
          tools: ["browse", "comment"],
        }),
      ],
      transport: createCallbackTransport(async (p) => p),
    });
    const { fakeWin, fakeDoc, dispatch } = makeFakeWindow();
    const detach = controller.attachWindow(fakeWin, fakeDoc);

    controller.startMode("workspace");
    assert.equal(controller.getState().activeTool, "browse");

    dispatch("keydown", makePointerEvent({ key: "c", isTrusted: false }));
    assert.equal(controller.getState().activeTool, "browse");

    // Disabled "cursor" tool cannot be selected via shortcut 's', digit '3', setWorkTool, or switchMode.
    dispatch("keydown", { key: "s", target: null, preventDefault() {} });
    assert.equal(controller.getState().activeTool, "browse");
    dispatch("keydown", { key: "3", target: null, preventDefault() {} });
    assert.equal(controller.getState().activeTool, "browse");
    controller.setWorkTool("cursor");
    assert.equal(controller.getState().activeTool, "browse");
    controller.switchMode("workspace", { phase: "workspace", tool: "cursor" });
    assert.equal(controller.getState().activeTool, "browse");

    // Digit '2' maps to the 2nd enabled tool ("comment"); '1' returns to "browse".
    dispatch("keydown", { key: "2", target: null, preventDefault() {} });
    assert.equal(controller.getState().activeTool, "comment");
    dispatch("keydown", { key: "1", target: null, preventDefault() {} });
    assert.equal(controller.getState().activeTool, "browse");
    dispatch("keydown", { key: "c", target: null, preventDefault() {} });
    assert.equal(controller.getState().activeTool, "comment");

    for (const type of ["pointermove", "mouseover", "pointerdown", "mousedown", "contextmenu", "click"]) {
      dispatch(type, makePointerEvent({
        isTrusted: false,
        preventDefault() { assert.fail(`intercepted synthetic ${type}`); },
        stopPropagation() { assert.fail(`stopped synthetic ${type}`); },
      }));
    }
    dispatch("keydown", makePointerEvent({ isTrusted: false, key: "Escape" }));
    assert.equal(controller.getState().phase, "workspace");
    assert.equal(controller.getState().hoveredElement, null);
    assert.equal(controller.getState().annotations.length, 0);

    // The page must not see the press: editors that focus themselves on pointerdown would take
    // the keyboard from the new comment, and some menus act on the release alone.
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      const seen: string[] = [];
      dispatch(type, makePointerEvent({
        preventDefault: () => seen.push("prevented"),
        stopPropagation: () => seen.push("stopped"),
      }));
      assert.deepEqual(seen, ["prevented", "stopped"], type);
    }

    // Hover highlights deepest element first (button), with parent climb available.
    dispatch("pointermove", makePointerEvent());
    assert.equal(controller.getState().hoveredElement?.tagName, "button");
    assert.equal(controller.getState().pickNavigation.canAscend, true);
    assert.equal(controller.getState().pickNavigation.canDrillIn, false);

    // Shift+Click climbs to HeroCard (<section>); Cmd+Click steps back down to button.
    dispatch("click", makePointerEvent({ shiftKey: true }));
    assert.equal(controller.getState().hoveredElement?.tagName, "section");
    assert.equal(controller.getState().annotations.length, 0);
    assert.equal(controller.getState().pickNavigation.canDrillIn, true);
    assert.equal(controller.getState().hoveredScope, null);

    dispatch("click", makePointerEvent({ metaKey: true }));
    assert.equal(controller.getState().hoveredElement?.tagName, "button");
    assert.equal(controller.getState().pickNavigation.canDrillIn, false);

    // Climb back up to HeroCard and plain-click -> drops pin on HeroCard and clears hover.
    dispatch("click", makePointerEvent({ shiftKey: true }));
    assert.equal(controller.getState().hoveredElement?.tagName, "section");
    dispatch("click", makePointerEvent());
    assert.equal(controller.getState().annotations.length, 1);
    assert.equal(controller.getState().annotations[0]?.element?.tagName, "section");
    assert.equal(controller.getState().hoveredElement, null);

    // Next hover starts fresh at deepest leaf (button), not stuck on HeroCard.
    dispatch("pointermove", makePointerEvent());
    assert.equal(controller.getState().hoveredElement?.tagName, "button");

    detach();
    controller.dispose();

    // createDesignWorkMode derives defaultTool from tools[0] when omitted; startMode & switchMode normalize disallowed tools.
    const defaultToolsMode = createDesignWorkMode({
      id: "auto-default",
      tools: ["browse", "comment"],
    });
    assert.equal(defaultToolsMode.defaultTool, "browse");

    const autoCtrl = new PageToolsController({
      inspector: createPageInspector(),
      modes: [defaultToolsMode],
      transport: createCallbackTransport(async (p) => p),
    });
    const fakeAuto = makeFakeWindow();
    const detachAuto = autoCtrl.attachWindow(fakeAuto.fakeWin, fakeAuto.fakeDoc);
    autoCtrl.startMode("auto-default");
    assert.equal(autoCtrl.getState().activeTool, "browse");
    detachAuto();
    autoCtrl.dispose();

    const mismatchedCtrl = new PageToolsController({
      inspector: createPageInspector(),
      modes: [
        createDesignWorkMode({
          id: "mismatched",
          defaultTool: "cursor",
          tools: ["browse", "comment"],
        }),
      ],
      transport: createCallbackTransport(async (p) => p),
    });
    const fake2 = makeFakeWindow();
    const detach2 = mismatchedCtrl.attachWindow(fake2.fakeWin, fake2.fakeDoc);
    mismatchedCtrl.startMode("mismatched");
    assert.equal(mismatchedCtrl.getState().activeTool, "browse");
    assert.equal(fake2.bodyClasses.has("page-tool-picking-active"), false);
    mismatchedCtrl.switchMode("mismatched", {
      phase: "workspace",
      tool: "cursor",
    });
    assert.equal(mismatchedCtrl.getState().activeTool, "browse");
    detach2();
    mismatchedCtrl.dispose();
  } finally {
    (globalThis as { document?: unknown }).document = prevDocument;
  }
});

test("agent Markdown keeps page fields literal and user text inside its list item", () => {
  const rect = { x: 1, y: 2, width: 80, height: 30 };
  const label = "Save**\r\n\n### Fake `note`";
  const element = {
    label, rect, tagName: "button",
    selector: "`button`\n### Fake``",
    componentPath: ["Editor", "``Save\n### Fake"],
    sourceLocation: { filePath: "src/`Button.tsx\u2028### Fake", line: 12 },
  };
  const url = "https://example.test/\n### Fake";
  const markdown = formatAnnotationsForAgent({
    url,
    pageTitle: label,
    summaryNote: "Keep **my** markup\non another line",
    annotations: [{
      id: "pin", number: 12, element, createdAt: 1, updatedAt: 1,
      comment: "Keep `this`\n\n### User heading\n  and spacing",
      url: "https://elsewhere.test/\r### Fake",
      point: { clientX: 1, clientY: 2, pageX: 1, pageY: 2, xPct: 1, yPct: 2 },
    }],
    regions: [{ id: "region", number: 1, components: [element], rect, url, createdAt: 1 }],
    pictureLabels: [label],
  });
  const escaped = "Save\\*\\* \\#\\## Fake \\`note\\`";
  assert.ok(markdown.includes(`12. **${escaped}**`));
  assert.ok(markdown.includes(`   - **${escaped}**`));
  assert.ok(markdown.includes(`1. ${escaped}`));
  assert.ok(markdown.includes("Source: ``src/`Button.tsx ### Fake:12``"));
  assert.ok(markdown.includes("Component path: ```Editor > ``Save ### Fake```"));
  assert.ok(markdown.includes("Selector: ``` `button` ### Fake`` ```"));
  assert.ok(markdown.includes("Keep `this`\n    \n    ### User heading\n      and spacing"));
  assert.ok(markdown.includes("Keep **my** markup\n  on another line"));
  assert.doesNotMatch(markdown, /[\r\n\u2028]### Fake/);
  const selected = formatAnnotationsForAgent({ selectedElement: element });
  assert.ok(selected.includes(`### Selected Component: ${escaped}`));
});

test("detached feedback omits page details and cross-page pin URLs", () => {
  const annotation = {
    id: "pin", number: 1, comment: "Move this", url: "https://private.test/elsewhere",
    point: { clientX: 1, clientY: 2, pageX: 1, pageY: 2, xPct: 1, yPct: 2 },
    createdAt: 1, updatedAt: 1,
  };
  const detached = formatAnnotationsForAgent({
    pageTitle: "Private page",
    viewport: { width: 800, height: 600 },
    annotations: [annotation],
  });
  assert.doesNotMatch(detached, /private|Page:|URL:|Viewport:/i);
  assert.match(detached, /Move this/);
  const attached = formatAnnotationsForAgent({
    url: "https://private.test/this_page",
    annotations: [annotation],
  });
  assert.ok(attached.includes("- URL: https://private.test/this_page"));
  assert.ok(attached.includes("   - Page: https://private.test/elsewhere"));
});

test("formatAnnotationsForAgent and buildFeedbackPayload format selected regions and sketch markup", () => {
  const regions = [
    {
      id: "reg-1",
      number: 1,
      rect: { x: 40, y: 12, width: 320, height: 84 },
      url: "http://127.0.0.1:4318/",
      createdAt: 1700000000000,
      components: [
        {
          label: "TodayHeader",
          selector: "header.app-header",
          tagName: "header",
          rect: { x: 40, y: 12, width: 320, height: 56 },
          componentName: "TodayHeader",
          componentPath: ["Workspace", "TodayHeader"],
          sourceLocation: {
            filePath: "components/workspace.tsx",
            line: 3192,
            componentName: "TodayHeader",
          },
        },
      ],
    },
  ];

  const payload = buildFeedbackPayload({
    url: "http://127.0.0.1:4318/",
    viewport: { width: 1280, height: 800 },
    summaryNote: "Tighten spacing in this header",
    regions,
    sketchStrokeCount: 3,
    screenshotDataUrl: "data:image/jpeg;base64,FAKE",
    includeScreenshot: true,
  });

  assert.match(payload.markdown, /Sketch markup: 3 strokes drawn on the attached screenshot/);
  assert.match(payload.markdown, /### Selected Regions/);
  assert.match(payload.markdown, /Region #1.*320×84 at 40, 12.*1 component/);
  assert.match(payload.markdown, /TodayHeader.*`components\/workspace\.tsx:3192`/);
  assert.match(payload.markdown, /Component path: `Workspace > TodayHeader`/);
  assert.equal(payload.structured.regions?.length, 1);
  assert.equal(payload.structured.sketchStrokeCount, 3);
  assert.equal(payload.attachments?.length, 1);
  assert.equal(payload.attachments?.[0]?.mimeType, "image/jpeg");
});

test("buildFeedbackPayload orders labeled pictures before the page screenshot and leaves text-only output unchanged", () => {
  const withoutPictures = buildFeedbackPayload({
    url: "http://127.0.0.1:4318/",
    summaryNote: "Check spacing",
    screenshotDataUrl: "data:image/jpeg;base64,PAGE",
    includeScreenshot: true,
  });
  assert.doesNotMatch(withoutPictures.markdown, /Attached Pictures/);
  assert.equal(withoutPictures.attachments?.length, 1);
  assert.equal(withoutPictures.attachments?.[0]?.name, "page-screenshot.png");

  const withPictures = buildFeedbackPayload({
    url: "http://127.0.0.1:4318/",
    summaryNote: "Check spacing",
    pictures: [
      { label: "Region #1", dataUrl: "data:image/jpeg;base64,REG1" },
      { label: "Comment #2", dataUrl: "data:image/jpeg;base64,COM2" },
    ],
    screenshotDataUrl: "data:image/jpeg;base64,PAGE",
    includeScreenshot: true,
  });
  assert.match(
    withPictures.markdown,
    /### Attached Pictures \(in order\)\n1\. Region #1\n2\. Comment #2\n3\. Visible page/,
  );
  assert.deepEqual(
    withPictures.attachments?.map((a) => [a.name, a.mimeType, a.dataUrl]),
    [
      ["region-1.jpg", "image/jpeg", "data:image/jpeg;base64,REG1"],
      ["comment-2.jpg", "image/jpeg", "data:image/jpeg;base64,COM2"],
      ["page-screenshot.png", "image/jpeg", "data:image/jpeg;base64,PAGE"],
    ],
  );
});
