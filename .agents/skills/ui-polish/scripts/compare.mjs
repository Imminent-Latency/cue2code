// Compare a walk against its baseline: page heights, pages gained or lost, and every probe.
//
//   node .agents/skills/ui-polish/scripts/compare.mjs .local/ui-qa/baseline .local/ui-qa/after
//
//   --tolerance <px>  height changes at or under this are not listed (default 40)
//   --partial         the after walk was filtered with --only, so pages missing from it are not lost
//   --strict          exit nonzero on regressions or incomplete comparisons
//
// Either argument may be a folder of reports or one report file. A polish pass should end with
// no probe worse than its baseline and every height change explained in the report.
import { fail, loadRows, parseArgs } from "./lib.mjs";

const { flags, positional } = parseArgs();
if (positional.length !== 2) fail("Usage: compare.mjs <baseline folder or report> <after folder or report> [--tolerance 40] [--partial] [--strict]");
const tolerance = Number(flags.tolerance ?? 40);
const [before, after] = await Promise.all(positional.map((p) => loadRows([p])));
if (!before.length || !after.length) fail("One of the two reports has no rows.");

const key = (r) => `${r.name}@${r.width}`;
const index = (rows) => new Map(rows.map((r) => [key(r), r]));
const a = index(before);
const b = index(after);
if (a.size !== before.length || b.size !== after.length) fail("Duplicate page and width. Compare one run at a time.");
const height = (r) => r.mainScrollHeight ?? r.docHeight;
const sum = (list) => (list ?? []).reduce((n, [, count]) => n + count, 0);
// Every probe as a number, higher is worse.
const probes = {
  failed: (r) => (r.failed ? 1 : 0),
  overflow: (r) => (r.pageOverflowX ? 1 : 0),
  smallText: (r) => r.smallTextTotal || 0,
  clipped: (r) => r.clipped?.length || 0,
  sideways: (r) => r.sideways?.length || 0,
  heavy: (r) => sum(r.heavy),
  offScale: (r) => sum(r.offScale),
  tiny: (r) => sum(r.tiny),
  contrast: (r) => r.contrastTotal || 0,
  occluded: (r) => r.occluded?.length || 0,
  errors: (r) => r.errors?.length || 0,
  notReady: (r) => (r.readyOk === false ? 1 : 0),
};

const onlyBefore = [...a.keys()].filter((k) => !b.has(k));
const onlyAfter = [...b.keys()].filter((k) => !a.has(k));
const matched = [...a.keys()].filter((k) => b.has(k));
console.log(`baseline ${before.length} renders, after ${after.length} renders, ${matched.length} in both`);
if (onlyBefore.length && !flags.partial) console.log(`\nonly in baseline (${onlyBefore.length}): ${onlyBefore.slice(0, 30).join(", ")}${onlyBefore.length > 30 ? " …" : ""}\n  A page missing from the after walk was lost, unless that walk was filtered; then pass --partial.`);
if (onlyAfter.length) console.log(`\nonly in after (${onlyAfter.length}): ${onlyAfter.slice(0, 30).join(", ")}`);

// Filtered runs may omit baseline pages. Every remaining pair still needs
// the same role and destination, even if both renders passed their probes.
const invalid = [];
const shared = [];
for (const k of matched) {
  const x = a.get(k);
  const y = b.get(k);
  const changed = ["account", "url", "finalPath", "status", "theme"].filter((field) => x[field] !== y[field]);
  if (changed.length) invalid.push(k + " changed " + changed.join(", "));
  else if (x.failed || y.failed || x.readyOk === false || y.readyOk === false) invalid.push(k + " failed or was not ready");
  else shared.push(k);
}
if (invalid.length) console.log("Incomparable renders:\n" + invalid.join("\n"));
if (!shared.length) fail("No comparable renders. Check page names, roles, routes and widths.");
const heights = [];
for (const k of shared) {
  const [x, y] = [a.get(k), b.get(k)];
  const delta = height(y) - height(x);
  if (Math.abs(delta) > tolerance) heights.push({ k, from: height(x), to: height(y), delta });
}
heights.sort((p, q) => Math.abs(q.delta) - Math.abs(p.delta));
console.log(`\nheight changes over ${tolerance}px: ${heights.length || "none"}`);
for (const h of heights) console.log(`  ${h.k.padEnd(40)} ${String(h.from).padStart(6)} → ${String(h.to).padStart(6)}  ${h.delta > 0 ? "+" : ""}${h.delta}`);

const worse = [];
const better = [];
for (const k of shared) {
  const [x, y] = [a.get(k), b.get(k)];
  for (const [name, read] of Object.entries(probes)) {
    const [from, to] = [read(x), read(y)];
    if (to > from) worse.push(`  ${k.padEnd(40)} ${name} ${from} → ${to}`);
    else if (to < from) better.push(`  ${k.padEnd(40)} ${name} ${from} → ${to}`);
  }
}
console.log(`\nworse than baseline: ${worse.length || "none"}`);
for (const line of worse.slice(0, 80)) console.log(line);
console.log(`\nbetter than baseline: ${better.length || "none"}`);
for (const line of better.slice(0, 80)) console.log(line);

// Totals over the renders both walks have, so a page added or removed does not skew them.
console.log("\ntotals over shared renders (baseline → after):");
for (const [name, read] of Object.entries(probes)) {
  const from = shared.reduce((n, k) => n + read(a.get(k)), 0);
  const to = shared.reduce((n, k) => n + read(b.get(k)), 0);
  console.log(`  ${name.padEnd(10)} ${String(from).padStart(5)} → ${String(to).padStart(5)}${to > from ? "   worse" : to < from ? "   better" : ""}`);
}
const regressions = worse.length + invalid.length + (flags.partial ? onlyAfter.length : onlyBefore.length);
console.log(`\n${regressions ? `${regressions} to explain or fix` : "nothing worse than the baseline"}; ${heights.length} height change${heights.length === 1 ? "" : "s"} to explain.`);
if (flags.strict && regressions) process.exitCode = 1;
