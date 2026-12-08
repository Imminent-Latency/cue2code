import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MantineProvider } from "@mantine/core";
import { TraceStore } from "../lib/agent-traces";
import { ReviewFlags } from "../lib/review-flags";
import { computeHighlightPercentBox } from "../lib/page-inspector";
import { GET, POST } from "../app/api/review-flags/route";
import { AiFeedbackPrompt } from "../components/feedback";
import { ReportProblemButton } from "../components/report-problem";
import { WorkbenchToolbar } from "../components/workbench";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(MantineProvider, null, node));
}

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

    const img = flags.getScreenshot(reportId);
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
  assert.match(reportBtnHtml, /Report a problem/);

  const toolbarHtml = render(
    createElement(WorkbenchToolbar, {
      title: "Two Sum",
    }),
  );
  assert.match(toolbarHtml, /Report a problem/);
});

test("legacy flag issue buttons are completely removed across components and app", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const scanFiles = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...scanFiles(full));
      else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
    }
    return out;
  };

  for (const file of [
    ...scanFiles(path.join(root, "components")),
    ...scanFiles(path.join(root, "app")),
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(
      src,
      /ReviewFlagButton|useReviewFlag|ReviewFlagProvider|editor-flag-button|duo\.flag-review/,
      `Unexpected legacy flag reference in ${path.relative(root, file)}`,
    );
  }

  for (const rel of [
    "components/focused-learning.tsx",
    "components/reflection-workspace.tsx",
  ]) {
    const src = readFileSync(path.join(root, rel), "utf8");
    assert.match(src, /<SessionFeedbackModal/);
    assert.match(src, /How did the coach perform\?/);
  }
});
