import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const targetUrl = "https://theseus-rs.github.io/ristretto/playground/";
  const report = {
    spike: "c4-rust-jvms",
    browser: "chromium",
    browserVersion: "",
    url: targetUrl,
    startedAt: new Date().toISOString(),
    endedAt: "",
    passed: false,
    error: null,
    metadata: {
      ristretto: {
        upstream: "https://github.com/theseus-rs/ristretto",
        target: "wasm32-wasip3 (browser playground)",
        license: "Apache-2.0 / MIT",
      },
      bJvm: {
        upstream: "https://github.com/anematode/b-jvm",
        license: "MIT",
        jdkTarget: "JDK 23",
        prebuiltWasmExistsInRepo: false,
        note: "vendor/b-jvm/js/pages/dist/assets/bjvm_main.wasm is a dangling symlink to ../../build/bjvm_main.wasm (requires Emscripten + JDK 23 sysroot build from source; tail-call interpreter without javac bundled).",
      },
    },
    network: { requestCount: 0, totalTransferBytes: 0, totalDecodedBytes: 0, wasmFiles: [] },
    timing: {},
    memory: {},
    fixtures: [],
    consoleErrors: [],
    requestFailures: [],
  };

  // Verify b-jvm symlink status honestly
  const bjvmWasm = path.join(rootDir, "vendor/b-jvm/js/pages/dist/assets/bjvm_main.wasm");
  report.metadata.bJvm.prebuiltWasmExistsInRepo = await stat(bjvmWasm).then(() => true).catch(() => false);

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
      () => {
        const runBtn = document.getElementById("run");
        const cm = document.querySelector(".cm-content");
        const loading = document.getElementById("loading-text");
        const stillLoading = loading && loading.offsetParent !== null && /loading/i.test(loading.textContent || "");
        return runBtn && !runBtn.disabled && cm && !stillLoading;
      },
      null,
      { timeout: 120_000 },
    );
    const coldInitMs = Math.round(performance.now() - t0);
    report.timing.coldInitMs = coldInitMs;

    async function runSnippet(name, code, checkFn) {
      await page.click("#clear").catch(() => {});
      const cm = page.locator(".cm-content").first();
      await cm.click();
      await page.keyboard.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
      await page.keyboard.press("Backspace");
      await page.keyboard.insertText(code);

      const r0 = performance.now();
      await page.click("#run");
      await page.waitForFunction(
        () => {
          const runBtn = document.getElementById("run");
          const out = document.getElementById("output")?.textContent || "";
          return runBtn && !runBtn.disabled && out.trim().length > 0;
        },
        null,
        { timeout: 90_000 },
      );
      const elapsedMs = Math.round(performance.now() - r0);
      const out = await page.locator("#output").innerText().catch(() => "");
      const passed = Boolean(checkFn(out));
      report.fixtures.push({ name, passed, elapsedMs, detail: out.slice(0, 320) });
      return { passed, elapsedMs, out };
    }

    const r1 = await runSnippet(
      "ristretto-java25-features",
      `import java.util.*;
import java.math.BigInteger;
public class Main {
    record Pair(int a, String b) {}
    public static void main(String[] args) {
        var list = new ArrayList<>(List.of("first", "second"));
        Object obj = new Pair(42, list.getFirst());
        if (obj instanceof Pair(int n, String s)) {
            System.out.println("JAVA=" + System.getProperty("java.version") + " n=" + n + " first=" + s + " big=" + BigInteger.valueOf(2).pow(64));
        }
    }
}`,
      (out) => out.includes("n=42 first=first big=18446744073709551616"),
    );
    report.timing.firstOpMs = r1.elapsedMs;

    const r2 = await runSnippet(
      "ristretto-caps-trees-reflection",
      `import javax.tools.ToolProvider;
public class Main {
    public static void main(String[] args) {
        boolean hasJavac = ToolProvider.getSystemJavaCompiler() != null;
        boolean hasTrees = false;
        try { Class.forName("com.sun.source.util.Trees"); hasTrees = true; } catch (Throwable t) {}
        System.out.println("CAPS javac=" + hasJavac + " trees=" + hasTrees);
    }
}`,
      (out) => out.includes("CAPS javac="),
    );
    report.metadata.ristretto.capsOutput = r2.out.trim();

    const r3 = await runSnippet(
      "ristretto-warm-loop",
      `public class Main {
    public static void main(String[] args) {
        long acc = 0;
        for (long i = 0; i < 200000L; i++) acc += i;
        System.out.println("WARM=" + acc);
    }
}`,
      (out) => out.includes("WARM=19999900000"),
    );
    report.timing.warmMedianMs = r3.elapsedMs;

    report.passed = report.fixtures.every((f) => f.passed);

    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) report.memory.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
    }
    await page.screenshot({ path: path.join(resultsDir, "c4-rust-jvms-chromium.png") }).catch(() => {});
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

  await writeFile(path.join(resultsDir, "c4-rust-jvms-chromium.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `[c4-rust-jvms] passed=${report.passed} coldInitMs=${report.timing.coldInitMs} transferMB=${report.network.totalTransferMB} decodedMB=${report.network.totalDecodedMB} fixtures=${report.fixtures.map((f) => `${f.name}:${f.passed}(${f.elapsedMs}ms)`).join(",")}`,
  );
  if (report.error) console.error(`[c4-rust-jvms] error: ${report.error}`);
}

main();
