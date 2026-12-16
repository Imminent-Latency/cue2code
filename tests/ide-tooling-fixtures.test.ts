import { test } from "node:test";
import assert from "node:assert/strict";
import { ALL_LANGUAGE_IDS } from "../lib/languages";
import { normalizeTsrsDiagnostics } from "../lib/browser-runtimes/workers/ts-check-worker";
import {
  CONFIG_SYNTAX_FIXTURES,
  LANGUAGE_TOOLING_FIXTURES,
  escapeHtml,
  renderIdeToolingReportHtml,
} from "../tools/ide-tooling-fixtures.mjs";

test("LANGUAGE_TOOLING_FIXTURES covers every language in ALL_LANGUAGE_IDS with valid cursors and assertions", () => {
  const fixtureIds = Object.keys(LANGUAGE_TOOLING_FIXTURES).sort();
  const expectedIds = [...ALL_LANGUAGE_IDS].sort();
  assert.deepEqual(fixtureIds, expectedIds);

  for (const id of ALL_LANGUAGE_IDS) {
    const f = LANGUAGE_TOOLING_FIXTURES[id];
    assert.equal(f.id, id);
    assert.ok(f.starterPath.length > 0, `${id} starterPath`);
    assert.ok(f.monacoLanguage.length > 0, `${id} monacoLanguage`);
    assert.ok(f.cleanSnippet.trim().length > 0, `${id} cleanSnippet`);
    assert.ok(f.expectedOutput.length > 0, `${id} expectedOutput`);
    assert.ok(f.errorSnippet.trim().length > 0, `${id} errorSnippet`);
    assert.ok(f.expectedErrorPattern instanceof RegExp, `${id} expectedErrorPattern`);

    const errLines = f.errorSnippet.split("\n");
    assert.ok(
      f.expectedErrorLine >= 1 && f.expectedErrorLine <= errLines.length,
      `${id} expectedErrorLine out of bounds`,
    );

    const compLines = f.completionCase.snippet.split("\n");
    assert.ok(
      f.completionCase.line >= 1 && f.completionCase.line <= compLines.length,
      `${id} completion line out of bounds`,
    );
    const compLineText = compLines[f.completionCase.line - 1] ?? "";
    assert.ok(
      f.completionCase.column >= 1 &&
        f.completionCase.column <= compLineText.length + 1,
      `${id} completion column out of bounds`,
    );
    assert.ok(f.completionCase.expectedItems.length > 0, `${id} expectedItems`);

    const cleanLines = f.cleanSnippet.split("\n");
    assert.ok(
      f.hoverCase.line >= 1 && f.hoverCase.line <= cleanLines.length,
      `${id} hover line out of bounds`,
    );
    const hoverLineText = cleanLines[f.hoverCase.line - 1] ?? "";
    assert.ok(
      f.hoverCase.column >= 1 &&
        f.hoverCase.column <= hoverLineText.length + 1,
      `${id} hover column out of bounds`,
    );
    assert.ok(f.hoverCase.expectedPattern instanceof RegExp, `${id} hover expectedPattern`);

    assert.ok(Array.isArray(f.rankingChecks) && f.rankingChecks.length >= 1, `${id} rankingChecks`);
    for (const rc of f.rankingChecks) {
      assert.ok(rc.name.length > 0, `${id} rankingCheck name`);
      const rcLines = rc.snippet.split("\n");
      assert.ok(rc.line >= 1 && rc.line <= rcLines.length, `${id}/${rc.name} line out of bounds`);
      const rcLineText = rcLines[rc.line - 1] ?? "";
      assert.ok(
        rc.column >= 1 && rc.column <= rcLineText.length + 1,
        `${id}/${rc.name} column out of bounds`,
      );
    }
  }
});

test("CONFIG_SYNTAX_FIXTURES covers json, toml, yaml, dotenv, and markdown", () => {
  const langs = CONFIG_SYNTAX_FIXTURES.map((c) => c.expectedLanguage);
  assert.deepEqual(langs, ["json", "toml", "yaml", "dotenv", "markdown"]);
  for (const cfg of CONFIG_SYNTAX_FIXTURES) {
    assert.ok(cfg.filePath.length > 0);
    assert.ok(cfg.content.trim().length > 0);
    assert.ok(cfg.minTokenColors >= 2);
  }
});

