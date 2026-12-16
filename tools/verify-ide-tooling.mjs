#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import {
  CONFIG_SYNTAX_FIXTURES,
  LANGUAGE_TOOLING_FIXTURES,
  renderIdeToolingReportHtml,
} from "./ide-tooling-fixtures.mjs";

const LANGUAGE_ALIASES = {
  py: "python",
  python: "python",
  js: "javascript",
  javascript: "javascript",
  ts: "typescript",
  typescript: "typescript",
  java: "java",
  cpp: "cpp",
  "c++": "cpp",
  rs: "rust",
  rust: "rust",
  cs: "csharp",
  csharp: "csharp",
  "c#": "csharp",
};

function parseArgs(argv) {
  const opts = {
    languages: Object.keys(LANGUAGE_TOOLING_FIXTURES),
    configFiles: true,
    skipRun: false,
    skipHover: false,
    outDir: path.join(process.cwd(), ".local", "ide-qa", "latest"),
    baseUrl: "",
    port: 4391,
    width: 1440,
    height: 900,
    timeoutMs: 90_000,
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--languages" && argv[i + 1]) {
      const list = argv[++i]
        .split(",")
        .map((s) => LANGUAGE_ALIASES[s.trim().toLowerCase()])
        .filter(Boolean);
      if (list.length === 0) {
        throw new Error("No valid language IDs supplied to --languages");
      }
      opts.languages = [...new Set(list)];
    } else if (arg === "--no-config-files") {
      opts.configFiles = false;
    } else if (arg === "--config-files") {
      opts.configFiles = true;
    } else if (arg === "--skip-run") {
      opts.skipRun = true;
    } else if (arg === "--skip-hover") {
      opts.skipHover = true;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (arg === "--base-url" && argv[i + 1]) {
      opts.baseUrl = argv[++i].replace(/\/+$/, "");
    } else if (arg === "--port" && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg === "--viewport" && argv[i + 1]) {
      const [w, h] = argv[++i].split("x").map(Number);
      if (!Number.isFinite(w) || !Number.isFinite(h) || w < 320 || h < 320) {
        throw new Error("Invalid --viewport (expected WxH, e.g. 1440x900)");
      }
      opts.width = w;
      opts.height = h;
    } else if (arg === "--timeout-ms" && argv[i + 1]) {
      opts.timeoutMs = Math.max(10_000, Number(argv[++i]));
    } else if (arg === "--json") {
      opts.json = true;
    }
  }

  if (opts.port === 4318) {
    throw new Error("Refusing to bind port 4318 (reserved for live practice session).");
  }
  if (opts.baseUrl) {
    const u = new URL(opts.baseUrl);
    if (Number(u.port) === 4318) {
      throw new Error("Refusing to run against port 4318 (reserved for live practice session).");
    }
  }
  return opts;
}

async function waitForServer(baseUrl, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/state`);
      if (res.ok) return;
    } catch {
      /* Retry until server comes up. */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/state`);
}

async function setActiveEditorContent(page, text, cursor = { lineNumber: 1, column: 1 }) {
  const result = await page.evaluate(
    ({ nextText, pos }) => {
      const m = window.monaco;
      if (!m?.editor) throw new Error("window.monaco is not initialized");
      const editors = m.editor.getEditors();
      const ed =
        editors.find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
        editors[0];
      if (!ed) throw new Error("No active Monaco editor instance found");
      const model = ed.getModel();
      if (!model) throw new Error("Monaco editor has no active model");
      ed.pushUndoStop();
      ed.executeEdits("ide-qa", [
        { range: model.getFullModelRange(), text: nextText, forceMoveMarkers: true },
      ]);
      ed.pushUndoStop();
      ed.setPosition(pos);
      ed.revealPositionInCenter(pos);
      return {
        uri: model.uri.toString(),
        languageId: model.getLanguageId(),
      };
    },
    { nextText: text, pos: cursor },
  );
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.waitForTimeout(250);
  return result;
}

