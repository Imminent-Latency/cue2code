import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

const files = (await readdir(resultsDir))
  .filter((f) => /^[fgh].*-chromium\.json$/.test(f))
  .sort();

const rows = [];
for (const f of files) {
  const data = JSON.parse(await readFile(path.join(resultsDir, f), "utf8"));
  rows.push({
    file: f,
    spike: data.spike,
    passed: data.passed,
    error: data.error,
    transferMB: data.transferMB,
    decodedMB: data.decodedMB,
    coldInitMs: data.timing?.coldInitMs ?? null,
    firstOpMs: data.timing?.firstOpMs ?? null,
    warmMedianMs: data.timing?.warmMedianMs ?? null,
    warmP95Ms: data.timing?.warmP95Ms ?? null,
    warmMaxMs: data.timing?.warmMaxMs ?? null,
    cancelRecoveryMs: data.timing?.cancelRecoveryMs ?? null,
    heartbeatMaxMs: data.heartbeat?.maxDelayMs ?? null,
    peakJsHeapMB: data.memory?.peakJsHeapMB ?? null,
    peakWasmMemMB: data.memory?.peakWasmMemMB ?? null,
    fixturesPassed: (data.fixtures || []).filter((x) => x.passed).length,
    fixturesTotal: (data.fixtures || []).length,
    fixtures: (data.fixtures || []).map((x) => ({
      name: x.name,
      passed: x.passed,
      elapsedMs: x.elapsedMs,
      detail: x.detail,
    })),
    metadata: data.metadata,
  });
}

console.log(JSON.stringify(rows, null, 2));
