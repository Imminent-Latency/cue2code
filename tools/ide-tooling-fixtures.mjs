/**
 * Shared language tooling fixtures and HTML report generator for the IDE QA harness.
 * Covers all 7 runnable browser WASM languages plus common config/markup languages.
 */

export const LANGUAGE_TOOLING_FIXTURES = {
  python: {
    id: "python",
    label: "Python 3.14",
    starterPath: "main.py",
    monacoLanguage: "python",
    minTokenColors: 4,
    cleanSnippet: [
      "# Typed Python 3.14 check",
      "from sortedcontainers import SortedList",
      "",
      "def solve(nums: list[int]) -> list[int]:",
      "    ordered = SortedList(nums)",
      "    return list(ordered)",
      "",
      'print(f"py314:{solve([3, 1, 2])}")',
      "",
    ].join("\n"),
    expectedOutput: "py314:[1, 2, 3]",
    errorSnippet: ['x: int = "wrong"', "print(x)", ""].join("\n"),
    expectedErrorLine: 1,
    expectedErrorPattern: /int|str|assignable|type/i,
    completionCase: {
      snippet: ["items: list[int] = [1, 2, 3]", "items", ""].join("\n"),
      line: 2,
      column: 6,
      typeText: ".",
      expectedItems: ["append", "pop"],
      forbidFirstPrefix: "__",
      acceptCheck: true,
    },
    rankingChecks: [
      {
        name: "local variable beats builtins",
        snippet: ["def solve(count: int) -> int:", "    co", "    return count", ""].join(
          "\n",
        ),
        line: 2,
        column: 7,
        expectedTopItem: "count",
        forbiddenTopPrefixes: ["__"],
      },
      {
        name: "no snippet after dot",
        snippet: ["items: list[int] = [1, 2, 3]", "items.pr", ""].join("\n"),
        line: 2,
        column: 9,
        expectNoSuggest: true,
      },
    ],
    hoverCase: {
      line: 5,
      column: 16,
      expectedPattern: /SortedList|class/i,
    },
  },
  javascript: {
    id: "javascript",
    label: "JavaScript",
    starterPath: "main.js",
    monacoLanguage: "javascript",
    minTokenColors: 4,
    cleanSnippet: [
      "// ES2024 syntax + runner check",
      "function main() {",
      "  const nums = [3, 1, 2].map((n) => n * 2);",
      "  console.log(`js:${nums.length}:${nums[0]}`);",
      "}",
      "",
      "main();",
      "",
    ].join("\n"),
    expectedOutput: "js:3:6",
    errorSnippet: ["function broken( {", "  return 1;", "}", ""].join("\n"),
    expectedErrorLine: 1,
    expectedErrorPattern: /expected|identifier|token|parameter/i,
    completionCase: {
      snippet: ["const items = [1, 2, 3];", "items", ""].join("\n"),
      line: 2,
      column: 6,
      typeText: ".pu",
      expectedItems: ["push"],
      acceptCheck: true,
    },
    rankingChecks: [
      {
        name: "member method beats snippet",
        snippet: ["const nums = [1, 2, 3];", "nums.for", ""].join("\n"),
        line: 2,
        column: 9,
        expectedTopItem: "forEach",
        forbiddenItems: ["fori"],
      },
      {
        name: "no DOM globals in QuickJS",
        snippet: ["function f(count) {", "  const copy = count;", "  co", "}", ""].join(
          "\n",
        ),
        line: 3,
        column: 5,
        expectedAnyItems: ["copy", "count"],
        forbiddenItems: ["cookieStore", "CompositionEvent", "ConstantSourceNode"],
      },
    ],
    hoverCase: {
      line: 3,
      column: 28,
      expectedPattern: /map|Array|number/i,
    },
  },
  typescript: {
    id: "typescript",
    label: "TypeScript 7",
    starterPath: "main.ts",
    monacoLanguage: "typescript",
    minTokenColors: 4,
    cleanSnippet: [
      "// TypeScript 7 check",
      "interface Metric {",
      "  label: string;",
      "  score: number;",
      "}",
      "",
      "function summarize(item: Metric): string {",
      "  return `ts7:${item.label}:${item.score}`;",
      "}",
      "",
      'console.log(summarize({ label: "ok", score: 42 }));',
      "",
    ].join("\n"),
    expectedOutput: "ts7:ok:42",
    errorSnippet: ['const total: number = "wrong";', "console.log(total);", ""].join(
      "\n",
    ),
    expectedErrorLine: 1,
    expectedErrorPattern: /string|number|assignable|type/i,
    completionCase: {
      snippet: [
        "interface Item {",
        "  label: string;",
        "  score: number;",
        "}",
        'const cur: Item = { label: "a", score: 1 };',
        "cur",
        "",
      ].join("\n"),
      line: 6,
      column: 4,
      typeText: ".la",
      expectedItems: ["label"],
      acceptCheck: true,
    },
    rankingChecks: [
      {
        name: "member method beats snippet",
        snippet: ["const nums: number[] = [1, 2, 3];", "nums.for", ""].join("\n"),
        line: 2,
        column: 9,
        expectedTopItem: "forEach",
        forbiddenItems: ["fori"],
      },
      {
        name: "no DOM globals in QuickJS",
        snippet: ["function f(total: number) {", "  to", "}", ""].join("\n"),
        line: 2,
        column: 5,
        expectedTopItem: "total",
        forbiddenItems: ["TouchEvent", "ToggleEvent", "toolbar"],
      },
    ],
    hoverCase: {
      line: 7,
      column: 12,
      expectedPattern: /summarize|Metric|string/i,
    },
  },
  java: {
    id: "java",
    label: "Java 25",
    starterPath: "Main.java",
    monacoLanguage: "java",
    minTokenColors: 4,
    cleanSnippet: [
      "// OpenJDK 25 syntax + runner check",
      "import java.util.*;",
      "",
      "public class Main {",
      "  public static void main(String[] args) {",
      "    PriorityQueue<Integer> pq = new PriorityQueue<>();",
      "    pq.add(5);",
      "    pq.add(2);",
      '    System.out.println("java25:" + pq.peek());',
      "  }",
      "}",
      "",
    ].join("\n"),
    expectedOutput: "java25:2",
    errorSnippet: [
      "public class Main {",
      "  public static void main(String[] args) {",
      '    int bad = "wrong";',
      "    System.out.println(bad);",
      "  }",
      "}",
      "",
    ].join("\n"),
    expectedErrorLine: 3,
    expectedErrorPattern: /incompatible types|String|int/i,
    completionCase: {
      snippet: [
        "import java.util.*;",
        "",
        "public class Main {",
        "  void demo(List<String> items) {",
        "    items",
        "  }",
        "}",
        "",
      ].join("\n"),
      line: 5,
      column: 10,
      typeText: ".si",
      expectedItems: ["size"],
      acceptCheck: true,
    },
    rankingChecks: [
      {
        name: "member method beats snippet",
        snippet: [
          "import java.util.*;",
          "public class Main {",
          "  public static void main(String[] args) {",
          "    List<Integer> list = new ArrayList<>();",
          "    list.for",
          "  }",
          "}",
          "",
        ].join("\n"),
        line: 5,
        column: 13,
        expectedTopItem: "forEach",
        forbiddenItems: ["foreach", "fori"],
      },
      {
        name: "local variable beats toString",
        snippet: [
          "public class Main {",
          "  public static void main(String[] args) {",
          "    int total = 10;",
          "    to",
          "  }",
          "}",
          "",
        ].join("\n"),
        line: 4,
        column: 7,
        expectedTopItem: "total",
      },
    ],
    hoverCase: {
      line: 9,
      column: 42,
      expectedPattern: /peek|Integer|PriorityQueue/i,
    },
  },
  cpp: {
    id: "cpp",
    label: "C++23",
    starterPath: "main.cpp",
    monacoLanguage: "cpp",
    minTokenColors: 4,
    cleanSnippet: [
      "// C++23 clangd + YoWASP runner check",
      "#include <algorithm>",
      "#include <iostream>",
      "#include <ranges>",
      "#include <vector>",
      "",
      "int main() {",
      "  std::vector<int> nums{3, 1, 2};",
      "  std::ranges::sort(nums);",
      '  std::cout << "cpp23:" << nums[0] << nums[1] << nums[2] << "\\n";',
      "  return 0;",
      "}",
      "",
    ].join("\n"),
    expectedOutput: "cpp23:123",
    errorSnippet: [
      "#include <iostream>",
      "",
      "int main() {",
      '  int bad = "wrong";',
      '  std::cout << bad << "\\n";',
      "  return 0;",
      "}",
      "",
    ].join("\n"),
    expectedErrorLine: 4,
    expectedErrorPattern: /initialize|const char|int|cannot/i,
    completionCase: {
      snippet: [
        "#include <vector>",
        "",
        "int main() {",
        "  std::vector<int> nums{1, 2, 3};",
        "  nums",
        "  return 0;",
        "}",
        "",
      ].join("\n"),
      line: 5,
      column: 7,
      typeText: ".push",
      expectedItems: ["push_back"],
      acceptCheck: true,
    },
    rankingChecks: [
      {
        name: "std::sort beats ExecutionPolicy",
        snippet: [
          "#include <algorithm>",
          "#include <vector>",
          "int main() {",
          "  std::so",
          "  return 0;",
          "}",
          "",
        ].join("\n"),
        line: 4,
        column: 10,
        expectedTopPattern: /^sort\((?!ExecutionPolicy)/,
        forbiddenTopPrefixes: ["sort(ExecutionPolicy", "sorted_equivalent"],
      },
      {
        name: "local variable beats ranges::to",
        snippet: ["int main() {", "  int total = 42;", "  to", "  return 0;", "}", ""].join(
          "\n",
        ),
        line: 3,
        column: 5,
        expectedTopItem: "total",
      },
    ],
    hoverCase: {
      line: 8,
      column: 10,
      expectedPattern: /vector/i,
    },
  },
  rust: {
    id: "rust",
    label: "Rust",
    starterPath: "main.rs",
    monacoLanguage: "rust",
    minTokenColors: 4,
    cleanSnippet: [
      "// Rust 2024 syntax + runner check",
      "use std::collections::BinaryHeap;",
      "",
      "fn main() {",
      "    let mut heap = BinaryHeap::from(vec![1, 3, 2]);",
      "    let top = heap.pop().unwrap_or(0);",
      '    println!("rust24:{}", top);',
      "}",
      "",
    ].join("\n"),
    expectedOutput: "rust24:3",
    errorSnippet: [
      "fn main() {",
      "    let v = vec![1, 2, 3];",
      "    let _moved = v;",
      '    println!("{:?}", v);',
      "}",
      "",
    ].join("\n"),
    expectedErrorLine: 4,
    expectedErrorPattern: /borrow|moved|value used here|E0382/i,
    completionCase: {
      snippet: ["fn main() {", "    let mut nums = vec![1, 2, 3];", "    nums", "}", ""].join(
        "\n",
      ),
      line: 3,
      column: 9,
      typeText: ".pu",
      expectedItems: ["push"],
      acceptCheck: true,
    },
    rankingChecks: [
      {
        name: "Vec dot shows push without new",
        snippet: ["fn main() {", "    let mut v = vec![1, 2, 3];", "    v", "}", ""].join(
          "\n",
        ),
        line: 3,
        column: 6,
        typeText: ".",
        expectedTopItem: "push",
        forbiddenItems: ["new", "with_capacity"],
      },
      {
        name: "Vec:: shows new without push",
        snippet: ["fn main() {", "    let v: Vec<i32> = Vec", "}", ""].join("\n"),
        line: 2,
        column: 26,
        typeText: "::",
        expectedTopItem: "new",
        forbiddenItems: ["push", "pop", "len"],
      },
      {
        name: "user struct fields without Vec fallback",
        snippet: [
          "struct Foo { x: i32 }",
          "fn main() {",
          "    let foo = Foo { x: 1 };",
          "    foo.",
          "}",
          "",
        ].join("\n"),
        line: 4,
        column: 9,
        expectedTopItem: "x",
        forbiddenItems: ["binary_search", "push", "pop"],
      },
      {
        name: "method beats snippet after dot",
        snippet: ["fn main() {", "    let mut v = vec![1, 2, 3];", "    v.pr", "}", ""].join(
          "\n",
        ),
        line: 3,
        column: 9,
        expectedTopItem: "partition_point",
        forbiddenItems: ["pr"],
      },
      {
        name: "local let binding ranks first",
        snippet: [
          "fn helper(x: i32) -> i32 { x + 1 }",
          "fn main() {",
          "    let half = 2;",
          "    h",
          "}",
          "",
        ].join("\n"),
        line: 4,
        column: 6,
        expectedTopItem: "half",
      },
    ],
    hoverCase: {
      line: 5,
      column: 22,
      expectedPattern: /BinaryHeap/i,
    },
  },
  csharp: {
    id: "csharp",
    label: "C# 14",
    starterPath: "Program.cs",
    monacoLanguage: "csharp",
    minTokenColors: 4,
    cleanSnippet: [
      "// C# 14 (.NET 10) syntax + runner check",
      "using System;",
      "using System.Collections.Generic;",
      "",
      "List<int> nums = [3, 1, 2];",
      "nums.Sort();",
      'Console.WriteLine($"csharp14:{string.Join("", nums)}");',
      "",
    ].join("\n"),
    expectedOutput: "csharp14:123",
    errorSnippet: [
      "using System;",
      "",
      'int bad = "wrong";',
      "Console.WriteLine(bad);",
      "",
    ].join("\n"),
    expectedErrorLine: 3,
    expectedErrorPattern: /convert|string|int|CS0029/i,
    completionCase: {
      snippet: [
        "using System.Collections.Generic;",
        "",
        "var nums = new List<int> { 1, 2, 3 };",
        "nums",
        "",
      ].join("\n"),
      line: 4,
      column: 5,
      typeText: ".Ad",
      expectedItems: ["Add"],
      acceptCheck: true,
    },
    rankingChecks: [
      {
        name: "string intrinsic members beat LINQ",
        snippet: ['string text = "hello";', "text.", ""].join("\n"),
        line: 2,
        column: 6,
        expectedAnyItems: ["Contains", "EndsWith", "Clone", "CompareTo"],
        forbiddenItems: [
          "Aggregate",
          "AggregateBy",
          "All",
          "Any",
          "AsParallel",
          "AsQueryable",
          "AsSpan",
        ],
        forbiddenTopPrefixes: ["Aggregate", "All", "Any", "Append", "As"],
      },
      {
        name: "List ForEach beats snippet",
        snippet: [
          "using System.Collections.Generic;",
          "var nums = new List<int> { 1, 2, 3 };",
          "nums.for",
          "",
        ].join("\n"),
        line: 3,
        column: 9,
        expectedTopItem: "ForEach",
        forbiddenItems: ["foreach", "fori"],
      },
    ],
    hoverCase: {
      line: 6,
      column: 7,
      expectedPattern: /Sort|void|List/i,
    },
  },
};

export const CONFIG_SYNTAX_FIXTURES = [
  {
    filePath: "config.json",
    expectedLanguage: "json",
    minTokenColors: 3,
    content: [
      "{",
      '  "service": "cue2code",',
      '  "version": 14,',
      '  "enabled": true,',
      '  "languages": ["python", "rust", "csharp"]',
      "}",
      "",
    ].join("\n"),
  },
  {
    filePath: "settings.toml",
    expectedLanguage: "toml",
    minTokenColors: 3,
    content: [
      "# Workspace configuration",
      '[editor]',
      'theme = "cue2code-dark"',
      "tab_size = 4",
      "word_wrap = true",
      "",
    ].join("\n"),
  },
  {
    filePath: "deploy.yaml",
    expectedLanguage: "yaml",
    minTokenColors: 2,
    content: [
      "# Service profile",
      "app: cue2code-ide",
      "replicas: 2",
      "features:",
      "  lsp: true",
      "  wasm: true",
      "",
    ].join("\n"),
  },
  {
    filePath: ".env",
    expectedLanguage: "dotenv",
    minTokenColors: 2,
    content: [
      "# Local environment values",
      'C2C_PORT="4319"',
      "C2C_SANDBOX=1",
      "",
    ].join("\n"),
  },
  {
    filePath: "README.md",
    expectedLanguage: "markdown",
    minTokenColors: 2,
    content: [
      "# Project Notes",
      "",
      "Run `main` with **WASM** enabled:",
      "",
      "- Fast cold boot",
      "- Inline diagnostics",
      "",
    ].join("\n"),
  },
];

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pill(ok, passLabel = "Pass", failLabel = "Fail", skipLabel = "Skipped") {
  if (ok === null || ok === undefined) {
    return `<span class="pill skip">${escapeHtml(skipLabel)}</span>`;
  }
  return ok
    ? `<span class="pill pass">${escapeHtml(passLabel)}</span>`
    : `<span class="pill fail">${escapeHtml(failLabel)}</span>`;
}

function renderSwatches(colors = []) {
  return colors
    .slice(0, 12)
    .map(
      (c) =>
        `<span class="swatch" style="background:${escapeHtml(c)}" title="${escapeHtml(c)}"></span>`,
    )
    .join("");
}

/**
 * Generates a standalone dark HTML visual gallery (`index.html`) from a verification report.
 */
export function renderIdeToolingReportHtml(report) {
  const langs = Array.isArray(report?.languages) ? report.languages : [];
  const configs = Array.isArray(report?.configFiles) ? report.configFiles : [];
  const consoleErrors = Array.isArray(report?.consoleErrors)
    ? report.consoleErrors
    : [];
  const passedCount = langs.filter((l) => l.ok).length;
  const cfgPassedCount = configs.filter((c) => c.ok).length;
  const overallOk =
    langs.every((l) => l.ok) &&
    configs.every((c) => c.ok) &&
    consoleErrors.length === 0;

  const matrixRows = langs
    .map((entry) => {
      const checks = entry.checks ?? {};
      return `<tr>
        <td><a href="#lang-${escapeHtml(entry.id)}"><strong>${escapeHtml(entry.label)}</strong></a><br><small>${escapeHtml(entry.starterPath)}</small></td>
        <td>${pill(checks.syntax?.ok)} <small>${checks.syntax?.colorCount ?? 0} colors</small></td>
        <td>${pill(checks.clean?.ok)}</td>
        <td>${pill(checks.diagnostics?.ok)} <small>${checks.diagnostics?.markerCount ?? 0} markers</small></td>
        <td>${pill(checks.completion?.ok)} <small>${checks.completion?.items?.length ?? 0} items</small></td>
        <td>${pill(checks.ranking ? checks.ranking.ok : null)} <small>${checks.ranking?.passed ?? 0}/${checks.ranking?.total ?? 0}</small></td>
        <td>${pill(checks.hover ? checks.hover.ok : null)}</td>
        <td>${pill(checks.run ? checks.run.ok : null)}</td>
        <td class="num">${entry.durationMs ?? 0} ms</td>
      </tr>`;
    })
    .join("\n");

  const languageCards = langs
    .map((entry) => {
      const c = entry.checks ?? {};
      const shots = [
        ["Diagnostics", entry.screenshots?.diagnostics],
        ["Completion", entry.screenshots?.completion],
        ["Run output", entry.screenshots?.run],
      ]
        .filter(([, rel]) => Boolean(rel))
        .map(
          ([title, rel]) => `<figure class="shot">
            <figcaption>${escapeHtml(title)}</figcaption>
            <a href="${escapeHtml(rel)}" target="_blank" rel="noopener">
              <img src="${escapeHtml(rel)}" alt="${escapeHtml(entry.label)} ${escapeHtml(title)}" loading="lazy" />
            </a>
          </figure>`,
        )
        .join("\n");

      return `<section class="card" id="lang-${escapeHtml(entry.id)}">
        <div class="card-head">
          <div>
            <h2>${escapeHtml(entry.label)} <code>${escapeHtml(entry.starterPath)}</code></h2>
            <p class="meta">Monaco model: <code>${escapeHtml(entry.monacoLanguage)}</code> · ${entry.durationMs ?? 0} ms</p>
          </div>
          <div>${pill(entry.ok, "All checks passed", "Needs attention")}</div>
        </div>
        <div class="details">
          <div>
            <span class="label">Syntax colors (${c.syntax?.colorCount ?? 0})</span>
            <div class="swatches">${renderSwatches(c.syntax?.colors)}</div>
          </div>
          <div>
            <span class="label">Error detection</span>
            <p>${escapeHtml(c.diagnostics?.message ?? c.diagnostics?.error ?? "—")}</p>
          </div>
          <div>
            <span class="label">Completion items</span>
            <p>${escapeHtml((c.completion?.items ?? []).slice(0, 8).join(", ") || c.completion?.error || "—")}</p>
          </div>
          <div>
            <span class="label">Completion ranking</span>
            <p>${escapeHtml(c.ranking ? (c.ranking.ok ? `${c.ranking.passed}/${c.ranking.total} checks passed` : c.ranking.error || "Failed") : "Skipped")}</p>
          </div>
          <div>
            <span class="label">Hover</span>
            <p>${escapeHtml(c.hover?.excerpt ?? c.hover?.error ?? "Skipped")}</p>
          </div>
          <div>
            <span class="label">Run stdout</span>
            <p><code>${escapeHtml(c.run?.outputExcerpt ?? c.run?.error ?? "Skipped")}</code></p>
          </div>
        </div>
        ${entry.error ? `<div class="err-box">${escapeHtml(entry.error)}</div>` : ""}
        <div class="shots">${shots}</div>
      </section>`;
    })
    .join("\n");

  const configCards = configs
    .map((cfg) => {
      const shot = cfg.screenshot
        ? `<a href="${escapeHtml(cfg.screenshot)}" target="_blank" rel="noopener">
            <img src="${escapeHtml(cfg.screenshot)}" alt="${escapeHtml(cfg.filePath)}" loading="lazy" />
          </a>`
        : "";
      return `<article class="cfg-card">
        <div class="cfg-head">
          <strong>${escapeHtml(cfg.filePath)}</strong>
          ${pill(cfg.ok)}
        </div>
        <p class="meta">Model: <code>${escapeHtml(cfg.actualLanguage || "—")}</code> · ${cfg.colorCount ?? 0} token colors</p>
        <div class="swatches">${renderSwatches(cfg.colors)}</div>
        ${cfg.error ? `<div class="err-box">${escapeHtml(cfg.error)}</div>` : ""}
        ${shot}
      </article>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cue2Code IDE Tooling Verification Report</title>
<style>
  :root {
    --bg: #131516;
    --panel: #1a1d1f;
    --line: #333637;
    --text: #e6e8e9;
    --muted: #909497;
    --mint: #b8eacb;
    --fail: #f28b82;
    --warn: #f6c478;
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; background: var(--bg); color: var(--text); font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  a { color: var(--mint); text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12px; background: #0f1112; padding: 2px 5px; border-radius: 4px; border: 1px solid var(--line); }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 1px solid var(--line); padding-bottom: 20px; margin-bottom: 24px; }
  h1 { margin: 0 0 6px; font-size: 22px; font-weight: 500; }
  h2 { margin: 0; font-size: 16px; font-weight: 500; display: flex; align-items: center; gap: 8px; }
  .meta { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
  .summary { display: flex; gap: 12px; flex-wrap: wrap; }
  .stat { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px 14px; min-width: 120px; }
  .stat .num { font-size: 20px; font-weight: 500; }
  .stat .lbl { font-size: 12px; color: var(--muted); }
  .pill { display: inline-block; font-size: 12px; padding: 2px 8px; border-radius: 999px; font-weight: 500; border: 1px solid transparent; }
  .pill.pass { color: var(--mint); border-color: rgba(184, 234, 203, 0.35); background: rgba(184, 234, 203, 0.08); }
  .pill.fail { color: var(--fail); border-color: rgba(242, 139, 130, 0.35); background: rgba(242, 139, 130, 0.08); }
  .pill.skip { color: var(--muted); border-color: var(--line); }
  table { width: 100%; border-collapse: collapse; margin-bottom: 28px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  th, td { padding: 10px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: middle; }
  th { color: var(--muted); font-weight: 500; font-size: 12px; background: #16181a; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 18px; margin-bottom: 20px; }
  .card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 14px; }
  .details { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-bottom: 14px; }
  .details .label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  .details p { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
  .swatches { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; margin-top: 4px; }
  .swatch { width: 14px; height: 14px; border-radius: 3px; border: 1px solid rgba(255,255,255,0.16); display: inline-block; }
  .shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
  .shot { margin: 0; background: #0f1112; border: 1px solid var(--line); border-radius: 8px; padding: 8px; }
  .shot figcaption { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
  .shot img, .cfg-card img { width: 100%; height: auto; display: block; border-radius: 4px; }
  .cfg-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
  .cfg-card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
  .cfg-head { display: flex; justify-content: space-between; align-items: center; }
  .err-box { background: rgba(242, 139, 130, 0.1); border: 1px solid rgba(242, 139, 130, 0.35); color: var(--fail); padding: 8px 10px; border-radius: 6px; font-size: 12px; margin-bottom: 12px; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>Cue2Code IDE Tooling Verification</h1>
      <p class="meta">Generated ${escapeHtml(report?.generatedAt ?? "")} · Base URL: <code>${escapeHtml(report?.baseUrl ?? "")}</code> · Viewport: ${escapeHtml(report?.viewport ?? "")} · Total: ${report?.totalDurationMs ?? 0} ms</p>
    </div>
    <div class="summary">
      <div class="stat"><div class="num">${passedCount} / ${langs.length}</div><div class="lbl">Languages passed</div></div>
      <div class="stat"><div class="num">${cfgPassedCount} / ${configs.length}</div><div class="lbl">Config files passed</div></div>
      <div class="stat"><div class="num">${consoleErrors.length}</div><div class="lbl">Console errors</div></div>
      <div class="stat"><div class="num">${pill(overallOk, "PASS", "FAIL")}</div><div class="lbl">Overall status</div></div>
    </div>
  </header>

  <table>
    <thead>
      <tr>
        <th>Language</th>
        <th>Syntax highlighting</th>
        <th>Clean check</th>
        <th>Error diagnostics</th>
        <th>Code completion</th>
        <th>Ranking</th>
        <th>Hover</th>
        <th>Execution</th>
        <th class="num">Duration</th>
      </tr>
    </thead>
    <tbody>
      ${matrixRows}
    </tbody>
  </table>

  ${languageCards}

  ${
    configs.length > 0
      ? `<h2>Config &amp; markup syntax highlighting</h2>
         <div class="cfg-grid" style="margin-top:12px;">${configCards}</div>`
      : ""
  }

  ${
    consoleErrors.length > 0
      ? `<h2>Console &amp; page errors</h2><div class="err-box">${consoleErrors.map(escapeHtml).join("<br>")}</div>`
      : ""
  }
</body>
</html>
`;
}
