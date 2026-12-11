import { createHash } from "node:crypto";
import { z } from "zod";
import { redact, type TraceStore } from "./agent-traces";
import { AiFeedbackStore } from "./ai-feedback";
import { diagnosticArtifacts, readDiagnosticBundle } from "./diagnostic-bundle-artifacts";
import { stripVerbatimProblemContentDeep } from "./problem-content";
import { ReviewFlags } from "./review-flags";

const id = z.string().uuid();
const timestamp = z.number().int().nonnegative();
const reportSchema = z.object({
  id,
  createdAt: timestamp,
  status: z.enum(["open", "resolved"]),
  requestHash: z.string().regex(/^[0-9a-f]{64}$/),
  summary: z.string(),
  bundle: z.string(),
});
const feedbackSchema = z.object({
  id,
  subjectKey: z.string().min(1),
  createdAt: timestamp,
  updatedAt: timestamp,
  kind: z.string(),
  sentiment: z.enum(["great", "good", "mixed", "poor"]),
  score: z.number().int().min(1).max(4),
  attemptId: id.nullable(),
  summary: z.string(),
  bundle: z.string(),
});
const archiveDataSchema = z.object({
  version: z.literal(1),
  format: z.literal("cue2code-diagnostic-bundles"),
  scope: z.enum(["practice", "test"]),
  reports: z.array(reportSchema),
  feedback: z.array(feedbackSchema),
});
const archiveSchema = archiveDataSchema.extend({ sha256: z.string().regex(/^[0-9a-f]{64}$/) });
type ArchiveData = z.infer<typeof archiveDataSchema>;
type PortableReport = z.infer<typeof reportSchema>;
type PortableFeedback = z.infer<typeof feedbackSchema>;
type CaptureScope = ArchiveData["scope"];

function checksum(data: ArchiveData) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

function portableSummary(encoded: string, expectedId: string, screenshot: boolean) {
  const summary = z.object({ id, hasScreenshot: z.boolean().optional() })
    .passthrough().parse(JSON.parse(encoded));
  if (summary.id !== expectedId) throw new Error("Diagnostic summary identity mismatch.");
  if (screenshot) delete summary.hasScreenshot;
  return JSON.stringify(redact(summary));
}

function portableBundle(value: unknown, formats: readonly string[]): string {
  const bundle = z.object({ format: z.string(), version: z.literal(1) })
    .passthrough().parse(value);
  if (!formats.includes(bundle.format)) throw new Error("Unrecognized diagnostic bundle.");
  const encoded = JSON.stringify(redact(stripVerbatimProblemContentDeep(bundle)));
  // Legacy screenshot bytes have no evidence of what was visible at capture.
  if (/data:image\/[a-z0-9.+-]+;base64,/i.test(encoded))
    throw new Error("Diagnostic archive contains an unverified screenshot.");
  return encoded;
}

const reportFormats = ["cue2code-review-flag", "duoleetcode-review-flag"];
const feedbackFormats = ["cue2code-ai-feedback"];

async function prepareTables(log: TraceStore) {
  await ReviewFlags.open(log);
  await AiFeedbackStore.open(log);
}

