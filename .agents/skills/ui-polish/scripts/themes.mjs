// Read-only theme & WCAG AA contrast sweep across built-in themes and mixed UI/editor pairs.
//
//   node .agents/skills/ui-polish/scripts/themes.mjs --base http://127.0.0.1:4319 --out .local/ui-qa/themes
//
//   --base <url>         the sandbox (or QA_BASE). Required; the default practice port is refused.
//   --out <dir>          screenshots and themes.json report (or QA_OUT). Keep it under .local/.
//   --pages <module>     another page list (default: pages.mjs beside this file)
//   --only <list>        page-name prefixes, or "=name" for one exact page
//   --themes <spec>      spread (default, 10 high-signal + mixed), all (all 35 + mixed), or comma-separated specs (<id> or <editor>:<ui>)
//   --width <px>         viewport width (default 1440)
//   --concurrency <n>    parallel theme workers 1..6 (default 3)
//   --bridge <mode>      answer as the browser extension: signed | signedout | checking | listfail
//   --shots <spec>       comma-separated theme labels to screenshot, "all", or "none" (default representative set)
//   --no-hover           skip hover-state contrast probing on interactive buttons
//   --report <name>      report file name inside --out (default themes.json)
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ALL_BUILTIN_THEMES,
  SPREAD_THEMES,
  captureErrors,
  fail,
  loadChromium,
  measure,
  measureHoverContrast,
  nameFilter,
  newGuardedContext,
  openAndSettle,
  parseArgs,
  parseThemeSpec,
  resolveBase,
} from "./lib.mjs";

const { flags } = parseArgs();
const base = resolveBase(flags);
const outFlag = flags.out || process.env.QA_OUT;
if (!outFlag) fail("Pass the output folder with --out or QA_OUT, for example --out .local/ui-qa/themes");
const out = path.resolve(outFlag);
const width = Math.max(320, Number(flags.width || 1440) || 1440);
const concurrency = Math.min(6, Math.max(1, Number(flags.concurrency || 3) || 3));
const bridge = flags.bridge || process.env.QA_BRIDGE || null;
const reportName = flags.report || "themes.json";
const probeHover = !flags["no-hover"];
mkdirSync(out, { recursive: true });

const defaultShotThemes = new Set([
  "c2c-dark",
  "atelier-lakeside-light",
  "base2tone-desert-dark",
  "hc-light",
  "c2c-dark:atelier-lakeside-light",
  "atelier-lakeside-light:c2c-dark",
]);
const shotsRaw = flags.shots ? String(flags.shots).trim() : null;
const shouldShot = (label) => {
  if (!shotsRaw) return defaultShotThemes.has(label);
  if (shotsRaw === "none") return false;
  if (shotsRaw === "all") return true;
  return shotsRaw.split(",").map((s) => s.trim()).includes(label);
};

const themesFlag = String(flags.themes || "spread").trim();
const themeRawList = themesFlag === "all"
  ? [...ALL_BUILTIN_THEMES, "c2c-dark:atelier-lakeside-light", "atelier-lakeside-light:c2c-dark"]
  : themesFlag === "spread"
    ? SPREAD_THEMES
    : themesFlag.split(",").map((s) => s.trim()).filter(Boolean);
const themeSpecs = themeRawList.map(parseThemeSpec).filter(Boolean);
if (!themeSpecs.length) fail(`No valid themes resolved from --themes ${themesFlag}`);

const api = async (p, init) => {
  const response = await fetch(base + p, { ...init, headers: { accept: "application/json", ...(init?.headers ?? {}) } });
  if (!response.ok) throw new Error(`${p} answered ${response.status}`);
  return response.json();
};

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
const browser = await chromium.launch({ headless: true });
const results = [];

