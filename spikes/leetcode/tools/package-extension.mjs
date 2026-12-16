#!/usr/bin/env node
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { zipSync } from "fflate";
import {
  buildOriginConfig,
  deriveExtensionId,
  parseExtraOrigins,
  renderOriginsModule,
  syncExtensionClientFiles,
} from "./prepare-extension.mjs";

const FIREFOX_ID = "bridge@cue2code.com";
const FIREFOX_FILES = ["firefox-background.html", "firefox-content.js"];

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const REQUIRED_EXTENSION_FILES = [
  "manifest.json",
  "background.mjs",
  "chromium-background.mjs",
  "bridge.mjs",
  "browser-session.mjs",
  "judge-headers.mjs",
  "acp-relay.mjs",
  "origins.mjs",
  "permission-scopes.mjs",
  "client.mjs",
  "aoc-client.mjs",
  "systemscheck-client.mjs",
  "setup.html",
  "setup.css",
  "setup.mjs",
  "icons/icon-16.png",
  "icons/icon-32.png",
  "icons/icon-48.png",
  "icons/icon-128.png",
];
const DETERMINISTIC_MTIME = new Date("2026-01-01T00:00:00Z");

function parseFlag(argv, flag) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === flag && argv[i + 1]) return argv[++i];
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
  }
  return undefined;
}

function isPackagedExtensionFile(relPath) {
  const base = path.posix.basename(relPath);
  if (base.startsWith(".")) return false;
  if (base.endsWith(".svg") || base.endsWith(".test.mjs")) return false;
  return true;
}

async function collectFiles(dir, prefix = "") {
  const entries = await readdir(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files = new Map();
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.name.startsWith(".")) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [k, v] of await collectFiles(fullPath, rel)) {
        files.set(k, v);
      }
    } else if (entry.isFile() && isPackagedExtensionFile(rel)) {
      files.set(rel, new Uint8Array(await readFile(fullPath)));
    }
  }
  return files;
}

function buildZipBuffer(fileMap, manifestObj, originsSource) {
  const entries = {};
  const sortedKeys = [...fileMap.keys()].sort((a, b) => a.localeCompare(b));
  for (const rel of sortedKeys) {
    let data = fileMap.get(rel);
    if (rel === "manifest.json") {
      data = Buffer.from(JSON.stringify(manifestObj, null, 2) + "\n", "utf8");
    } else if (rel === "origins.mjs") {
      data = Buffer.from(originsSource, "utf8");
    }
    entries[rel] = [data, { level: 9, mtime: DETERMINISTIC_MTIME }];
  }
  return Buffer.from(zipSync(entries));
}

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Builds Chrome Web Store, Chromium unpacked, and Firefox packages. The
 * Firefox ZIP is suitable for AMO submission or temporary testing. Extra app
 * origins only change the packaged files.
 */
