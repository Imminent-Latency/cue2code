import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, firefox, test } from "@playwright/test";
import {
  dismissOnboardingIfPresent,
  startMockOllamaServer,
  unpackPackagedExtension,
} from "./helpers/extension-fixtures";
import {
  allocateEphemeralPort,
  connectFirefoxRdp,
  type FirefoxRdpTab,
} from "./helpers/firefox-rdp";

test("packaged v0.5.3 Firefox extension: MessageChannel relay, Ollama proxy, Chromium-only ACP UI, and RDP-verified setup.html", async ({
  baseURL,
}) => {
  const appOrigin = baseURL ?? "http://127.0.0.1:4392";
  const ext = await unpackPackagedExtension({
    kind: "firefox",
    extraOrigins: [appOrigin],
  });
  const profileDir = mkdtempSync(path.join(os.tmpdir(), "c2c-ff-profile-"));
  const mockOllama = await startMockOllamaServer();
  const rdpPort = await allocateEphemeralPort();

  try {
    const context = await firefox.launchPersistentContext(profileDir, {
      headless: true,
      args: ["-start-debugger-server", String(rdpPort)],
      firefoxUserPrefs: {
        "devtools.debugger.remote-enabled": true,
        "devtools.debugger.prompt-connection": false,
        "devtools.chrome.enabled": true,
        "xpinstall.signatures.required": false,
      },
    });
    const rdp = await connectFirefoxRdp(rdpPort);
    const pageErrors: string[] = [];

    try {
      const addon = await rdp.installTemporaryAddon(ext.extDir);
      expect(addon.id).toBe("bridge@cue2code.com");

      const page = await context.newPage();
      page.on("pageerror", (e) => pageErrors.push(e.message));
      await page.goto(`${appOrigin}/settings/connections`, {
        waitUntil: "domcontentloaded",
      });
      await dismissOnboardingIfPresent(page);

      await expect(
        page.getByText("Cue2Code Bridge is connected"),
      ).toBeVisible();
      await expect(
        page.getByText(`Version ${ext.version} answered from this browser.`),
      ).toBeVisible();

      const sendBridge = <T = any>(op: string, args: Record<string, unknown> = {}) =>
        page.evaluate(
          ({ opName, opArgs }) =>
            new Promise<any>((resolve, reject) => {
              const ch = new MessageChannel();
              const timer = setTimeout(
                () => reject(new Error(`Firefox bridge timeout for ${opName}`)),
                10_000,
              );
              ch.port1.onmessage = (ev) => {
                if (ev.data?.received) return;
                clearTimeout(timer);
                resolve(ev.data);
              };
              window.postMessage(
                {
                  type: "cue2code:bridge-request",
                  request: { protocol: 1, op: opName, args: opArgs },
                },
                window.location.origin,
                [ch.port2],
              );
            }),
          { opName: op, opArgs: args },
        ) as Promise<T>;

      const ping = await sendBridge("ping");
      expect(ping.ok).toBe(true);
      expect(ping.data.transport).toBe("firefox-extension");
      expect(ping.data.version).toBe(ext.version);
      expect(ping.data.acpRelay).toBe(false);
      expect(ping.data.nativeMessagingPermission).toBe(false);

      const reqPerm = await sendBridge("requestPermissions", {
        scope: "leetcode",
      });
      expect(reqPerm.ok).toBe(false);
      expect(reqPerm.errorCode).toBe("PERMISSION_DENIED");

      const ollamaTags = await sendBridge("localLlmRequest", {
        url: `${mockOllama.origin}/api/tags`,
        method: "GET",
      });
      expect(ollamaTags.ok).toBe(true);
      expect(ollamaTags.data.status).toBe(200);
      expect(ollamaTags.data.text).toContain("qwen2.5-coder:7b");
      expect(mockOllama.requests.length).toBeGreaterThanOrEqual(1);

      const localAiLabel = page.getByText("Local AI & agents", { exact: true });
      if (await localAiLabel.isVisible().catch(() => false)) {
        await localAiLabel.click();
      }
      await expect(page.getByText("Desktop Chromium required")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Test companion" }),
      ).toHaveCount(0);

      // Verify /extension wizard Stage 2 classifies ACP as unsupported on Firefox.
      await page.goto(`${appOrigin}/extension`, {
        waitUntil: "domcontentloaded",
      });
      const addMoreBtn = page.getByRole("button", { name: "Add more" });
      await Promise.race([
        addMoreBtn.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {}),
        page
          .getByRole("heading", { name: "Connected sites" })
          .waitFor({ state: "visible", timeout: 15_000 })
          .catch(() => {}),
      ]);
      if (await addMoreBtn.isVisible().catch(() => false)) {
        await addMoreBtn.click();
      }
      await expect(
        page.getByRole("heading", { name: "Connected sites" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Local AI & agents" }),
      ).toBeVisible();
      await expect(
        page.getByText("Local coding agents require Chromium"),
      ).toBeVisible();

      // Trigger openOptions({ tab: "local-ai" }) over MessageChannel and inspect setup.html via RDP.
      const openOpts = await sendBridge("openOptions", { tab: "local-ai" });
      expect(openOpts.ok).toBe(true);

      let setupTab: FirefoxRdpTab | undefined;
      for (let i = 0; i < 30; i++) {
        const tabs = await rdp.listTabs();
        setupTab = tabs.find((t) => t.url?.endsWith("/setup.html"));
        if (setupTab) break;
        await page.waitForTimeout(150);
      }
      expect(setupTab).toBeDefined();

      // Give setup.mjs a brief tick to finish reading chrome.storage.local hint.
      let state: {
        version: string | null;
        localAiSelected: string | null;
        acpStatus: string | null;
        acpAccess: string | undefined;
        companionInstallHidden: boolean | undefined;
        companionSummary: string | undefined;
      } | undefined;
      for (let i = 0; i < 20; i++) {
        state = await rdp.evaluateInTab(
          setupTab!.actor,
          `JSON.stringify({
            version: document.querySelector("#version")?.textContent ?? null,
            localAiSelected: document.querySelector("#tab-local-ai")?.getAttribute("aria-selected") ?? null,
            acpStatus: document.querySelector("[data-scope=nativeMessaging] [data-status]")?.textContent ?? null,
            acpAccess: document.querySelector("[data-scope=nativeMessaging]")?.dataset.access,
            companionInstallHidden: document.querySelector("#companion-install")?.hidden,
            companionSummary: document.querySelector("#companion-summary")?.textContent?.trim(),
          })`,
        );
        if (
          state?.localAiSelected === "true" &&
          state?.acpAccess === "unsupported"
        ) {
          break;
        }
        await page.waitForTimeout(150);
      }

      expect(state?.version).toBe(`Installed version ${ext.version}.`);
      expect(state?.localAiSelected).toBe("true");
      expect(state?.acpStatus).toBe("Chromium only");
      expect(state?.acpAccess).toBe("unsupported");
      expect(state?.companionInstallHidden).toBe(true);
      expect(state?.companionSummary).toContain("Chromium");

      const switched = await rdp.evaluateInTab<{
        sitesSelected: string | null;
        sitesHidden: boolean | undefined;
      }>(
        setupTab!.actor,
        `(() => {
          document.querySelector("#tab-sites")?.click();
          return JSON.stringify({
            sitesSelected: document.querySelector("#tab-sites")?.getAttribute("aria-selected"),
            sitesHidden: document.querySelector("#panel-sites")?.hidden,
          });
        })()`,
      );
      expect(switched.sitesSelected).toBe("true");
      expect(switched.sitesHidden).toBe(false);
      expect(pageErrors).toEqual([]);
    } finally {
      rdp.close();
      await context.close();
    }
  } finally {
    await mockOllama.close();
    ext.cleanup();
    rmSync(profileDir, { recursive: true, force: true });
  }
});
