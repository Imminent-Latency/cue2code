import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../../node_modules/playwright/index.mjs";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = path.join(rootDir, "results");

async function main() {
  await mkdir(resultsDir, { recursive: true });
  const targetUrl = "https://javabox-demo.brian-fec.workers.dev/";
  const report = {
    spike: "c3-javabox",
    browser: "chromium",
    browserVersion: "",
    url: targetUrl,
    startedAt: new Date().toISOString(),
    endedAt: "",
    passed: false,
    error: null,
    metadata: {
      upstream: "https://github.com/bmarti44/javabox",
      engine: "OpenJDK 21 Zero interpreter via Emscripten",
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
      () => {
        const btn = document.getElementById("compile-run");
        const st = document.getElementById("status");
        return btn && !btn.disabled && st?.classList.contains("ready");
      },
      null,
      { timeout: 90_000 },
    );
    const coldInitMs = Math.round(performance.now() - t0);
    report.timing.coldInitMs = coldInitMs;

    async function runJava(name, filename, code, expectStr) {
      const termBefore = await page.locator(".xterm-rows").innerText().catch(() => "");
      const r0 = performance.now();
      await page.fill("#filename", filename);
      await page.fill("#code-editor", code);
      await page.click("#compile-run");
      await page.waitForFunction(
        ({ marker, prevLen }) => {
          const btn = document.getElementById("compile-run");
          const txt = document.querySelector(".xterm-rows")?.innerText || "";
          const readyAgain = btn && !btn.disabled;
          return readyAgain && (txt.includes(marker) || txt.length > prevLen + 8);
        },
        { marker: expectStr, prevLen: termBefore.length },
        { timeout: 45_000 },
      );
      // Small settle for buffered terminal flushes
      await page.waitForTimeout(250);
      const elapsedMs = Math.round(performance.now() - r0);
      const termAfter = await page.locator(".xterm-rows").innerText().catch(() => "");
      const delta = termAfter.slice(Math.max(0, termBefore.length - 40));
      const passed = termAfter.includes(expectStr);
      report.fixtures.push({ name, passed, elapsedMs, detail: delta.slice(-260) });
      return { passed, elapsedMs, delta };
    }

    const r1 = await runJava(
      "jdk21-hello-version",
      "Main.java",
      `import java.math.BigInteger;\nimport java.util.*;\npublic class Main {\n  record Pair(int a, String b) {}\n  public static void main(String[] args) {\n    var p = new Pair(42, List.of("first","second").get(0));\n    var big = BigInteger.valueOf(2).pow(64);\n    System.out.println("JAVA=" + System.getProperty("java.version") + " p=" + p.a() + ":" + p.b() + " big=" + big);\n  }\n}\n`,
      "big=18446744073709551616",
    );
    report.timing.firstOpMs = r1.elapsedMs;

    const r2 = await runJava(
      "compiler-tree-and-nio-files",
      "ProbeCaps.java",
      `import java.io.*;\nimport java.nio.file.*;\nimport javax.tools.ToolProvider;\npublic class ProbeCaps {\n  public static void main(String[] args) {\n    boolean hasJavac = ToolProvider.getSystemJavaCompiler() != null;\n    boolean hasTrees = false;\n    try { Class.forName("com.sun.source.util.Trees"); hasTrees = true; } catch (Throwable t) {}\n    String nioStatus = "ok";\n    try { var f = Files.createTempFile("jb", ".txt"); Files.writeString(f, "40+2"); nioStatus = Files.readString(f); } catch (Throwable t) { nioStatus = t.getClass().getSimpleName(); }\n    System.out.println("CAPS javac=" + hasJavac + " trees=" + hasTrees + " nio=" + nioStatus);\n  }\n}\n`,
      "CAPS javac=",
    );
    report.metadata.capsOutput = r2.delta;

    const r3 = await runJava(
      "warm-compute-loop",
      "Loop.java",
      `public class Loop {\n  public static void main(String[] args) {\n    long acc = 0;\n    for (long i = 0; i < 200000L; i++) acc += i;\n    System.out.println("WARM=" + acc);\n  }\n}\n`,
      "WARM=19999900000",
    );
    report.timing.warmMedianMs = r3.elapsedMs;

    // Note: Java 25 compact main (`void main()`) check — OpenJDK 21 should reject without --enable-preview
    const r4 = await runJava(
      "java25-compact-main-check",
      "Compact.java",
      `void main() { System.out.println("compact-ok"); }\n`,
      "Compact.java",
    );
    report.metadata.java25CompactNote = r4.delta.slice(-200);

    report.passed = report.fixtures.slice(0, 3).every((f) => f.passed);

    if (cdp) {
      const { metrics } = await cdp.send("Performance.getMetrics").catch(() => ({ metrics: [] }));
      const m = Object.fromEntries((metrics || []).map((x) => [x.name, x.value]));
      if (m.JSHeapUsedSize) report.memory.peakJsHeapMB = Number((m.JSHeapUsedSize / (1024 * 1024)).toFixed(2));
    }
    await page.screenshot({ path: path.join(resultsDir, "c3-javabox-chromium.png") }).catch(() => {});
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

  await writeFile(path.join(resultsDir, "c3-javabox-chromium.json"), `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `[c3-javabox] passed=${report.passed} coldInitMs=${report.timing.coldInitMs} transferMB=${report.network.totalTransferMB} decodedMB=${report.network.totalDecodedMB} fixtures=${report.fixtures.map((f) => `${f.name}:${f.passed}(${f.elapsedMs}ms)`).join(",")}`,
  );
  if (report.error) console.error(`[c3-javabox] error: ${report.error}`);
}

main();
