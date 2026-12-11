import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  getPublishedEvalSnapshot,
  getPublishedLeaderboard,
  getPublishedModelHints,
  PUBLISHED_EVAL_MODES,
} from "../lib/eval-benchmarks";
import { collectEvalModelHints } from "../lib/eval-model-hints";
import { isEvalSuiteEnabled, withPlatformContext } from "../lib/platform";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

test("isEvalSuiteEnabled defaults to false, opts in via C2C_ENABLE_EVAL_SUITE, and respects capability overrides", async () => {
  const prev = process.env.C2C_ENABLE_EVAL_SUITE;
  const prevLegacy = process.env.DUO_ENABLE_EVAL_SUITE;
  delete process.env.C2C_ENABLE_EVAL_SUITE;
  delete process.env.DUO_ENABLE_EVAL_SUITE;

  try {
    assert.equal(isEvalSuiteEnabled(), false);

    process.env.C2C_ENABLE_EVAL_SUITE = "1";
    assert.equal(isEvalSuiteEnabled(), true);

    await withPlatformContext({ capabilities: { evalSuite: false } }, () => {
      assert.equal(isEvalSuiteEnabled(), false);
    });

    delete process.env.C2C_ENABLE_EVAL_SUITE;
    await withPlatformContext({ capabilities: { evalSuite: true } }, () => {
      assert.equal(isEvalSuiteEnabled(), true);
    });
  } finally {
    if (prev === undefined) delete process.env.C2C_ENABLE_EVAL_SUITE;
    else process.env.C2C_ENABLE_EVAL_SUITE = prev;
    if (prevLegacy === undefined) delete process.env.DUO_ENABLE_EVAL_SUITE;
    else process.env.DUO_ENABLE_EVAL_SUITE = prevLegacy;
  }
});

test("published benchmark snapshot covers all 8 modes with zero local-path leaks", () => {
  const snapshot = getPublishedEvalSnapshot();
  assert.equal(snapshot.schemaVersion, 1);
  assert.ok(snapshot.summary.totalBenchmarkedModels >= 20);
  assert.equal(snapshot.summary.totalModes, 8);
  assert.ok(snapshot.recommendedByRole.length >= 5);
  assert.ok(Object.keys(snapshot.modelHints).length >= 20);

  for (const mode of PUBLISHED_EVAL_MODES) {
    const board = getPublishedLeaderboard(mode);
    assert.equal(board.mode, mode);
    assert.ok(board.totalCases > 0, `expected fixtures for ${mode}`);
    assert.ok(board.models.length >= 10, `expected models for ${mode}`);
  }

  const rawJson = JSON.stringify(snapshot);
  assert.equal(/\/Users\//.test(rawJson), false);
  assert.equal(/\.local\//.test(rawJson), false);
});

test("collectEvalModelHints falls back to published snapshot when eval suite is disabled", async () => {
  const emptyDir = mkdtempSync(path.join(tmpdir(), "c2c-empty-evals-"));
  const prevEvals = process.env.C2C_EVALS_DIR;
  process.env.C2C_EVALS_DIR = emptyDir;

  try {
    await withPlatformContext({ capabilities: { evalSuite: false } }, () => {
      const hints = collectEvalModelHints();
      const published = getPublishedModelHints();
      assert.equal(Object.keys(hints).length, Object.keys(published).length);
      assert.ok(Object.keys(hints).length > 0);
    });
  } finally {
    if (prevEvals === undefined) delete process.env.C2C_EVALS_DIR;
    else process.env.C2C_EVALS_DIR = prevEvals;
    rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("catch-all App Router gates /evals routes when evalSuite capability is disabled", () => {
  const src = readFileSync(path.join(ROOT, "app/[...slug]/page.tsx"), "utf8");
  assert.match(src, /isEvalSuiteEnabled/);
  assert.match(src, /route\.view === "evals"/);
  assert.match(src, /notFound\(\)/);
});