async function runTheme(spec) {
  const contexts = new Map();
  const contextFor = async (cookie) => {
    const key = cookie ?? "";
    if (!contexts.has(key)) {
      contexts.set(key, await newGuardedContext(browser, base, width, { cookie, bridge, theme: spec }));
    }
    return contexts.get(key);
  };
  let checks = 0;
  try {
    for (const entry of todo) {
      const { context } = await contextFor(entry.cookie);
      const page = await context.newPage();
      const errors = captureErrors(page);
      const row = { theme: spec.label, width, name: entry.name, url: entry.reportUrl ?? entry.url };
      if (entry.account) row.account = entry.account;
      try {
        const settled = await openAndSettle(page, base, entry);
        const measured = await measure(page);
        const hoverContrast = probeHover ? await measureHoverContrast(page) : [];
        if (shouldShot(spec.label)) {
          const slug = `${spec.label.replace(/[^a-z0-9_-]+/gi, "_")}__${entry.name}-${width}.png`;
          await page.screenshot({ path: path.join(out, slug), fullPage: false });
        }
        const finalPath = new URL(page.url()).pathname;
        const themeMismatch = measured.rootTheme !== spec.expectedRoot;
        const outRow = {
          ...row,
          status: settled.status,
          finalPath,
          readyOk: settled.readyOk,
          rootTheme: measured.rootTheme,
          rootScheme: measured.rootScheme,
          wbTheme: measured.wbTheme,
          wbScheme: measured.wbScheme,
          overflowX: measured.pageOverflowX,
          contrastTotal: measured.contrastTotal,
          contrast: measured.contrast,
          hoverContrast,
          occluded: measured.occluded,
          errors: errors(),
          ...(themeMismatch ? { themeMismatch: `expected ${spec.expectedRoot}, got ${measured.rootTheme}` } : {}),
        };
        results.push(outRow);
        if (outRow.contrastTotal || outRow.hoverContrast.length || outRow.occluded.length || outRow.overflowX || outRow.errors.length || themeMismatch) {
          console.log("ISSUE", JSON.stringify(outRow));
        }
      } catch (error) {
        const crashRow = { ...row, failed: String(error).slice(0, 300), errors: errors() };
        results.push(crashRow);
        console.log("CRASH", JSON.stringify(crashRow));
      } finally {
        checks += 1;
        await page.close();
      }
    }
  } finally {
    for (const { context } of contexts.values()) await context.close();
  }
  console.log(`DONE theme=${spec.label} checks=${checks}`);
}

try {
  let nextIdx = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, themeSpecs.length) }, async () => {
      while (nextIdx < themeSpecs.length) {
        const idx = nextIdx++;
        await runTheme(themeSpecs[idx]);
      }
    }),
  );
} finally {
  await browser.close();
}

const themeOrder = new Map(themeSpecs.map((s, i) => [s.label, i]));
const pageOrder = new Map(todo.map((p, i) => [p.name, i]));
results.sort((a, b) => (themeOrder.get(a.theme) - themeOrder.get(b.theme)) || (pageOrder.get(a.name) - pageOrder.get(b.name)));
writeFileSync(path.join(out, reportName), JSON.stringify(results, null, 2));

const summary = {
  themes: themeSpecs.length,
  checks: results.length,
  contrast: results.reduce((n, r) => n + (r.contrastTotal || 0), 0),
  hoverContrast: results.reduce((n, r) => n + (r.hoverContrast?.length || 0), 0),
  occluded: results.reduce((n, r) => n + (r.occluded?.length || 0), 0),
  overflowX: results.filter((r) => r.overflowX).length,
  themeMismatch: results.filter((r) => r.themeMismatch).length,
  errors: results.reduce((n, r) => n + (r.errors?.length || 0), 0),
  crashes: results.filter((r) => r.failed).length,
};
console.log(
  `SUMMARY themes=${summary.themes} checks=${summary.checks} contrast=${summary.contrast} hoverContrast=${summary.hoverContrast} occluded=${summary.occluded} overflowX=${summary.overflowX} themeMismatch=${summary.themeMismatch} errors=${summary.errors} crashes=${summary.crashes}`,
);
if (summary.contrast || summary.hoverContrast || summary.occluded || summary.overflowX || summary.themeMismatch || summary.errors || summary.crashes) {
  process.exitCode = 1;
}
