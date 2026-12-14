import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  attemptRouteHref,
  formatAppRoute,
  parseAppRoute,
  parseLegacyQueryRoute,
  reportRouteHref,
  traceRouteHref,
  type AppRoute,
} from "../lib/routes";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

test("formatAppRoute and parseAppRoute round-trip all workspace and sub-view routes", () => {
  const cases: Array<{ path: string; route: AppRoute }> = [
    { path: "/", route: { view: "today" } },
    { path: "/puzzles/aoc", route: { view: "puzzles", collection: "aoc" } },
    { path: "/puzzles/aoc/day/1", route: { view: "puzzles", collection: "aoc", item: 1 } },
    { path: "/puzzles/aoc/day/25", route: { view: "puzzles", collection: "aoc", item: 25 } },
    { path: "/puzzles/systemscheck", route: { view: "puzzles", collection: "systemscheck" } },
    { path: "/puzzles/systemscheck/mission/1", route: { view: "puzzles", collection: "systemscheck", item: 1 } },
    { path: "/puzzles/systemscheck/mission/999", route: { view: "puzzles", collection: "systemscheck", item: 999 } },
    { path: "/progress", route: { view: "history", tab: "overview" } },
    { path: "/progress/skills", route: { view: "history", tab: "skills" } },
    { path: "/progress/sessions", route: { view: "history", tab: "sessions" } },
    { path: "/progress/evidence", route: { view: "history", tab: "evidence" } },
    { path: "/progress/earlier", route: { view: "history", tab: "earlier" } },
    { path: "/agents", route: { view: "agents", tab: "agents" } },
    { path: "/agents/workflows", route: { view: "agents", tab: "workflows" } },
    {
      path: "/agents/workflows/trace-1",
      route: { view: "agents", tab: "workflows", traceId: "trace-1" },
    },
    { path: "/agents/usage", route: { view: "agents", tab: "usage" } },
    { path: "/settings/reports", route: { view: "settings", page: "reports" } },
    {
      path: "/settings/reports/flag-1",
      route: { view: "settings", page: "reports", flagId: "flag-1" },
    },
    { path: "/agents/feedback", route: { view: "agents", tab: "feedback" } },
    { path: "/evals", route: { view: "evals", tab: "catalog" } },
    { path: "/evals/docs", route: { view: "evals", tab: "docs" } },
    {
      path: "/evals/runs/run-1",
      route: { view: "evals", tab: "overview", runId: "run-1" },
    },
    {
      path: "/evals/runs/run-1/matrix",
      route: { view: "evals", tab: "matrix", runId: "run-1" },
    },
    {
      path: "/evals/runs/run-1/traces",
      route: { view: "evals", tab: "traces", runId: "run-1" },
    },
    {
      path: "/evals/runs/run-1/traces/tr-9",
      route: {
        view: "evals",
        tab: "traces",
        runId: "run-1",
        traceId: "tr-9",
      },
    },
    { path: "/settings/profiles", route: { view: "settings", page: "profiles" } },
    { path: "/settings/ai", route: { view: "settings", page: "ai" } },
    { path: "/settings/ide", route: { view: "settings", page: "ide" } },
    {
      path: "/settings/connections",
      route: { view: "settings", page: "connections" },
    },
    { path: "/settings/data", route: { view: "settings", page: "data" } },
    { path: "/settings/library", route: { view: "settings", page: "library" } },
    { path: "/extension", route: { view: "extension" } },
    { path: "/attempt/att-123", route: { view: "attempt", attemptId: "att-123" } },
  ];

  for (const c of cases) {
    assert.equal(formatAppRoute(c.route), c.path);
    assert.deepEqual(parseAppRoute(c.path), c.route);
    assert.deepEqual(parseAppRoute(`${c.path}/`), c.route);
  }
});