export async function packageExtension({
  rootDir = fileURLToPath(new URL("../", import.meta.url)),
  extensionDir,
  outDir,
  extraOrigins = [],
  syncClients = true,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedExtDir = extensionDir
    ? path.resolve(extensionDir)
    : path.join(resolvedRoot, "extension");
  const resolvedOutDir = outDir
    ? path.resolve(outDir)
    : path.join(resolvedRoot, "results/extension-dist");

  if (syncClients) {
    await syncExtensionClientFiles(pathToFileURL(resolvedRoot + path.sep));
  }

  const manifestRaw = await readFile(
    path.join(resolvedExtDir, "manifest.json"),
    "utf8",
  );
  const baseManifest = JSON.parse(manifestRaw);
  const version = baseManifest.version;
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Invalid extension manifest version: ${String(version)}`);
  }

  const description = baseManifest.description;
  if (typeof description !== "string" || description.length > 132) {
    throw new Error("Extension manifest description must be a string of at most 132 characters.");
  }

  const fileMap = await collectFiles(resolvedExtDir);
  for (const required of REQUIRED_EXTENSION_FILES) {
    if (!fileMap.has(required)) {
      throw new Error(`Missing required extension file: ${required}`);
    }
  }

  const icons = baseManifest.icons ?? {};
  for (const size of ["16", "48", "128"]) {
    const iconRel = icons[size];
    if (!iconRel || !fileMap.has(iconRel)) {
      throw new Error(`Missing required ${size}px manifest icon: ${String(iconRel)}`);
    }
  }
  for (const [key, iconRel] of Object.entries(icons)) {
    const bytes = Buffer.from(fileMap.get(iconRel) ?? []);
    if (bytes.length < PNG_MAGIC.length || !bytes.subarray(0, 8).equals(PNG_MAGIC)) {
      throw new Error(`Extension icon ${key} (${iconRel}) is not a valid PNG.`);
    }
  }

  const { allowedOrigins, connectableMatches } = buildOriginConfig(extraOrigins);
  const originsSource = renderOriginsModule(allowedOrigins);

  const sideloadManifest = structuredClone(baseManifest);
  sideloadManifest.externally_connectable = {
    ...(sideloadManifest.externally_connectable ?? {}),
    matches: connectableMatches,
  };

  const cwsManifest = structuredClone(sideloadManifest);
  delete cwsManifest.key;

  const firefoxManifest = structuredClone(cwsManifest);
  delete firefoxManifest.minimum_chrome_version;
  delete firefoxManifest.externally_connectable;
  firefoxManifest.optional_permissions = ["cookies"];
  if (!firefoxManifest.permissions.includes("declarativeNetRequestWithHostAccess")) {
    firefoxManifest.permissions.push("declarativeNetRequestWithHostAccess");
  }
  firefoxManifest.background = { page: "firefox-background.html" };
  firefoxManifest.content_scripts = [{
    matches: connectableMatches,
    js: ["firefox-content.js"],
    run_at: "document_start",
  }];
  firefoxManifest.options_ui = { page: firefoxManifest.options_page, open_in_tab: true };
  delete firefoxManifest.options_page;
  firefoxManifest.browser_specific_settings = {
    gecko: {
      id: FIREFOX_ID,
      strict_min_version: "142.0",
      data_collection_permissions: { required: ["none"] },
    },
  };

  const firefoxFiles = new Map(fileMap);
  firefoxFiles.delete("chromium-background.mjs");
  for (const file of FIREFOX_FILES) {
    if (!fileMap.delete(file)) throw new Error(`Missing Firefox extension file: ${file}`);
  }

  const cwsName = `cue2code-bridge-v${version}-chrome-web-store.zip`;
  const sideloadName = `cue2code-bridge-v${version}-sideload.zip`;
  const firefoxName = `cue2code-bridge-v${version}-firefox.zip`;
  const firefoxBuf = buildZipBuffer(firefoxFiles, firefoxManifest, originsSource);
  const cwsBuf = buildZipBuffer(fileMap, cwsManifest, originsSource);
  const sideloadBuf = buildZipBuffer(fileMap, sideloadManifest, originsSource);

  await mkdir(resolvedOutDir, { recursive: true });
  const cwsPath = path.join(resolvedOutDir, cwsName);
  const sideloadPath = path.join(resolvedOutDir, sideloadName);
  const firefoxPath = path.join(resolvedOutDir, firefoxName);
  const checksumPath = path.join(resolvedOutDir, "SHA256SUMS.txt");

  await writeFile(cwsPath, cwsBuf);
  await writeFile(sideloadPath, sideloadBuf);
  await writeFile(firefoxPath, firefoxBuf);
  const sums =
    `${sha256Hex(cwsBuf)}  ${cwsName}\n` +
    `${sha256Hex(sideloadBuf)}  ${sideloadName}\n` +
    `${sha256Hex(firefoxBuf)}  ${firefoxName}\n`;
  await writeFile(checksumPath, sums, "utf8");

  return {
    version,
    sideloadExtensionId: baseManifest.key ? deriveExtensionId(baseManifest.key) : undefined,
    allowedOrigins,
    cwsPath,
    sideloadPath,
    firefoxPath,
    checksumPath,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const argv = process.argv.slice(2);
  const outDir = parseFlag(argv, "--out");
  const extraOrigins = parseExtraOrigins(argv);
  const res = await packageExtension({ outDir, extraOrigins });
  console.log(
    `Packaged Cue2Code Bridge v${res.version}\n` +
      `  Chrome Web Store: ${res.cwsPath}\n` +
      `  GitHub Sideload:  ${res.sideloadPath} (ID: ${res.sideloadExtensionId})\n` +
      `  Firefox:         ${res.firefoxPath}\n` +
      `  Checksums:        ${res.checksumPath}\n` +
      `  Allowed origins:  ${res.allowedOrigins.join(", ")}`,
  );
}
