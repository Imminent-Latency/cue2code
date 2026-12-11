import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createLocalSqliteStorageProvider, withStorageProvider } from "../lib/db";
import { GET, POST } from "../app/api/data/diagnostics/route";
import { TraceStore, traces } from "../lib/agent-traces";
import { AiFeedbackStore } from "../lib/ai-feedback";
import { NodeFsBlobStore } from "../lib/blob";
import { ArtifactUnavailableError, JsonArtifactStore } from "../lib/blob/json-artifact";
import { exportDiagnosticBundles, restoreDiagnosticBundles } from "../lib/diagnostic-bundle-archive";
import { diagnosticArtifacts, mirrorDiagnosticBundles } from "../lib/diagnostic-bundle-artifacts";
import { ReviewFlags } from "../lib/review-flags";

test("verified artifact references are content-addressed and reject cross-scope reads", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "c2c-artifact-reference-"));
  try {
    const blobs = new NodeFsBlobStore(root);
    const practice = new JsonArtifactStore(blobs, "profile-one:practice");
    const sandbox = new JsonArtifactStore(blobs, "profile-one:test");
    const otherProfile = new JsonArtifactStore(blobs, "profile-two:practice");
    const payload = JSON.stringify({ value: "synthetic".repeat(1000) });
    const ref = await practice.publish(payload);
    assert.equal(ref.encoding, "gzip");
    assert.ok(ref.length < ref.jsonLength);
    assert.deepEqual(await practice.publish(payload), ref);
    assert.equal(await practice.read(ref), payload);
    await assert.rejects(sandbox.read(ref), ArtifactUnavailableError);
    await assert.rejects(otherProfile.read(ref), ArtifactUnavailableError);
    await assert.rejects(practice.read({ ...ref, key: "../other.json" }), ArtifactUnavailableError);
    await blobs.delete(ref.key);
    await assert.rejects(practice.read(ref), ArtifactUnavailableError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mirror reports and feedback, fall back safely, and restore after deleting the source store", async () => {
  const sourceRoot = mkdtempSync(path.join(os.tmpdir(), "c2c-archive-source-"));
  const target = await TraceStore.open(":memory:");
  const file = path.join(sourceRoot, "diagnostics.sqlite");
  const source = await TraceStore.open(file);
  try {
    const reports = await ReviewFlags.open(source);
    const feedback = await AiFeedbackStore.open(source);
    const trace = await source.start({ role: "coach", kind: "workflow", mode: "practice" });
    await trace.event("result", { value: "synthetic fixture".repeat(1000) });
    await trace.finish("succeeded");
    const report = await reports.create({
      id: randomUUID(), category: "UI / Layout", note: "Fixture",
      target: {
        kind: "page-report", url: "http://localhost/agents", viewport: { width: 640, height: 480 },
        capturedAt: Date.now(), pageContext: { traceId: trace.id },
      },
    }, { mode: () => "practice", settings: () => ({}) });
    const feedbackInput = {
      sentiment: "good",
      target: { kind: "prescription-coach", interactionId: "fixture", message: "A question", reply: "An answer" },
    };
    const deps = { mode: () => "practice" as const, settings: () => ({}) };
    const [saved, concurrent] = await Promise.all([
      feedback.upsert(feedbackInput, deps),
      feedback.upsert({ ...feedbackInput, note: "First saved note" }, deps),
    ]);
    assert.equal(concurrent.id, saved.id);
    assert.equal((await feedback.get(saved.id)).note, "First saved note");
    const artifacts = diagnosticArtifacts(source)!;
    assert.ok(artifacts);
    const unavailableBlobs = new NodeFsBlobStore(path.join(sourceRoot, "permission-fixture"));
    unavailableBlobs.put = async () => { throw Object.assign(new Error("Denied"), { code: "EACCES" }); };
    const unavailable = new JsonArtifactStore(unavailableBlobs, "isolated-fixture");
    const failed = await mirrorDiagnosticBundles(source.db, unavailable, "reports", {
      limit: 1, apply: true,
    });
    assert.deepEqual(failed.failures, [{ id: report.id, reason: "verification" }]);
    assert.equal(await source.db.get("SELECT 1 FROM review_flag_bundle_artifacts"), undefined);
    assert.deepEqual((await reports.get(report.id)).bundle, report.bundle);

    for (const family of ["reports", "feedback"] as const) {
      const dryRun = await mirrorDiagnosticBundles(source.db, artifacts, family, { limit: 1 });
      assert.equal(dryRun.eligibleRows, 1);
      assert.equal(dryRun.mirroredRows, 0);
      const result = await mirrorDiagnosticBundles(source.db, artifacts, family, { limit: 1, apply: true });
      assert.equal(result.mirroredRows, 1);
      assert.deepEqual(result.failures, []);
    }
    const ref = JSON.parse((await source.db.get<{ artifactRef: string }>(
      "SELECT artifactRef FROM review_flag_bundle_artifacts WHERE flagId=?", [report.id],
    ))!.artifactRef);
    const blobs = new NodeFsBlobStore(file + ".artifacts");
    await blobs.put(ref.key, Buffer.from("corrupt"), "application/gzip");
    assert.deepEqual((await reports.get(report.id)).bundle, report.bundle);
    await mirrorDiagnosticBundles(source.db, artifacts, "reports", { limit: 1, apply: true });

    // Simulate the mixed-format state without authorizing inline cleanup.
    await source.db.run("UPDATE review_flags SET bundle='null' WHERE id=?", [report.id]);
    assert.deepEqual((await reports.get(report.id)).bundle, report.bundle);
    assert.equal((await feedback.get(saved.id)).note, "First saved note");
    const revised = await feedback.upsert({ ...feedbackInput, sentiment: "poor", note: "Updated" }, deps);
    assert.equal(revised.id, saved.id);
    assert.equal((await feedback.get(saved.id)).note, "Updated");
    assert.equal(JSON.parse(await feedback.exportJsonl()).sentiment, "poor");

    await source.clear(trace.id);
    const archived = await exportDiagnosticBundles(source, "practice");
    assert.ok(!JSON.stringify(archived).includes(ref.key));
    await source.close();
    rmSync(sourceRoot, { recursive: true, force: true });

    await assert.rejects(restoreDiagnosticBundles(target, "test", archived), /scope/);
    await assert.rejects(restoreDiagnosticBundles(target, "practice", { ...archived, sha256: "0".repeat(64) }), /checksum/);
    assert.deepEqual(await restoreDiagnosticBundles(target, "practice", archived, { dryRun: true }), { reports: 1, feedback: 1 });
    await restoreDiagnosticBundles(target, "practice", archived);
    const restoredReports = await ReviewFlags.open(target);
    const restoredFeedback = await AiFeedbackStore.open(target);
    assert.equal((await restoredReports.get(report.id)).traceCount, 1);
    assert.deepEqual((await restoredReports.get(report.id)).bundle.traces, report.bundle.traces);
    assert.equal((await restoredFeedback.get(saved.id)).sentiment, "poor");
    await assert.rejects(restoreDiagnosticBundles(target, "practice", archived), /empty profile/);
  } finally {
    await source.close();
    await target.close();
    rmSync(sourceRoot, { recursive: true, force: true });
  }
});