test("parseAppRoute accepts route aliases and rejects invalid paths", () => {
  for (const path of ["/settings", "/settings/general"]) {
    assert.deepEqual(parseAppRoute(path), { view: "settings", page: "profiles" });
  }
  assert.deepEqual(parseAppRoute("/today"), { view: "today" });
  assert.deepEqual(parseAppRoute("/puzzles"), { view: "puzzles", collection: "aoc" });
  assert.deepEqual(parseAppRoute("/aoc"), { view: "puzzles", collection: "aoc" });
  assert.deepEqual(parseAppRoute("/aoc/day/3"), { view: "puzzles", collection: "aoc", item: 3 });
  assert.deepEqual(parseAppRoute("/catalog"), { view: "settings", page: "library" });
  assert.deepEqual(parseAppRoute("/evals/catalog"), {
    view: "evals",
    tab: "catalog",
  });
  for (const path of ["/agents/flags", "/agents/reports"]) {
    assert.deepEqual(parseAppRoute(path), {
      view: "settings",
      page: "reports",
    });
    const detail = parseAppRoute(`${path}/flag%2F1`);
    assert.deepEqual(detail, {
      view: "settings",
      page: "reports",
      flagId: "flag/1",
    });
    assert.equal(formatAppRoute(detail!), "/settings/reports/flag%2F1");
  }

  assert.equal(parseAppRoute("/unknown"), null);
  assert.equal(parseAppRoute("/extension/setup"), null);
  assert.equal(parseAppRoute("/puzzles/unknown"), null);
  assert.equal(parseAppRoute("/puzzles/aoc/day/0"), null);
  assert.equal(parseAppRoute("/puzzles/aoc/day/26"), null);
  assert.equal(parseAppRoute("/puzzles/systemscheck/mission/0"), null);
  assert.equal(parseAppRoute("/puzzles/systemscheck/mission/1000"), null);
  assert.equal(parseAppRoute("/aoc/day/0"), null);
  assert.equal(parseAppRoute("/aoc/day/26"), null);
  assert.equal(parseAppRoute("/aoc/day/abc"), null);
  assert.equal(parseAppRoute("/settings/invalid"), null);
  assert.equal(parseAppRoute("/settings/reports/flag-1/extra"), null);
  assert.equal(parseAppRoute("/progress/nope"), null);
  assert.equal(parseAppRoute("/agents/%E0%A4%A"), null);
  assert.equal(parseAppRoute("/evals/runs"), null);
  assert.equal(parseAppRoute("/attempt"), null);
});

test("parseLegacyQueryRoute upgrades legacy query deep links and helper hrefs produce clean paths", () => {
  assert.deepEqual(parseLegacyQueryRoute("?view=evals&run=r1&trace=t1"), {
    view: "evals",
    tab: "traces",
    runId: "r1",
    traceId: "t1",
  });
  assert.deepEqual(parseLegacyQueryRoute("?view=evals&run=r1"), {
    view: "evals",
    tab: "overview",
    runId: "r1",
  });
  assert.deepEqual(parseLegacyQueryRoute("?view=evals"), {
    view: "evals",
    tab: "catalog",
  });
  assert.deepEqual(parseLegacyQueryRoute("?attempt=a1"), {
    view: "attempt",
    attemptId: "a1",
  });
  assert.deepEqual(parseLegacyQueryRoute("?flag=f1"), {
    view: "settings",
    page: "reports",
    flagId: "f1",
  });
  assert.deepEqual(parseLegacyQueryRoute("?trace=t1"), {
    view: "agents",
    tab: "workflows",
    traceId: "t1",
  });
  assert.equal(parseLegacyQueryRoute(""), null);
  assert.equal(parseLegacyQueryRoute("?unrelated=1"), null);

  assert.equal(traceRouteHref("trace/1"), "/agents/workflows/trace%2F1");
  assert.equal(reportRouteHref("flag/9"), "/settings/reports/flag%2F9");
  assert.equal(attemptRouteHref("att-42"), "/attempt/att-42");
});

test("App Router catch-all page validates routes and components use clean path deep links", () => {
  const catchAll = read("app/[...slug]/page.tsx");
  assert.match(catchAll, /parseAppRoute/);
  assert.match(catchAll, /notFound\(\)/);

  const deepLinkFiles = [
    "components/timeline-markers.tsx",
    "components/research-sources.tsx",
    "components/agent-activity.tsx",
    "components/report-problem.tsx",
    "components/question-review-details.tsx",
    "components/agent-diagnostics.tsx",
    "components/workspace.tsx",
  ];
  for (const rel of deepLinkFiles) {
    const src = read(rel);
    assert.doesNotMatch(src, /\/\?(trace|flag|view)=/);
    assert.doesNotMatch(src, /href=\{`\?trace=/);
  }
});

test("the optional account tab has a canonical route only when supplied", () => {
  const route = { view: "settings", page: "account" } as const;
  const path = formatAppRoute(route);
  assert.equal(path, "/settings/account");
  assert.equal(parseAppRoute(path), null);
  assert.deepEqual(parseAppRoute(path + "/", { accountSettings: true }), route);
  assert.equal(parseAppRoute(path + "/unknown", { accountSettings: true }), null);
});
