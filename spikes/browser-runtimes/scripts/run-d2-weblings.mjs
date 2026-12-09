import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const targetUrl = "https://weblings.forest-anderson.ca/";
  const report = {
    spike: "d2-weblings",
    browser: "chromium",
    browserVersion: "",
    url: targetUrl,
    startedAt: new Date().toISOString(),
    endedAt: "",
    passed: false,
    error: null,
    metadata: {
      upstream: "https://github.com/AngelOnFira/weblings",
      pipeline: "rustc -> cranelift IR -> clif2wasm (waffle) -> riwl wasm linker -> browser WASM",
      requiresCOOPCOEP: false,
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
      } catch {
        // ignore
      }
      const prev = networkByUrl.get(url) || {
        url,
        transferBytes: 0,
        decodedBytes: 0,
        contentType: res.headers()["content-type"] || "",
      };
      prev.transferBytes = Math.max(prev.transferBytes, transfer);
      prev.decodedBytes = Math.max(prev.decodedBytes, decoded);
      networkByUrl.set(url, prev);
    });
    page.on("console", (m) => {
      if (m.type() === "error") report.consoleErrors.push(m.text().slice(0, 400));
    });
    page.on("pageerror", (e) => report.consoleErrors.push(String(e).slice(0, 400)));
    page.on("requestfailed", (r) =>
      report.requestFailures.push({ url: r.url(), errorText: r.failure()?.errorText || "failed" }),
    );

    const t0 = performance.now();
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.waitForFunction(
      () => typeof window.runRust === "function" && typeof window.checkRust === "function",
      null,
      { timeout: 120_000 },
    );
    // Let initial UI preload auto-run settle so our submission isn't cancelled by startup.
    await page.waitForTimeout(3500);

    const r1t = performance.now();
    const res1 = await page.evaluate(async () => {
      const code = `use std::collections::{BinaryHeap, HashMap};
fn main() {
    let mut m: HashMap<&str, i32> = HashMap::new();
    m.insert("a", 10);
    m.insert("b", 40);
    let mut pq: BinaryHeap<i32> = BinaryHeap::from(vec![3, 1, 2]);
    println!("rust-ok sum={} top={}", m["a"] + m["b"], pq.pop().unwrap());
}
`;
      let out = await window.runRust(code);
      if (out?.cancelled) out = await window.runRust(code);
      return out;
    });
    const firstOpMs = Math.round(performance.now() - r1t);
    const coldInitMs = Math.round(r1t - t0);
    report.timing.coldInitMs = coldInitMs;
    report.timing.firstOpMs = firstOpMs;
    report.fixtures.push({
      name: "rust-stdlib-collections-run",
      passed: JSON.stringify(res1).includes("rust-ok sum=50 top=3"),
      elapsedMs: firstOpMs,
      detail: JSON.stringify(res1).slice(0, 320),
    });

    const b0 = performance.now();
    const resBorrow = await page.evaluate(async () => {
      return await window.checkRust(`fn main() {
    let v = vec![1, 2, 3];
    let w = v;
    println!("{:?}", v);
    let _ = w;
}
`);
    });
    report.fixtures.push({
      name: "borrow-checker-diagnostic",
      passed: /E0382|borrow of moved value|value borrowed/i.test(JSON.stringify(resBorrow)),
      elapsedMs: Math.round(performance.now() - b0),
      detail: JSON.stringify(resBorrow).slice(0, 320),
    });

    const w0 = performance.now();
    const resWarm = await page.evaluate(async () => {
      return await window.runRust(`fn main() {
    let s: i64 = (1..=100_000).sum();
    println!("sum={}", s);
}
`);
    });
    const warmMs = Math.round(performance.now() - w0);
    report.timing.warmMedianMs = warmMs;
    report.fixtures.push({
      name: "warm-compute-loop",
      passed: JSON.stringify(resWarm).includes("sum=5000050000"),
      elapsedMs: warmMs,
      detail: JSON.stringify(resWarm).slice(0, 320),
    });

    report.passed = report.fixtures.every((f) => f.passed);

    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) report.memory.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
    }
    await page.screenshot({ path: path.join(resultsDir, "d2-weblings-chromium.png") }).catch(() => {});
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err);
  } finally {
    const entries = Array.from(networkByUrl.values());
    report.network.requestCount = entries.length;
    report.network.totalTransferBytes = entries.reduce((s, e) => s + e.transferBytes, 0);
    report.network.totalDecodedBytes = entries.reduce((s, e) => s + e.decodedBytes, 0);
    report.network.totalTransferMB = Number((report.network.totalTransferBytes / (1024 * 1024)).toFixed(2));
    report.network.totalDecodedMB = Number((report.network.totalDecodedBytes / (1024 * 1024)).toFixed(2));
    report.network.wasmFiles = entries
      .filter((e) => e.decodedBytes > 100_000)
      .sort((a, b) => b.decodedBytes - a.decodedBytes)
      .slice(0, 15);
    report.endedAt = new Date().toISOString();
    if (browser) await browser.close();
  }

  await writeFile(path.join(resultsDir, "d2-weblings-chromium.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `[d2-weblings] passed=${report.passed} coldInitMs=${report.timing.coldInitMs} firstOpMs=${report.timing.firstOpMs} warmMedianMs=${report.timing.warmMedianMs} transferMB=${report.network.totalTransferMB} decodedMB=${report.network.totalDecodedMB} fixtures=${report.fixtures.map((f) => `${f.name}:${f.passed}(${f.elapsedMs}ms)`).join(",")}`,
  );
  if (report.error) console.error(`[d2-weblings] error: ${report.error}`);
}

main();
