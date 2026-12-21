import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { access, chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { c2cEnv } from "../lib/env.mjs";

export const HOST_NAME = "com.cue2code.acp";
export const CHROME_WEB_STORE_EXTENSION_ID = "bpehaigffkgdmnfojkmpfbkcpgdgbicc";

const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const defaultManifestPath = path.join(
  repoRoot,
  "spikes/leetcode/extension/manifest.json",
);
const defaultRuntimeDir = path.join(repoRoot, ".local/acp-companion");

const shQuote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";

function findOutsideNodeModules(bin, overridePath) {
  if (overridePath) {
    return overridePath;
  }
  const searchPath = (process.env.PATH || "")
    .split(path.delimiter)
    .filter((entry) => !entry.includes(`node_modules${path.sep}.bin`))
    .join(path.delimiter);
  const res = spawnSync("which", [bin], {
    encoding: "utf8",
    env: { ...process.env, PATH: searchPath },
  });
  const found = res.status === 0 ? res.stdout.trim().split(/\r?\n/)[0] : "";
  return found || null;
}

export async function readExtensionId(manifestPath = defaultManifestPath) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!manifest.key) {
    throw new Error(`Missing RSA public key in ${manifestPath}`);
  }
  return createHash("sha256")
    .update(Buffer.from(manifest.key, "base64"))
    .digest("hex")
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (digit) =>
      String.fromCharCode(97 + parseInt(digit, 16)),
    );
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
    "This companion installer currently supports macOS and Linux only.",
  );
}

async function fileExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function detectProviders({
  rootDir = repoRoot,
  allowLocalClaudeOauth = false,
  agyBin = c2cEnv("AGY_BIN"),
  codexBin = c2cEnv("CODEX_BIN"),
  claudeBin = c2cEnv("CLAUDE_BIN"),
} = {}) {
  const providers = {};

  const resolvedAgy = findOutsideNodeModules("agy", agyBin);
  if (resolvedAgy && (await fileExists(resolvedAgy))) {
    providers["agy-acp"] = {
      id: "agy-acp",
      label: "Antigravity (Gemini · ACP)",
      authMode: "local-cli",
      command: resolvedAgy,
      args: [
        "acp",
        "--process-per-session",
        "--include-default-customizations=false",
        "--agent",
        "cue2code-sandbox",
        "--sandbox",
        "--disable-telemetry",
      ],
      env: {},
    };
  }

  const codexAdapter = path.join(
    rootDir,
    "node_modules/@agentclientprotocol/codex-acp/dist/index.js",
  );
  const resolvedCodex = findOutsideNodeModules("codex", codexBin);
  if (
    resolvedCodex &&
    (await fileExists(codexAdapter)) &&
    (await fileExists(resolvedCodex))
  ) {
    providers["codex-acp"] = {
      id: "codex-acp",
      label: "Codex (ACP Adapter)",
      authMode: "local-cli",
      command: process.execPath,
      args: [codexAdapter],
      env: { CODEX_PATH: resolvedCodex },
    };
  }

  const claudeAdapter = path.join(
    rootDir,
    "node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js",
  );
  const resolvedClaude = findOutsideNodeModules("claude", claudeBin);
  if (await fileExists(claudeAdapter)) {
    providers["claude-acp"] = {
      id: "claude-acp",
      label: "Claude (Claude SDK · ACP)",
      authMode: allowLocalClaudeOauth ? "local-cli" : "byok-api-key",
      command: process.execPath,
      args: [claudeAdapter],
      env: {
        CLAUDE_AGENT_ACP_PROTOCOL: "v1",
        CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "false",
        ENABLE_TOOL_SEARCH: "false",
        ENABLE_CLAUDEAI_MCP_SERVERS: "false",
        MCP_PROTOCOL_NEGOTIATION: "legacy",
        ...(resolvedClaude && (await fileExists(resolvedClaude))
          ? { CLAUDE_CODE_EXECUTABLE: resolvedClaude }
          : {}),
      },
    };
  }

  return providers;
}

/**
 * @param {{
 *   profileDir?: string;
 *   runtimeDir?: string;
 *   manifestPath?: string;
 *   hostScriptPath?: string;
 *   mcpBridgePath?: string;
 *   force?: boolean;
 *   allowLocalClaudeOauth?: boolean;
 *   providersOverride?: Record<string, any>;
 *   extraExtensionIds?: string[];
 *   includeStoreExtensionId?: boolean;
 * }} [options]
 */
