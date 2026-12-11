import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { readAgentSettings } from "../lib/agent-settings-store";
import { AiFeedbackStore } from "../lib/ai-feedback";
import { TraceStore } from "../lib/agent-traces";
import { AocStore } from "../lib/aoc-store";
import { openNodeSqlite } from "../lib/db";
import type { SqlDatabase, SqlExecutor, SqlTransactionMode } from "../lib/db";
import { demoProblem } from "../lib/demo";
import { replay } from "../lib/recording";
import { ReviewFlags } from "../lib/review-flags";
import { AttemptStore } from "../lib/store";
import { captureSnapshot, parseSnapshot, replaceLibrary } from "../lib/snapshots";

const profiles = {
  small: { attempts: 8, sourceBytes: 1024, snapshotFiles: 2, events: 8 },
  typical: { attempts: 60, sourceBytes: 8192, snapshotFiles: 12, events: 24 },
  large: { attempts: 240, sourceBytes: 32768, snapshotFiles: 40, events: 64 },
};
type Profile = keyof typeof profiles;
const name = process.argv[2] ?? "typical";
if (!Object.hasOwn(profiles, name)) throw new Error("Choose small, typical, or large.");
const profile = profiles[name as Profile];
const root = mkdtempSync(path.join(os.tmpdir(), "cue2code-storage-baseline-"));
process.env.C2C_DATA_DIR = root;
process.env.C2C_SETTINGS_FILE = path.join(root, "settings.json");

