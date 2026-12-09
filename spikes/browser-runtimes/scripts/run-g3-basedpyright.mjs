import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const targetUrl = "https://basedpyright.com/";
  const report = {
    spike: "g3-basedpyright",
    browser: "chromium",
    browserVersion: "",
    url: targetUrl,
    startedAt: new Date().toISOString(),
    endedAt: "",
    passed: false,
    error: null,
    metadata: {
      upstream: "https://github.com/DetachHead/basedpyright",
      license: "MIT (+ Apache-2.0 typeshed)",
      npmLatest: "basedpyright@1.40.2 (note @typefox/pyright-browser@1.1.299 is unmaintained, ~1.9 MB pyright.worker.js)",
    },
    network: { requestCount: 0, totalTransferBytes: 0, totalDecodedBytes: 0, wasmFiles: [] },
    timing: {},
    memory: {},
    fixtures: [],
    consoleErrors: [],
    requestFailures: [],
  };

  const networkByUrl = new Map();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    report.browserVersion = browser.version();
    const context = await browser.newContext();
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page).catch(() => null);
    if (cdp) await cdp.send("Performance.enable").catch(() => {});

    page.on("response", async (res) => {
      const url = res.url();
      if (res.status() >= 400) return;
      let decoded = 0;
      let transfer = 0;
      try {
        const hdrs = await res.allHeaders();
        const rawHdr = Number(hdrs["content-length"] || 0);
        const body = await res.body().catch(() => null);
        decoded = body ? body.byteLength : rawHdr;
        const sizes = await res.request().sizes().catch(() => null);
        transfer = sizes?.responseBodySize || rawHdr || decoded;
      } catch {}
      const prev = networkByUrl.get(url) || { url, transferBytes: 0, decodedBytes: 0, contentType: res.headers()["content-type"] || "" };
      prev.transferBytes = Math.max(prev.transferBytes, transfer);
      prev.decodedBytes = Math.max(prev.decodedBytes, decoded);
      networkByUrl.set(url, prev);
    });
    page.on("console", (m) => { if (m.type() === "error") report.consoleErrors.push(m.text().slice(0, 400)); });
    page.on("pageerror", (e) => report.consoleErrors.push(String(e).slice(0, 400)));
    page.on("requestfailed", (r) => report.requestFailures.push({ url: r.url(), errorText: r.failure()?.errorText || "failed" }));

    const t0 = performance.now();
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45_000 });
    await page.waitForSelector(".monaco-editor .view-lines", { timeout: 60_000 });
    await page.waitForTimeout(3000);
    report.timing.coldInitMs = Math.round(performance.now() - t0);

    const e0 = performance.now();
    const editor = page.locator(".monaco-editor .view-lines").first();
    await editor.click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.insertText(`def bad(x: int) -> int:\n    y: int = "not_int"\n    return y\n`);
    await page.waitForFunction(
      () => document.querySelectorAll(".monaco-editor .squiggly-error, .cdr.squiggly-error").length > 0 || /is not assignable|cannot be assigned|reportAssignmentType/i.test(document.body.innerText),
      null,
      { timeout: 20_000 },
    );
    report.timing.firstOpMs = Math.round(performance.now() - e0);
    const squiggles = await page.locator(".monaco-editor .squiggly-error, .cdr.squiggly-error").count();
    report.fixtures.push({
      name: "basedpyright-type-error",
      passed: squiggles > 0,
      elapsedMs: report.timing.firstOpMs,
      detail: `squiggles=${squiggles}`,
    });

    const w0 = performance.now();
    await editor.click();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.insertText(`def ok(x: int) -> int:\n    return x + 1\n`);
    await page.waitForFunction(
      () => document.querySelectorAll(".monaco-editor .squiggly-error, .cdr.squiggly-error").length === 0,
      null,
      { timeout: 15_000 },
    );
    report.timing.warmMedianMs = Math.round(performance.now() - w0);
    report.fixtures.push({
      name: "basedpyright-warm-clear",
      passed: true,
      elapsedMs: report.timing.warmMedianMs,
      detail: "cleared squiggles",
    });

    report.passed = report.fixtures.every((f) => f.passed);
    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) report.memory.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
    }
    await page.screenshot({ path: path.join(resultsDir, "g3-basedpyright-chromium.png") }).catch(() => {});
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err);
  } finally {
    const entries = Array.from(networkByUrl.values());
    report.network.requestCount = entries.length;
    report.network.totalTransferBytes = entries.reduce((s, e) => s + e.transferBytes, 0);
    report.network.totalDecodedBytes = entries.reduce((s, e) => s + e.decodedBytes, 0);
    report.network.totalTransferMB = Number((report.network.totalTransferBytes / (1024 * 1024)).toFixed(2));
    report.network.totalDecodedMB = Number((report.network.totalDecodedBytes / (1024 * 1024)).toFixed(2));
    report.network.wasmFiles = entries.filter((e) => e.decodedBytes > 100_000).sort((a, b) => b.decodedBytes - a.decodedBytes).slice(0, 12);
    report.endedAt = new Date().toISOString();
    if (browser) await browser.close();
  }

  await writeFile(path.join(resultsDir, "g3-basedpyright-chromium.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[g3-basedpyright] passed=${report.passed} coldInitMs=${report.timing.coldInitMs} diagMs=${report.timing.firstOpMs} warmMs=${report.timing.warmMedianMs} transferMB=${report.network.totalTransferMB} decodedMB=${report.network.totalDecodedMB}`);
}

main();
