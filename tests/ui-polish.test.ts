import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("strict UI comparison distinguishes a filtered baseline from missing or mismatched evidence", t => {
  const dir = mkdtempSync(join(tmpdir(), "ui-polish-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = join(dir, "before.json");
  const after = join(dir, "after.json");
  const page = { name: "settings", account: "learner", width: 760, url: "/settings", finalPath: "/settings", readyOk: true, docHeight: 900 };
  const wide = { ...page, width: 1440 };
  writeFileSync(before, JSON.stringify([page, wide]));
  function compare(rows: object[], partial = true) {
    writeFileSync(after, JSON.stringify(rows));
    const run = spawnSync(process.execPath, [
      ".agents/skills/ui-polish/scripts/compare.mjs", before, after, "--strict", ...(partial ? ["--partial"] : []),
    ], { encoding: "utf8" });
    assert.ifError(run.error);
    return run.status;
  }
  assert.equal(compare([page, wide], false), 0);
  assert.equal(compare([page]), 0);
  assert.equal(compare([page], false), 1);
  assert.equal(compare([{ ...page, width: 1024 }]), 2);
  assert.equal(compare([page, page]), 2);
  for (const change of [{ account: "observer" }, { finalPath: "/login" }, { readyOk: false }, { pageOverflowX: true }]) {
    assert.equal(compare([wide, { ...page, ...change }]), 1);
  }
});
