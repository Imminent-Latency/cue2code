import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import {
  dismissOnboardingIfPresent,
  installTempAcpCompanion,
  startMockOllamaServer,
  unpackPackagedExtension,
} from "./helpers/extension-fixtures";

async function findOrWaitForSetupPage(
  context: Awaited<ReturnType<typeof chromium.launchPersistentContext>>,
  extensionId: string,
): Promise<Page> {
  const expectedUrl = `chrome-extension://${extensionId}/setup.html`;
  const existing = context.pages().find((p) => p.url().startsWith(expectedUrl));
  if (existing) return existing;

  try {
    return await context.waitForEvent("page", {
      predicate: (p) => p.url().startsWith(expectedUrl),
      timeout: 5_000,
    });
  } catch {
    const manual = await context.newPage();
    await manual.goto(expectedUrl, { waitUntil: "domcontentloaded" });
    return manual;
  }
}

test("packaged v0.5.3 sideload extension: options tabs, keyboard nav, strict optional permissions, openOptions deep-link, and origin guard", async ({
  baseURL,
}) => {
  const appOrigin = baseURL ?? "http://127.0.0.1:4392";
  const ext = await unpackPackagedExtension({
    kind: "sideload",
    extraOrigins: [appOrigin],
  });
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "c2c-ch-profile-"));
  const untrustedServer = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><h1>Untrusted</h1>");
  });

  try {
    await new Promise<void>((resolve) =>
      untrustedServer.listen(0, "127.0.0.1", () => resolve()),
    );
    const untrustedAddr = untrustedServer.address();
    if (!untrustedAddr || typeof untrustedAddr === "string") {
      throw new Error("Failed to bind untrusted HTTP server.");
    }
    const untrustedOrigin = `http://127.0.0.1:${untrustedAddr.port}`;

    const context = await chromium.launchPersistentContext(profileDir, {
      channel: "chromium",
      headless: true,
      args: [
        `--disable-extensions-except=${ext.extDir}`,
        `--load-extension=${ext.extDir}`,
      ],
    });
    const pageErrors: string[] = [];

    try {
      const sw =
        context.serviceWorkers()[0] ??
        (await context.waitForEvent("serviceworker", { timeout: 10_000 }));
      expect(sw.url()).toContain(`${ext.extensionId}/chromium-background.mjs`);

      const setupPage = await findOrWaitForSetupPage(context, ext.extensionId);
      setupPage.on("pageerror", (e) => pageErrors.push(e.message));
      await setupPage.waitForLoadState("domcontentloaded");

      await expect(setupPage.locator("#version")).toHaveText(
        `Installed version ${ext.version}.`,
      );
      await expect(setupPage.locator("#tab-sites")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(setupPage.locator("#panel-sites")).toBeVisible();
      await expect(setupPage.locator("#panel-local-ai")).toBeHidden();

      for (const scope of ["leetcode", "aoc", "systemscheck"]) {
        await expect(
          setupPage.locator(`[data-scope="${scope}"] [data-status]`),
        ).toHaveText("Access needed");
      }

      // Click switch + full keyboard navigation between tabs
      await setupPage.locator("#tab-local-ai").click();
      await expect(setupPage.locator("#tab-local-ai")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(setupPage.locator("#panel-local-ai")).toBeVisible();
      await expect(setupPage.locator("#extension-id")).toHaveText(
        ext.extensionId,
      );
      await expect(setupPage.locator("#companion-cmd")).toContainText(
        "node tools/setup-acp-companion.mjs --force",
      );
      await expect(
        setupPage.locator('[data-scope="ollama"] [data-status]'),
      ).toHaveText("Access needed");
      await expect(
        setupPage.locator('[data-scope="nativeMessaging"] [data-status]'),
      ).toHaveText("Access needed");

      await setupPage.locator("#tab-local-ai").press("ArrowLeft");
      await expect(setupPage.locator("#tab-sites")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await setupPage.locator("#tab-sites").press("End");
      await expect(setupPage.locator("#tab-local-ai")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await setupPage.locator("#tab-local-ai").press("Home");
      await expect(setupPage.locator("#tab-sites")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await setupPage.locator("#tab-sites").press("ArrowRight");
      await expect(setupPage.locator("#tab-local-ai")).toHaveAttribute(
        "aria-selected",
        "true",
      );

      // Leave Connected sites active so openOptions({ tab: "local-ai" }) proves deep-linking.
      await setupPage.locator("#tab-sites").click();
      await expect(setupPage.locator("#tab-sites")).toHaveAttribute(
        "aria-selected",
        "true",
      );

      const appPage = await context.newPage();
      appPage.on("pageerror", (e) => pageErrors.push(e.message));
      await appPage.goto(`${appOrigin}/settings/connections`, {
        waitUntil: "domcontentloaded",
      });
      await dismissOnboardingIfPresent(appPage);

      await expect(
        appPage.getByText("Cue2Code Bridge is connected"),
      ).toBeVisible();
      await expect(
        appPage.getByText(`Version ${ext.version} answered from this browser.`),
      ).toBeVisible();

      const ping = await appPage.evaluate(
        (id) =>
          new Promise<any>((resolve, reject) => {
            (globalThis as any).chrome.runtime.sendMessage(
              id,
              { protocol: 1, op: "ping", args: {} },
              (res: any) => {
                const err = (globalThis as any).chrome.runtime.lastError;
                if (err) reject(new Error(err.message));
                else resolve(res);
              },
            );
          }),
        ext.extensionId,
      );
      expect(ping.ok).toBe(true);
      expect(ping.data.version).toBe(ext.version);
      expect(ping.data.leetcodePermission).toBe(false);
      expect(ping.data.localOllamaPermission).toBe(false);
      expect(ping.data.nativeMessagingPermission).toBe(false);
      expect(ping.data.acpRelay).toBe(true);

      const blockedLlm = await appPage.evaluate(
        (id) =>
          new Promise<any>((resolve) => {
            (globalThis as any).chrome.runtime.sendMessage(
              id,
              {
                protocol: 1,
                op: "localLlmRequest",
                args: { url: "http://127.0.0.1:11434/api/tags", method: "GET" },
              },
              (res: any) => resolve(res),
            );
          }),
        ext.extensionId,
      );
      expect(blockedLlm.ok).toBe(false);
      expect(blockedLlm.errorCode).toBe("LOCAL_LLM_PERMISSION_MISSING");

      await appPage.getByText("Local AI & agents", { exact: true }).click();
      await expect(
        appPage.getByText("Native messaging permission needed"),
      ).toBeVisible();
      await appPage.getByRole("button", { name: /Allow in extension/i }).click();

      // Already-open options tab responds via chrome.storage.onChanged.
      await expect(setupPage.locator("#tab-local-ai")).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect(setupPage.locator("#panel-local-ai")).toBeVisible();

      // Untrusted loopback origin cannot talk to the extension.
      const untrustedPage = await context.newPage();
      await untrustedPage.goto(untrustedOrigin, {
        waitUntil: "domcontentloaded",
      });
      const untrustedRes = await untrustedPage.evaluate(
        (id) =>
          new Promise<{ reachable: boolean }>((resolve) => {
            const rt = (globalThis as any).chrome?.runtime;
            if (!rt?.sendMessage) {
              resolve({ reachable: false });
              return;
            }
            rt.sendMessage(
              id,
              { protocol: 1, op: "ping", args: {} },
              (res: any) => {
                if (rt.lastError || !res?.ok) resolve({ reachable: false });
                else resolve({ reachable: true });
              },
            );
          }),
        ext.extensionId,
      );
      expect(untrustedRes.reachable).toBe(false);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await new Promise<void>((resolve) => untrustedServer.close(() => resolve()));
    ext.cleanup();
    rmSync(profileDir, { recursive: true, force: true });
  }
});

test("granted Local Ollama loopback proxy and real Chrome Native Messaging ACP companion Test companion flow", async ({
  baseURL,
}) => {
  const appOrigin = baseURL ?? "http://127.0.0.1:4392";
  const ext = await unpackPackagedExtension({
    kind: "sideload",
    extraOrigins: [appOrigin],
    promotePermissions: [
      "nativeMessaging",
      "declarativeNetRequestWithHostAccess",
    ],
    promoteHostPermissions: ["http://127.0.0.1/*", "http://localhost/*"],
  });
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "c2c-ch-acp-profile-"));
  const mockOllama = await startMockOllamaServer();

  try {
    const { extraEnv } = await installTempAcpCompanion({
      userDataDir: profileDir,
      manifestPath: ext.manifestPath,
      tempDir: ext.tempDir,
      providerLabel: "E2E Local Agent (ACP)",
    });

    const context = await chromium.launchPersistentContext(profileDir, {
      channel: "chromium",
      headless: true,
      env: { ...process.env, ...extraEnv },
      args: [
        `--disable-extensions-except=${ext.extDir}`,
        `--load-extension=${ext.extDir}`,
      ],
    });
    const pageErrors: string[] = [];

    try {
      await (
        context.serviceWorkers()[0] ??
        context.waitForEvent("serviceworker", { timeout: 10_000 })
      );

      const page = await context.newPage();
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await page.goto(`${appOrigin}/settings/connections`, {
        waitUntil: "domcontentloaded",
      });
      await dismissOnboardingIfPresent(page);

      // Defaults to Local AI & agents when practice sites are off and Ollama/ACP are granted.
      await expect(
        page.getByText("Connected via Cue2Code Bridge"),
      ).toBeVisible();
      await expect(page.getByText("Native messaging allowed")).toBeVisible();

      // Verify localLlmRequest proxies GET /api/tags and POST /v1/chat/completions cleanly.
      const tagsRes = await page.evaluate(
        ({ id, url }) =>
          new Promise<any>((resolve, reject) => {
            (globalThis as any).chrome.runtime.sendMessage(
              id,
              {
                protocol: 1,
                op: "localLlmRequest",
                args: { url, method: "GET" },
              },
              (res: any) => {
                const err = (globalThis as any).chrome.runtime.lastError;
                if (err) reject(new Error(err.message));
                else resolve(res);
              },
            );
          }),
        { id: ext.extensionId, url: `${mockOllama.origin}/api/tags` },
      );
      expect(tagsRes.ok).toBe(true);
      expect(tagsRes.data.status).toBe(200);
      expect(tagsRes.data.text).toContain("qwen2.5-coder:7b");

      const chatRes = await page.evaluate(
        ({ id, url }) =>
          new Promise<any>((resolve, reject) => {
            (globalThis as any).chrome.runtime.sendMessage(
              id,
              {
                protocol: 1,
                op: "localLlmRequest",
                args: {
                  url,
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    model: "qwen2.5-coder:7b",
                    messages: [{ role: "user", content: "hi" }],
                  }),
                },
              },
              (res: any) => {
                const err = (globalThis as any).chrome.runtime.lastError;
                if (err) reject(new Error(err.message));
                else resolve(res);
              },
            );
          }),
        { id: ext.extensionId, url: `${mockOllama.origin}/v1/chat/completions` },
      );
      expect(chatRes.ok).toBe(true);
      expect(chatRes.data.status).toBe(200);
      expect(chatRes.data.text).toContain("Mock Ollama reply from E2E");
      expect(mockOllama.requests.length).toBeGreaterThanOrEqual(2);

      // Click Test companion in Cue2Code UI -> spawns real com.cue2code.acp native host.
      await page.getByRole("button", { name: "Test companion" }).click();
      await expect(
        page.getByText("Local ACP companion connected"),
      ).toBeVisible();
      await expect(
        page.getByText("Companion ready · E2E Local Agent (ACP)."),
      ).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await mockOllama.close();
    ext.cleanup();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
