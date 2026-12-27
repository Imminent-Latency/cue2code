// The default page list: every route in lib/routes.ts and every page under app/, by URL.
// When a route is added, renamed or removed, change this file in the same commit.
// A page is { name, url, wait, ready }:
//   wait   "state" (default) waits for the workspace state request; "plain" is for pages
//          outside the workspace shell (docs, the standalone IDE).
//   ready  a selector for a view that mounts late.
// walk.mjs accepts another module with --pages; it must default-export a function with this shape.
const enc = encodeURIComponent;

const STATIC_PAGES = [
  ["today", "/"],
  ["puzzles-aoc", "/puzzles/aoc"],
  ["puzzles-systemscheck", "/puzzles/systemscheck"],
  ["progress-overview", "/progress"],
  ["progress-skills", "/progress/skills"],
  ["progress-sessions", "/progress/sessions"],
  ["progress-evidence", "/progress/evidence"],
  ["progress-earlier", "/progress/earlier"],
  ["agents", "/agents"],
  ["agents-workflows", "/agents/workflows"],
  ["agents-usage", "/agents/usage"],
  ["agents-feedback", "/agents/feedback"],
  ["settings", "/settings"],
  ["settings-ai", "/settings/ai"],
  ["settings-ide", "/settings/ide"],
  ["settings-connections", "/settings/connections"],
  ["settings-data", "/settings/data"],
  ["settings-reports", "/settings/reports"],
  ["settings-library", "/settings/library"],
  ["extension", "/extension"],
  ["docs", "/docs", "plain"],
  ["docs-leaderboards", "/docs/leaderboards", "plain"],
  ["docs-evals", "/docs/evals", "plain"],
  ["docs-usage", "/docs/usage", "plain"],
  ["ide", "/ide", "plain", ".wb-workbench"],
  ["not-found", "/no-such-page", "plain"],
];

/**
 * @param {{ base: string, api: (path: string) => Promise<any> }} ctx  `api` GETs JSON from the app.
 * Pages that need a record (an attempt, a workflow run, an eval run, an unlocked Advent of Code
 * day) are added only when the sandbox has one, so an empty data folder still walks cleanly.
 */
export default async function pages({ api }) {
  const list = STATIC_PAGES.map(([name, url, wait, ready]) => ({ name, url, wait: wait ?? "state", ready }));
  const add = (name, url, extra = {}) => list.push({ name, url, wait: "state", ...extra });
  const attempt = async (fn) => {
    try {
      await fn();
    } catch {}
  };

  // The Eval Suite is an optional module (C2C_ENABLE_EVAL_SUITE=1). Without it /evals is the
  // not-found page, which gets one render so the hidden state is still looked at.
  let evalSuite = false;
  await attempt(async () => {
    evalSuite = Boolean((await api("/api/state")).capabilities?.evalSuite);
  });
  if (evalSuite) {
    add("evals", "/evals");
    add("evals-docs", "/evals/docs");
  } else {
    list.push({ name: "evals-hidden", url: "/evals", wait: "plain" });
    list.notes = ["The Eval Suite is off on this server, so its pages were not walked. Start the sandbox with C2C_ENABLE_EVAL_SUITE=1 to include them."];
  }

  await attempt(async () => {
    const aoc = await api("/api/aoc");
    const days = (aoc.days ?? aoc.calendar?.days ?? []).filter((d) => d.unlocked !== false).map((d) => d.day);
    for (const day of days.slice(0, 2)) add(`puzzles-aoc-day-${day}`, `/puzzles/aoc/day/${day}`, { ready: ".wb-workbench, .puzzles-page .empty-state" });
  });
  await attempt(async () => {
    const diagnostics = await api("/api/diagnostics?offset=0");
    if (diagnostics.runs?.[0]) add("agents-workflow-run", `/agents/workflows/${enc(diagnostics.runs[0].id)}`);
  });
  await attempt(async () => {
    const state = await api("/api/state");
    if (state.attempts?.[0]) add("attempt", `/attempt/${enc(state.attempts[0].id)}`, { ready: ".reflection-workspace" });
  });
  if (evalSuite) await attempt(async () => {
    const { runs } = await api("/api/evals");
    const seen = new Set();
    for (const run of runs ?? []) {
      if (seen.has(run.mode)) continue;
      seen.add(run.mode);
      const id = enc(run.id);
      add(`evals-${run.mode}-overview`, `/evals/runs/${id}`);
      add(`evals-${run.mode}-matrix`, `/evals/runs/${id}/matrix`);
      add(`evals-${run.mode}-traces`, `/evals/runs/${id}/traces`);
      if (!run.hasTracesDb) continue;
      await attempt(async () => {
        const { traces } = await api(`/api/evals/trace?run=${id}&list=1`);
        if (traces?.[0]?.id) add(`evals-${run.mode}-trace`, `/evals/runs/${id}/traces/${enc(traces[0].id)}`);
      });
    }
  });
  return list;
}
