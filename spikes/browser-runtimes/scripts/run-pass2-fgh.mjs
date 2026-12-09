import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProbe } from "../lib/probe-runner.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));

const TARGETS = [
  { spike: "f1-pyodide", urlPath: "/f1-pyodide.html", timeoutMs: 90_000 },
  { spike: "g1-ty-wasm", urlPath: "/g1-ty-wasm.html", timeoutMs: 60_000 },
  { spike: "g4-ruff-wasm", urlPath: "/g4-ruff-wasm.html", timeoutMs: 60_000 },
  { spike: "h1a-native-worker", urlPath: "/h1a-native-worker.html", timeoutMs: 60_000 },
  { spike: "h1b-quickjs-ng", urlPath: "/h1b-quickjs-ng.html", timeoutMs: 60_000 },
  { spike: "h3a-monaco-ts", urlPath: "/h3a-monaco-ts.html", timeoutMs: 90_000 },
  { spike: "h3b-tsrs-wasm", urlPath: "/h3b-tsrs-wasm.html", timeoutMs: 90_000 },
  { spike: "h3c-tsgo-wasm", urlPath: "/h3c-tsgo-wasm.html", timeoutMs: 120_000 },
];

const BROWSERS = ["firefox", "webkit"];
const summary = [];
let portCounter = 4370;

for (const t of TARGETS) {
  for (const browserName of BROWSERS) {
    const port = portCounter++;
    console.log(`[pass2-fgh] starting ${t.spike} on ${browserName} (port ${port})...`);
    try {
      const res = await runProbe({
        spike: t.spike,
        browserName,
        urlPath: t.urlPath,
        timeoutMs: t.timeoutMs,
        port,
      });
      summary.push({
        spike: t.spike,
        browser: browserName,
        browserVersion: res.browserVersion,
        passed: res.passed,
        error: res.error ? res.error.split("\n")[0] : null,
        coldInitMs: res.timing?.coldInitMs ?? null,
        firstOpMs: res.timing?.firstOpMs ?? null,
        warmMedianMs: res.timing?.warmMedianMs ?? null,
        fixturesPassed: res.fixtures.filter((f) => f.passed).length,
        fixturesTotal: res.fixtures.length,
        consoleError: res.consoleErrors?.[0] || null,
      });
      console.log(
        `[pass2-fgh] done ${t.spike} (${browserName}): passed=${res.passed} fixtures=${res.fixtures.filter((f) => f.passed).length}/${res.fixtures.length} warmMedianMs=${res.timing?.warmMedianMs} err=${res.error?.split("\n")[0] || "none"}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      summary.push({
        spike: t.spike,
        browser: browserName,
        passed: false,
        error: msg,
      });
      console.error(`[pass2-fgh] crash ${t.spike} (${browserName}): ${msg}`);
    }
  }
}

await writeFile(
  path.join(rootDir, "results/pass2-fgh-summary.json"),
  `${JSON.stringify({ measuredAt: new Date().toISOString(), matrix: summary }, null, 2)}\n`,
);
console.log("[pass2-fgh] complete.");
