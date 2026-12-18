// Read-only walkthrough of an isolated sandbox: every page at every width, one full-page
// screenshot and one measurement row per render.
//
//   node .agents/skills/ui-polish/scripts/walk.mjs --base http://127.0.0.1:4319 --out .local/ui-qa/baseline
//
//   --base <url>      the sandbox (or QA_BASE). Required; the default practice port is refused.
//   --out <dir>       screenshots and the report (or QA_OUT). Keep it under the git-ignored .local/.
//   --widths <list>   default 1440,1024,760
//   --only <list>     page-name prefixes, or "=name" for one exact page
//   --pages <module>  another page list (default: pages.mjs beside this file)
//   --bridge <mode>   answer as the browser extension: signed | signedout | checking | listfail
//   --theme <spec>    apply an editor/UI theme (<id> or <editor>:<ui>) before loading pages
//   --report <name>   report file name inside --out (default report.json)
//   --serial          one width at a time, for a slow machine
//   --toasts          leave toasts visible in the screenshots
//
// Only GET requests reach the server. Every other request is answered 409, and every outside
// host except Google Fonts is aborted. Exit code 1 means at least one page did not load.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { captureErrors, fail, loadChromium, measure, nameFilter, newGuardedContext, openAndSettle, parseArgs, parseThemeSpec, resolveBase } from "./lib.mjs";

const { flags } = parseArgs();
const base = resolveBase(flags);
const outFlag = flags.out || process.env.QA_OUT;
if (!outFlag) fail("Pass the output folder with --out or QA_OUT, for example --out .local/ui-qa/baseline");
const out = path.resolve(outFlag);
const widths = String(flags.widths || "1440,1024,760").split(",").map(Number).filter(Boolean);
const reportName = flags.report || "report.json";
const bridge = flags.bridge || process.env.QA_BRIDGE || null;
const themeSpec = parseThemeSpec(flags.theme || process.env.QA_THEME);
mkdirSync(out, { recursive: true });

const api = async (p, init) => {
  const response = await fetch(base + p, { ...init, headers: { accept: "application/json", ...(init?.headers ?? {}) } });
  if (!response.ok) throw new Error(`${p} answered ${response.status}`);
  return response.json();
};

// The server must answer before anything is measured. A sandbox started a moment ago compiles
// each route on first request, so the first walk is slow and later ones are not.
try {
  const response = await fetch(base + "/", { redirect: "manual" });
  if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
} catch (error) {
  fail(`${base} did not answer (${error.message}). Start the sandbox first.`);
}

const pagesModule = flags.pages ? pathToFileURL(path.resolve(flags.pages)).href : pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "pages.mjs")).href;
const allPages = await (await import(pagesModule)).default({ base, api });
const wanted = nameFilter(flags.only);
const todo = allPages.filter((p) => wanted(p.name));
if (!todo.length) fail(`No page matches --only ${flags.only}. Names: ${allPages.map((p) => p.name).join(", ")}`);

const chromium = await loadChromium();
const browser = await chromium.launch();
const report = [];

async function walkWidth(width) {
  // One context per session cookie, so signed-in and signed-out pages do not share state.
  const contexts = new Map();
  const contextFor = async (cookie) => {
    const key = cookie ?? "";
    if (!contexts.has(key)) contexts.set(key, await newGuardedContext(browser, base, width, { cookie, bridge, theme: themeSpec }));
    return contexts.get(key);
  };
  for (const entry of todo) {
    const { context, writes } = await contextFor(entry.cookie);
    const writesBefore = writes.length;
    const page = await context.newPage();
    const errors = captureErrors(page);
    const row = { width, name: entry.name, url: entry.reportUrl ?? entry.url };
    if (themeSpec) row.theme = themeSpec.label;
    if (entry.account) row.account = entry.account;
    try {
      const settled = await openAndSettle(page, base, entry, { keepToasts: Boolean(flags.toasts) });
      const measured = await measure(page);
      await page.screenshot({ path: path.join(out, `${entry.name}-${width}.png`), fullPage: true });
      report.push({
        ...row,
        status: settled.status,
        finalPath: new URL(page.url()).pathname,
        ...measured,
        readyOk: settled.readyOk,
        // The problem list and Advent of Code show this action when no browser extension answers.
        bridgeGate: (await page.getByText("Open extension setup", { exact: true }).count()) > 0,
        toasts: settled.toasts,
        blockedWrites: [...new Set(writes.slice(writesBefore))],
        errors: errors(),
      });
    } catch (error) {
      report.push({ ...row, failed: String(error).slice(0, 300), errors: errors() });
    }
    await page.close();
  }
  for (const { context } of contexts.values()) await context.close();
}

if (flags.serial) for (const width of widths) await walkWidth(width);
else await Promise.all(widths.map(walkWidth));
await browser.close();

const order = new Map(todo.map((p, i) => [p.name, i]));
report.sort((a, b) => b.width - a.width || order.get(a.name) - order.get(b.name));
writeFileSync(path.join(out, reportName), JSON.stringify(report, null, 2));

for (const r of report)
  console.log(
    [
      String(r.width).padStart(4),
      r.name.padEnd(32),
      r.failed ? `FAILED ${r.failed}` : `doc=${r.docHeight} main=${r.mainScrollHeight ?? "-"}`,
      r.status && r.status !== 200 ? `st=${r.status}` : "",
      r.pageOverflowX ? "OVERFLOW-X" : "",
      r.smallTextTotal ? `small=${r.smallTextTotal}` : "",
      r.clipped?.length ? `clipped=${r.clipped.length}` : "",
      r.sideways?.length ? `sideways=${r.sideways.length}` : "",
      r.heavy?.length ? `heavy=${r.heavy.length}` : "",
      r.offScale?.length ? `offscale=${r.offScale.length}` : "",
      r.tiny?.length ? `tiny=${r.tiny.length}` : "",
      r.contrastTotal ? `contrast=${r.contrastTotal}` : "",
      r.occluded?.length ? `occluded=${r.occluded.length}` : "",
      r.errors?.length ? `errors=${r.errors.length}` : "",
      r.readyOk === false ? "NOT-READY" : "",
    ].filter(Boolean).join("  "),
  );
const failed = report.filter((r) => r.failed).length;
console.log(`\n${todo.length} pages x ${widths.length} widths = ${report.length} renders, ${failed} failed. Report: ${path.join(outFlag, reportName)}`);
for (const note of allPages.notes ?? []) console.log(`Note: ${note}`);
process.exitCode = failed ? 1 : 0;
