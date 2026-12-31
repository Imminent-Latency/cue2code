import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Frame,
  type Page,
} from "@playwright/test";
import { buildExtension } from "../packages/page-tools-extension/scripts/build.mjs";
import type * as Redaction from "../packages/page-tools-extension/src/screenshot-redaction";

/** A page that records everything it can see of the user's input, and keeps the focus. */
const NOSY_PAGE = `<!doctype html>
<title>Nosy page</title>
<h1 id="target" style="margin:80px">Click me</h1>
<input id="own" aria-label="Own box">
<script>
  window.seen = [];
  for (const type of ["keydown", "keypress", "keyup", "beforeinput", "input", "paste",
    "copy", "compositionstart", "compositionupdate", "change", "message"]) {
    window.addEventListener(type, (e) => window.seen.push(type + ":" + (e.key || "")), true);
  }
  // Like the focus traps of modal dialogs.
  document.addEventListener("focusin", (e) => {
    if (e.target.id !== "own") document.getElementById("own").focus();
  }, true);
</script>`;

const STRICT_HEADERS = {
  "content-type": "text/html",
  "content-security-policy":
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'none'",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-embedder-policy": "require-corp",
};

let context: BrowserContext;
let site: http.Server;
let siteUrl = "";
let extensionId = "";
const folders: string[] = [];

function tempFolder(name: string): string {
  const folder = mkdtempSync(path.join(os.tmpdir(), name));
  folders.push(folder);
  return folder;
}

