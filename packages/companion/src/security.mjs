import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const DEFAULT_ORIGIN_RE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/;

export function generatePairingToken() {
  return randomBytes(32).toString("hex");
}

export function verifyPairingToken(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function isOriginAllowed(origin, extraOrigins = []) {
  if (typeof origin !== "string") return false;
  const trimmed = origin.trim();
  if (!trimmed || trimmed === "null") return false;
  if (DEFAULT_ORIGIN_RE.test(trimmed)) return true;
  return Array.isArray(extraOrigins) && extraOrigins.includes(trimmed);
}

function resolveWithExistingAncestor(targetPath) {
  const abs = path.resolve(targetPath);
  if (existsSync(abs)) {
    return realpathSync(abs);
  }
  const missingParts = [];
  let cur = abs;
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) {
      return abs;
    }
    missingParts.unshift(path.basename(cur));
    cur = parent;
  }
  return path.join(realpathSync(cur), ...missingParts);
}

export function assertPathInAllowedRoots(targetPath, allowedRoots) {
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    throw new Error("Empty filesystem path is not permitted.");
  }
  if (targetPath.includes("\0")) {
    throw new Error("Null bytes are not permitted in paths.");
  }
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    throw new Error("No allowed workspace directories are configured.");
  }
  const resolvedTarget = resolveWithExistingAncestor(targetPath);
  for (const rootRaw of allowedRoots) {
    const rootReal = existsSync(rootRaw) ? realpathSync(rootRaw) : path.resolve(rootRaw);
    if (
      resolvedTarget === rootReal ||
      resolvedTarget.startsWith(rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep)
    ) {
      return resolvedTarget;
    }
  }
  throw new Error(`Path "${targetPath}" escapes configured workspace roots.`);
}

export function loadCompanionConfig(configPath) {
  const defaults = {
    allowedOrigins: [],
    allowedWorkspaces: [],
    lspServers: {},
    runners: {},
    acpProviders: [],
  };
  if (!configPath || !existsSync(configPath)) {
    return defaults;
  }
  const parsed = JSON.parse(readFileSync(configPath, "utf8"));
  return {
    allowedOrigins: Array.isArray(parsed?.allowedOrigins) ? parsed.allowedOrigins : [],
    allowedWorkspaces: Array.isArray(parsed?.allowedWorkspaces)
      ? parsed.allowedWorkspaces
      : [],
    lspServers:
      parsed?.lspServers && typeof parsed.lspServers === "object"
        ? parsed.lspServers
        : {},
    runners:
      parsed?.runners && typeof parsed.runners === "object" ? parsed.runners : {},
    acpProviders: Array.isArray(parsed?.acpProviders) ? parsed.acpProviders : [],
  };
}