async function collectSyntaxTokens(page) {
  return page.evaluate(() => {
    const spans = [...document.querySelectorAll('.monaco-editor .view-line span[class*="mtk"]')];
    const colors = new Set();
    const tokenClasses = new Set();
    for (const span of spans) {
      if (!span.textContent || !span.textContent.trim()) continue;
      for (const cls of span.classList) {
        if (cls.startsWith("mtk")) tokenClasses.add(cls);
      }
      const color = getComputedStyle(span).color;
      if (color && color !== "rgba(0, 0, 0, 0)") colors.add(color);
    }
    const bracketSpans = document.querySelectorAll(
      '.monaco-editor .view-line span[class*="bracket-highlighting-"]',
    ).length;
    return {
      tokenSpanCount: spans.length,
      tokenClasses: [...tokenClasses],
      colors: [...colors],
      colorCount: colors.size,
      bracketSpans,
    };
  });
}

async function readMarkersAndStatus(page) {
  return page.evaluate(() => {
    const m = window.monaco;
    const editors = m?.editor?.getEditors?.() ?? [];
    const ed =
      editors.find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
      editors[0];
    const model = ed?.getModel();
    const allMarkers = model
      ? m.editor.getModelMarkers({ resource: model.uri })
      : [];
    const errorMarkers = allMarkers
      .filter((mk) => mk.severity === m.MarkerSeverity.Error)
      .map((mk) => ({
        startLineNumber: mk.startLineNumber,
        startColumn: mk.startColumn,
        message: mk.message,
        source: mk.source ?? "",
        code: typeof mk.code === "object" ? mk.code?.value : mk.code,
      }));
    const squigglyCount = document.querySelectorAll(".monaco-editor .squiggly-error").length;
    const statusText =
      document.querySelector('footer[aria-label="IDE status bar"]')?.textContent ?? "";
    return {
      languageId: model?.getLanguageId() ?? "",
      errorMarkers,
      totalMarkers: allMarkers.length,
      squigglyCount,
      statusText: statusText.replace(/\s+/g, " ").trim(),
    };
  });
}

async function waitForCleanSettled(page, timeoutMs) {
  // Let diagnostic debounce (~250ms) fire before polling.
  await page.waitForTimeout(550);
  const deadline = Date.now() + timeoutMs;
  let lastSnapshot = null;
  while (Date.now() < deadline) {
    lastSnapshot = await readMarkersAndStatus(page);
    const pending = /\b(Warming|Loading|Checking|Initializing)\b/i.test(
      lastSnapshot.statusText,
    );
    if (!pending && lastSnapshot.errorMarkers.length === 0) {
      await page.waitForTimeout(350);
      const confirm = await readMarkersAndStatus(page);
      if (
        confirm.errorMarkers.length === 0 &&
        !/\b(Warming|Loading|Checking|Initializing)\b/i.test(confirm.statusText)
      ) {
        return { ok: true, ...confirm };
      }
    }
    await page.waitForTimeout(250);
  }
  return {
    ok: false,
    ...(lastSnapshot ?? {}),
    error: `Timed out waiting for clean LSP settle (status="${lastSnapshot?.statusText ?? ""}", errors=${JSON.stringify(lastSnapshot?.errorMarkers ?? [])})`,
  };
}

