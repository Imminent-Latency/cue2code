import { test } from "node:test";
import assert from "node:assert/strict";
import * as pageInspector from "../lib/page-inspector";

type MockNodeOpts = {
  tagName: string;
  className?: string;
  attrs?: Record<string, string>;
  textContent?: string;
  innerText?: string;
  children?: MockEl[];
};

class MockEl {
  tagName: string;
  className: string;
  id = "";
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attrs: Record<string, string>;
  children: MockEl[] = [];
  parentElement: MockEl | null = null;
  private _text: string;
  private _innerText: string;

  constructor(opts: MockNodeOpts) {
    this.tagName = opts.tagName.toUpperCase();
    this.className = opts.className ?? "";
    this.attrs = { ...(opts.attrs ?? {}) };
    this._text = opts.textContent ?? "";
    this._innerText = opts.innerText ?? opts.textContent ?? "";
    for (const [k, v] of Object.entries(this.attrs)) {
      if (k.startsWith("data-")) {
        const camel = k
          .slice(5)
          .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
        this.dataset[camel] = v;
      }
      if (k === "id") this.id = v;
    }
    for (const c of opts.children ?? []) {
      c.parentElement = this;
      this.children.push(c);
    }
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
  set innerText(v: string) {
    this._innerText = v;
    this._text = v;
  }

  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }
  setAttribute(name: string, val: string) {
    this.attrs[name] = val;
  }
  replaceChildren(...nodes: MockEl[]) {
    this.children = [];
    this._text = "";
    this._innerText = "";
    for (const n of nodes) {
      n.parentElement = this;
      this.children.push(n);
    }
  }
  getBoundingClientRect() {
    return { x: 10, y: 20, width: 200, height: 80 };
  }

  private matchesSimpleSelector(sel: string): boolean {
    for (const part of sel.split(",").map((s) => s.trim())) {
      if (part === ".problem-description" && this.className.split(/\s+/).includes("problem-description")) {
        return true;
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
      if (cur.matchesSimpleSelector(sel)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(sel: string): MockEl | null {
    for (const c of this.children) {
      if (c.matchesSimpleSelector(sel)) return c;
      const found = c.querySelector(sel);
      if (found) return found;
    }
    return null;
  }

  querySelectorAll(sel: string): MockEl[] {
    const out: MockEl[] = [];
    for (const c of this.children) {
      if (c.matchesSimpleSelector(sel)) out.push(c);
      out.push(...c.querySelectorAll(sel));
    }
    return out;
  }
}

test("canary DOM M0: protected descendants and [data-report-redact='block'] mask markers before screenshot capture and element inspection", () => {
  const STMT = "CANARY_DOM_LEETCODE_STMT";
  const INPUT_TXT = "CANARY_DOM_AOC_INPUT";
  const AOC_STDOUT = "CANARY_DOM_AOC_STDOUT";
  const API_KEY = "CANARY_DOM_BYOK_API_KEY";
  const EMAIL = "canary.dom@example.com";

  const root = new MockEl({
    tagName: "div",
    attrs: { id: "workspace-root" },
    children: [
      new MockEl({
        tagName: "div",
        className: "problem-description",
        textContent: STMT,
      }),
      new MockEl({
        tagName: "pre",
        attrs: { "data-report-file": "input.txt" },
        textContent: INPUT_TXT,
      }),
      new MockEl({
        tagName: "pre",
        attrs: { "data-report-redact": "block" },
        textContent: AOC_STDOUT,
      }),
      new MockEl({
        tagName: "div",
        attrs: { "data-report-redact": "block" },
        textContent: API_KEY,
      }),
      new MockEl({
        tagName: "span",
        attrs: { "data-report-redact": "block" },
        textContent: EMAIL,
      }),
    ],
  });

  // isProtectedReportContent must recognize [data-report-redact="block"] on all protected panels
  for (const child of root.children) {
    assert.equal(
      pageInspector.isProtectedReportContent(child as unknown as Element),
      true,
      `Expected ${child.tagName} (${child.textContent.trim()}) to match protected report selector`,
    );
  }

  // Capture clone redactor must strip/mask every protected marker before rasterization
  const mod = pageInspector as Record<string, any>;
  assert.equal(typeof mod.redactCaptureClone, "function", "lib/page-inspector.ts must export redactCaptureClone");
  mod.redactCaptureClone(root);
  const serializedAfterMask = root.textContent;
  for (const marker of [STMT, INPUT_TXT, AOC_STDOUT, API_KEY, EMAIL]) {
    assert.equal(
      serializedAfterMask.includes(marker),
      false,
      `Capture clone leaked protected marker ${marker}`,
    );
  }
});

test("redactCaptureClone queries once from root rather than re-querying every child node", () => {
  const leaf = new MockEl({ tagName: "span", textContent: "safe token" });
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
  const protectedChild = new MockEl({
    tagName: "div",
    className: "problem-description",
    textContent: "SECRET_STATEMENT",
  });
  const sourceFileChild = new MockEl({
    tagName: "pre",
    attrs: { "data-report-file": "Solution.java" },
    textContent: "public class Solution {}",
  });
  const root = new MockEl({
    tagName: "div",
    children: [leaf, protectedChild, sourceFileChild],
  });
  (root as any).matches = () => false;
  (leaf as any).matches = () => false;
  (protectedChild as any).matches = (sel: string) =>
    sel.includes(".problem-description");
  (sourceFileChild as any).matches = () => false;
  // Simulate native Element.prototype.querySelectorAll matching without invoking child.querySelectorAll.
  root.querySelectorAll = () => [protectedChild, sourceFileChild];

  pageInspector.redactCaptureClone(root);
  assert.equal(directChildQueries, 0);
  assert.equal(directChildClosest, 0);
  assert.equal(protectedChild.textContent.includes("SECRET_STATEMENT"), false);
  assert.equal(leaf.textContent.trim(), "safe token");
  assert.equal(sourceFileChild.textContent.trim(), "public class Solution {}");
});
