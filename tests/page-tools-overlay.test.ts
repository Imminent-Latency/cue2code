import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { copyToClipboard } from "../packages/page-tools-extension/src/clipboard";
import { placeCommentPopover, placeTooltip } from "../packages/page-tools-extension/src/dock-layout";
import { MarkdownLite } from "../packages/page-tools-extension/src/markdown-lite";
import { trustedListener } from "../packages/page-tools-extension/src/overlay-events";
import {
  anchorElement,
  isPointShown,
  visibleMarkRect,
} from "../packages/page-tools-extension/src/page-anchor";
import {
  renderMarkupToCanvas,
  type Canvas2DLike,
} from "../packages/page-tools-extension/src/sketch";

test("a tooltip stays in the window and does not cover its control", () => {
  const size = { width: 260, height: 80 };
  const viewport = { width: 600, height: 400 };
  for (const beside of [false, true]) {
    for (const left of [0, 170, 300, 572]) {
      for (const top of [0, 60, 200, 372]) {
        const target = { left, top, right: left + 28, bottom: top + 28 };
        const tip = placeTooltip(target, size, viewport, beside);
        const at = `${left},${top} beside ${beside}: ${JSON.stringify(tip)}`;
        assert.ok(tip.left >= 0 && tip.left + size.width <= viewport.width, at);
        assert.ok(tip.top >= 0 && tip.top + size.height <= viewport.height, at);
        const overlaps =
          tip.left < target.right &&
          tip.left + size.width > target.left &&
          tip.top < target.bottom &&
          tip.top + size.height > target.top;
        assert.equal(overlaps, false, at);
      }
    }
  }
});

// A test runner timeout cannot interrupt a synchronous parser loop.
function renderReplies(inputs: string[]): string[] {
  const render = (text: string) => renderToStaticMarkup(createElement(MarkdownLite, { text }));
  return runInNewContext("inputs.map(render)", { inputs, render }, { timeout: 1500 });
}

test("incomplete headings stay literal and do not swallow the following block", () => {
  const markers = ["#", "##", "###"].flatMap((prefix) =>
    [" ", "\t", "  ", " \t"].map((space) => prefix + space),
  );
  const replies = renderReplies(markers.map((marker) => `Before\n${marker}\n## Next`));
  for (const [index, reply] of replies.entries()) {
    assert.ok(reply.includes(`<p>Before<br/>${markers[index]}</p><h2>Next</h2>`), reply);
  }
});

