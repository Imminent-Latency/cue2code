// A template for the states a URL walk cannot reach: open menus, loading and error states,
// signed-in and signed-out bridge states, and lists that are empty in the sandbox.
// Copy it to .local/ui-qa/ (git-ignored), replace the STATES list with the surfaces your change
// touches, and run it the same way as the walk:
//
//   node .local/ui-qa/states.mjs --base http://127.0.0.1:4319 --out .local/ui-qa/states [--widths 1440,760] [--only catalog]
//
// When the copy lives outside this folder, change the import below to the path of lib.mjs.
// Selectors and response shapes go stale as the app changes, which is why only this small
// example is kept in the repository. A state that no longer renders what its name says should
// be fixed or deleted, never left to pass.
//
// Four ways to reach a state, all in the browser, none of which writes to the server:
//   bridge   answer as the browser extension (signed | signedout | checking | listfail)
//   rewrite  change a GET response on its way to the page
//   stub     answer a GET with a fixed status and body
//   act      interact after the page settles (open a menu, switch a section, start a confirmation)
// A state that is meant to stay loading sets busy: true, so the script does not wait for it to finish.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { captureErrors, fail, loadChromium, measure, measureHoverContrast, nameFilter, newGuardedContext, openAndSettle, parseArgs, resolveBase, rewriteJson, stubJson } from "./lib.mjs";

const { flags } = parseArgs();
const base = resolveBase(flags);
const outFlag = flags.out || process.env.QA_OUT;
if (!outFlag) fail("Pass the output folder with --out or QA_OUT.");
const out = path.resolve(outFlag);
const widths = String(flags.widths || "1440").split(",").map(Number).filter(Boolean);
const wanted = nameFilter(flags.only);
mkdirSync(out, { recursive: true });

// Each state: name, url, how to reach it, and whether to capture the full page or the viewport
// (use the viewport for menus, dialogs and anything else anchored to the screen).
const STATES = [
  // The problem list in each bridge state. Checking and unreachable are EmptyState panels;
  // signed out is an inline notice above a list that still works.
  { name: "catalog-checking", url: "/catalog", bridge: "checking", busy: true },
  { name: "catalog-signedout", url: "/catalog", bridge: "signedout" },
  { name: "catalog-signed", url: "/catalog", bridge: "signed" },
  { name: "catalog-listfail", url: "/catalog", bridge: "listfail" },
  // A response rewritten in the browser: the workspace state with local snapshots turned off.
  {
    name: "data-no-snapshots",
    url: "/settings/data",
    rewrite: ["**/api/state", (json) => ({ ...json, capabilities: { ...json.capabilities, localSnapshots: false } })],
  },
  // A request that fails: the workflow list when diagnostics cannot be read. busy: true because
  // a failed load can leave a loading line on screen, and that is worth seeing, not waiting out.
  { name: "workflows-error", url: "/agents/workflows", busy: true, stub: ["**/api/diagnostics**", 500, { error: "Diagnostics could not be read." }] },
  // An interaction: the profile menu, captured at the viewport because it is an overlay.
  {
    name: "menu-profile",
    url: "/",
    viewport: true,
    act: async (page) => {
      await page.locator(".profile-switcher-sidebar").click();
      await page.getByRole("menu").waitFor({ timeout: 5000 });
    },
  },
];

const chromium = await loadChromium();
const browser = await chromium.launch();
const report = [];
for (const width of widths) {
  for (const state of STATES.filter((s) => wanted(s.name))) {
    const { context } = await newGuardedContext(browser, base, width, { bridge: state.bridge, cookie: state.cookie });
    if (state.rewrite) await rewriteJson(context, ...state.rewrite);
    if (state.stub) await stubJson(context, ...state.stub);
    const page = await context.newPage();
    const errors = captureErrors(page);
    try {
      await openAndSettle(page, base, { url: state.url, wait: state.wait, ready: state.ready, busy: state.busy });
      if (state.act) await state.act(page);
      await page.waitForTimeout(300);
      // Overlays render outside the shell, so they are measured from the document body.
      const measured = await measure(page, state.viewport ? { scope: "body *" } : {});
      // Pass state.hover (selectors) to verify interactive hover states under active themes.
      const hoverContrast = state.hover ? await measureHoverContrast(page, state.hover) : [];
      await page.screenshot({ path: path.join(out, `${state.name}-${width}.png`), fullPage: !state.viewport });
      report.push({ width, name: state.name, url: state.url, ...measured, hoverContrast, errors: errors() });
    } catch (error) {
      report.push({ width, name: state.name, url: state.url, failed: String(error).slice(0, 300), errors: errors() });
    }
    await context.close();
  }
}
await browser.close();
writeFileSync(path.join(out, flags.report || "states.json"), JSON.stringify(report, null, 2));
for (const r of report)
  console.log(
    [String(r.width).padStart(4), r.name.padEnd(28), r.failed ? `FAILED ${r.failed}` : `doc=${r.docHeight}`, r.pageOverflowX ? "OVERFLOW-X" : "", r.smallTextTotal ? `small=${r.smallTextTotal}` : "", r.clipped?.length ? `clipped=${r.clipped.length}` : "", r.contrastTotal ? `contrast=${r.contrastTotal}` : "", r.hoverContrast?.length ? `hoverContrast=${r.hoverContrast.length}` : "", r.occluded?.length ? `occluded=${r.occluded.length}` : "", r.errors?.length ? `errors=${r.errors.length}` : ""].filter(Boolean).join("  "),
  );
process.exitCode = report.some((r) => r.failed) ? 1 : 0;