test("renderIdeToolingReportHtml renders summary, screenshots, and escapes HTML payloads", () => {
  const html = renderIdeToolingReportHtml({
    generatedAt: "2026-12-16T12:00:00Z",
    baseUrl: "http://127.0.0.1:4391",
    viewport: "1440x900",
    totalDurationMs: 4200,
    consoleErrors: [],
    languages: [
      {
        id: "python",
        label: "Python 3.14",
        starterPath: "main.py",
        monacoLanguage: "python",
        durationMs: 1200,
        ok: true,
        checks: {
          syntax: { ok: true, colorCount: 5, colors: ["rgb(1, 2, 3)"] },
          clean: { ok: true },
          diagnostics: { ok: true, markerCount: 1, message: "Type mismatch <script>alert(1)</script>" },
          completion: { ok: true, items: ["append", "pop"] },
          hover: { ok: true, excerpt: "class SortedList" },
          run: { ok: true, outputExcerpt: "py314:[1, 2, 3]" },
        },
        screenshots: {
          diagnostics: "screenshots/python-diagnostics.png",
          completion: "screenshots/python-completion.png",
          run: "screenshots/python-run.png",
        },
      },
    ],
    configFiles: [
      {
        filePath: "config.json",
        expectedLanguage: "json",
        actualLanguage: "json",
        colorCount: 4,
        colors: ["rgb(10, 20, 30)"],
        ok: true,
        screenshot: "screenshots/config-config-json.png",
      },
    ],
  });

  assert.match(html, /Cue2Code IDE Tooling Verification/);
  assert.match(html, /Python 3\.14/);
  assert.match(html, /screenshots\/python-diagnostics\.png/);
  assert.match(html, /screenshots\/config-config-json\.png/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.ok(html.includes(escapeHtml("<script>alert(1)</script>")));
});

test("normalizeTsrsDiagnostics maps @tsrs/wasm schema, categories, file filter, and legacy fallback", () => {
  const normalized = normalizeTsrsDiagnostics(
    [
      {
        fileName: "/main.ts",
        pos: 6,
        end: 11,
        startPosition: { line: 0, character: 6 },
        endPosition: { line: 0, character: 11 },
        code: 2322,
        category: 1,
        text: "Type 'string' is not assignable to type 'number'.",
      },
      {
        fileName: "main.ts",
        startPosition: { line: 2, character: 4 },
        endPosition: { line: 2, character: 4 },
        code: 6133,
        category: 0,
        text: "'unused' is declared but its value is never read.",
      },
      {
        fileName: "/main.ts",
        startPosition: { line: 3, character: 0 },
        endPosition: { line: 3, character: 5 },
        code: 80001,
        category: 2,
        text: "Suggestion hint.",
      },
      {
        fileName: "/types/leetcode.d.ts",
        startPosition: { line: 0, character: 0 },
        endPosition: { line: 0, character: 5 },
        code: 9999,
        category: 1,
        text: "Ignored ambient file error.",
      },
      {
        file: "main.ts",
        line: 5,
        column: 2,
        endLine: 5,
        endColumn: 8,
        code: 1005,
        category: 3,
        message: "Legacy 1-indexed fallback.",
      },
    ],
    "/main.ts",
  );

  assert.equal(normalized.length, 4);
  assert.deepEqual(normalized[0], {
    code: 2322,
    severity: 1,
    message: "Type 'string' is not assignable to type 'number'.",
    range: { start: { line: 0, character: 6 }, end: { line: 0, character: 11 } },
  });
  assert.deepEqual(normalized[1], {
    code: 6133,
    severity: 2,
    message: "'unused' is declared but its value is never read.",
    range: { start: { line: 2, character: 4 }, end: { line: 2, character: 5 } },
  });
  assert.equal(normalized[2]?.severity, 3);
  assert.deepEqual(normalized[3], {
    code: 1005,
    severity: 3,
    message: "Legacy 1-indexed fallback.",
    range: { start: { line: 4, character: 1 }, end: { line: 4, character: 7 } },
  });
});
