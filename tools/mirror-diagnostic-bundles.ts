import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { NodeFsBlobStore } from "../lib/blob";
import { JsonArtifactStore } from "../lib/blob/json-artifact";
import { openNodeSqlite } from "../lib/db";
import { mirrorDiagnosticBundles } from "../lib/diagnostic-bundle-artifacts";

const { values } = parseArgs({
  options: {
    database: { type: "string" },
    family: { type: "string" },
    after: { type: "string" },
    limit: { type: "string", default: "50" },
    apply: { type: "boolean", default: false },
  },
});
const { database, family, after, limit, apply } = values;
if (!database || (family !== "reports" && family !== "feedback"))
  throw new Error("Pass --database PATH --family reports|feedback. Omit --apply for a dry run.");

const file = realpathSync(database);
const db = openNodeSqlite(file, { readOnly: !apply });
try {
  // Keep this tool scoped to the explicitly supplied diagnostics database.
  if (apply) {
    if (family === "reports") {
      await db.exec(`CREATE TABLE IF NOT EXISTS review_flag_bundle_artifacts (
        flagId TEXT PRIMARY KEY REFERENCES review_flags(id) ON DELETE CASCADE,
        artifactRef TEXT NOT NULL
      )`);
    } else {
      await db.exec(`CREATE TABLE IF NOT EXISTS ai_feedback_bundle_artifacts (
        feedbackId TEXT PRIMARY KEY REFERENCES ai_feedback(id) ON DELETE CASCADE,
        artifactRef TEXT NOT NULL
      )`);
    }
  }
  const artifacts = new JsonArtifactStore(new NodeFsBlobStore(`${file}.artifacts`), "diagnostic-bundles");
  const result = await mirrorDiagnosticBundles(db, artifacts, family, {
    limit: Number(limit), after, apply,
  });
  console.log(JSON.stringify({ dryRun: !apply, ...result }, null, 2));
  if (result.failures.length) process.exitCode = 1;
} finally {
  await db.close();
}
