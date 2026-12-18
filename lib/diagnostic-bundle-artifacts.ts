import path from "node:path";
import type { TraceStore } from "./agent-traces";
import { getBlobStore, NodeFsBlobStore } from "./blob";
import {
  ArtifactUnavailableError,
  JsonArtifactStore,
  jsonArtifactReferenceSchema,
  matchesInlineArtifact,
} from "./blob/json-artifact";
import { getStorageProvider } from "./db";

export function diagnosticArtifacts(log: TraceStore): JsonArtifactStore | undefined {
  const provider = getStorageProvider();
  if (provider) {
    const blobs = getBlobStore();
    if (!blobs || !provider.scopeId) return undefined;
    return new JsonArtifactStore(
      blobs,
      JSON.stringify([provider.scopeId, log.scope === "test" ? "sandbox-diagnostics" : "diagnostics"]),
    );
  }
  if (!log.db.isLocal || !path.isAbsolute(log.file)) return undefined;
  return new JsonArtifactStore(
    new NodeFsBlobStore(`${log.file}.artifacts`),
    "diagnostic-bundles",
  );
}

export type DiagnosticBundleRow = { bundle: string; artifactRef: string | null };

/**
 * Inline bytes remain authoritative during the compatibility window. A legacy
 * writer may update feedback without updating its artifact reference.
 */
export async function readDiagnosticBundle<T>(
  artifacts: JsonArtifactStore | undefined,
  row: DiagnosticBundleRow,
): Promise<T> {
  const inline = row.bundle === "null" ? undefined : row.bundle;
  if (inline !== undefined) {
    if (!row.artifactRef) return JSON.parse(inline) as T;
    // Never let an old shadow replace a newly edited inline bundle.
    const result = jsonArtifactReferenceSchema.safeParse(parseReference(row.artifactRef));
    if (!result.success || !matchesInlineArtifact(inline, result.data))
      return JSON.parse(inline) as T;
    try {
      if (artifacts) return JSON.parse(await artifacts.read(result.data)) as T;
    } catch (error) {
      if (!(error instanceof ArtifactUnavailableError)) throw error;
    }
    return JSON.parse(inline) as T;
  }
  if (!artifacts || !row.artifactRef) throw new ArtifactUnavailableError();
  return JSON.parse(await artifacts.read(parseReference(row.artifactRef))) as T;
}

export async function deleteDiagnosticArtifact(
  log: TraceStore,
  artifactRef: string | null,
): Promise<boolean> {
  if (!artifactRef) return false;
  const artifacts = diagnosticArtifacts(log);
  if (!artifacts) return false;
  try {
    return await artifacts.delete(parseReference(artifactRef));
  } catch {
    return false;
  }
}

function parseReference(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const families = {
  reports: { table: "review_flags", refs: "review_flag_bundle_artifacts", key: "flagId" },
  feedback: { table: "ai_feedback", refs: "ai_feedback_bundle_artifacts", key: "feedbackId" },
} as const;
export type DiagnosticBundleFamily = keyof typeof families;

export async function mirrorDiagnosticBundles(
  db: import("./db").SqlDatabase,
  artifacts: JsonArtifactStore,
  family: DiagnosticBundleFamily,
  options: { after?: string; limit: number; apply?: boolean },
) {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 200)
    throw new Error("Diagnostics artifact batches must contain 1 to 200 records.");
  const { table, refs, key } = families[family];
  const candidates = await db.all<{ id: string; bytes: number }>(
    `SELECT id, length(CAST(bundle AS BLOB)) AS bytes FROM ${table}
     WHERE id > ? AND bundle <> 'null' ORDER BY id LIMIT ?`,
    [options.after ?? "", options.limit + 1],
  );
  const batch = candidates.slice(0, options.limit);
  const report = {
    family,
    eligibleRows: batch.length,
    eligibleBytes: batch.reduce((total, row) => total + row.bytes, 0),
    mirroredRows: 0,
    artifactBytes: 0,
    nextAfter: candidates.length > batch.length ? batch.at(-1)?.id : undefined,
    failures: [] as Array<{ id: string; reason: "content-policy" | "changed" | "verification" }>,
  };
  if (!options.apply || !batch.length) return report;

  // Load one body at a time even when rows are close to the 64 MiB limit.
  const { redact, scrubIncidentalPii } = await import("./agent-traces");
  const { stripVerbatimProblemContentDeep } = await import("./problem-content");
  for (const { id } of batch) {
    try {
      const row = await db.get<{ bundle: string }>(
        `SELECT bundle FROM ${table} WHERE id = ?`,
        [id],
      );
      if (!row || row.bundle === "null") {
        report.failures.push({ id, reason: "changed" });
        continue;
      }
      const decoded: unknown = JSON.parse(row.bundle);
      if (
        /data:image\/[a-z0-9.+-]+;base64,/i.test(row.bundle) ||
        JSON.stringify(
          scrubIncidentalPii(redact(stripVerbatimProblemContentDeep(decoded))),
        ) !== JSON.stringify(decoded)
      ) {
        report.failures.push({ id, reason: "content-policy" });
        continue;
      }

      const reference = await artifacts.publish(row.bundle);
      const changed = await db.run(
        `INSERT INTO ${refs}(${key}, artifactRef)
         SELECT id, ? FROM ${table} WHERE id = ? AND bundle = ?
         ON CONFLICT(${key}) DO UPDATE SET artifactRef = excluded.artifactRef`,
        [JSON.stringify(reference), id, row.bundle],
      );
      if (!changed.changes) {
        report.failures.push({ id, reason: "changed" });
        continue;
      }
      report.mirroredRows += 1;
      report.artifactBytes += reference.length;
    } catch {
      report.failures.push({ id, reason: "verification" });
    }
  }
  return report;
}
