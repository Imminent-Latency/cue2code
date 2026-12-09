import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";
import { runProbe } from "../lib/probe-runner.mjs";
import { startSpikeServer } from "../server.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const repoRoot = path.resolve(rootDir, "../..");

const runs = [];
for (const coi of ["require-corp", "credentialless", "none"]) {
  for (const browserName of ["chromium", "firefox", "webkit"]) {
    const report = await runProbe({
      spike: `spike0-${coi}`,
      browserName,
      urlPath: `/spike0-coi.html?coi=${coi}`,
      timeoutMs: 30_000,
    });
    runs.push({
      coi,
      browser: browserName,
      passed: report.passed,
      browserFlags: report.browserFlags,
      fixtures: report.fixtures,
      error: report.error,
    });
  }
}

// Extension + COOP/COEP compatibility check in Chromium using persistent context on port 4318 check
// Note: Chrome extensions require --headless=new (or Chromium extension-capable launch).
// Since port 4318 may already be used by the running Cue2Code server, we test directly against 127.0.0.1:4318
// OR probe on 4319 just to verify whether navigator.chrome / extension SW loads alongside COOP/COEP.
let extCheck = { tested: false };
const extPath = path.join(repoRoot, "spikes/leetcode/extension");
const userDataDir = `/tmp/cue2code-spike0-ext-${Date.now()}`;
const srv = await startSpikeServer(4320);
try {
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${extPath}`,
      `--load-extension=${extPath}`,
    ],
  });
  try {
    const sws = ctx.serviceWorkers();
    let sw = sws[0];
    if (!sw) {
      sw = await ctx.waitForEvent("serviceworker", { timeout: 8000 }).catch(() => null);
    }
    const extId = sw ? new URL(sw.url()).host : "lodbloofininlhaelhppdkahkfiglmbm";
    const page = await ctx.newPage();
    // Check COOP/COEP page on 127.0.0.1:4320 (isolated origin) can still inspect chrome.runtime
    await page.goto("http://127.0.0.1:4320/spike0-coi.html?coi=require-corp");
    const pageCheck = await page.evaluate(async (id) => {
      const hasChromeRuntime = Boolean(window.chrome?.runtime?.sendMessage);
      let pingResult = null;
      if (hasChromeRuntime) {
        pingResult = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ timeout: true }), 2000);
          try {
            window.chrome.runtime.sendMessage(id, { protocol: 1, op: "ping", args: {} }, (res) => {
              clearTimeout(timer);
              resolve({ res: res || null, lastError: window.chrome.runtime.lastError?.message || null });
            });
          } catch (e) {
            clearTimeout(timer);
            resolve({ threw: String(e) });
          }
        });
      }
      return {
        crossOriginIsolated: window.crossOriginIsolated,
        hasChromeRuntime,
        pingResult,
      };
    }, extId);
    extCheck = { tested: true, swLoaded: Boolean(sw), extId, pageCheck };
  } finally {
    await ctx.close();
  }
} catch (err) {
  extCheck = { tested: true, error: String(err) };
} finally {
  await new Promise((r) => srv.close(r));
  await import("node:fs/promises").then((fs) => fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {}));
}

const summary = { runs, extensionCheck: extCheck };
await writeFile(path.join(rootDir, "results/spike0-summary.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
