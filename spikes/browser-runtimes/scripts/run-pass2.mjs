import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runProbe } from "../lib/probe-runner.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));

const TARGETS = [
  { spike: "b1-yowasp-clang", urlPath: "/b1-yowasp-clang.html", timeoutMs: 90_000 },
  { spike: "a1-algoproclub-clangd", urlPath: "/a1-algoproclub-clangd.html", timeoutMs: 60_000 },
  { spike: "a2-clangd-in-browser", urlPath: "/a2-clangd-in-browser.html?coi=require-corp", timeoutMs: 75_000 },
  { spike: "a3-libclang-wasm", urlPath: "/a3-libclang-wasm.html", timeoutMs: 60_000 },
  { spike: "c1-teavm-javac", urlPath: "/c1-teavm-javac.html", timeoutMs: 60_000 },
  { spike: "c2-graalvm-web-image", urlPath: "/c2-graalvm-web-image.html", timeoutMs: 45_000 },
  { spike: "d1-rust-analyzer", urlPath: "/d1-rust-analyzer.html?coi=require-corp", timeoutMs: 60_000 },
];

const BROWSERS = ["firefox", "webkit"];
const summary = [];
let portCounter = 4340;

for (const t of TARGETS) {
  for (const browserName of BROWSERS) {
    const port = portCounter++;
    console.log(`[pass2] starting ${t.spike} on ${browserName} (port ${port})...`);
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
        `[pass2] done ${t.spike} (${browserName}): passed=${res.passed} fixtures=${res.fixtures.filter((f) => f.passed).length}/${res.fixtures.length} warmMedianMs=${res.timing?.warmMedianMs} err=${res.error?.split("\n")[0] || "none"}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      summary.push({
        spike: t.spike,
        browser: browserName,
        passed: false,
        error: msg,
      });
      console.error(`[pass2] crash ${t.spike} (${browserName}): ${msg}`);
    }
  }
}

await writeFile(
  path.join(rootDir, "results/pass2-summary.json"),
  `${JSON.stringify({ measuredAt: new Date().toISOString(), matrix: summary }, null, 2)}\n`,
);
console.log("[pass2] complete.");
