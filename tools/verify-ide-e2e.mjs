import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

const PORT = 4390;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-ide-e2e-"));

async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/state`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${BASE_URL}`);
}

const server = spawn(
  path.join(process.cwd(), "node_modules", ".bin", "next"),
  ["start", "-H", "127.0.0.1", "-p", String(PORT)],
  {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DUO_PORT: String(PORT),
      DUO_SANDBOX: "1",
      DUO_DATA_DIR: dataDir,
      CUE_DATA_DIR: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);

try {
  await waitForServer();
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await page.goto(`${BASE_URL}/ide`, { waitUntil: "networkidle" });
    await page.waitForSelector(".wb-workbench");
    await page.waitForSelector(".monaco-editor");

    // Verify JS starter runs via QuickJS-NG WASM runner in browser
    await page.click("button:has-text('Run')");
    await page.waitForFunction(
      () => document.body.innerText.includes("Hello from Cue2Code IDE (JS)"),
      null,
      { timeout: 15_000 },
    );

    // Switch to Rust starter and run via browser WASM rustc.wasm (zero companion)
    await page.selectOption("select[aria-label='Language starter']", "rust");
    await page.waitForSelector("text=main.rs");
    await page.click("button:has-text('Run')");
    await page.waitForFunction(
      () => document.body.innerText.includes("Hello from Cue2Code IDE (Rust)"),
      null,
      { timeout: 90_000 },
    );

    // Switch to Python starter
    await page.selectOption("select[aria-label='Language starter']", "python");
    await page.waitForSelector("text=main.py");

    // Toggle Search dock extension
    await page.click("button:has-text('Search')");
    await page.waitForSelector("input[aria-label='Search files']");
    await page.fill("input[aria-label='Search files']", "solve");
    await page.waitForSelector("text=main.py:1");

    // Open Split Editor group
    await page.click("button[aria-label='Split editor right']");
    await page.waitForSelector("div[aria-label='Split editor group']");

    // Open Command Palette via keyboard shortcut & open Settings virtual tab
    await page.keyboard.press(process.platform === "darwin" ? "Meta+KeyK" : "Control+KeyK");
    await page.waitForSelector("div[aria-label='Command palette']");
    await page.fill("input[aria-label='Type a command or file name']", "Open Editor Settings");
    await page.keyboard.press("Enter");
    await page.waitForSelector("div[aria-label='Editor settings']");

    assert.deepEqual(errors, [], `Console/page errors on /ide: ${errors.join(" | ")}`);
    console.log("PASS: /ide standalone browser IDE E2E verified cleanly");
  } finally {
    await browser.close();
  }
} finally {
  server.kill("SIGTERM");
  rmSync(dataDir, { recursive: true, force: true });
}
