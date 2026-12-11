import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { TraceStore } from "../lib/agent-traces";
import { AocStore } from "../lib/aoc-store";
import { NodeFsBlobStore } from "../lib/blob";
import { JsonArtifactStore, type JsonArtifactReference } from "../lib/blob/json-artifact";
import { demoProblem } from "../lib/demo";
import { replay } from "../lib/recording";
import { AttemptStore } from "../lib/store";
import { captureLibrary, replaceLibrary } from "../lib/snapshots";
import type { EvidenceEvent } from "../lib/types";

const root = mkdtempSync(path.join(os.tmpdir(), "cue2code-storage-trials-"));
process.env.C2C_DATA_DIR = root;
const blobs = new NodeFsBlobStore(path.join(root, "artifacts"));
const rawGet = blobs.get.bind(blobs);
let objectReads = 0;
blobs.get = (key) => {
  objectReads++;
  return rawGet(key);
};
const artifacts = new JsonArtifactStore(blobs, "synthetic-archive-trials");

function reportBytes(layout: string, inline: unknown, references: JsonArtifactReference[] = []) {
  const objects = new Map(references.map((ref) => [ref.key, ref.length]));
  console.log(JSON.stringify({
    layout,
    inlineBytes: inline ? Buffer.byteLength(JSON.stringify(inline)) : 0,
    objectCount: objects.size,
    objectBytes: [...objects.values()].reduce((sum, length) => sum + length, 0),
  }));
}

async function trial<T>(operation: string, fn: () => Promise<T> | T, verify: (value: T) => void) {
  verify(await fn());
  const results = [];
  for (let i = 0; i < 21; i++) {
    objectReads = 0;
    const start = performance.now();
    const value = await fn();
    results.push({ elapsed: performance.now() - start, objectReads });
    verify(value);
  }
  results.sort((a, b) => a.elapsed - b.elapsed);
  console.log(JSON.stringify({
    operation,
    medianMs: +results[10].elapsed.toFixed(3),
    p95Ms: +results[19].elapsed.toFixed(3),
    objectReads: results[10].objectReads,
  }));
}

const pack = (value: unknown) => artifacts.publish(JSON.stringify(value));
const unpack = async <T>(ref: JsonArtifactReference) => JSON.parse(await artifacts.read(ref)) as T;

function chunks<T>(values: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(values.length / size) }, (_unused, index) =>
    values.slice(index * size, (index + 1) * size),
  );
}
function source(seed: string, lines: number) {
  return Array.from({ length: lines }, (_, index) => {
    const detail = createHash("sha256").update(`${seed}:${index}`).digest("hex").slice(0, 20);
    return `// Synthetic fixture ${seed} line ${index}\nint value${index} = ${index % 256}; // ${detail}\n`;
  }).join("");
}

