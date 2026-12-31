import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { access, chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  EXTENSION_ID,
  EXTENSION_NAME,
  NATIVE_HOST_NAME,
} from "../src/manifest-data.mjs";
import { resolveAcpSpec } from "../native-host/acp-manager.mjs";

const PKG_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = path.resolve(PKG_ROOT, "..", "..");
const HOST_SCRIPT = path.join(PKG_ROOT, "native-host/host.mjs");
const DEFAULT_RUNTIME_DIR = path.join(homedir(), ".page-tools-acp");

function shQuote(value) {
  return "'" + String(value).replaceAll("'", "'\\''") + "'";
}

async function fileExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export function resolveBrowserProfileDir(browser = "chrome") {
  const key = String(browser).toLowerCase();
  const home = homedir();
  if (process.platform === "darwin") {
    const map = {
      chrome: path.join(home, "Library/Application Support/Google/Chrome"),
      "chrome-testing": path.join(
        home,
        "Library/Application Support/Google/ChromeForTesting",
      ),
      brave: path.join(
        home,
        "Library/Application Support/BraveSoftware/Brave-Browser",
      ),
      edge: path.join(home, "Library/Application Support/Microsoft Edge"),
      chromium: path.join(home, "Library/Application Support/Chromium"),
      dia: path.join(home, "Library/Application Support/Dia/User Data"),
      arc: path.join(home, "Library/Application Support/Arc/User Data"),
    };
    if (!map[key]) {
      throw new Error(`Unsupported browser "${browser}". Pass --profile <dir>.`);
    }
    return map[key];
  }
  if (process.platform === "linux") {
    const map = {
      chrome: path.join(home, ".config/google-chrome"),
      "chrome-testing": path.join(home, ".config/google-chrome-for-testing"),
      brave: path.join(home, ".config/BraveSoftware/Brave-Browser"),
      edge: path.join(home, ".config/microsoft-edge"),
      chromium: path.join(home, ".config/chromium"),
    };
    if (!map[key]) {
      throw new Error(`Unsupported browser "${browser}". Pass --profile <dir>.`);
    }
    return map[key];
  }
  throw new Error(
    "Native Messaging host installer currently supports macOS and Linux.",
  );
}

export function detectInstalledProviders({
  adapterSearchRoots = [REPO_ROOT, PKG_ROOT],
  envPath = process.env.PATH || "",
  nodePath = process.execPath,
} = {}) {
  const baseConfig = { adapterSearchRoots, envPath, nodePath };
  const detected = {};
  for (const id of ["omp-acp", "claude-acp", "agy-acp", "codex-acp"]) {
    const spec = resolveAcpSpec(id, baseConfig);
    if (spec) {
      detected[id] = spec;
    }
  }
  return detected;
}

/** Every browser has its own files, so installing for one never changes what another may do. */
function runtimeFiles(runtimeDir, profileDir) {
  const key = createHash("sha256").update(profileDir).digest("hex").slice(0, 12);
  return {
    configPath: path.join(runtimeDir, `config-${key}.json`),
    launcherPath: path.join(runtimeDir, `launch-${key}.sh`),
  };
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8").catch(() => "null"));
}

/** What this browser was installed with, also by versions that shared one file. */
async function previousConfig(runtimeDir, configPath, nativeManifestPath) {
  const own = await readJson(configPath);
  if (own) return own;
  const manifest = await readJson(nativeManifestPath);
  return manifest?.path === path.join(runtimeDir, "launch.sh")
    ? readJson(path.join(runtimeDir, "config.json"))
    : null;
}

/**
 * @param {{
 *   profileDir?: string;
 *   runtimeDir?: string;
 *   allowedWorkspaceRoots?: string[];
 *   extraExtensionIds?: string[];
 *   hostScriptPath?: string;
 *   adapterSearchRoots?: string[];
 *   providersOverride?: Record<string, unknown>;
 * }} [options]
 */