/** Capture full JSON records without copying any local object keys or screenshot bytes. */
export async function exportDiagnosticBundles(log: TraceStore, scope: CaptureScope) {
  const records = await log.db.transaction(async (tx) => {
    const tables = new Set((await tx.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    )).map((table) => table.name));
    const reportRefs = tables.has("review_flag_bundle_artifacts");
    const feedbackRefs = tables.has("ai_feedback_bundle_artifacts");
    return {
      reports: tables.has("review_flags")
        ? await tx.all<PortableReport & { artifactRef: string | null }>(
            `SELECT id, createdAt, status, requestHash, summary, bundle,
                    ${reportRefs ? "artifactRef" : "NULL AS artifactRef"}
             FROM review_flags
             ${reportRefs ? "LEFT JOIN review_flag_bundle_artifacts ON flagId = id" : ""}
             ORDER BY id`,
          )
        : [],
      feedback: tables.has("ai_feedback")
        ? await tx.all<PortableFeedback & { artifactRef: string | null }>(
            `SELECT id, subjectKey, createdAt, updatedAt, kind, sentiment, score, attemptId, summary, bundle,
                    ${feedbackRefs ? "artifactRef" : "NULL AS artifactRef"}
             FROM ai_feedback
             ${feedbackRefs ? "LEFT JOIN ai_feedback_bundle_artifacts ON feedbackId = id" : ""}
             ORDER BY id`,
          )
        : [],
    };
  }, "read");
  const artifacts = diagnosticArtifacts(log);
  const reports: PortableReport[] = [];
  for (const row of records.reports) {
    const { artifactRef: _artifactRef, ...record } = row;
    reports.push({
      ...record,
      summary: portableSummary(row.summary, row.id, true),
      bundle: portableBundle(await readDiagnosticBundle(artifacts, row), reportFormats),
    });
  }
  const feedback: PortableFeedback[] = [];
  for (const row of records.feedback) {
    const { artifactRef: _artifactRef, ...record } = row;
    feedback.push({
      ...record,
      summary: portableSummary(row.summary, row.id, false),
      bundle: portableBundle(await readDiagnosticBundle(artifacts, row), feedbackFormats),
    });
  }
  const data = archiveDataSchema.parse({
    version: 1, format: "cue2code-diagnostic-bundles", scope, reports, feedback,
  });
  return { ...data, sha256: checksum(data) };
}

export async function restoreDiagnosticBundles(
  log: TraceStore,
  scope: CaptureScope,
  input: unknown,
  options: { dryRun?: boolean } = {},
) {
  const { sha256, ...data } = archiveSchema.parse(input);
  if (checksum(data) !== sha256) throw new Error("Diagnostic archive checksum does not match.");
  if (data.scope !== scope) throw new Error("Diagnostic archive storage scope does not match.");

  // Validate and reapply capture policy before acquiring a write transaction.
  const reports = data.reports.map((row) => ({
    ...row,
    summary: portableSummary(row.summary, row.id, true),
    bundle: portableBundle(JSON.parse(row.bundle), reportFormats),
  }));
  const feedback = data.feedback.map((row) => ({
    ...row,
    summary: portableSummary(row.summary, row.id, false),
    bundle: portableBundle(JSON.parse(row.bundle), feedbackFormats),
  }));
  // Detect duplicate IDs and subjects even in dry-run mode.
  if (new Set(reports.map((row) => row.id)).size !== reports.length ||
      new Set(feedback.map((row) => row.id)).size !== feedback.length ||
      new Set(feedback.map((row) => row.subjectKey)).size !== feedback.length)
    throw new Error("Diagnostic archive contains duplicate records.");

  const report = { reports: reports.length, feedback: feedback.length };
  if (options.dryRun) return report;
  await prepareTables(log);
  await log.db.transaction(async (tx) => {
    if (await tx.get("SELECT 1 FROM review_flags LIMIT 1") ||
        await tx.get("SELECT 1 FROM ai_feedback LIMIT 1"))
      throw new Error("Restore diagnostic bundles into an empty profile.");
    for (const row of reports) {
      await tx.run(
        `INSERT INTO review_flags(id, createdAt, status, requestHash, summary, bundle)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [row.id, row.createdAt, row.status, row.requestHash, row.summary, row.bundle],
      );
    }
    for (const row of feedback) {
      await tx.run(
        `INSERT INTO ai_feedback(id, subjectKey, createdAt, updatedAt, kind, sentiment, score, attemptId, summary, bundle)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.id, row.subjectKey, row.createdAt, row.updatedAt, row.kind, row.sentiment,
          row.score, row.attemptId, row.summary, row.bundle],
      );
    }
  });
  return report;
}
