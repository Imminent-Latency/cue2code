import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const cliArgs = process.argv.slice(2);
const targets =
  cliArgs.length > 0
    ? cliArgs
    : readdirSync(path.join(root, "tests"))
        .filter((f) => f.endsWith(".test.ts"))
        .sort()
        .map((f) => path.join("tests", f));

const tempRoot = mkdtempSync(path.join(os.tmpdir(), "cue2code-test-env-"));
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
  "DUO_AGENT_MODEL",
  "DUO_DATABASE",
  "DUO_TRACE_DATABASE",
  "DUO_AOC_DATABASE",
  "DUO_AOC_WORKSPACE_DIR",
  "DUO_BACKUP_DIR",
  "DUO_MODE",
  "DUO_SANDBOX",
]) {
  delete env[key];
}

const dataDir = path.join(tempRoot, "data");
env.CUE_DATA_DIR = dataDir;
env.DUO_DATA_DIR = dataDir;
env.DUO_SETTINGS_FILE = path.join(tempRoot, "agent-settings.json");
env.DUO_OPENAI_PROVIDERS_FILE = path.join(tempRoot, "openai-providers.json");
env.DUO_EVALS_DIR = path.join(tempRoot, "evals");
env.DUO_PORT = "4318";

const tsxBin = path.join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tsx.cmd" : "tsx",
);

let exitCode = 1;
try {
  const res = spawnSync(tsxBin, ["--test", ...targets], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  exitCode = res.status ?? 1;
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}

process.exit(exitCode);
