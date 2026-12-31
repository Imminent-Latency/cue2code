import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { MantineProvider } from "@mantine/core";
import { TraceStore } from "../lib/agent-traces";
import { ReviewFlags } from "../lib/review-flags";
import { reviewFlagInputSchema } from "../lib/review-flag-types";
import {
  computeHighlightPercentBox,
  cue2codePageInspector,
  defaultCategoryForElement,
} from "../lib/page-inspector";
import { GET, POST } from "../app/api/review-flags/route";
import {
  AiFeedbackPrompt,
  AiFeedbackProvider,
  resolveInlineFeedbackMode,
} from "../components/feedback";
import type { AiFeedbackSummary } from "../lib/ai-feedback-types";
import { ReportProblemButton } from "../components/report-problem";
import { WorkbenchToolbar } from "../components/workbench";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(MantineProvider, null, node));
}

test("a report on a nested card keeps the nearest report region", (t) => {
  class ReportNode {
    parentElement: ReportNode | null = null;
    constructor(
      readonly tagName: string,
      readonly box: { x: number; y: number; width: number; height: number },
      readonly dataset: Record<string, string> = {},
      readonly children: ReportNode[] = [],
    ) {
      for (const child of children) child.parentElement = this;
    }

    get className() { return this.tagName === "DIV" ? "panel" : ""; }
    get childElementCount() { return this.children.length; }
    get innerText() { return "Session recommendation"; }
    getBoundingClientRect() { return { ...this.box, left: this.box.x, top: this.box.y }; }
    getAttribute(name: string) {
      if (!name.startsWith("data-")) return null;
      const key = name.slice(5).replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
      return this.dataset[key] ?? null;
    }
    closest() { return null; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
  }

  const hit = new ReportNode("H3", { x: 90, y: 160, width: 270, height: 26 });
  const card = new ReportNode(
    "DIV", { x: 64, y: 140, width: 460, height: 220 },
    { reportRegion: "prescription", reportPrescriptionId: "next-session" }, [hit],
  );
  const turn = new ReportNode(
    "ARTICLE", card.box,
    { reportRegion: "coaching-message", reportLabel: "Chat reply" }, [card],
  );
  const thread = new ReportNode("DIV", { x: 24, y: 56, width: 760, height: 560 }, {}, [turn]);
  const shell = new ReportNode("MAIN", { x: 0, y: 40, width: 1000, height: 620 }, {}, [thread]);
  const body = new ReportNode("BODY", { x: 0, y: 0, width: 1280, height: 800 }, {}, [shell]);
  const html = new ReportNode("HTML", body.box, {}, [body]);
  let hits = [hit, card, turn, thread, shell];
  const globals = {
    HTMLElement: ReportNode,
    document: { documentElement: html, body, elementsFromPoint: () => hits },
  };
  for (const key of Object.keys(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  Object.defineProperties(globalThis, {
    HTMLElement: { configurable: true, value: globals.HTMLElement },
    document: { configurable: true, value: globals.document },
  });

  for (const expected of [hit, card]) {
    const result = cue2codePageInspector.getComponentChainAtPoint(100, 170, undefined, {
      width: 1280, height: 800,
    });
    assert.ok(result);
    const selected = result.chain[result.defaultIndex]!;
    const inspected = cue2codePageInspector.inspectElement(selected);
    assert.equal(inspected.semantic?.region, "prescription");
    assert.equal(inspected.semantic?.prescriptionId, "next-session");
    assert.equal(defaultCategoryForElement(inspected), "Poor recommendation");
    assert.equal(selected, expected);
    hits = hits.slice(1);
  }
});

test("computeHighlightPercentBox clamps rect bounds to viewport percentages", () => {
  assert.deepEqual(
    computeHighlightPercentBox(
      { x: 100, y: 200, width: 300, height: 400 },
      { width: 1000, height: 800 },
    ),
    { leftPct: 10, topPct: 25, widthPct: 30, heightPct: 50 },
  );

  assert.deepEqual(
    computeHighlightPercentBox(
      { x: -50, y: 700, width: 1200, height: 300 },
      { width: 1000, height: 800 },
    ),
    { leftPct: 0, topPct: 87.5, widthPct: 100, heightPct: 12.5 },
  );
});

test("ReviewFlags persists page-report screenshot to disk and strips base64 from SQLite bundle", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-report-test-"));
  try {
    const dbPath = path.join(tempDir, "diagnostics.sqlite");
    const log = await TraceStore.open(dbPath);
    const span = await log.start({ role: "coach", kind: "coach-reply", mode: "practice" });
    const traceId = span.id;
    await span.finish("succeeded");

    const flags = await ReviewFlags.open(log);
    const reportId = randomUUID();
    // Minimal 1x1 PNG encoded in base64
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const created = await flags.create({
      id: reportId,
      category: "UI / Layout",
      note: "Bottom button clips on narrow screens.",
      target: {
        kind: "page-report",
        url: "http://127.0.0.1:4318/",
        pageTitle: "Cue2Code",
        viewport: { width: 1280, height: 800 },
        capturedAt: Date.now(),
        selectedElement: {
          label: "Coach reply",
          selector: "article.coach-message",
          tagName: "article",
          rect: { x: 40, y: 120, width: 600, height: 200 },
          textSnippet: "Think about invariant maintenance.",
          semantic: {
            region: "coaching-message",
            traceId,
          },
        },
        codeSnapshot: {
          source: "class Solution { int[] twoSum() { return new int[0]; } }",
          language: "java",
          filePath: "Solution.java",
          cursorLine: 1,
          cursorColumn: 10,
        },
        pageContext: {
          view: "attempt",
          problemTitle: "Two Sum",
          traceId,
        },
        screenshotDataUrl: `data:image/png;base64,${tinyPngBase64}`,
      },
    });

    assert.equal(created.hasScreenshot, true);
    assert.equal(created.selectedLabel, "Coach reply");
    assert.equal(created.traceState, "captured");
    assert.equal((created.bundle.target as any).screenshotDataUrl, undefined);

    const img = await flags.getScreenshot(reportId);
    assert.ok(img);
    assert.equal(img.mime, "image/png");
    assert.equal(img.bytes.toString("base64"), tinyPngBase64);

    // Verify API round-trip when DB lives in default trace location too.
    const postRes = await POST(
      new Request("http://127.0.0.1:4318/api/review-flags", {
        method: "POST",
        headers: {
          host: "127.0.0.1:4318",
          "Content-Type": "application/json",
          origin: "http://127.0.0.1:4318",
        },
        body: JSON.stringify({
          action: "create",
          flag: {
            id: randomUUID(),
            category: "UI / Layout",
            note: "API roundtrip test",
            target: {
              kind: "page-report",
              url: "http://127.0.0.1:4318/",
              viewport: { width: 1280, height: 800 },
              capturedAt: Date.now(),
            },
          },
        }),
      }),
    );
    assert.equal(postRes.status, 200);
    const savedFlag = await postRes.json();
    const missingScreenshotRes = await GET(
      new Request(
        `http://127.0.0.1:4318/api/review-flags?screenshot=${savedFlag.id}`,
        { headers: { host: "127.0.0.1:4318" } },
      ),
    );
    assert.equal(missingScreenshotRes.status, 404);
    await log.close();
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("AiFeedbackPrompt, ReportProblemButton, and WorkbenchToolbar render expected prompts and controls", () => {
  const attemptId = randomUUID();
  const sessionHtml = render(
    createElement(AiFeedbackPrompt, {
      variant: "session",
      prompt: "How did the coach perform?",
      target: { kind: "coaching-session", attemptId },
    }),
  );
  assert.match(sessionHtml, /How did the coach perform\?/);
  assert.match(sessionHtml, /Very helpful/);
  assert.match(sessionHtml, /Mostly helpful/);
  assert.match(sessionHtml, /Needs work/);
  assert.match(sessionHtml, /Not helpful/);

  const inlineHtml = render(
    createElement(AiFeedbackPrompt, {
      variant: "inline",
      target: { kind: "coaching-message", attemptId, messageId: "m-1" },
    }),
  );
  assert.match(inlineHtml, /Was this helpful\?/);
  assert.match(inlineHtml, /Needs work/);

  const reportBtnHtml = render(createElement(ReportProblemButton, { compact: true }));
  assert.match(reportBtnHtml, /Feedback/);

  const toolbarHtml = render(
    createElement(WorkbenchToolbar, {
      title: "Two Sum",
    }),
  );
  assert.match(toolbarHtml, /Feedback/);
});

test("reviewFlagInputSchema accepts Feature suggestion reports without screenshots", () => {
  const parsed = reviewFlagInputSchema.parse({
    id: randomUUID(),
    category: "Feature suggestion",
    note: "Add keyboard shortcut to toggle Zen mode",
    target: {
      kind: "page-report",
      url: "https://cue2code.com/",
      viewport: { width: 1280, height: 800 },
      capturedAt: Date.now(),
    },
  });
  assert.equal(parsed.category, "Feature suggestion");
  assert.equal(parsed.target.kind, "page-report");
});

test("ReviewFlags persists page-report annotations with componentPath and sourceLocation", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-ann-test-"));
  try {
    const dbPath = path.join(tempDir, "diagnostics.sqlite");
    const log = await TraceStore.open(dbPath);
    const flags = await ReviewFlags.open(log);
    const reportId = randomUUID();
    const created = await flags.create({
      id: reportId,
      category: "Feature suggestion",
      note: "Two UI tweaks on Today page",
      target: {
        kind: "page-report",
        url: "http://127.0.0.1:4318/",
        pageTitle: "Cue2Code",
        viewport: { width: 1280, height: 800 },
        capturedAt: Date.now(),
        annotations: [
          {
            id: "pin-1",
            number: 1,
            comment: "Wrap notification copy",
            url: "http://127.0.0.1:4318/",
            point: { xPct: 72.5, yPct: 3.5, clientX: 928, clientY: 28 },
            element: {
              label: "<WhatsNewButton>",
              selector: "header > button.whats-new-btn",
              tagName: "button",
              rect: { x: 910, y: 14, width: 28, height: 28 },
              componentName: "WhatsNewButton",
              componentPath: ["Workspace", "WhatsNewButton"],
              sourceLocation: {
                filePath: "components/whats-new.tsx",
                line: 64,
                column: 9,
                componentName: "WhatsNewButton",
              },
            },
          },
          {
            id: "pin-2",
            number: 2,
            comment: "Soften composer border",
            url: "http://127.0.0.1:4318/",
            point: { xPct: 50, yPct: 86, clientX: 640, clientY: 688 },
            element: {
              label: "Today composer",
              selector: "div.today-chat-composer",
              tagName: "div",
              rect: { x: 300, y: 640, width: 680, height: 96 },
              componentPath: ["Workspace", "TodayChatView"],
              sourceLocation: {
                filePath: "components/today-chat-view.tsx",
                line: 540,
              },
            },
          },
        ],
      },
    });
    assert.equal(created.selectedLabel, "2 pinned comments");
    const target = created.bundle.target as {
      annotations?: Array<{ element?: { sourceLocation?: { filePath: string; line?: number } } }>;
    };
    assert.equal(target.annotations?.length, 2);
    assert.equal(
      target.annotations?.[0]?.element?.sourceLocation?.filePath,
      "components/whats-new.tsx",
    );
    assert.equal(target.annotations?.[0]?.element?.sourceLocation?.line, 64);
    await log.close();
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("AiFeedbackPrompt inline collapses to saved summary on hydration and supports Edit mode", () => {
  const rxId = randomUUID();
  const subjectKey = `prescription:${rxId}`;
  const savedItem: AiFeedbackSummary = {
    id: randomUUID(),
    subjectKey,
    createdAt: 1796880000000,
    updatedAt: 1796880001000,
    kind: "prescription",
    sentiment: "mixed",
    score: 2,
    polarity: "negative",
    note: "This doesn't have to do with the problem itself",
    title: "Arithmetic Subarrays",
    mode: "practice",
    traceState: "captured",
    traceCount: 1,
  };

  // Before feedback is recorded: inline shows 4-button rating bar.
  const unsavedHtml = render(
    createElement(
      AiFeedbackProvider,
      null,
      createElement(AiFeedbackPrompt, {
        variant: "inline",
        prompt: "How is this recommendation?",
        target: { kind: "prescription", prescriptionId: rxId },
      }),
    ),
  );
  assert.match(unsavedHtml, /How is this recommendation\?/);
  assert.match(unsavedHtml, /role="radiogroup"/);
  assert.doesNotMatch(unsavedHtml, /ai-feedback-inline-row is-saved/);

  // Once feedback is hydrated in context (e.g., on initial load or page refresh):
  // inline immediately renders the compact saved summary row with Edit toggle.
  const hydratedHtml = render(
    createElement(
      AiFeedbackProvider,
      { initialItems: { [subjectKey]: savedItem } },
      createElement(AiFeedbackPrompt, {
        variant: "inline",
        prompt: "How is this recommendation?",
        target: { kind: "prescription", prescriptionId: rxId },
      }),
    ),
  );
  assert.match(hydratedHtml, /class="ai-feedback-inline-row is-saved"/);
  assert.match(hydratedHtml, /Needs work/);
  assert.match(hydratedHtml, /This doesn(?:&#x27;|&#39;|')t have to do with the problem/);
  assert.match(hydratedHtml, />Edit<\/button>/);
  assert.doesNotMatch(hydratedHtml, /role="radiogroup"/);

  // Mode transitions: async hydration collapses when not editing/annotating,
  // while active draft note editing keeps the composer open.
  assert.equal(
    resolveInlineFeedbackMode({ hasSaved: false, editing: false, noteOpen: false }),
    "rating-bar",
  );
  assert.equal(
    resolveInlineFeedbackMode({ hasSaved: true, editing: false, noteOpen: false }),
    "saved-summary",
  );
  assert.equal(
    resolveInlineFeedbackMode({ hasSaved: true, editing: false, noteOpen: true }),
    "rating-bar",
  );
  assert.equal(
    resolveInlineFeedbackMode({ hasSaved: true, editing: true, noteOpen: false }),
    "rating-bar",
  );
});

test("attempt report overlays work with projected and legacy records", async () => {
  const log = await TraceStore.open(":memory:");
  try {
    const flags = await ReviewFlags.open(log);
    const attemptId = randomUUID();
    const trace = await log.start({ role: "coach", kind: "workflow", mode: "practice" });
    await trace.finish("succeeded");
    const id = randomUUID();
    const input = {
      id, category: "UI / Layout", note: "Projected report",
      target: {
        kind: "page-report", url: "http://localhost/attempt", capturedAt: Date.now(),
        viewport: { width: 1000, height: 800 },
        pageContext: { attemptId, traceId: trace.id },
      },
    };
    const deps = {
      attempt: () => { throw new Error("Stale attempt"); },
      mode: () => "practice" as const,
      settings: () => ({}),
    };
    await Promise.all([flags.create(input, deps), flags.create(input, deps)]);
    const detail = await flags.setStatus(id, "resolved");
    const [projected] = await flags.forAttempt(attemptId);
    assert.equal(projected.status, "resolved");
    assert.equal(projected.traceId, trace.id);
    assert.equal(projected.focus, null);
    assert.equal((await flags.list()).total, 1);
    assert.equal((await flags.list()).flags[0].traceId, trace.id);

    const legacyId = randomUUID();
    const legacy = {
      ...detail.bundle,
      target: { messageId: "legacy-reply", createdAt: 100 },
      context: {
        selectedItem: { research: { traceId: trace.id } },
        focus: { startSeq: 1, endSeq: 2, mode: "range", label: "Replay" },
        editor: { file: "Solution.java", source: "recording" },
      },
    };
    const { bundle: _bundle, traceId: _traceId, ...summary } = detail;
    // Positional INSERT is how an older checkout writes to this database.
    await log.db.run("INSERT INTO review_flags VALUES(?,?,'open',?,?,?)", [
      legacyId, detail.createdAt + 1, "legacy-hash",
      JSON.stringify({ ...summary, id: legacyId }), JSON.stringify(legacy),
    ]);
    // Projected readers do not look at a report's bundle.
    await log.db.run("UPDATE review_flags SET bundle=? WHERE id=?", ["null", id]);
    const overlays = await flags.forAttempt(attemptId);
    assert.deepEqual(overlays[0], projected);
    assert.equal(overlays[1].id, legacyId);
    assert.equal(overlays[1].messageId, "legacy-reply");
    assert.equal(overlays[1].evaluationCreatedAt, 100);
    assert.equal(overlays[1].traceId, trace.id);
    assert.deepEqual(overlays[1].focus, legacy.context.focus);
    assert.deepEqual(overlays[1].editor, legacy.context.editor);
  } finally {
    await log.close();
  }
});