let reads = 0, writes = 0, readBytes = 0;
const files: string[] = [];
const databases: SqlDatabase[] = [];
function instrument<T extends SqlExecutor>(db: T): T {
  return new Proxy(db, {
    get(target, key, receiver) {
      if (key === "transaction" && "transaction" in target) {
        const transaction = target.transaction as SqlDatabase["transaction"];
        return (fn: (tx: SqlExecutor) => Promise<unknown>, mode?: SqlTransactionMode) =>
          transaction.call(target, (tx) => fn(instrument(tx)), mode);
      }
      if (key === "get" || key === "all") {
        return async (sql: string, args?: Parameters<SqlExecutor["all"]>[1]) => {
          const result = await target[key](sql, args);
          reads++;
          readBytes += Buffer.byteLength(JSON.stringify(result) ?? "");
          return result;
        };
      }
      if (key === "run") {
        return (...args: Parameters<SqlExecutor["run"]>) => {
          writes++;
          return target.run(...args);
        };
      }
      if (key === "batch") {
        return (statements: Parameters<SqlExecutor["batch"]>[0]) => {
          writes += statements.length;
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, key, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
function open(name: string) {
  const filename = path.join(root, name + ".sqlite");
  const db = instrument(openNodeSqlite(filename));
  files.push(filename);
  databases.push(db);
  return db;
}
async function measure<T>(operation: string, fn: () => T | Promise<T>, samples = 5) {
  const measurements = [];
  let result!: T;
  for (let i = 0; i < samples; i++) {
    reads = writes = readBytes = 0;
    const started = performance.now();
    result = await fn();
    measurements.push({ ms: +(performance.now() - started).toFixed(2), reads, writes, readBytes });
  }
  measurements.sort((a, b) => a.ms - b.ms);
  console.log(JSON.stringify({ operation, ...measurements[Math.floor(samples / 2)] }));
  return result;
}
function source(index: number) {
  const marker = `// Synthetic solver fixture ${index}\n`;
  return marker + "// padding\n".repeat(Math.floor(profile.sourceBytes / 11));
}

try {
  const practice = await AttemptStore.open(open("practice"), false, { seedHistory: false });
  const sandbox = await AttemptStore.open(open("sandbox"), true, { seedHistory: false });
  const traces = await TraceStore.open(open("diagnostics"));
  const feedback = await AiFeedbackStore.open(traces);
  const flags = await ReviewFlags.open(traces, path.join(root, "screenshots"));
  const aoc = await AocStore.open(open("aoc"), path.join(root, "workspaces"));
  const restored = await AttemptStore.open(open("restored"), false, { seedHistory: false });
  let attemptId = "";
  let reportId = "";
  const startedAt = Date.now() - 300_000;
  console.log(JSON.stringify({ profile: name, ...profile, node: process.version, platform: process.platform, arch: process.arch, blobRequests: 0 }));

  await measure("seed practice and diagnostic profiles", async () => {
    for (let i = 0; i < profile.attempts; i++) {
      const problem = { ...demoProblem, titleSlug: `synthetic-${i}`, title: `Synthetic ${i}` };
      const attempt = await practice.create(problem, 60_000, false, startedAt);
      const edits = Array.from({ length: profile.events }, (_, eventIndex) => ({
        type: "edit" as const,
        seq: eventIndex + 1,
        at: startedAt + eventIndex + 1,
        version: eventIndex + 2,
        edits: [{ offset: 0, length: eventIndex === 0 ? attempt.source.length : 0,
          text: eventIndex === 0 ? source(i) : "// edit\n" }],
      }));
      await practice.append(attempt.id, edits, startedAt + profile.events + 10);
      await practice.transition(attempt.id, "finish", startedAt + profile.events + 20);
      attemptId ||= attempt.id;
      const trace = await traces.start({ role: "coach", kind: "workflow", attemptId: attempt.id, mode: "practice" });
      for (let event = 0; event < 6; event++) {
        await trace.event("result", { text: source(i) });
      }
      await trace.finish("succeeded");
      await feedback.upsert({
        sentiment: "good",
        target: {
          kind: "prescription-coach", interactionId: attempt.id,
          message: "Synthetic learner request", reply: source(i).slice(0, 8000),
        },
      }, { mode: () => "practice", settings: () => ({}) });
      const id = randomUUID();
      await flags.create({
        id, category: "UI / Layout", note: "Synthetic fixture",
        target: {
          kind: "page-report", url: "http://localhost/progress", capturedAt: startedAt,
          viewport: { width: 1200, height: 800 },
          pageContext: { attemptId: attempt.id, traceId: trace.id },
        },
      }, {
        attempt: () => practice.get(attempt.id), mode: () => "practice", settings: () => ({}),
      });
      reportId ||= id;
    }
  }, 1);

  await aoc.ensureProjectForDay(1, "java");
  for (let i = 0; i < profile.snapshotFiles; i++) {
    await aoc.putProjectFile(1, "java", `src/Fixture${i}.java`, source(i));
  }
  const snapshot = await measure("capture AoC snapshot", () => aoc.captureWorkspaceSnapshot(1, "java"), 1);
  await measure("capture unchanged AoC snapshot", () => aoc.captureWorkspaceSnapshot(1, "java"));
  const hydrated = await measure("restore AoC snapshot content", () => aoc.getSnapshot(snapshot.id));
  assert.ok(hydrated && Object.keys(hydrated.files).length >= profile.snapshotFiles);
  assert.equal((await measure("list attempts", () => practice.list())).length, profile.attempts);
  const attempt = await measure("reopen attempt", () => practice.get(attemptId));
  assert.equal(await measure("replay last sequence", () => replay(attempt, attempt.lastSeq)), attempt.source);
  await measure("list diagnostic summaries", () => flags.list());
  assert.equal((await measure("list attempt report overlays", () => flags.forAttempt(attemptId))).length, 1);
  await measure("open diagnostic bundle", () => flags.get(reportId));
  await measure("list feedback summaries", () => feedback.list());
  await measure("export feedback JSONL", () => feedback.exportJsonl());
  await measure("export completed traces", () => traces.export());
  const backup = await measure("export profile archive", () =>
    captureSnapshot(practice, sandbox, { settings: readAgentSettings(), browser: {}, pagesPreview: null }, "Synthetic baseline"), 3);
  await measure("parse archive and restore practice into fresh store", async () => {
    const verified = parseSnapshot(backup);
    await replaceLibrary(restored, verified.practice);
  }, 1);
  assert.equal((await restored.list()).length, profile.attempts);

  const payloads = [
    ["attempts", practice.db, "SELECT COUNT(*) AS rows, SUM(length(CAST(data AS BLOB))) AS bytes FROM attempts"],
    ["recording events", practice.db, "SELECT COUNT(*) AS rows, SUM(length(CAST(data AS BLOB))) AS bytes FROM events"],
    ["checkpoints", practice.db, "SELECT COUNT(*) AS rows, SUM(length(CAST(source AS BLOB))) AS bytes FROM checkpoints"],
    ["report bundles", traces.db, "SELECT COUNT(*) AS rows, SUM(length(CAST(bundle AS BLOB))) AS bytes FROM review_flags"],
    ["feedback bundles", traces.db, "SELECT COUNT(*) AS rows, SUM(length(CAST(bundle AS BLOB))) AS bytes FROM ai_feedback"],
    ["trace events", traces.db, "SELECT COUNT(*) AS rows, SUM(length(CAST(data AS BLOB))) AS bytes FROM agent_events"],
    ["AoC snapshot bodies", aoc.db, "SELECT COUNT(*) AS rows, SUM(length(CAST(content AS BLOB))) AS bytes FROM aoc_file_blobs"],
  ] as const;
  for (const [family, db, sql] of payloads) console.log(JSON.stringify({ family, ...(await db.get(sql)) }));
  for (const db of databases) await db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  for (const file of files) console.log(JSON.stringify({ file: path.basename(file), bytes: statSync(file).size }));
  console.log(JSON.stringify({ profileArchiveBytes: Buffer.byteLength(JSON.stringify(backup)) }));
} finally {
  await Promise.all(databases.map((db) => db.close()));
  rmSync(root, { recursive: true, force: true });
}
