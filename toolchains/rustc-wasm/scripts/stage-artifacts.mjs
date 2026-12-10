import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { zstdDecompress } from "node:zlib";
import {
  extractSingleFilesFromTar,
  parseArtifactsLock,
} from "../src/bundle.ts";

const zstdDecompressAsync = promisify(zstdDecompress);

const TARGET_FILE_FOR_ARCHIVE = {
  "rustc-wasm.tar.zst": "rustc.wasm",
  "wasip1-sysroot.tar.zst": "sysroot-wasip1.bundle",
};

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fetchBufferWithRetries(url, attempts = 3) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} downloading ${url}`);
      }
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = err;
      if (i < attempts) {
        await new Promise((r) => setTimeout(r, 1000 * i));
      }
    }
  }
  throw lastErr;
}

/**
 * Stage `rustc.wasm` and `sysroot-wasip1.bundle` into `public/runtimes/rust/`.
 * Verifies SHA-256 checksums, decompresses zstd via Node 26 `node:zlib`, and caches under `.local/runtime-cache/rust/<tag>/`.
 */
export async function stageRustWasmArtifacts(rootDir = process.cwd()) {
  const destDir = path.join(rootDir, "public", "runtimes", "rust");
  await mkdir(destDir, { recursive: true });

  if ((process.env.C2C_SKIP_RUST_WASM ?? process.env.CUE2CODE_SKIP_RUST_WASM) === "1") {
    console.log("[rustc-wasm] Skipping artifact staging (C2C_SKIP_RUST_WASM=1)");
    return { skipped: true };
  }

  const lockPath = path.join(rootDir, "toolchains", "rustc-wasm", "artifacts.lock");
  const lock = parseArtifactsLock(await readFile(lockPath, "utf8"));
  const metaPath = path.join(destDir, "artifacts-meta.json");

  const overrideDir =
    process.env.C2C_RUST_ARTIFACTS_DIR?.trim() ||
    process.env.CUE2CODE_RUST_ARTIFACTS_DIR?.trim();
  const localCacheDir = path.join(rootDir, ".local", "runtime-cache", "rust", lock.tag);
  const sharedRepoCacheDir = path.resolve(
    rootDir,
    "..",
    "..",
    "runtime-cache",
    "rust",
    lock.tag,
  );
  const candidateCacheDirs = [
    ...(overrideDir ? [path.resolve(overrideDir)] : []),
    localCacheDir,
    sharedRepoCacheDir,
  ];

  // Fast path: already staged in public/runtimes/rust with matching tag & checksums.
  if (
    existsSync(metaPath) &&
    existsSync(path.join(destDir, "rustc.wasm")) &&
    existsSync(path.join(destDir, "sysroot-wasip1.bundle"))
  ) {
    try {
      const meta = JSON.parse(await readFile(metaPath, "utf8"));
      if (meta.tag === lock.tag && meta.repo === lock.repo && !overrideDir) {
        return { cached: true, destDir };
      }
    } catch {
      /* Re-stage if metadata is unreadable. */
    }
  }

  // Check reusable extracted cache directories.
  if (!overrideDir) {
    for (const dir of candidateCacheDirs) {
      const cachedRustc = path.join(dir, "rustc.wasm");
      const cachedSysroot = path.join(dir, "sysroot-wasip1.bundle");
      const cachedMeta = path.join(dir, "artifacts-meta.json");
      if (existsSync(cachedRustc) && existsSync(cachedSysroot) && existsSync(cachedMeta)) {
        try {
          const meta = JSON.parse(await readFile(cachedMeta, "utf8"));
          if (meta.tag === lock.tag && meta.repo === lock.repo) {
            await copyFile(cachedRustc, path.join(destDir, "rustc.wasm"));
            await copyFile(cachedSysroot, path.join(destDir, "sysroot-wasip1.bundle"));
            await copyFile(cachedMeta, metaPath);
            console.log(`[rustc-wasm] Staged cached ${lock.repo}@${lock.tag} -> ${destDir}`);
            return { cached: true, destDir };
          }
        } catch {
          /* Fall through to download. */
        }
      }
    }
  } else {
    const srcRustc = path.join(overrideDir, "rustc.wasm");
    const srcSysroot = path.join(overrideDir, "sysroot-wasip1.bundle");
    if (!existsSync(srcRustc) || !existsSync(srcSysroot)) {
      throw new Error(
        `CUE2CODE_RUST_ARTIFACTS_DIR="${overrideDir}" is missing rustc.wasm or sysroot-wasip1.bundle`,
      );
    }
    await copyFile(srcRustc, path.join(destDir, "rustc.wasm"));
    await copyFile(srcSysroot, path.join(destDir, "sysroot-wasip1.bundle"));
  }

  if (!overrideDir) {
    await mkdir(localCacheDir, { recursive: true });
    for (const asset of lock.assets) {
      const targetName = TARGET_FILE_FOR_ARCHIVE[asset.name];
      if (!targetName) continue;
      const url = `https://github.com/${lock.repo}/releases/download/${lock.tag}/${asset.name}`;
      console.log(`[rustc-wasm] Downloading ${asset.name} from ${lock.repo}@${lock.tag}...`);
      const compressed = await fetchBufferWithRetries(url);
      const digest = sha256Hex(compressed);
      if (digest !== asset.sha256) {
        throw new Error(
          `SHA-256 mismatch for ${asset.name}: expected ${asset.sha256}, got ${digest}`,
        );
      }
      const tarBytes = Buffer.from(await zstdDecompressAsync(compressed));
      const extracted = extractSingleFilesFromTar(
        new Uint8Array(tarBytes.buffer, tarBytes.byteOffset, tarBytes.byteLength),
        new Set([targetName]),
      );
      const fileBytes = extracted.get(targetName);
      if (!fileBytes) {
        throw new Error(`Archive ${asset.name} did not contain ${targetName}`);
      }
      await writeFile(path.join(localCacheDir, targetName), fileBytes);
      await copyFile(path.join(localCacheDir, targetName), path.join(destDir, targetName));
    }
  }

  const rustcStat = await stat(path.join(destDir, "rustc.wasm"));
  const bundleStat = await stat(path.join(destDir, "sysroot-wasip1.bundle"));
  const meta = {
    repo: lock.repo,
    tag: lock.tag,
    rustcWasmBytes: rustcStat.size,
    sysrootBundleBytes: bundleStat.size,
    assets: lock.assets,
    stagedAt: new Date().toISOString(),
  };
  await writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`);
  if (!overrideDir) {
    await mkdir(localCacheDir, { recursive: true });
    await writeFile(path.join(localCacheDir, "artifacts-meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  }
  console.log(
    `[rustc-wasm] Ready (${(rustcStat.size / 1e6).toFixed(1)} MB rustc.wasm + ${(bundleStat.size / 1e6).toFixed(1)} MB sysroot)`,
  );
  return { cached: false, destDir, meta };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await stageRustWasmArtifacts(process.cwd());
}
