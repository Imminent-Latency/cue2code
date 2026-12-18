// One row per page across widths, then every probe aggregated over the whole walk.
//
//   node .agents/skills/ui-polish/scripts/summary.mjs .local/ui-qa/baseline [more folders or report files]
//
// The height column is the main column's scroll height where the page has one, else the document height.
import { fail, loadRows, parseArgs } from "./lib.mjs";

const { positional } = parseArgs();
if (!positional.length) fail("Usage: summary.mjs <folder or report.json> [...]");
const rows = await loadRows(positional);
if (!rows.length) fail("No report rows found.");

const names = [...new Set(rows.map((r) => r.name))];
const widths = [...new Set(rows.map((r) => r.width))].sort((a, b) => b - a);
const height = (r) => r.mainScrollHeight ?? r.docHeight;
const where = (set, n = 4) => `[${[...set].slice(0, n).join(", ")}${set.size > n ? ` +${set.size - n}` : ""}]`;

console.log(`pages ${names.length}, renders ${rows.length}, widths ${widths.join("/")}`);
console.log("page".padEnd(34), widths.map((w) => String(w).padStart(6)).join(" "));
for (const name of names) {
  const cells = widths.map((w) => {
    const r = rows.find((x) => x.name === name && x.width === w);
    return (!r ? "-" : r.failed ? "FAIL" : String(height(r))).padStart(6);
  });
  const flags = new Set();
  for (const r of rows.filter((x) => x.name === name)) {
    if (r.failed) flags.add(`FAILED@${r.width}`);
    if (r.pageOverflowX) flags.add(`overflow@${r.width}`);
    if (r.smallTextTotal) flags.add(`small=${r.smallTextTotal}@${r.width}`);
    if (r.clipped?.length) flags.add(`clipped=${r.clipped.length}@${r.width}`);
    if (r.sideways?.length) flags.add(`sideways@${r.width}`);
    if (r.contrastTotal) flags.add(`contrast=${r.contrastTotal}@${r.width}`);
    if (r.occluded?.length) flags.add(`occluded=${r.occluded.length}@${r.width}`);
    if (r.errors?.length) flags.add(`err@${r.width}`);
    if (r.status && r.status !== 200) flags.add(`st=${r.status}`);
    if (r.readyOk === false) flags.add(`notready@${r.width}`);
    if (r.bridgeGate) flags.add("bridge-gate");
    if (r.finalPath && r.url && !r.url.startsWith(r.finalPath)) flags.add(`→${r.finalPath}`);
  }
  console.log(name.padEnd(34), cells.join(" "), " ", [...flags].join(" "));
}

const totals = {
  failed: rows.filter((r) => r.failed).length,
  overflow: rows.filter((r) => r.pageOverflowX).length,
  smallText: rows.reduce((n, r) => n + (r.smallTextTotal || 0), 0),
  clipped: rows.reduce((n, r) => n + (r.clipped?.length || 0), 0),
  sideways: rows.reduce((n, r) => n + (r.sideways?.length || 0), 0),
  heavy: rows.reduce((n, r) => n + (r.heavy ?? []).reduce((a, [, c]) => a + c, 0), 0),
  offScale: rows.reduce((n, r) => n + (r.offScale ?? []).reduce((a, [, c]) => a + c, 0), 0),
  tiny: rows.reduce((n, r) => n + (r.tiny ?? []).reduce((a, [, c]) => a + c, 0), 0),
  contrast: rows.reduce((n, r) => n + (r.contrastTotal || 0), 0),
  occluded: rows.reduce((n, r) => n + (r.occluded?.length || 0), 0),
  errors: rows.reduce((n, r) => n + (r.errors?.length || 0), 0),
};
console.log(`\ntotals: ${Object.entries(totals).map(([k, v]) => `${k}=${v}`).join("  ")}`);

for (const key of ["smallText", "heavy", "offScale", "tiny"]) {
  const bag = {};
  for (const r of rows) for (const [k, n] of r[key] ?? []) ((bag[k] ??= { n: 0, pages: new Set() }), (bag[k].n += n), bag[k].pages.add(r.name));
  const lines = Object.entries(bag).sort((a, b) => b[1].n - a[1].n).slice(0, 40);
  console.log(`\n${key}:${lines.length ? "" : " none"}`);
  for (const [k, v] of lines) console.log(`  ${String(v.n).padStart(4)}  ${k}   ${where(v.pages)}`);
}

const section = (title, bag) => {
  const entries = Object.entries(bag);
  console.log(`\n${title}:${entries.length ? "" : " none"}`);
  for (const [k, set] of entries) console.log(`  ${k}   ${where(set, 5)}`);
};
const clipped = {};
for (const r of rows) for (const c of r.clipped ?? []) (clipped[c] ??= new Set()).add(`${r.name}@${r.width}`);
section("clipped", clipped);
const sideways = {};
for (const r of rows) for (const [c, cw, sw] of r.sideways ?? []) (sideways[`${c} ${cw}→${sw}`] ??= new Set()).add(`${r.name}@${r.width}`);
section("sideways", sideways);
const contrast = {};
for (const r of rows) for (const c of r.contrast ?? []) (contrast[`${c.text} (${c.ratio}:1 ${c.fg} on ${c.bg})`] ??= new Set()).add(`${r.name}@${r.width}`);
section("contrast", contrast);
const occluded = {};
for (const r of rows) for (const o of r.occluded ?? []) (occluded[`${o.target} covered by ${o.by}`] ??= new Set()).add(`${r.name}@${r.width}`);
section("occluded", occluded);
const errors = {};
for (const r of rows) for (const e of r.errors ?? []) (errors[e.slice(0, 160)] ??= new Set()).add(`${r.name}@${r.width}`);
section("errors", errors);
const writes = {};
for (const r of rows) for (const w of r.blockedWrites ?? []) (writes[w] ??= new Set()).add(r.name);
section("writes answered 409", writes);

const families = {};
for (const r of rows) for (const [k, n] of Object.entries(r.families ?? {})) families[k] = (families[k] || 0) + n;
console.log("\nfamilies:", JSON.stringify(families));

// A page that reads exactly the viewport height where it should be taller was probably shot mid-load.
const suspect = rows.filter((r) => !r.failed && r.docHeight === 900 && r.mainScrollHeight === undefined).map((r) => `${r.name}@${r.width}`);
if (suspect.length) console.log(`\ncheck by eye (document is exactly one viewport tall and has no main column): ${suspect.slice(0, 12).join(", ")}`);
