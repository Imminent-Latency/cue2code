import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const port = Number(process.env.C2C_E2E_PORT || 4392);

if (!existsSync(path.join(root, ".next", "BUILD_ID"))) {
  console.error("Missing .next/BUILD_ID. Run `npm run build` before `npm run test:e2e`.");
  process.exit(1);
}

const tempRoot = mkdtempSync(path.join(os.tmpdir(), "cue2code-e2e-server-"));
const dataDir = path.join(tempRoot, "data");
const env = { ...process.env };
for (const key of [
  "OLLAMA_API_KEY",
  "OPENROUTER_API_KEY",
  "OLLAMA_CLOUD_BASE_URL",
  "OPENROUTER_BASE_URL",
  "OLLAMA_HOST",
  "OLLAMA_LOCAL_ENABLED",
  "OPENAI_COMPAT_BASE_URL",
  "OPENAI_COMPAT_API_KEY",
  "OPENAI_COMPAT_MODELS",
  "OPENAI_COMPAT_PROVIDER_ID",
  "OPENAI_COMPAT_NAME",
  "C2C_AGENT_MODEL",
  "C2C_DATABASE",
  "C2C_TRACE_DATABASE",
  "C2C_AOC_DATABASE",
  "C2C_AOC_WORKSPACE_DIR",
  "C2C_BACKUP_DIR",
  "C2C_MODE",
  "C2C_SANDBOX",
  "C2C_DATA_DIR",
  "C2C_SETTINGS_FILE",
  "C2C_OPENAI_PROVIDERS_FILE",
  "C2C_EVALS_DIR",
  "C2C_PORT",
  "C2C_LOCAL_LLM_DIRECT",
  "DUO_AGENT_MODEL",
  "DUO_DATABASE",
  "DUO_TRACE_DATABASE",
  "DUO_AOC_DATABASE",
  "DUO_AOC_WORKSPACE_DIR",
  "DUO_BACKUP_DIR",
  "DUO_MODE",
  "DUO_SANDBOX",
  "DUO_DATA_DIR",
  "CUE_DATA_DIR",
  "DUO_SETTINGS_FILE",
  "DUO_OPENAI_PROVIDERS_FILE",
  "DUO_EVALS_DIR",
  "DUO_PORT",
  "DUO_LOCAL_LLM_DIRECT",
]) {
  delete env[key];
}

env.C2C_DATA_DIR = dataDir;
env.C2C_SETTINGS_FILE = path.join(tempRoot, "agent-settings.json");
env.C2C_OPENAI_PROVIDERS_FILE = path.join(tempRoot, "openai-providers.json");
env.C2C_EVALS_DIR = path.join(tempRoot, "evals");
env.C2C_PORT = String(port);

const nextBin = path.join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "next.cmd" : "next",
);

const child = spawn(nextBin, ["start", "-H", "127.0.0.1", "-p", String(port)], {
  cwd: root,
  env,
  stdio: "inherit",
});

function cleanup() {
  rmSync(tempRoot, { recursive: true, force: true });
}

const forward = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};

process.on("SIGINT", () => forward("SIGINT"));
process.on("SIGTERM", () => forward("SIGTERM"));

child.on("exit", (code, signal) => {
  cleanup();
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
