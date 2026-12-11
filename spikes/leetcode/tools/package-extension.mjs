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

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const REQUIRED_EXTENSION_FILES = [
  "manifest.json",
  "background.mjs",
  "bridge.mjs",
  "browser-session.mjs",
  "judge-headers.mjs",
  "acp-relay.mjs",
  "origins.mjs",
  "permission-scopes.mjs",
  "client.mjs",
  "aoc-client.mjs",
  "setup.html",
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
 * Packages the Cue2Code Bridge extension into both a Chrome Web Store zip
 * (with manifest `key` stripped so CWS assigns a Store ID) and a GitHub Release
 * sideload zip (with manifest `key` preserved so unpacked/sideload ID stays
 * deterministic). Never mutates checked-in manifest or origins files when
 * `extraOrigins` is supplied.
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

  const cwsName = `cue2code-bridge-v${version}-chrome-web-store.zip`;
  const sideloadName = `cue2code-bridge-v${version}-sideload.zip`;
  const cwsBuf = buildZipBuffer(fileMap, cwsManifest, originsSource);
  const sideloadBuf = buildZipBuffer(fileMap, sideloadManifest, originsSource);

  await mkdir(resolvedOutDir, { recursive: true });
  const cwsPath = path.join(resolvedOutDir, cwsName);
  const sideloadPath = path.join(resolvedOutDir, sideloadName);
  const checksumPath = path.join(resolvedOutDir, "SHA256SUMS.txt");

  await writeFile(cwsPath, cwsBuf);
  await writeFile(sideloadPath, sideloadBuf);
  const sums =
    `${sha256Hex(cwsBuf)}  ${cwsName}\n` +
    `${sha256Hex(sideloadBuf)}  ${sideloadName}\n`;
  await writeFile(checksumPath, sums, "utf8");

  return {
    version,
    sideloadExtensionId: baseManifest.key ? deriveExtensionId(baseManifest.key) : undefined,
    allowedOrigins,
    cwsPath,
    sideloadPath,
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
      `  Checksums:        ${res.checksumPath}\n` +
      `  Allowed origins:  ${res.allowedOrigins.join(", ")}`,
  );
}
