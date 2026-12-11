import { closeSync, openSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { openNodeSqlite } from "../lib/db";
import { TraceStore } from "../lib/agent-traces";
import {
  exportDiagnosticBundles,
  MAX_DIAGNOSTIC_ARCHIVE_BYTES,
  restoreDiagnosticBundles,
} from "../lib/diagnostic-bundle-archive";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    database: { type: "string" },
    archive: { type: "string" },
    scope: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
const [action] = positionals;
const { database, archive, scope, apply } = values;
if (!database || !archive || (scope !== "practice" && scope !== "test") ||
    (action !== "export" && action !== "restore") || positionals.length !== 1)
  throw new Error("Use export|restore --database PATH --archive PATH --scope practice|test. Restore requires --apply to write.");
const filename = path.resolve(database);
if (action === "export") {
  if (!statSync(filename).isFile()) throw new Error("Diagnostics database must be a file.");
  const store = new TraceStore(openNodeSqlite(filename, { readOnly: true }));
  try {
    const packed = JSON.stringify(await exportDiagnosticBundles(store, scope));
    if (Buffer.byteLength(packed) > MAX_DIAGNOSTIC_ARCHIVE_BYTES) throw new Error("Diagnostic archive exceeds 256 MiB.");
    writeFileSync(archive, packed, { mode: 0o600, flag: "wx" });
    console.log("Diagnostic archive saved.");
  } finally {
    await store.close();
  }
} else {
  if (statSync(archive).size > MAX_DIAGNOSTIC_ARCHIVE_BYTES) throw new Error("Diagnostic archive exceeds 256 MiB.");
  const packed: unknown = JSON.parse(readFileSync(archive, "utf8"));
  const validationStore = await TraceStore.open(":memory:");
  try {
    const report = await restoreDiagnosticBundles(validationStore, scope, packed, { dryRun: true });
    if (!apply) {
      console.log(JSON.stringify({ dryRun: true, ...report }));
    } else {
      // Refuse any existing file, including one selected with an incorrect scope.
      closeSync(openSync(filename, "wx", 0o600));
      const store = await TraceStore.open(filename);
      try {
        const result = await restoreDiagnosticBundles(store, scope, packed);
        console.log(JSON.stringify({ dryRun: false, ...result }));
      } finally {
        await store.close();
      }
    }
  } finally {
    await validationStore.close();
  }
}