async function waitForErrorDiagnostics(page, expectedLine, expectedPattern, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const source = expectedPattern.source;
  const flags = expectedPattern.flags;
  let lastSnapshot = null;
  while (Date.now() < deadline) {
    lastSnapshot = await readMarkersAndStatus(page);
    const re = new RegExp(source, flags);
    const match = lastSnapshot.errorMarkers.find(
      (mk) =>
        Math.abs(mk.startLineNumber - expectedLine) <= 1 &&
        re.test(`${mk.message} ${mk.code ?? ""}`),
    );
    if (match && lastSnapshot.squigglyCount > 0) {
      await page.evaluate(
        (line) => {
          const m = window.monaco;
          const ed =
            m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
            m.editor.getEditors()[0];
          ed?.revealLineInCenter(line);
        },
        match.startLineNumber,
      );
      await page.waitForTimeout(150);
      return {
        ok: true,
        markerCount: lastSnapshot.errorMarkers.length,
        squigglyCount: lastSnapshot.squigglyCount,
        line: match.startLineNumber,
        message: match.message,
        statusText: lastSnapshot.statusText,
      };
    }
    await page.waitForTimeout(250);
  }
  return {
    ok: false,
    markerCount: lastSnapshot?.errorMarkers?.length ?? 0,
    squigglyCount: lastSnapshot?.squigglyCount ?? 0,
    message: lastSnapshot?.errorMarkers?.[0]?.message ?? "",
    statusText: lastSnapshot?.statusText ?? "",
    error: `Missing expected error near line ${expectedLine} matching /${source}/ (got ${JSON.stringify(lastSnapshot?.errorMarkers ?? [])}, squigglies=${lastSnapshot?.squigglyCount ?? 0})`,
  };
}

