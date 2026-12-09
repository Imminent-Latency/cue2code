import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const targetUrl = "https://rustpython.github.io/demo/";
  const report = {
    spike: "f2-rustpython",
    browser: "chromium",
    browserVersion: "",
    url: targetUrl,
    startedAt: new Date().toISOString(),
    endedAt: "",
    passed: false,
    error: null,
    metadata: { upstream: "https://github.com/RustPython/RustPython", license: "MIT" },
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
    await page.waitForFunction(
      () => {
        const c = document.getElementById("console")?.value || "";
        return typeof window.rp?.pyExec === "function" && !/Loading/i.test(c);
      },
      null,
      { timeout: 60_000 },
    );
    report.timing.coldInitMs = Math.round(performance.now() - t0);

    async function runPy(name, code, checkFn) {
      const r0 = performance.now();
      const res = await page.evaluate((src) => {
        const lines = [];
        try {
          window.rp.pyExec(src, { stdout: (s) => lines.push(String(s)) });
          return { ok: true, out: lines.join("") };
        } catch (err) {
          return { ok: false, out: lines.join(""), err: String(err) };
        }
      }, code);
      const elapsedMs = Math.round(performance.now() - r0);
      const passed = Boolean(checkFn(res));
      report.fixtures.push({ name, passed, elapsedMs, detail: JSON.stringify(res).slice(0, 320) });
      return { res, elapsedMs };
    }

    const r1 = await runPy(
      "version-and-stdlib",
      `import sys, collections, heapq, bisect, functools
print(f"ver={sys.version_info.major}.{sys.version_info.minor} sys={sys.version.split()[0]}")
h = [5, 1, 3]; heapq.heapify(h)
print(f"top={heapq.heappop(h)} pos={bisect.bisect_left([10,20,30],20)} cnt={collections.Counter('abca')['a']}")`,
      (r) => r.ok && r.out.includes("top=1 pos=1 cnt=2"),
    );
    report.timing.firstOpMs = r1.elapsedMs;
    report.metadata.pythonVersionLine = r1.res.out?.split("\n")?.[0] || "";

    const r2 = await runPy(
      "py312-type-param-check",
      `def first_item[T](items: list[T]) -> T:\n    return items[0]\nprint(first_item([42, 99]))`,
      (r) => r.ok && r.out.includes("42"),
    );
    report.metadata.supportsPep695 = r2.res.ok;

    const r3 = await runPy(
      "compute-loop-1m",
      `acc = 0\nmask = (1 << 64) - 1\nfor i in range(1000000):\n    acc = ((acc * 1315423911) ^ (i + 0x9e3779b97f4a7c15)) & mask\nprint(acc)`,
      (r) => r.ok && r.out.trim().length > 0,
    );
    report.timing.warmMedianMs = r3.elapsedMs;

    report.passed = report.fixtures[0].passed && report.fixtures[2].passed;
    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) report.memory.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
    }
    await page.screenshot({ path: path.join(resultsDir, "f2-rustpython-chromium.png") }).catch(() => {});
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err);
  } finally {
    const entries = Array.from(networkByUrl.values());
    report.network.requestCount = entries.length;
    report.network.totalTransferBytes = entries.reduce((s, e) => s + e.transferBytes, 0);
    report.network.totalDecodedBytes = entries.reduce((s, e) => s + e.decodedBytes, 0);
    report.network.totalTransferMB = Number((report.network.totalTransferBytes / (1024 * 1024)).toFixed(2));
    report.network.totalDecodedMB = Number((report.network.totalDecodedBytes / (1024 * 1024)).toFixed(2));
    report.network.wasmFiles = entries.filter((e) => e.decodedBytes > 100_000).sort((a, b) => b.decodedBytes - a.decodedBytes).slice(0, 10);
    report.endedAt = new Date().toISOString();
    if (browser) await browser.close();
  }

  await writeFile(path.join(resultsDir, "f2-rustpython-chromium.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[f2-rustpython] passed=${report.passed} coldInitMs=${report.timing.coldInitMs} ver="${report.metadata.pythonVersionLine}" pep695=${report.metadata.supportsPep695} loop1m=${report.timing.warmMedianMs}ms transferMB=${report.network.totalTransferMB} decodedMB=${report.network.totalDecodedMB}`);
}

main();
