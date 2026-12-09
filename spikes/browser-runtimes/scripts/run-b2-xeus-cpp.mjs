import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const targetUrl = "https://compiler-research.org/xeus-cpp-wasm/lab/index.html";
  const report = {
    spike: "b2-xeus-cpp",
    browser: "chromium",
    browserVersion: "",
    url: targetUrl,
    startedAt: new Date().toISOString(),
    endedAt: "",
    passed: false,
    error: null,
    metadata: { upstream: "https://github.com/compiler-research/xeus-cpp-wasm" },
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

    // Wait for JupyterLab launcher cards
    await page.waitForSelector(".jp-LauncherCard", { timeout: 60_000 });
    const cards = await page.evaluate(() =>
      Array.from(document.querySelectorAll(".jp-LauncherCard")).map((el) => ({
        title: el.getAttribute("title") || el.textContent?.trim() || "",
        category: el.getAttribute("data-category") || "",
      })),
    );
    report.metadata.launcherCards = cards;

    // Prefer C++23 or xcpp23 or any C++ notebook card
    const cppCard =
      cards.find((c) => /c\+\+23|xcpp23/i.test(c.title) && /notebook/i.test(c.category)) ||
      cards.find((c) => /c\+\+|xcpp/i.test(c.title) && /notebook/i.test(c.category)) ||
      cards.find((c) => /c\+\+|xcpp/i.test(c.title));

    if (!cppCard) {
      throw new Error(`No C++ kernel launcher card found: ${JSON.stringify(cards)}`);
    }
    report.metadata.selectedCard = cppCard.title;

    await page
      .locator(".jp-LauncherCard")
      .filter({ hasText: cppCard.title.split("\n")[0].trim() })
      .first()
      .click();

    // Wait for a notebook cell editor and kernel status idle
    await page.waitForSelector(".jp-Notebook .cm-content, .jp-Cell .CodeMirror", { timeout: 90_000 });
    // Wait briefly until kernel indicator leaves unknown/starting or first cell becomes interactive
    await page.waitForFunction(
      () => {
        const status = document.querySelector(".jp-KernelStatus")?.textContent || "";
        const indicator = document.body.innerText;
        return !/Starting|Initializing/i.test(status) || indicator.includes("Idle");
      },
      null,
      { timeout: 120_000 },
    ).catch(() => {});

    const coldInitMs = Math.round(performance.now() - t0);
    report.timing.coldInitMs = coldInitMs;

    async function runCell(name, code, checkOutput) {
      const cell0 = performance.now();
      const editors = page.locator(".jp-Notebook .jp-CodeCell .cm-content");
      const countBefore = await editors.count();
      const target = editors.nth(countBefore - 1);
      await target.click();
      await page.keyboard.type(code, { delay: 1 });
      await page.keyboard.press("Shift+Enter");

      // Wait until prompt badge no longer shows [*] and outputs exist or timeout
      await page.waitForFunction(
        (idx) => {
          const cells = document.querySelectorAll(".jp-Notebook .jp-CodeCell");
          const cell = cells[idx];
          if (!cell) return false;
          const prompt = cell.querySelector(".jp-InputArea-prompt")?.textContent || "";
          return /\[\d+\]/.test(prompt);
        },
        countBefore - 1,
        { timeout: 120_000 },
      );
      const elapsedMs = Math.round(performance.now() - cell0);
      const outText = await page
        .locator(".jp-Notebook .jp-CodeCell")
        .nth(countBefore - 1)
        .locator(".jp-OutputArea")
        .innerText()
        .catch(() => "");
      const ok = checkOutput(outText);
      report.fixtures.push({ name, passed: ok, elapsedMs, detail: outText.slice(0, 300) });
      return { ok, elapsedMs, outText };
    }

    const r0 = await runCell(
      "cpp23-headers",
      `#include <algorithm>\n#include <iostream>\n#include <vector>\n#include <unordered_map>\nstd::cout << "__cplusplus=" << __cplusplus << std::endl;`,
      (out) => out.includes("__cplusplus=202302"),
    );
    report.timing.firstOpMs = r0.elapsedMs;

    const r1 = await runCell(
      "cpp23-ranges-and-sort",
      `#include <ranges>\nstd::vector<int> v{4,1,3,2};\nstd::ranges::sort(v);\nstd::unordered_map<int,int> m{{v[0],10},{v.back(),40}};\nstd::cout << "sum=" << (m[1]+m[4]) << std::endl;`,
      (out) => out.includes("sum=50"),
    );
    report.timing.warmCell1Ms = r1.elapsedMs;

    const r2 = await runCell(
      "cpp23-expected-format-check",
      `#if __has_include(<expected>)\n#include <expected>\nstd::expected<int, const char*> ex = 42;\nstd::cout << "expected=" << *ex << std::endl;\n#endif\n#if __has_include(<format>)\n#include <format>\nstd::cout << std::format("fmt={}", 42) << std::endl;\n#endif`,
      (out) => out.includes("expected=42") || out.includes("fmt=42"),
    );
    report.timing.warmCell2Ms = r2.elapsedMs;

    const r3 = await runCell(
      "warm-compute-loop",
      `long long s = 0; for (int i = 1; i <= 100000; ++i) s += i; std::cout << "loop=" << s << std::endl;`,
      (out) => out.includes("loop=5000050000"),
    );
    report.timing.warmMedianMs = r3.elapsedMs;
    report.passed = report.fixtures.every((f) => f.passed);

    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) {
        report.memory.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
      }
    }

    await page.screenshot({ path: path.join(resultsDir, "b2-xeus-cpp-chromium.png") }).catch(() => {});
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
      .filter((e) => /\.(wasm|data|tar|js)/i.test(e.url) && e.decodedBytes > 100_000)
      .sort((a, b) => b.decodedBytes - a.decodedBytes)
      .slice(0, 20);
    report.endedAt = new Date().toISOString();
    if (browser) await browser.close();
  }

  const outPath = path.join(resultsDir, "b2-xeus-cpp-chromium.json");
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `[b2-xeus-cpp] passed=${report.passed} coldInitMs=${report.timing.coldInitMs} transferMB=${report.network.totalTransferMB} decodedMB=${report.network.totalDecodedMB} fixtures=${report.fixtures.map((f) => `${f.name}:${f.passed}`).join(",")}`,
  );
  if (report.error) console.error(`[b2-xeus-cpp] error: ${report.error}`);
}

main();
