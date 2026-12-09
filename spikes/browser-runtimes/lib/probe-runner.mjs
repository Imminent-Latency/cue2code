import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "../../../node_modules/playwright/index.mjs";
import { startSpikeServer } from "../server.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

function argValue(name, fallback) {
  const exact = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(exact));
  if (found) return found.slice(exact.length);
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const BROWSERS = { chromium, firefox, webkit };

/**
 * Execute a Playwright spike probe against a local path or full URL and write JSON + PNG under results/.
 */
export async function runProbe({
  spike,
  browserName = "chromium",
  urlPath,
  timeoutMs = 180_000,
  port = Number(process.env.SPIKE_PORT || 4319),
  metadata = {},
  reportSuffix = "",
}) {
  await mkdir(resultsDir, { recursive: true });
  const launcher = BROWSERS[browserName];
  if (!launcher) {
    throw new Error(`Unsupported browser "${browserName}"`);
  }

  const isExternal = /^https?:\/\//i.test(urlPath);
  const server = isExternal ? null : await startSpikeServer(port);
  const targetUrl = isExternal
    ? urlPath
    : `http://127.0.0.1:${port}${urlPath.startsWith("/") ? urlPath : `/${urlPath}`}`;

  let browser;
  let page;
  const networkByUrl = new Map();
  const startedAt = new Date().toISOString();
  const report = {
    spike,
    browser: browserName,
    browserVersion: "",
    url: targetUrl,
    startedAt,
    endedAt: "",
    passed: false,
    error: null,
    metadata,
    network: {
      requestCount: 0,
      totalTransferBytes: 0,
      totalDecodedBytes: 0,
      wasmFiles: [],
    },
    timing: {},
    heartbeat: {},
    memory: {},
    browserFlags: {},
    fixtures: [],
    consoleErrors: [],
    requestFailures: [],
  };

  try {
    browser = await launcher.launch({ headless: true });
    report.browserVersion = browser.version();
    const context = await browser.newContext();
    page = await context.newPage();

    let cdp = null;
    if (browserName === "chromium") {
      try {
        cdp = await context.newCDPSession(page);
        await cdp.send("Performance.enable");
      } catch {
        cdp = null;
      }
    }

    page.on("response", async (res) => {
      const url = res.url();
      const status = res.status();
      if (status >= 400) return;
      let decoded = 0;
      let transfer = 0;
      try {
        const hdrs = await res.allHeaders();
        const rawHdr = Number(hdrs["x-raw-length"] || hdrs["content-length"] || 0);
        const body = await res.body().catch(() => null);
        decoded = body ? body.byteLength : rawHdr;
        const sizes = await res.request().sizes().catch(() => null);
        transfer = sizes?.responseBodySize || rawHdr || decoded;
      } catch {
        // Ignore streaming/opaque body read errors
      }
      const prev = networkByUrl.get(url) || {
        url,
        transferBytes: 0,
        decodedBytes: 0,
        contentType: res.headers()["content-type"] || "",
        fetches: 0,
      };
      // Record unique asset footprint (max across requests in case worker respawn re-fetches).
      prev.transferBytes = Math.max(prev.transferBytes, transfer);
      prev.decodedBytes = Math.max(prev.decodedBytes, decoded);
      prev.fetches += 1;
      networkByUrl.set(url, prev);
    });

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        report.consoleErrors.push(msg.text().slice(0, 600));
      }
    });
    page.on("pageerror", (err) => {
      report.consoleErrors.push(String(err).slice(0, 600));
    });
    page.on("requestfailed", (req) => {
      report.requestFailures.push({
        url: req.url(),
        errorText: req.failure()?.errorText || "failed",
      });
    });

    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForFunction(() => typeof window.runSpike === "function", {
      timeout: 30_000,
    });

    const spikePromise = page.evaluate(() => window.runSpike());
    const deadline = Date.now() + timeoutMs;
    let doneState = null;

    while (Date.now() < deadline) {
      const snap = await page.evaluate(() => window.__spike || null);
      if (snap?.done) {
        doneState = snap;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    if (!doneState) {
      doneState = await Promise.race([
        spikePromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Spike timed out after ${timeoutMs}ms`)), 2000),
        ),
      ]).catch(async () => await page.evaluate(() => window.__spike || null));
    } else {
      await spikePromise.catch(() => {});
    }

    if (!doneState?.done) {
      throw new Error(doneState?.error || `Spike timed out after ${timeoutMs}ms`);
    }

    if (cdp) {
      try {
        const { metrics } = await cdp.send("Performance.getMetrics");
        const mMap = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
        const jsHeapMB = Number(((mMap.JSHeapUsedSize || 0) / (1024 * 1024)).toFixed(2));
        report.memory.peakJsHeapMB = Math.max(
          jsHeapMB,
          doneState.memory?.peakJsHeapMB || 0,
        );
      } catch {
        // Ignore CDP metric failure
      }
    }

    // Collect PerformanceResourceTiming inside page as backup for worker fetches
    const perfEntries = await page.evaluate(() =>
      performance.getEntriesByType("resource").map((e) => ({
        url: e.name,
        transferSize: e.transferSize || 0,
        decodedBodySize: e.decodedBodySize || 0,
      })),
    );
    for (const pe of perfEntries) {
      if (!networkByUrl.has(pe.url) && pe.decodedBodySize > 0) {
        networkByUrl.set(pe.url, {
          url: pe.url,
          transferBytes: pe.transferSize || pe.decodedBodySize,
          decodedBytes: pe.decodedBodySize,
          contentType: "",
        });
      }
    }

    const entries = [...networkByUrl.values()];
    report.network = {
      requestCount: entries.length,
      totalTransferBytes: entries.reduce((a, b) => a + b.transferBytes, 0),
      totalDecodedBytes: entries.reduce((a, b) => a + b.decodedBytes, 0),
      wasmFiles: entries
        .filter((e) => /\.(wasm|tar|data|index|bin|webc)(\?|$)/i.test(e.url))
        .map((e) => ({
          url: e.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ""),
          transferMB: Number((e.transferBytes / (1024 * 1024)).toFixed(2)),
          decodedMB: Number((e.decodedBytes / (1024 * 1024)).toFixed(2)),
        })),
    };

    report.timing = doneState.timing || {};
    report.heartbeat = doneState.heartbeat || {};
    report.memory = {
      ...(doneState.memory || {}),
      ...(report.memory.peakJsHeapMB !== undefined
        ? { peakJsHeapMB: report.memory.peakJsHeapMB }
        : {}),
    };
    report.browserFlags = doneState.browserFlags || {};
    report.fixtures = doneState.fixtures || [];
    report.metadata = { ...report.metadata, ...(doneState.metadata || {}) };
    report.error = doneState.error || null;
    report.passed =
      !report.error &&
      report.fixtures.length > 0 &&
      report.fixtures.every((f) => f.passed);

    const fileBase = `${spike}${reportSuffix}-${browserName}`;
    await page
      .screenshot({ path: path.join(resultsDir, `${fileBase}.png`), fullPage: true })
      .catch(() => {});
  } catch (err) {
    const partial = page
      ? await page.evaluate(() => window.__spike || null).catch(() => null)
      : null;
    if (partial) {
      report.timing = partial.timing || {};
      report.heartbeat = partial.heartbeat || {};
      report.memory = partial.memory || {};
      report.browserFlags = partial.browserFlags || {};
      report.fixtures = partial.fixtures || [];
      report.metadata = { ...report.metadata, ...(partial.metadata || {}) };
    }
    const entries = [...networkByUrl.values()];
    report.network = {
      requestCount: entries.length,
      totalTransferBytes: entries.reduce((a, b) => a + b.transferBytes, 0),
      totalDecodedBytes: entries.reduce((a, b) => a + b.decodedBytes, 0),
      wasmFiles: entries
        .filter((e) => /\.(wasm|tar|data|index|bin|webc)(\?|$)/i.test(e.url))
        .map((e) => ({
          url: e.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ""),
          transferMB: Number((e.transferBytes / (1024 * 1024)).toFixed(2)),
          decodedMB: Number((e.decodedBytes / (1024 * 1024)).toFixed(2)),
        })),
    };
    report.error = err instanceof Error ? err.stack || err.message : String(err);
    report.passed = false;
  } finally {
    report.endedAt = new Date().toISOString();
    const fileBase = `${spike}${reportSuffix}-${browserName}`;
    const outPath = path.join(resultsDir, `${fileBase}.json`);
    await writeFile(outPath, JSON.stringify(report, null, 2) + "\n");
    if (browser) await browser.close().catch(() => {});
    if (server) {
      server.closeAllConnections?.();
      await new Promise((res) => server.close(res));
    }
  }

  return report;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  const spike = argValue("spike", "");
  const browserName = argValue("browser", "chromium");
  const urlPath = argValue("url", "");
  const timeoutMs = Number(argValue("timeout", "180000"));
  if (!spike || !urlPath) {
    console.error("Usage: node lib/probe-runner.mjs --spike=<id> --url=<path> [--browser=chromium]");
    process.exit(2);
  }
  const res = await runProbe({ spike, browserName, urlPath, timeoutMs });
  console.log(
    JSON.stringify(
      {
        spike: res.spike,
        browser: res.browser,
        passed: res.passed,
        error: res.error,
        transferMB: Number((res.network.totalTransferBytes / (1024 * 1024)).toFixed(2)),
        decodedMB: Number((res.network.totalDecodedBytes / (1024 * 1024)).toFixed(2)),
        timing: res.timing,
        heartbeat: res.heartbeat,
        memory: res.memory,
        fixtures: res.fixtures.map((f) => ({ name: f.name, passed: f.passed, elapsedMs: f.elapsedMs, error: f.error })),
      },
      null,
      2,
    ),
  );
  if (!res.passed) process.exitCode = 1;
}