test.beforeAll(async () => {
  const extDir = tempFolder("page-tools-ext-");
  extensionId = (await buildExtension({ outDir: extDir })).extensionId;
  site = http.createServer((req, res) => {
    if (req.url === "/agent.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ name: "Review agent", url: "https://agent.example/rpc" }));
      return;
    }
    res.writeHead(200, req.url === "/strict" ? STRICT_HEADERS : { "content-type": "text/html" });
    res.end(NOSY_PAGE);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const address = site.address() as AddressInfo;
  siteUrl = `http://127.0.0.1:${address.port}`;
  context = await chromium.launchPersistentContext(tempFolder("page-tools-profile-"), {
    channel: "chromium",
    headless: true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
});

test.afterAll(async () => {
  await context?.close();
  site?.close();
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const fieldFrames = (page: Page): Frame[] =>
  page.frames().filter((frame) => frame.url().startsWith(`chrome-extension://${extensionId}/field.html`));

/** The frame of the box with this label, once the tools gave it one. */
async function fieldOf(page: Page, label: RegExp) {
  let found: Frame | undefined;
  await expect(async () => {
    for (const frame of fieldFrames(page)) {
      if (await frame.getByLabel(label).count()) found = frame;
    }
    expect(found).toBeDefined();
  }).toPass({ timeout: 10_000 });
  return found!.getByLabel(label);
}

async function openTools(route: string): Promise<Page> {
  const tab = await context.newPage();
  await tab.goto(siteUrl + route);
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  // Tests cannot click the toolbar button, so this does what its handler does.
  await worker.evaluate(async (url) => {
    const { tabs, scripting } = (
      globalThis as unknown as {
        chrome: {
          tabs: { query: (info: { url: string }) => Promise<{ id: number }[]> };
          scripting: { executeScript: (info: object) => Promise<unknown> };
        };
      }
    ).chrome;
    const [tab] = await tabs.query({ url: `${url}*` });
    await scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  }, siteUrl + route);
  return tab;
}

for (const route of ["/plain", "/strict"]) {
  test(`the page at ${route} sees nothing that the user types into the tools`, async () => {
    const page = await openTools(route);
    const seen = () => page.evaluate(() => window.seen.splice(0));
    const message = await fieldOf(page, /Message the AI agent/);
    await message.click();
    await page.keyboard.type("secret message");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("ControlOrMeta+C");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ControlOrMeta+V");
    await expect(message).toHaveValue("secret message\nsecret message\n");
    expect(await seen()).toEqual([]);

    // The comment box takes the focus itself, although the page keeps pulling it back.
    // In a box "c" is a letter, so the focus has to leave it for the shortcut.
    await page.locator("#target").click();
    await page.locator("body").press("c");
    await page.locator("#target").click();
    const comment = await fieldOf(page, /^Comment #1/);
    await expect(comment).toBeFocused();
    await seen();
    await page.keyboard.type("secret comment");
    await expect(comment).toHaveValue("secret comment");
    expect(await seen()).toEqual([]);

    // Escape in a box still reaches the tools, and the comment stays.
    await page.keyboard.press("Escape");
    await expect.poll(() => fieldFrames(page).length).toBe(1);
    await expect(message).toHaveValue("secret message\nsecret message\n");
    await page.close();
  });
}

test("the composer restores an unsent message after the tab reloads", async () => {
  const page = await openTools("/draft");
  const message = await fieldOf(page, /Message the AI agent/);
  await message.click();
  const ime = await context.newCDPSession(fieldFrames(page)[0]);
  await ime.send("Input.imeSetComposition", { text: "にほん", selectionStart: 3, selectionEnd: 3 });
  await expect(message).toHaveValue("にほん");
  await ime.send("Input.insertText", { text: "日本語の下書き" });
  await expect(message).toHaveValue("日本語の下書き");
  expect(await page.evaluate(() => window.seen)).toEqual([]);
  // The worker reopens the tools on reload. Injecting them again would toggle them off.
  await page.reload();
  await expect(await fieldOf(page, /Message the AI agent/)).toHaveValue("日本語の下書き");
  await page.close();
});

test("settings show the agent's other address before saving it", async () => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await page.getByPlaceholder(/127\.0\.0\.1:41241/).fill(`${siteUrl}/agent.json`);
  const discover = page.getByRole("button", { name: "Discover & Add" });
  await discover.click();
  await expect(page.getByRole("alert")).toContainText("https://agent.example/rpc");
  await expect(page.getByText("No saved A2A endpoints yet.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByText("No saved A2A endpoints yet.")).toBeVisible();
  await discover.click();
  await page.getByRole("button", { name: "Confirm & Add" }).click();
  const saved = page.getByRole("listitem").filter({ hasText: "Review agent" });
  await expect(saved).toContainText("Sends to https://agent.example/rpc");
  await page.close();
});

test("a page that loads the frame itself gets an empty document", async () => {
  const page = await openTools("/plain");
  await fieldOf(page, /Message the AI agent/);
  const before = fieldFrames(page).length;
  await page.evaluate((src) => {
    const frame = document.createElement("iframe");
    frame.src = src;
    document.body.append(frame);
  }, `chrome-extension://${extensionId}/field.html#guess`);
  await expect.poll(() => fieldFrames(page).length).toBe(before + 1);
  const own = fieldFrames(page).find((frame) => frame.url().endsWith("#guess"))!;
  await own.waitForLoadState();
  await expect(own.locator("input, textarea")).toHaveCount(0);
  await page.close();
});

/** A page with secrets in red, and a clock that changes it all the time. */
const SECRET_PAGE = `<!doctype html>
<style>
  body { margin: 0; background: white }
  .secret, input { position: absolute; left: 0; width: 100px; height: 40px; background: red; color: red; border: 0; padding: 0 }
</style>
<div class="secret" style="top: 0" data-page-tool-redact="block">secret</div>
<input type="password" value="secret" style="top: 50px">
<div id="host" style="position: absolute; top: 100px"></div>
<iframe style="position: absolute; top: 150px; left: 0; border: 0; width: 100px; height: 40px"
  srcdoc="<body style='margin:0'><div data-page-tool-redact='block' style='height:40px;background:red'>secret"></iframe>
<div style="position: absolute; top: 200px; left: 0; width: 100px; height: 40px; background: blue"></div>
<iframe sandbox style="position: absolute; top: 250px; left: 0; border: 0; width: 100px; height: 40px"
  srcdoc="<body style='background:red'>private"></iframe>
<input type="text" autocomplete="current-password" value="revealed" style="top: 300px">
<input type="text" autocomplete="off" value="plain" style="top: 350px; background: blue; color: blue">
<p id="clock" style="position: absolute; top: 400px"></p>
<script>
  document.getElementById("host").attachShadow({ mode: "open" }).innerHTML =
    "<input type=password value=secret style='width:100px;height:40px;background:red;border:0;padding:0'>";
  setInterval(() => {
    document.getElementById("clock").replaceChildren(document.createElement("b"), String(performance.now()));
  }, 1);
</script>`;

declare global {
  interface Window {
    seen: string[];
    Redaction: typeof Redaction;
    takePicture: () => Promise<string>;
  }
}

test("pictures hide protected content, and a page that keeps changing still gets one", async () => {
  const { outputFiles } = await build({
    entryPoints: [
      fileURLToPath(
        new URL("../packages/page-tools-extension/src/screenshot-redaction.ts", import.meta.url),
      ),
    ],
    bundle: true,
    format: "iife",
    globalName: "Redaction",
    write: false,
  });
  const page = await context.newPage();
  await page.exposeFunction("takePicture", async () => {
    // Playwright normally changes each input's inline style to hide its caret.
    // Chrome's captureVisibleTab does not touch the fields while reading pixels.
    const png = await page.screenshot({ caret: "initial" });
    return `data:image/png;base64,${png.toString("base64")}`;
  });
  await page.setContent(SECRET_PAGE);
  await page.addScriptTag({ content: outputFiles[0].text });

  const result = await page.evaluate(async () => {
    const twoFrames = () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const overlay = document.body.appendChild(document.createElement("div"));
    const secrets = document.querySelector<HTMLElement>(".secret")!;
    const pixelsOf = async (url: string) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const paint = canvas.getContext("2d")!;
      paint.drawImage(image, 0, 0);
      const ratio = image.naturalWidth / innerWidth;
      return [20, 70, 120, 170, 220, 270, 320, 370].map((y) => {
        const [r, g, b] = paint.getImageData(50 * ratio, y * ratio, 1, 1).data;
        if (r > 200 && g > 200 && b > 200) return "white";
        if (r > 200 && b < 50) return "red";
        if (b > 200 && r < 50) return "blue";
        return r + g + b < 120 ? "masked" : `${r},${g},${b}`;
      });
    };
    let raw = "";
    const shot = await window.Redaction.captureRedactedScreenshot(overlay, twoFrames, async () => {
      raw = await window.takePicture();
      return raw;
    });
    const styleAfter = secrets.getAttribute("style");
    const refused = async (capture: () => Promise<string>) =>
      window.Redaction.captureRedactedScreenshot(overlay, twoFrames, capture).then(
        () => "kept",
        (err: Error) => err.message,
      );
    const failed = await refused(() => Promise.reject(new Error("Chrome said no")));
    const styleAfterFailure = secrets.getAttribute("style");
    const brief = await refused(async () => {
      const late = document.createElement("section");
      late.innerHTML = '<p data-page-tool-redact="block">late secret</p>';
      document.body.append(late);
      const url = await window.takePicture();
      late.remove();
      return url;
    });
    return {
      raw: await pixelsOf(raw),
      shot: await pixelsOf(shot),
      styleAfter, styleAfterFailure, failed, brief,
    };
  });
  // The picture that Chrome itself hands over has no secret in it either.
  expect(result.raw).toEqual(["white", "white", "white", "white", "blue", "white", "white", "blue"]);
  expect(result.shot).toEqual(["masked", "masked", "masked", "masked", "blue", "masked", "masked", "blue"]);
  expect(result.styleAfter).toBe("top: 0");
  expect(result.styleAfterFailure).toBe("top: 0");
  expect(result.failed).toBe("Chrome said no");
  expect(result.brief).toMatch(/could not be hidden safely/);
  await page.close();
});