async function runHoverCheck(page, hoverCase) {
  try {
    await page.evaluate(({ line, column }) => {
      const m = window.monaco;
      const ed =
        m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
        m.editor.getEditors()[0];
      ed.focus();
      ed.setPosition({ lineNumber: line, column });
      ed.revealPositionInCenter({ lineNumber: line, column });
      ed.trigger("ide-qa", "editor.action.showHover", {});
    }, hoverCase);

    const deadline = Date.now() + 10_000;
    let lastText = "";
    while (Date.now() < deadline) {
      lastText = await page.evaluate(() => {
        const hover = document.querySelector(".monaco-editor .monaco-hover");
        if (!hover) return "";
        const style = getComputedStyle(hover);
        if (style.display === "none" || style.visibility === "hidden") return "";
        const rect = hover.getBoundingClientRect();
        if (rect.height < 4 || rect.width < 4) return "";
        return (
          hover.querySelector(".hover-contents")?.textContent ??
          hover.textContent ??
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
      });
      if (lastText && hoverCase.expectedPattern.test(lastText)) {
        await page.keyboard.press("Escape");
        return { ok: true, excerpt: lastText.slice(0, 140) };
      }
      await page.waitForTimeout(200);
    }
    await page.keyboard.press("Escape");
    return {
      ok: false,
      excerpt: lastText.slice(0, 140),
      error: `Hover at L${hoverCase.line}:${hoverCase.column} did not match ${hoverCase.expectedPattern} (got "${lastText.slice(0, 120)}")`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function ensureTerminalCollapsed(page) {
  const collapseBtn = page
    .locator('button[aria-label="Collapse bottom pane"]:visible')
    .first();
  if ((await collapseBtn.count()) > 0) {
    await collapseBtn.click();
    await page.waitForTimeout(150);
  }
}

function matchesExpectedCompletion(label, expected) {
  return (
    label === expected ||
    label.startsWith(`${expected}(`) ||
    label.startsWith(`${expected} `)
  );
}

async function runCompletionCheck(page, completionCase, timeoutMs) {
  try {
    await ensureTerminalCollapsed(page);
    await setActiveEditorContent(page, completionCase.snippet, {
      lineNumber: completionCase.line,
      column: completionCase.column,
    });
    await page.evaluate(({ line, column }) => {
      const m = window.monaco;
      const ed =
        m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
        m.editor.getEditors()[0];
      ed.focus();
      ed.setPosition({ lineNumber: line, column });
    }, completionCase);

    if (completionCase.typeText) {
      const triggerChar = completionCase.typeText[0];
      const filterText = completionCase.typeText.slice(1);
      await page.keyboard.type(triggerChar, { delay: 35 });
      await page.waitForTimeout(700);
      const visibleNow = await page
        .locator(".monaco-editor .suggest-widget.visible")
        .count();
      if (visibleNow === 0) {
        await page.evaluate(() => {
          const m = window.monaco;
          const ed =
            m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
            m.editor.getEditors()[0];
          ed.focus();
          ed.trigger("ide-qa", "editor.action.triggerSuggest", {});
        });
        await page.waitForTimeout(500);
      }
      if (filterText) {
        await page.keyboard.type(filterText, { delay: 45 });
      }
    } else {
      await page.evaluate(() => {
        const m = window.monaco;
        const ed =
          m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
          m.editor.getEditors()[0];
        ed.focus();
        ed.trigger("ide-qa", "editor.action.triggerSuggest", {});
      });
    }

    const deadline = Date.now() + Math.min(timeoutMs, 25_000);
    let items = [];
    while (Date.now() < deadline) {
      items = await page.evaluate(() => {
        const widget = document.querySelector(".monaco-editor .suggest-widget.visible");
        if (!widget) return [];
        const rows = [...widget.querySelectorAll(".monaco-list-row .label-name")];
        return rows
          .map((el) => (el.textContent ?? "").trim())
          .filter((txt) => txt && txt !== "Loading..." && txt !== "No suggestions.");
      });
      if (
        items.length > 0 &&
        completionCase.expectedItems.some((exp) =>
          items.some((label) => matchesExpectedCompletion(label, exp)),
        )
      ) {
        break;
      }
      await page.waitForTimeout(250);
    }

    let matchedExpected = "";
    let matchedLabel = "";
    for (const exp of completionCase.expectedItems) {
      const hit = items.find((label) => matchesExpectedCompletion(label, exp));
      if (hit) {
        matchedExpected = exp;
        matchedLabel = hit;
        break;
      }
    }
    if (!matchedLabel) {
      return {
        ok: false,
        items: items.slice(0, 12),
        error: `Expected completion item from [${completionCase.expectedItems.join(", ")}], got [${items.slice(0, 10).join(", ")}]`,
      };
    }

    if (
      completionCase.forbidFirstPrefix &&
      items[0]?.startsWith(completionCase.forbidFirstPrefix)
    ) {
      return {
        ok: false,
        items: items.slice(0, 12),
        error: `Expected top completion item not to start with "${completionCase.forbidFirstPrefix}", got "${items[0]}"`,
      };
    }

    return {
      ok: true,
      items: items.slice(0, 12),
      matchedLabel,
      matchedExpected,
    };
  } catch (err) {
    return {
      ok: false,
      items: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function acceptMatchedCompletion(page, matchedLabel, matchedExpected) {
  const before = await page.evaluate(() => {
    const m = window.monaco;
    const ed =
      m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
      m.editor.getEditors()[0];
    return ed?.getModel()?.getValue() ?? "";
  });
  await page.evaluate((target) => {
    const widget = document.querySelector(".monaco-editor .suggest-widget.visible");
    if (!widget) return;
    const rows = [...widget.querySelectorAll(".monaco-list-row")];
    const targetRow = rows.find(
      (r) => (r.querySelector(".label-name")?.textContent ?? "").trim() === target,
    );
    if (targetRow) targetRow.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }, matchedLabel);
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => {
    const m = window.monaco;
    const ed =
      m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
      m.editor.getEditors()[0];
    return ed?.getModel()?.getValue() ?? "";
  });
  await page.keyboard.press("Escape");
  const expectedToken = matchedExpected || matchedLabel;
  if (!after.includes(expectedToken) || after === before) {
    throw new Error(`Accepting completion "${matchedLabel}" did not update document text`);
  }
}

async function runRankingChecks(page, rankingChecks, timeoutMs) {
  if (!Array.isArray(rankingChecks) || rankingChecks.length === 0) {
    return null;
  }
  const results = [];
  for (const rc of rankingChecks) {
    await page.keyboard.press("Escape");
    await ensureTerminalCollapsed(page);
    await setActiveEditorContent(page, rc.snippet, {
      lineNumber: rc.line,
      column: rc.column,
    });
    await page.evaluate(({ line, column }) => {
      const m = window.monaco;
      const ed =
        m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
        m.editor.getEditors()[0];
      ed.focus();
      ed.setPosition({ lineNumber: line, column });
    }, rc);
    await page.waitForTimeout(150);

    if (rc.typeText) {
      const triggerChar = rc.typeText[0];
      const filterText = rc.typeText.slice(1);
      await page.keyboard.type(triggerChar, { delay: 30 });
      await page.waitForTimeout(600);
      if ((await page.locator(".monaco-editor .suggest-widget.visible").count()) === 0) {
        await page.evaluate(() => {
          const m = window.monaco;
          const ed =
            m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
            m.editor.getEditors()[0];
          ed.focus();
          ed.trigger("ide-qa", "editor.action.triggerSuggest", {});
        });
        await page.waitForTimeout(400);
      }
      if (filterText) {
        await page.keyboard.type(filterText, { delay: 35 });
      }
    } else {
      await page.evaluate(() => {
        const m = window.monaco;
        const ed =
          m.editor.getEditors().find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
          m.editor.getEditors()[0];
        ed.focus();
        ed.trigger("ide-qa", "editor.action.triggerSuggest", {});
      });
    }

    const readSuggestItems = () =>
      page.evaluate(() => {
        const widget = document.querySelector(".monaco-editor .suggest-widget.visible");
        if (!widget) return [];
        return [...widget.querySelectorAll(".monaco-list-row .label-name")]
          .map((el) => (el.textContent ?? "").trim())
          .filter((txt) => txt && txt !== "Loading..." && txt !== "No suggestions.");
      });

    let items = [];
    if (rc.expectNoSuggest) {
      await page.waitForTimeout(1400);
      items = await readSuggestItems();
    } else {
      const deadline = Date.now() + Math.min(timeoutMs, 10_000);
      while (Date.now() < deadline) {
        items = await readSuggestItems();
        if (items.length > 0) {
          await page.waitForTimeout(300);
          items = await readSuggestItems();
          break;
        }
        await page.waitForTimeout(200);
      }
    }

    let err = "";
    if (rc.expectNoSuggest) {
      if (items.length > 0) {
        err = `Expected no completions, got [${items.slice(0, 6).join(", ")}]`;
      }
    } else if (items.length === 0) {
      err = "Suggest widget did not open";
    } else if (
      rc.expectedTopItem &&
      !matchesExpectedCompletion(items[0] ?? "", rc.expectedTopItem)
    ) {
      err = `Expected #1 "${rc.expectedTopItem}", got #1 "${items[0]}" (top: ${items.slice(0, 5).join(", ")})`;
    } else if (rc.expectedTopPattern && !rc.expectedTopPattern.test(items[0] ?? "")) {
      err = `Expected #1 matching ${rc.expectedTopPattern}, got #1 "${items[0]}"`;
    } else if (
      rc.expectedAnyItems &&
      !rc.expectedAnyItems.some((exp) =>
        items.some((label) => matchesExpectedCompletion(label, exp)),
      )
    ) {
      err = `Missing any of [${rc.expectedAnyItems.join(", ")}] in [${items.slice(0, 10).join(", ")}]`;
    } else if (
      Array.isArray(rc.forbiddenTopPrefixes) &&
      rc.forbiddenTopPrefixes.some((p) => (items[0] ?? "").startsWith(p))
    ) {
      err = `Forbidden #1 prefix hit: "${items[0]}"`;
    } else if (Array.isArray(rc.forbiddenItems)) {
      const bad = rc.forbiddenItems.find((f) =>
        items.some((label) => matchesExpectedCompletion(label, f)),
      );
      if (bad) {
        err = `Forbidden completion "${bad}" surfaced in [${items.slice(0, 10).join(", ")}]`;
      }
    }

    await page.keyboard.press("Escape");
    results.push({
      name: rc.name,
      ok: !err,
      items: items.slice(0, 10),
      ...(err ? { error: err } : {}),
    });
  }

  const failed = results.filter((r) => !r.ok);
  return {
    ok: failed.length === 0,
    passed: results.length - failed.length,
    total: results.length,
    checks: results,
    ...(failed.length > 0
      ? { error: failed.map((f) => `${f.name}: ${f.error}`).join("; ") }
      : {}),
  };
}

async function runExecutionCheck(page, fixture, timeoutMs, screenshotPath) {
  try {
    await page.click("button.wb-run-main-btn:has-text('Run')");
    await page.waitForFunction(
      (expected) => document.body.innerText.includes(expected),
      fixture.expectedOutput,
      { timeout: timeoutMs },
    );
    await page.waitForTimeout(200);
    await page.screenshot({ path: screenshotPath });
    return { ok: true, outputExcerpt: fixture.expectedOutput };
  } catch (err) {
    await page.screenshot({ path: screenshotPath }).catch(() => {});
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function switchIdeLanguage(page, fixture) {
  await page.keyboard.press("Escape");
  await page.click("button[aria-label='Select language']");
  await page.waitForSelector('div[aria-label="Select language mode"]');
  await page.click(`.wb-lang-picker-item:has-text('${fixture.starterPath}')`);
  await page.waitForFunction(
    (expectedLang) => {
      const m = window.monaco;
      const editors = m?.editor?.getEditors?.() ?? [];
      const ed =
        editors.find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
        editors[0];
      return ed?.getModel()?.getLanguageId() === expectedLang;
    },
    fixture.monacoLanguage,
    { timeout: 15_000 },
  );
  await page.waitForTimeout(200);
}

async function verifyConfigFiles(page, screenshotsDir) {
  const results = [];
  const expandFilesBtn = page
    .locator('button[aria-label="Files"][aria-pressed="false"]:visible')
    .first();
  if ((await expandFilesBtn.count()) > 0) {
    await expandFilesBtn.click();
    await page.waitForTimeout(150);
  }

  for (const cfg of CONFIG_SYNTAX_FIXTURES) {
    let entry = {
      filePath: cfg.filePath,
      expectedLanguage: cfg.expectedLanguage,
      actualLanguage: "",
      colorCount: 0,
      colors: [],
      ok: false,
      screenshot: undefined,
      error: undefined,
    };
    try {
      await page.click('button[aria-label="New file"]');
      await page.waitForSelector('input[aria-label="New file name"]');
      await page.fill('input[aria-label="New file name"]', cfg.filePath);
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        (expectedLang) => {
          const m = window.monaco;
          const editors = m?.editor?.getEditors?.() ?? [];
          const ed =
            editors.find((e) => !e.getOption(m.editor.EditorOption.readOnly)) ??
            editors[0];
          return ed?.getModel()?.getLanguageId() === expectedLang;
        },
        cfg.expectedLanguage,
        { timeout: 10_000 },
      );

      const edInfo = await setActiveEditorContent(page, cfg.content);
      entry.actualLanguage = edInfo.languageId;
      const tokens = await collectSyntaxTokens(page);
      entry.colorCount = tokens.colorCount;
      entry.colors = tokens.colors;
      if (tokens.colorCount < cfg.minTokenColors) {
        throw new Error(
          `Expected >= ${cfg.minTokenColors} syntax colors for ${cfg.filePath}, got ${tokens.colorCount}`,
        );
      }

      const safeName = cfg.filePath.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
      const relShot = path.join("screenshots", `config-${safeName}.png`);
      await page.screenshot({ path: path.join(path.dirname(screenshotsDir), relShot) });
      entry.screenshot = relShot;
      entry.ok = true;
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err);
    }
    results.push(entry);
  }
  return results;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const screenshotsDir = path.join(opts.outDir, "screenshots");
  mkdirSync(screenshotsDir, { recursive: true });

  const startedAt = Date.now();
  let server;
  let tempDataDir;
  let baseUrl = opts.baseUrl;

  if (!baseUrl) {
    baseUrl = `http://127.0.0.1:${opts.port}`;
    tempDataDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-ide-tooling-"));
    server = spawn(
      path.join(process.cwd(), "node_modules", ".bin", "next"),
      ["start", "-H", "127.0.0.1", "-p", String(opts.port)],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          C2C_PORT: String(opts.port),
          C2C_SANDBOX: "1",
          C2C_DATA_DIR: tempDataDir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  }

  let browser;
  const consoleErrors = [];
  const languageReports = [];
  let configReports = [];

  try {
    await waitForServer(baseUrl);
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: opts.width, height: opts.height },
    });
    const page = await context.newPage();
    page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(`console.error: ${msg.text()}`);
      }
    });

    await page.goto(`${baseUrl}/ide`, { waitUntil: "networkidle" });
    await page.waitForSelector(".wb-workbench");
    await page.waitForFunction(
      () => (window.monaco?.editor?.getEditors?.().length ?? 0) > 0,
      null,
      { timeout: 20_000 },
    );

    for (const langId of opts.languages) {
      const fixture = LANGUAGE_TOOLING_FIXTURES[langId];
      if (!opts.json) {
        console.log(`[ide-qa] Checking ${fixture.label} (${fixture.starterPath})...`);
      }
      const langStart = Date.now();
      const checks = {};
      const screenshots = {};
      let langError = undefined;

      try {
        await switchIdeLanguage(page, fixture);
        await ensureTerminalCollapsed(page);

        // 1. Clean snippet: syntax highlighting + clean LSP warmup + optional hover + execution.
        await setActiveEditorContent(page, fixture.cleanSnippet);
        const tokens = await collectSyntaxTokens(page);
        checks.syntax = {
          ok: tokens.colorCount >= fixture.minTokenColors,
          colorCount: tokens.colorCount,
          colors: tokens.colors,
          tokenSpanCount: tokens.tokenSpanCount,
          bracketSpans: tokens.bracketSpans,
          ...(tokens.colorCount < fixture.minTokenColors
            ? {
                error: `Expected >= ${fixture.minTokenColors} distinct syntax colors, found ${tokens.colorCount}`,
              }
            : {}),
        };

        checks.clean = await waitForCleanSettled(page, opts.timeoutMs);

        if (!opts.skipHover && fixture.hoverCase) {
          checks.hover = await runHoverCheck(page, fixture.hoverCase);
        }

        if (!opts.skipRun) {
          const relRun = path.join("screenshots", `${langId}-run.png`);
          checks.run = await runExecutionCheck(
            page,
            fixture,
            opts.timeoutMs,
            path.join(opts.outDir, relRun),
          );
          screenshots.run = relRun;
          await ensureTerminalCollapsed(page);
        }

        // 2. Error diagnostics check + screenshot.
        await setActiveEditorContent(page, fixture.errorSnippet, {
          lineNumber: fixture.expectedErrorLine,
          column: 1,
        });
        checks.diagnostics = await waitForErrorDiagnostics(
          page,
          fixture.expectedErrorLine,
          fixture.expectedErrorPattern,
          opts.timeoutMs,
        );
        const relDiag = path.join("screenshots", `${langId}-diagnostics.png`);
        await page.screenshot({ path: path.join(opts.outDir, relDiag) });
        screenshots.diagnostics = relDiag;

        // 3. Code completion popup + screenshot + accept check.
        const comp = await runCompletionCheck(
          page,
          fixture.completionCase,
          opts.timeoutMs,
        );
        const relComp = path.join("screenshots", `${langId}-completion.png`);
        await page.screenshot({ path: path.join(opts.outDir, relComp) });
        screenshots.completion = relComp;
        if (comp.ok && fixture.completionCase.acceptCheck && comp.matchedLabel) {
          try {
            await acceptMatchedCompletion(page, comp.matchedLabel, comp.matchedExpected);
            comp.accepted = comp.matchedLabel;
          } catch (err) {
            comp.ok = false;
            comp.error = err instanceof Error ? err.message : String(err);
          }
        }
        await page.keyboard.press("Escape");
        checks.completion = comp;

        // 4. Autocomplete ranking & relevance checks.
        if (Array.isArray(fixture.rankingChecks) && fixture.rankingChecks.length > 0) {
          checks.ranking = await runRankingChecks(page, fixture.rankingChecks, opts.timeoutMs);
        }
      } catch (err) {
        langError = err instanceof Error ? err.message : String(err);
      }

      const ok =
        !langError &&
        Boolean(checks.syntax?.ok) &&
        Boolean(checks.clean?.ok) &&
        Boolean(checks.diagnostics?.ok) &&
        Boolean(checks.completion?.ok) &&
        (!checks.ranking || checks.ranking.ok) &&
        (!checks.hover || checks.hover.ok) &&
        (!checks.run || checks.run.ok);

      const durationMs = Date.now() - langStart;
      if (!opts.json) {
        console.log(
          `  [${ok ? "PASS" : "FAIL"}] ${fixture.label}: syntax=${checks.syntax?.colorCount ?? 0} clean=${Boolean(checks.clean?.ok)} err=${Boolean(checks.diagnostics?.ok)} comp=${Boolean(checks.completion?.ok)} rank=${checks.ranking ? `${checks.ranking.passed}/${checks.ranking.total}` : "skip"} hover=${checks.hover ? checks.hover.ok : "skip"} run=${checks.run ? checks.run.ok : "skip"} (${durationMs}ms)`,
        );
      }

      languageReports.push({
        id: fixture.id,
        label: fixture.label,
        starterPath: fixture.starterPath,
        monacoLanguage: fixture.monacoLanguage,
        durationMs,
        ok,
        checks,
        screenshots,
        error: langError,
      });
    }

    if (opts.configFiles) {
      await ensureTerminalCollapsed(page);
      configReports = await verifyConfigFiles(page, screenshotsDir);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      baseUrl,
      viewport: `${opts.width}x${opts.height}`,
      totalDurationMs: Date.now() - startedAt,
      languages: languageReports,
      configFiles: configReports,
      consoleErrors,
    };

    const reportJsonPath = path.join(opts.outDir, "report.json");
    const reportHtmlPath = path.join(opts.outDir, "index.html");
    writeFileSync(reportJsonPath, JSON.stringify(report, null, 2));
    writeFileSync(reportHtmlPath, renderIdeToolingReportHtml(report));

    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log("\nIDE Tooling Verification Summary:");
      for (const l of languageReports) {
        const c = l.checks;
        const status = l.ok ? "PASS" : "FAIL";
        console.log(
          `  [${status}] ${l.label.padEnd(13)} syntax=${c.syntax?.colorCount ?? 0} clean=${Boolean(c.clean?.ok)} err=${Boolean(c.diagnostics?.ok)} comp=${Boolean(c.completion?.ok)} rank=${c.ranking ? `${c.ranking.passed}/${c.ranking.total}` : "skip"} hover=${c.hover ? c.hover.ok : "skip"} run=${c.run ? c.run.ok : "skip"} (${l.durationMs}ms)`,
        );
        if (!l.ok) {
          for (const [k, v] of Object.entries(c)) {
            if (v && v.ok === false && v.error) {
              console.log(`         ${k}: ${v.error}`);
            }
          }
          if (l.error) console.log(`         fatal: ${l.error}`);
        }
      }
      for (const cfg of configReports) {
        console.log(
          `  [${cfg.ok ? "PASS" : "FAIL"}] ${cfg.filePath.padEnd(13)} lang=${cfg.actualLanguage || "?"} colors=${cfg.colorCount}`,
        );
        if (!cfg.ok && cfg.error) console.log(`         ${cfg.error}`);
      }
      if (consoleErrors.length > 0) {
        console.log(`  Console/page errors (${consoleErrors.length}):`);
        for (const e of consoleErrors) console.log(`    - ${e}`);
      }
      console.log(`\nReport HTML: ${reportHtmlPath}`);
      console.log(`Report JSON: ${reportJsonPath}`);
    }

    const allOk =
      languageReports.every((l) => l.ok) &&
      configReports.every((c) => c.ok) &&
      consoleErrors.length === 0;
    if (!allOk) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    if (server) server.kill("SIGTERM");
    if (tempDataDir) rmSync(tempDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