test("Settings previews and restores scoped archives without replacing records", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "c2c-settings-diagnostics-"));
  const provider = (scopeId: string) =>
    createLocalSqliteStorageProvider((kind) => path.join(root, `${scopeId}-${kind}.sqlite`), { scopeId });
  const from = provider("from");
  const to = provider("to");
  const unrelated = provider("unrelated");
  const headers = { host: "127.0.0.1:4318", "Content-Type": "application/json" };
  const seedReport = (reports: ReviewFlags, note: string, id: string = randomUUID()) =>
    reports.create({
      id, category: "UI / Layout", note,
      target: {
        kind: "page-report", url: "http://127.0.0.1:4318/Settings",
        viewport: { width: 640, height: 480 }, capturedAt: Date.now(),
      },
    }, { mode: () => "practice", settings: () => ({}) });
  try {
    const [archive, original, additional] = await withStorageProvider(from, async () => {
      const reports = await ReviewFlags.open(await traces("practice"));
      const original = await seedReport(reports, "Source report");
      const additional = await seedReport(reports, "Additional report");
      await (await AiFeedbackStore.open(await traces("practice"))).upsert({
        sentiment: "good",
        target: {
          kind: "prescription-coach", interactionId: "settings-fixture",
          message: "Question", reply: "Answer",
        },
      }, { mode: () => "practice", settings: () => ({}) });
      const response = await GET(new Request(
        "http://127.0.0.1:4318/api/data/diagnostics?scope=practice", { headers },
      ));
      assert.equal(response.status, 200);
      assert.match(response.headers.get("Content-Disposition") ?? "", /practice-diagnostics\.json/);
      return [await response.text(), original, additional] as const;
    });
    const restore = (scope: "practice" | "test", token?: string) => POST(new Request(
      `http://127.0.0.1:4318/api/data/diagnostics?scope=${scope}${token ? `&token=${token}` : ""}`,
      { method: "POST", headers, body: archive },
    ));

    await withStorageProvider(to, async () => {
      const testReports = await ReviewFlags.open(await traces("test"));
      await seedReport(testReports, "Test report");
      const reports = await ReviewFlags.open(await traces("practice"));
      assert.equal((await reports.list()).total, 0);
      assert.equal((await restore("test")).status, 400);

      const preview = await (await restore("practice")).json();
      assert.equal(preview.reports, 2);
      assert.equal(preview.feedback, 1);
      assert.equal((await reports.list()).total, 0);
      const switched = await withStorageProvider(unrelated, () => restore("practice", preview.token));
      assert.equal(switched.status, 400);

      await seedReport(reports, "Destination report", original.id);
      assert.equal((await restore("practice", preview.token)).status, 400);
      const refreshed = await (await restore("practice")).json();
      assert.equal(refreshed.reports, 1);
      assert.equal(refreshed.skipped, 1);
      const db = (await traces("practice")).db;
      await db.exec(`CREATE TRIGGER stop_feedback_restore BEFORE INSERT ON ai_feedback
        BEGIN SELECT RAISE(ABORT,'artificial failure'); END`);
      assert.equal((await restore("practice", refreshed.token)).status, 400);
      await assert.rejects(reports.get(additional.id), /not found/);
      await db.exec("DROP TRIGGER stop_feedback_restore");
      assert.equal((await restore("practice", refreshed.token)).status, 200);
      assert.equal((await reports.get(original.id)).note, "Destination report");
      assert.equal((await reports.get(additional.id)).note, "Additional report");
      assert.equal((await (await AiFeedbackStore.open(await traces("practice"))).list()).total, 1);
      assert.equal((await (await AiFeedbackStore.open(await traces("test"))).list()).total, 0);
      assert.equal((await testReports.list()).total, 1);
    });
  } finally {
    await Promise.all([from, to, unrelated].map((value) => value.closeScope?.(value.scopeId!)));
    rmSync(root, { recursive: true, force: true });
  }
});