export async function installNativeHost({
  profileDir,
  runtimeDir = DEFAULT_RUNTIME_DIR,
  allowedWorkspaceRoots,
  extraExtensionIds,
  hostScriptPath = HOST_SCRIPT,
  adapterSearchRoots = [REPO_ROOT, PKG_ROOT],
  providersOverride,
} = {}) {
  if (!profileDir) {
    throw new Error("Chrome profile directory is required.");
  }

  // A blank path resolves to the current folder, which nobody asked to approve.
  if (allowedWorkspaceRoots?.some((root) => !root.trim())) {
    throw new Error("--allow-root needs a folder path.");
  }

  const resolvedProfileDir = path.resolve(profileDir);
  const resolvedRuntimeDir = path.resolve(runtimeDir);
  const manifestDir = path.join(resolvedProfileDir, "NativeMessagingHosts");
  const nativeManifestPath = path.join(manifestDir, `${NATIVE_HOST_NAME}.json`);

  const { configPath, launcherPath } = runtimeFiles(resolvedRuntimeDir, resolvedProfileDir);
  // Installing again, for example after a Node upgrade, must not widen what was approved.
  const previous = await previousConfig(resolvedRuntimeDir, configPath, nativeManifestPath);
  const approvedRoots = (
    allowedWorkspaceRoots ?? previous?.allowedWorkspaceRoots ?? [homedir()]
  ).map((root) => path.resolve(root));
  const previousIds = (previous?.allowedOrigins ?? []).map((origin) => new URL(origin).hostname);

  const allowedExtensionIds = [EXTENSION_ID];
  for (const candidate of extraExtensionIds ?? previousIds) {
    const trimmed = String(candidate || "").trim();
    if (!trimmed) continue;
    if (!/^[a-p]{32}$/.test(trimmed)) {
      throw new Error(
        `Invalid extension ID "${trimmed}" (expected 32 a-p characters).`,
      );
    }
    if (!allowedExtensionIds.includes(trimmed)) {
      allowedExtensionIds.push(trimmed);
    }
  }
  const allowedOrigins = allowedExtensionIds.map(
    (id) => `chrome-extension://${id}/`,
  );

  const providers =
    providersOverride ??
    detectInstalledProviders({
      adapterSearchRoots,
      envPath: process.env.PATH || "",
      nodePath: process.execPath,
    });

  await mkdir(resolvedRuntimeDir, { recursive: true, mode: 0o700 });

  const config = {
    version: 1,
    hostName: NATIVE_HOST_NAME,
    allowedOrigins,
    allowedWorkspaceRoots: approvedRoots,
    adapterSearchRoots: adapterSearchRoots.map((r) => path.resolve(r)),
    envPath: process.env.PATH || "",
    nodePath: process.execPath,
    providers,
  };
  await writeFile(configPath, JSON.stringify(config, null, 2) + "\n", {
    mode: 0o600,
  });
  await chmod(configPath, 0o600);

  const launcherBody = `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(path.resolve(hostScriptPath))} ${shQuote(configPath)} "$@"\n`;
  await writeFile(launcherPath, launcherBody, { mode: 0o700 });
  await chmod(launcherPath, 0o700);

  await mkdir(manifestDir, { recursive: true });
  const nativeManifest = {
    name: NATIVE_HOST_NAME,
    description: `${EXTENSION_NAME} Local ACP Native Messaging Host`,
    path: launcherPath,
    type: "stdio",
    allowed_origins: allowedOrigins,
  };
  await writeFile(
    nativeManifestPath,
    JSON.stringify(nativeManifest, null, 2) + "\n",
    { mode: 0o600 },
  );
  await chmod(nativeManifestPath, 0o600);

  return {
    hostName: NATIVE_HOST_NAME,
    extensionId: EXTENSION_ID,
    allowedOrigins,
    allowedWorkspaceRoots: approvedRoots,
    nativeManifestPath,
    configPath,
    launcherPath,
    providers: Object.keys(providers),
  };
}

/** @param {{ profileDir?: string; runtimeDir?: string }} [options] */
export async function uninstallNativeHost({ profileDir, runtimeDir = DEFAULT_RUNTIME_DIR } = {}) {
  if (!profileDir) {
    throw new Error("Chrome profile directory is required.");
  }
  const nativeManifestPath = path.join(
    path.resolve(profileDir),
    "NativeMessagingHosts",
    `${NATIVE_HOST_NAME}.json`,
  );
  const existed = await fileExists(nativeManifestPath);
  if (existed) {
    await rm(nativeManifestPath, { force: true });
  }
  const files = runtimeFiles(path.resolve(runtimeDir), path.resolve(profileDir));
  for (const file of Object.values(files)) await rm(file, { force: true });
  return { removed: existed, nativeManifestPath };
}

function parseCliFlag(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  const prefix = `${flag}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : undefined;
}

function parseCliFlags(argv, flag) {
  const out = [];
  const prefix = `${flag}=`;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag) {
      if (!argv[i + 1]?.trim() || argv[i + 1].startsWith("-")) {
        throw new Error(`${flag} needs ${flag === "--allow-root" ? "a folder path" : "an extension ID"}.`);
      }
      out.push(argv[++i]);
    } else if (argv[i].startsWith(prefix)) {
      out.push(argv[i].slice(prefix.length));
    }
  }
  return out;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const argv = process.argv.slice(2);
  const explicitProfile = parseCliFlag(argv, "--profile");
  const browserArg = argv.includes("--chrome-testing")
    ? "chrome-testing"
    : parseCliFlag(argv, "--browser") || "chrome";
  const profileDir = explicitProfile
    ? path.resolve(explicitProfile)
    : resolveBrowserProfileDir(browserArg);

  const runtimeDir = parseCliFlag(argv, "--runtime-dir") || DEFAULT_RUNTIME_DIR;
  if (argv.includes("--uninstall")) {
    console.log(
      JSON.stringify(await uninstallNativeHost({ profileDir, runtimeDir }), null, 2),
    );
  } else {
    const allowRoots = parseCliFlags(argv, "--allow-root");
    const extraExtensionIds = parseCliFlags(argv, "--extension-id");
    console.log(
      JSON.stringify(
        await installNativeHost({
          profileDir,
          runtimeDir,
          ...(allowRoots.length > 0 ? { allowedWorkspaceRoots: allowRoots } : {}),
          ...(extraExtensionIds.length > 0 ? { extraExtensionIds } : {}),
        }),
        null,
        2,
      ),
    );
  }
}
