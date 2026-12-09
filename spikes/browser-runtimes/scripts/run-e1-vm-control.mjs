import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function probeTarget(browser, name, url, onLoaded, maxMs = 90_000) {
  const networkByUrl = new Map();
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page).catch(() => null);
  if (cdp) await cdp.send("Performance.enable").catch(() => {});

  page.on("response", async (res) => {
    const u = res.url();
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
    const prev = networkByUrl.get(u) || { url: u, transferBytes: 0, decodedBytes: 0 };
    prev.transferBytes = Math.max(prev.transferBytes, transfer);
    prev.decodedBytes = Math.max(prev.decodedBytes, decoded);
    networkByUrl.set(u, prev);
  });

  const entry = { name, url, passed: false, elapsedMs: 0, detail: "", transferMB: 0, decodedMB: 0, peakJsHeapMB: 0 };
  const t0 = performance.now();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    const detail = await Promise.race([
      onLoaded(page),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`Timed out after ${maxMs}ms`)), maxMs)),
    ]);
    entry.passed = true;
    entry.detail = detail;
  } catch (err) {
    entry.detail = err instanceof Error ? err.message : String(err);
  } finally {
    entry.elapsedMs = Math.round(performance.now() - t0);
    const items = Array.from(networkByUrl.values());
    entry.transferMB = Number((items.reduce((s, x) => s + x.transferBytes, 0) / (1024 * 1024)).toFixed(2));
    entry.decodedMB = Number((items.reduce((s, x) => s + x.decodedBytes, 0) / (1024 * 1024)).toFixed(2));
    entry.largestFiles = items.sort((a, b) => b.decodedBytes - a.decodedBytes).slice(0, 6);
    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) entry.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
    }
    await page.screenshot({ path: path.join(resultsDir, `e1-${name}-chromium.png`) }).catch(() => {});
    await context.close();
  }
  return entry;
}

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const startedAt = new Date().toISOString();

  const c2w = await probeTarget(
    browser,
    "container2wasm-riscv64-vim",
    "https://ktock.github.io/container2wasm-demo/riscv64-vim.html",
    async (page) => {
      await page.waitForFunction(
        () => {
          const txt = document.querySelector(".xterm-rows")?.innerText || document.body.innerText || "";
          return /~ #|\/ #|login:|buildroot|localhost/i.test(txt);
        },
        null,
        { timeout: 85_000 },
      );
      return (await page.locator(".xterm-rows").innerText().catch(() => document.body.innerText)).slice(-240);
    },
    90_000,
  );

  const v86 = await probeTarget(
    browser,
    "v86-buildroot",
    "https://copy.sh/v86/?profile=buildroot",
    async (page) => {
      await page.waitForFunction(
        () => {
          const txt = document.getElementById("terminal")?.innerText || document.querySelector("#screen")?.innerText || document.body.innerText || "";
          return /buildroot login:|~ #|\/ #/i.test(txt);
        },
        null,
        { timeout: 85_000 },
      );
      return (await page.locator("#terminal, #screen").first().innerText().catch(() => document.body.innerText)).slice(-240);
    },
    90_000,
  );

  await browser.close();
  const report = {
    spike: "e1-vm-control",
    browser: "chromium",
    startedAt,
    endedAt: new Date().toISOString(),
    passed: c2w.passed || v86.passed,
    fixtures: [c2w, v86].map((x) => ({
      name: x.name,
      passed: x.passed,
      elapsedMs: x.elapsedMs,
      transferMB: x.transferMB,
      decodedMB: x.decodedMB,
      peakJsHeapMB: x.peakJsHeapMB,
      detail: x.detail,
      largestFiles: x.largestFiles,
    })),
  };
  await writeFile(path.join(resultsDir, "e1-vm-control-chromium.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `[e1-vm-control] ${report.fixtures.map((f) => `${f.name}:${f.passed}(${f.elapsedMs}ms, transfer=${f.transferMB}MB, decoded=${f.decodedMB}MB)`).join(" | ")}`,
  );
}

main();