test("every streaming prefix renders, including partial lists, links and code fences", () => {
  const answer = [
    "Start",
    "# Summary",
    "## Details",
    "### Steps",
    "- **first**",
    "* second",
    "1. `one`",
    "2. two",
    "> note",
    "> [link](https://example.org/)",
    "",
    "```ts",
    "# ",
    "```",
    "Done",
  ].join("\r\n");
  const prefixes = Array.from({ length: answer.length + 1 }, (_, i) => answer.slice(0, i));
  const replies = renderReplies(prefixes);
  for (const [index, reply] of replies.entries()) {
    assert.ok(reply.includes(answer.slice(0, Math.min(index, 5))), prefixes[index]);
  }
  const complete = replies.at(-1)!;
  assert.match(complete, /<h1>Summary<\/h1><h2>Details<\/h2><h3>Steps<\/h3>/);
  assert.match(complete, /<ul><li><strong>first<\/strong><\/li><li>second<\/li><\/ul>/);
  assert.match(complete, /<ol><li><code>one<\/code><\/li><li>two<\/li><\/ol>/);
  assert.match(complete, /<blockquote>note<br\/><a href="https:\/\/example.org\/"/);
  assert.match(complete, /<pre><code># <\/code><\/pre><p>Done<\/p>/);
});

test("page-dispatched events never reach overlay actions, but trusted input does", () => {
  const handled: string[] = [];
  const page = new EventTarget();
  const onInput = trustedListener((event: Event) => {
    handled.push(event.type);
    event.preventDefault();
  });
  for (const type of ["keydown", "mousedown", "mousemove", "mouseup", "contextmenu", "focusin"]) {
    page.addEventListener(type, onInput);
    assert.equal(page.dispatchEvent(new Event(type, { cancelable: true })), true);
  }
  onInput({ type: "click", isTrusted: true, preventDefault() {} } as Event);
  assert.deepEqual(handled, ["click"]);
});

test("a hidden element with a layout box cannot supply a retaken region or pin", () => {
  const box = { x: 10, y: 20, left: 10, top: 20, width: 120, height: 50 };
  const style = { visibility: "visible", overflowX: "visible", overflowY: "visible" };
  const element = {
    ownerDocument: { defaultView: { getComputedStyle: () => style } },
    isConnected: true,
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect: () => box,
    getClientRects: () => [box],
  } as unknown as Element;
  const anchor = anchorElement(element);
  const region = { x: 20, y: 30, width: 50, height: 30 };
  assert.deepEqual(visibleMarkRect(anchor, region), region);
  style.visibility = "hidden";
  assert.equal(isPointShown(element, region), false);
  assert.equal(visibleMarkRect(anchor, region), null);
  style.visibility = "visible";
  assert.deepEqual(visibleMarkRect(anchor, region), region);
});

test("offscreen regions leave no badges, while a partial region keeps its number", () => {
  const labels: string[] = [];
  const ctx = {
    canvas: { width: 200, height: 150 },
    save() {},
    restore() {},
    fillRect() {},
    strokeRect() {},
    setLineDash() {},
    fillText: (text: string) => labels.push(text),
  } as unknown as Canvas2DLike;
  const regions = [
    { x: 20, y: -40 },
    { x: 20, y: -10 },
    { x: 20, y: 100 },
    { x: -10, y: 40 },
    { x: 100, y: 40 },
    { x: 20, y: -9 },
    { x: 99, y: 99 },
    { x: 50, y: 50 },
  ].map((point, index) => ({
    id: `r${index}`,
    number: index + 1,
    rect: { ...point, width: 10, height: 10 },
    url: "https://example.org/",
    components: [],
    createdAt: 1,
  }));
  renderMarkupToCanvas(ctx, { strokes: [], regions, scaleX: 2, scaleY: 1.5 });
  assert.deepEqual(labels, ["Region #6", "Region #7", "Region #8"]);
});

test("a narrow comment editor stays onscreen above either sidebar", () => {
  for (const sidebarSide of ["left", "right"] as const) {
    const prefs = { layout: "sidebar", sidebarSide, sidebarWidth: 340 } as const;
    for (const width of [320, 480, 695]) {
      const viewport = { width, height: 320 };
      for (const x of [0, 120, width]) {
        const style = placeCommentPopover({ x, y: 310 }, viewport, prefs);
        assert.ok(style.left >= 12);
        assert.ok(style.left + Math.min(332, width - 24) <= width - 12);
        assert.ok(style.top >= 12 && style.top + style.maxHeight <= viewport.height - 12);
        assert.ok(style.zIndex && style.zIndex > 2147483645);
      }
    }
  }
});

test("a comment editor stays beside the sidebar when there is room", () => {
  for (const sidebarSide of ["left", "right"] as const) {
    const prefs = { layout: "sidebar", sidebarSide, sidebarWidth: 340 } as const;
    for (const width of [696, 1024]) {
      const viewport = { width, height: 740 };
      for (const x of [0, width / 2, width]) {
        const style = placeCommentPopover({ x, y: 80 }, viewport, prefs);
        assert.ok(style.left >= (sidebarSide === "left" ? 352 : 12));
        assert.ok(style.left + 332 <= width - (sidebarSide === "right" ? 352 : 12));
        assert.equal(style.zIndex, undefined);
      }
    }
  }
});

test("copy only reports success after the clipboard accepts the text", async (t) => {
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  t.after(() => {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  });
  const setClipboard = (value: Pick<Clipboard, "writeText"> | undefined) => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value });
  };
  setClipboard(undefined);
  assert.equal(await copyToClipboard("source"), false);
  setClipboard({ writeText: () => Promise.reject(new Error("Permission denied")) });
  assert.equal(await copyToClipboard("source"), false);

  const write = Promise.withResolvers<void>();
  const events: string[] = [];
  setClipboard({
    writeText: (text) => {
      events.push(text);
      return write.promise;
    },
  });
  const copying = copyToClipboard("src/header.tsx:23").then((success) => {
    events.push(success ? "copied" : "failed");
  });
  await setImmediate();
  assert.deepEqual(events, ["src/header.tsx:23"]);
  write.resolve();
  await copying;
  assert.deepEqual(events, ["src/header.tsx:23", "copied"]);
});
