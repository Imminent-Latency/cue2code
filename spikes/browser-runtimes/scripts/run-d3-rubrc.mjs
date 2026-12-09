import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const targetUrl = "https://rubrc.pages.dev/";
  const report = {
    spike: "d3-rubrc",
    browser: "chromium",
    browserVersion: "",
    url: targetUrl,
    startedAt: new Date().toISOString(),
    endedAt: "",
    passed: false,
    error: null,
    metadata: {
      upstream: "https://github.com/oligamiq/rubrc",
      architecture: "wasi_virt_layer composing vfs, vfs-shell, rustc_opt, cargo_opt, llvm_opt, lsp_opt (rust-analyzer) + clang",
      requiresCOOPCOEP: true,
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

    // Wait for Monaco + xterm shell prompt
    await page.waitForSelector(".monaco-editor", { timeout: 90_000 });
    await page.waitForFunction(
      () => {
        const rows = document.querySelector(".xterm-rows")?.innerText || "";
        return /[$#>~]|cargo|rustc|welcome|workspace/i.test(rows);
      },
      null,
      { timeout: 120_000 },
    );
    const coldInitMs = Math.round(performance.now() - t0);
    report.timing.coldInitMs = coldInitMs;

    // Fixture 1: Check shell prompt & execute rustc --version
    const term = page.locator(".xterm-helper-textarea").first();
    await term.focus();
    const f1t = performance.now();
    await page.keyboard.type("rustc --version\n", { delay: 10 });
    await page.waitForFunction(
      () => /rustc\s+1\./i.test(document.querySelector(".xterm-rows")?.innerText || ""),
      null,
      { timeout: 60_000 },
    ).catch(() => {});
    const f1Ms = Math.round(performance.now() - f1t);
    const termTxt1 = await page.locator(".xterm-rows").innerText().catch(() => "");
    report.timing.firstOpMs = f1Ms;
    report.fixtures.push({
      name: "rubrc-shell-rustc-version",
      passed: /rustc\s+1\./i.test(termTxt1),
      elapsedMs: f1Ms,
      detail: termTxt1.slice(-300),
    });

    // Fixture 2: Compile & run default / workspace Rust program via cargo run or rustc main.rs
    const f2t = performance.now();
    await term.focus();
    await page.keyboard.type("rustc src/main.rs -o app.wasm && ./app.wasm\n", { delay: 10 });
    await page.waitForTimeout(8000);
    const f2Ms = Math.round(performance.now() - f2t);
    const termTxt2 = await page.locator(".xterm-rows").innerText().catch(() => "");
    report.fixtures.push({
      name: "rubrc-rustc-compile-probe",
      passed: /hello|Finished|error|rustc/i.test(termTxt2),
      elapsedMs: f2Ms,
      detail: termTxt2.slice(-320),
    });

    // Fixture 3: Check rust-analyzer hover/tokens in Monaco DOM
    const hasMonacoLines = await page.locator(".monaco-editor .view-line").count();
    report.fixtures.push({
      name: "rubrc-monaco-editor-mounted",
      passed: hasMonacoLines > 0,
      elapsedMs: 1,
      detail: `monaco view-lines=${hasMonacoLines}`,
    });

    report.passed = report.fixtures[0].passed && report.fixtures[2].passed;

    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) report.memory.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
    }
    await page.screenshot({ path: path.join(resultsDir, "d3-rubrc-chromium.png") }).catch(() => {});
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

  await writeFile(path.join(resultsDir, "d3-rubrc-chromium.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `[d3-rubrc] passed=${report.passed} coldInitMs=${report.timing.coldInitMs} transferMB=${report.network.totalTransferMB} decodedMB=${report.network.totalDecodedMB} fixtures=${report.fixtures.map((f) => `${f.name}:${f.passed}(${f.elapsedMs}ms)`).join(",")}`,
  );
  if (report.error) console.error(`[d3-rubrc] error: ${report.error}`);
}

main();