export async function installCompanion({
  profileDir,
  runtimeDir = defaultRuntimeDir,
  manifestPath = defaultManifestPath,
  hostScriptPath = path.join(repoRoot, "tools/cue2code-acp-host.mjs"),
  mcpBridgePath = path.join(repoRoot, "tools/acp-mcp-bridge.mjs"),
  force = false,
  allowLocalClaudeOauth = false,
  providersOverride,
  extraExtensionIds = [],
  includeStoreExtensionId = true,
} = {}) {
  if (process.platform !== "darwin" && process.platform !== "linux") {
    throw new Error(
      "This companion installer currently supports macOS and Linux only.",
    );
  }
  if (!profileDir) {
    throw new Error("Explicit Chrome profile directory required.");
  }
  const resolvedProfileDir = path.resolve(profileDir);
  const resolvedRuntimeDir = path.resolve(runtimeDir);
  const manifestDir = path.join(resolvedProfileDir, "NativeMessagingHosts");
  const nativeManifestPath = path.join(manifestDir, `${HOST_NAME}.json`);

  if (!force && (await fileExists(nativeManifestPath))) {
    throw new Error(
      `Companion registration already exists: ${nativeManifestPath}. Pass --force to replace or remove it first.`,
    );
  }

  const providers =
    providersOverride ??
    (await detectProviders({ allowLocalClaudeOauth }));
  if (!Object.keys(providers).length) {
    throw new Error(
      "No ACP providers detected. Install agy, codex, or @agentclientprotocol/claude-agent-acp first.",
    );
  }

  const extId = await readExtensionId(manifestPath);
  const allowedExtensionIds = [extId];
  if (
    includeStoreExtensionId &&
    !allowedExtensionIds.includes(CHROME_WEB_STORE_EXTENSION_ID)
  ) {
    allowedExtensionIds.push(CHROME_WEB_STORE_EXTENSION_ID);
  }
  for (const candidate of extraExtensionIds) {
    const trimmed = String(candidate || "").trim();
    if (!trimmed) continue;
    if (!/^[a-p]{32}$/.test(trimmed)) {
      throw new Error(`Invalid extension ID "${trimmed}" (expected 32 a-p characters).`);
    }
    if (!allowedExtensionIds.includes(trimmed)) {
      allowedExtensionIds.push(trimmed);
    }
  }
  const allowedOrigin = `chrome-extension://${extId}/`;
  const allowedOrigins = allowedExtensionIds.map((id) => `chrome-extension://${id}/`);
  const workspace = path.join(resolvedRuntimeDir, "workspace");
  await mkdir(workspace, { recursive: true, mode: 0o700 });

  const configPath = path.join(resolvedRuntimeDir, "config.json");
  const config = {
    version: 1,
    allowedOrigin,
    allowedOrigins,
    workspace,
    mcpBridgePath: path.resolve(mcpBridgePath),
    providers,
  };
  await writeFile(configPath, JSON.stringify(config, null, 2) + "\n", {
    mode: 0o600,
  });
  await chmod(configPath, 0o600);

  const launcherPath = path.join(resolvedRuntimeDir, "launch.sh");
  const launcherBody = `#!/bin/sh\nexec ${shQuote(process.execPath)} ${shQuote(path.resolve(hostScriptPath))} ${shQuote(configPath)} "$@"\n`;
  await writeFile(launcherPath, launcherBody, { mode: 0o700 });
  await chmod(launcherPath, 0o700);

  await mkdir(manifestDir, { recursive: true });
  const nativeManifest = {
    name: HOST_NAME,
    description: "Cue2Code Local ACP/MCP Native Messaging Companion",
    path: launcherPath,
    type: "stdio",
    allowed_origins: allowedOrigins,
  };
  await writeFile(
    nativeManifestPath,
    JSON.stringify(nativeManifest, null, 2) + "\n",
    {
      flag: force ? "w" : "wx",
      mode: 0o600,
    },
  );
  await chmod(nativeManifestPath, 0o600);

  return {
    extensionId: extId,
    allowedOrigin,
    nativeManifestPath,
    configPath,
    launcherPath,
    workspace,
    providers: Object.values(providers).map((p) => ({
      id: p.id,
      label: p.label,
      authMode: p.authMode ?? "local-cli",
    })),
  };
}

/** @param {{ profileDir?: string }} [options] */
export async function uninstallCompanion({ profileDir } = {}) {
  if (!profileDir) {
    throw new Error("Explicit Chrome profile directory required.");
  }
  const nativeManifestPath = path.join(
    path.resolve(profileDir),
    "NativeMessagingHosts",
    `${HOST_NAME}.json`,
  );
  const existed = await fileExists(nativeManifestPath);
  if (existed) {
    await rm(nativeManifestPath, { force: true });
  }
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
    if (argv[i] === flag && argv[i + 1]) {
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

  if (argv.includes("--uninstall")) {
    console.log(
      JSON.stringify(await uninstallCompanion({ profileDir }), null, 2),
    );
  } else {
    const force = argv.includes("--force");
    const allowLocalClaudeOauth = argv.includes("--allow-local-claude-oauth");
    const extraExtensionIds = parseCliFlags(argv, "--extension-id");
    console.log(
      JSON.stringify(
        await installCompanion({
          profileDir,
          force,
          allowLocalClaudeOauth,
          extraExtensionIds,
        }),
        null,
        2,
      ),
    );
  }
}
