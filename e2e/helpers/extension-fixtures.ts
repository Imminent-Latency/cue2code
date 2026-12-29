import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { packageExtension } from "../../spikes/leetcode/tools/package-extension.mjs";
import { installCompanion } from "../../tools/setup-acp-companion.mjs";

export type UnpackedExtension = {
  tempDir: string;
  extDir: string;
  manifestPath: string;
  version: string;
  extensionId: string;
  cleanup: () => void;
};

/**
 * Packages the extension from the workspace and unpacks either the Chromium
 * sideload ZIP or Firefox XPI/ZIP into an isolated temporary directory.
 */
export async function unpackPackagedExtension(options: {
  kind: "sideload" | "firefox";
  extraOrigins?: string[];
  promotePermissions?: string[];
  promoteHostPermissions?: string[];
}): Promise<UnpackedExtension> {
  const tempDir = mkdtempSync(
    path.join(os.tmpdir(), `cue2code-e2e-ext-${options.kind}-`),
  );
  const outDir = path.join(tempDir, "dist");
  const extDir = path.join(tempDir, "ext");
  mkdirSync(extDir, { recursive: true });

  const runPackageExtension = packageExtension as (opts: {
    outDir?: string;
    syncClients?: boolean;
    extraOrigins?: string[];
  }) => Promise<{
    sideloadPath: string;
    firefoxPath: string;
    sideloadExtensionId?: string;
  }>;

  const pkg = await runPackageExtension({
    outDir,
    syncClients: false,
    extraOrigins: options.extraOrigins ?? [],
  });

  const archivePath =
    options.kind === "firefox" ? pkg.firefoxPath : pkg.sideloadPath;
  const entries = unzipSync(new Uint8Array(readFileSync(archivePath)));
  for (const [rel, data] of Object.entries(entries)) {
    const dest = path.join(extDir, rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, data);
  }

  const manifestPath = path.join(extDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    version: string;
    permissions?: string[];
    optional_permissions?: string[];
    host_permissions?: string[];
    optional_host_permissions?: string[];
  };

  if (options.promotePermissions?.length) {
    const promote = new Set(options.promotePermissions);
    manifest.permissions = [
      ...new Set([...(manifest.permissions ?? []), ...promote]),
    ];
    manifest.optional_permissions = (manifest.optional_permissions ?? []).filter(
      (p) => !promote.has(p),
    );
  }

  if (options.promoteHostPermissions?.length) {
    const promote = new Set(options.promoteHostPermissions);
    manifest.host_permissions = [
      ...new Set([...(manifest.host_permissions ?? []), ...promote]),
    ];
    manifest.optional_host_permissions = (
      manifest.optional_host_permissions ?? []
    ).filter((h) => !promote.has(h));
  }

  if (
    options.promotePermissions?.length ||
    options.promoteHostPermissions?.length
  ) {
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  return {
    tempDir,
    extDir,
    manifestPath,
    version: manifest.version,
    extensionId:
      options.kind === "firefox"
        ? "bridge@cue2code.com"
        : (pkg.sideloadExtensionId ?? ""),
    cleanup: () => {
      rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

export type MockOllamaServer = {
  origin: string;
  port: number;
  requests: Array<{ method: string; url: string; origin?: string }>;
  close: () => Promise<void>;
};

/** Starts a local loopback HTTP server simulating Ollama /api/tags & /v1/chat/completions. */
export async function startMockOllamaServer(): Promise<MockOllamaServer> {
  const requests: Array<{ method: string; url: string; origin?: string }> = [];
  const server = http.createServer((req, res) => {
    requests.push({
      method: req.method ?? "GET",
      url: req.url ?? "/",
      origin: req.headers.origin,
    });
    if (req.method === "GET" && req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          models: [{ name: "qwen2.5-coder:7b", model: "qwen2.5-coder:7b" }],
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/v1/chat/completions") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id: "chatcmpl-e2e",
          object: "chat.completion",
          model: "qwen2.5-coder:7b",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: "Mock Ollama reply from E2E",
              },
              finish_reason: "stop",
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock Ollama server failed to bind an ephemeral port.");
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    port: address.port,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

/**
 * Installs a disposable com.cue2code.acp native messaging manifest and stub
 * provider binary for isolated Chromium E2E runs on macOS and Linux.
 */
export async function installTempAcpCompanion({
  userDataDir,
  manifestPath,
  tempDir,
  providerId = "e2e-acp",
  providerLabel = "E2E Local Agent (ACP)",
}: {
  userDataDir: string;
  manifestPath: string;
  tempDir: string;
  providerId?: string;
  providerLabel?: string;
}): Promise<{
  extraEnv: Record<string, string>;
}> {
  const fakeBin = path.join(tempDir, "fake-acp-agent");
  writeFileSync(fakeBin, "#!/bin/sh\nexit 0\n");
  chmodSync(fakeBin, 0o700);

  const providersOverride = {
    [providerId]: {
      id: providerId,
      label: providerLabel,
      authMode: "local-cli",
      command: fakeBin,
      args: [],
      env: {},
    },
  };

  await installCompanion({
    profileDir: userDataDir,
    runtimeDir: path.join(tempDir, "acp-runtime"),
    manifestPath,
    force: true,
    providersOverride,
  });

  const extraEnv: Record<string, string> = {};
  if (process.platform === "linux") {
    const xdgConfigHome = path.join(tempDir, "xdg-config");
    for (const browserSubdir of ["chromium", "google-chrome"]) {
      await installCompanion({
        profileDir: path.join(xdgConfigHome, browserSubdir),
        runtimeDir: path.join(tempDir, "acp-runtime"),
        manifestPath,
        force: true,
        providersOverride,
      });
    }
    extraEnv.XDG_CONFIG_HOME = xdgConfigHome;
  }

  return { extraEnv };
}

/**
 * Skips welcome onboarding and dismisses the guided walkthrough if shown on a
 * fresh E2E data directory.
 */
export async function dismissOnboardingIfPresent(page: Page): Promise<void> {
  const skipBtn = page.getByRole("button", { name: /^Skip setup$/i });
  const nav = page.locator("nav[aria-label='Primary']");

  await Promise.race([
    skipBtn.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {}),
    nav.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {}),
  ]);

  if (await skipBtn.isVisible().catch(() => false)) {
    await skipBtn.click();
    await page
      .locator(".onboarding-shell")
      .waitFor({ state: "detached", timeout: 15_000 })
      .catch(() => {});
  }

  const dismissTourBtn = page.getByRole("button", {
    name: /Skip tour|Dismiss walkthrough|Close tour/i,
  });
  if (await dismissTourBtn.isVisible().catch(() => false)) {
    await dismissTourBtn.click().catch(() => {});
  }
}