const trace = await TraceStore.open(path.join(root, "diagnostics.sqlite"));
const aoc = await AocStore.open(path.join(root, "aoc.sqlite"), path.join(root, "workspaces"));
const practice = await AttemptStore.open(path.join(root, "practice.sqlite"), false, { seedHistory: false });
try {
  console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch }));
  const workflow = await trace.start({ role: "coach", kind: "workflow", mode: "practice" });
  const child = await trace.start({ role: "coach", kind: "model", mode: "practice" }, workflow);
  for (let index = 0; index < 96; index++) {
    const span = index % 2 ? child : workflow;
    await span.event("result", { message: source(`run-${index}`, 75) });
  }
  await child.finish("succeeded");
  await workflow.finish("succeeded");
  const complete = await trace.export(workflow.id);
  assert.ok(complete.runs.every((run) => run.status === "succeeded" && run.endedAt !== null));
  const tracePack = await pack(complete.runs);
  const { segmentIndex, traceSegments } = await (async () => {
    const indexed = [];
    const refs = [];
    for (const run of complete.runs) {
      const { events, ...summary } = run;
      const blocks = [];
      for (const batch of chunks(events, 16)) {
        const ref = await pack(batch);
        blocks.push({ first: batch[0].seq, last: batch.at(-1)!.seq, ref });
        refs.push(ref);
      }
      indexed.push({ summary, blocks });
    }
    return { segmentIndex: indexed, traceSegments: refs };
  })();
  type Run = (typeof complete.runs)[number];
  const decodeRun = async (indexed: (typeof segmentIndex)[number]): Promise<Run> => ({
    ...indexed.summary,
    events: (await Promise.all(indexed.blocks.map((block) => unpack<Run["events"]>(block.ref)))).flat(),
  });
  reportBytes("trace-inline", complete.runs);
  reportBytes("trace-family", undefined, [tracePack]);
  reportBytes("trace-per-run-segments", segmentIndex, traceSegments);
  const verifyRuns = (runs: Run[]) => assert.deepEqual(runs, complete.runs);
  await trial("trace family SQLite", async () => (await trace.export(workflow.id)).runs, verifyRuns);
  await trial("trace family packed", () => unpack<Run[]>(tracePack), verifyRuns);
  await trial("trace family segmented", () => Promise.all(segmentIndex.map(decodeRun)), verifyRuns);
  const childIndex = segmentIndex.find((entry) => entry.summary.id === child.id)!;
  await trial("trace child packed", async () => (await unpack<Run[]>(tracePack)).find((run) => run.id === child.id),
    (run) => assert.deepEqual(run, complete.runs.find((item) => item.id === child.id)));
  await trial("trace child segmented", () => decodeRun(childIndex),
    (run) => assert.deepEqual(run, complete.runs.find((item) => item.id === child.id)));
  await trace.clear(workflow.id);
  verifyRuns(await unpack<Run[]>(tracePack));

  await aoc.ensureProjectForDay(1, "java");
  await aoc.putProjectFile(1, "java", "input.txt", "synthetic private input");
  for (let index = 0; index < 40; index++) {
    await aoc.putProjectFile(1, "java", `src/Fixture${index}.java`,
      source(`aoc-${index}`, index % 4 === 0 ? 480 : 18));
  }
  const snapshot = await aoc.captureWorkspaceSnapshot(1, "java");
  const hydrated = (await aoc.getSnapshot(snapshot.id))!;
  assert.ok(!("input.txt" in hydrated.files));
  const entries = Object.entries(hydrated.files);
  const files = await Promise.all(entries.map(async ([file, content]) => [file, await pack(content)] as const));
  const allFiles = await pack(hydrated.files);
  const smallFiles = Object.fromEntries(entries.filter(([, content]) => Buffer.byteLength(content) < 8192));
  const largeFiles = await pack(Object.fromEntries(entries.filter(([, content]) => Buffer.byteLength(content) >= 8192)));
  reportBytes("AoC-inline", hydrated.files);
  reportBytes("AoC-file-objects", files, files.map(([, ref]) => ref));
  reportBytes("AoC-packed", undefined, [allFiles]);
  reportBytes("AoC-hybrid", smallFiles, [largeFiles]);
  const verifyFiles = (files: Record<string, string>) => assert.deepEqual(files, hydrated.files);
  await trial("AoC hydrate SQLite", async () => (await aoc.getSnapshot(snapshot.id))!.files, verifyFiles);
  await trial("AoC hydrate per-file objects", async () => Object.fromEntries(
    await Promise.all(files.map(async ([file, ref]) => [file, await unpack<string>(ref)])),
  ), verifyFiles);
  await trial("AoC hydrate packed snapshot", () => unpack<Record<string, string>>(allFiles), verifyFiles);
  await trial("AoC hydrate hybrid", async () => ({ ...smallFiles, ...await unpack<Record<string, string>>(largeFiles) }), verifyFiles);

  const start = Date.now();
  const attempt = await practice.create(demoProblem, 90_000, false, start);
  const scripted: EvidenceEvent[] = [];
  const expected = new Map<number, string>([[0, attempt.source]]);
  let text = attempt.source;
  let version = attempt.version;
  for (let seq = 1; seq <= 600; seq++) {
    let event: EvidenceEvent;
    if (seq === 101 || seq === 151) {
      event = { seq, at: start + seq, type: seq === 101 ? "pause" : "resume" };
    } else if (seq > 101 && seq < 151) {
      event = { seq, at: start + seq, type: "pause-activity" };
    } else {
      const edit = { offset: text.length, length: 0, text: `// 🧪 ${seq} 雪\n` };
      event = { seq, at: start + seq, type: "edit", version: ++version, edits: [edit] };
      text += edit.text;
    }
    expected.set(seq, text);
    scripted.push(event);
  }
  await practice.append(attempt.id, scripted, start + 1000);
  await practice.transition(attempt.id, "finish", start + 2000);
  await practice.recordContinuation(attempt.id, {
    id: "post-seal-continuation",
    date: new Date(start).toISOString().slice(0, 10),
    minutes: 3,
    note: "Synthetic continuation",
  }, start + 3000);
  const saved = await practice.get(attempt.id);
  const segments: Array<{ first: number; last: number; ref: JsonArtifactReference }> = [];
  for (const block of chunks(saved.events, 64)) {
    segments.push({ first: block[0].seq, last: block.at(-1)!.seq, ref: await pack(block) });
  }
  const seek = async (seq: number) => {
    const checkpoint = saved.checkpoints.findLast((item) => item.seq <= seq);
    const after = checkpoint?.seq ?? 0;
    const events = (await Promise.all(segments
      .filter((segment) => segment.last > after && segment.first <= seq)
      .map((segment) => unpack<EvidenceEvent[]>(segment.ref)))).flat();
    return replay({ ...saved, events, checkpoints: checkpoint ? [checkpoint] : [] }, seq);
  };
  for (let seq = 0; seq <= saved.lastSeq; seq++) {
    assert.equal(await seek(seq), expected.get(seq));
  }
  reportBytes("practice-inline", { events: saved.events, checkpoints: saved.checkpoints });
  reportBytes("practice-segmented", { segments, checkpoints: saved.checkpoints }, segments.map((s) => s.ref));
  await trial("practice reopened seek SQLite", async () => replay(await practice.get(attempt.id), 417),
    (code) => assert.equal(code, expected.get(417)));
  await trial("practice hydrated seek SQLite", () => replay(saved, 417),
    (code) => assert.equal(code, expected.get(417)));
  await trial("practice bounded segment seek", () => seek(417),
    (code) => assert.equal(code, expected.get(417)));
  const restoreOrderedEvents = async () =>
    (await Promise.all(segments.map(({ ref }) => unpack<EvidenceEvent[]>(ref)))).flat();
  await trial("practice restore all ordered segments", restoreOrderedEvents,
    (events) => assert.deepEqual(events, saved.events));

  const restoredPractice = await AttemptStore.open(path.join(root, "restored.sqlite"), false, {
    seedHistory: false,
  });
  try {
    const portable = await captureLibrary(practice);
    portable.attempts[0].events = await restoreOrderedEvents();
    await replaceLibrary(restoredPractice, portable);
    const restored = await restoredPractice.get(attempt.id);
    assert.deepEqual(restored.pauses, saved.pauses);
    assert.deepEqual(restored.workSegments, saved.workSegments);
    assert.equal(replay(restored, restored.lastSeq), saved.source);
  } finally {
    await restoredPractice.close();
  }
} finally {
  await Promise.all([trace.close(), aoc.close(), practice.close()]);
  rmSync(root, { recursive: true, force: true });
}
