import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const DIST_FILES = [
  "java-lsp.wasm",
  "java-lsp.wasm-runtime.js",
  "jdk25-api-stubs.bin",
  "jdk25-class-index.json",
];

function newestMtimeMs(dir) {
  if (!existsSync(dir)) return 0;
  let max = 0;
  for (const entry of readdirSync(dir)) {
    if (entry === "build" || entry === ".gradle" || entry === "dist") continue;
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      max = Math.max(max, newestMtimeMs(full));
    } else if (st.isFile()) {
      max = Math.max(max, st.mtimeMs);
    }
  }
  return max;
}

function findJdk25Home() {
  const candidates = [
    process.env.CUE2CODE_JDK25_HOME?.trim(),
    process.env.JAVA_HOME?.trim(),
    path.join(os.homedir(), ".sdkman/candidates/java/25.0.4.1+1-tem"),
  ].filter(Boolean);

  for (const dir of candidates) {
    const javaBin = path.join(dir, "bin", "java");
    if (!existsSync(javaBin)) continue;
    try {
      const out = execFileSync(javaBin, ["-version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      if (/version "25\b/.test(out)) return dir;
    } catch {
      // Check stderr from `java -version` (execFileSync throws only on non-zero)
      try {
        execFileSync(javaBin, ["-fullversion"], { encoding: "utf8" });
        return dir;
      } catch {}
    }
  }
  const sdkmanDir = path.join(os.homedir(), ".sdkman/candidates/java");
  if (existsSync(sdkmanDir)) {
    for (const entry of readdirSync(sdkmanDir)) {
      if (entry.startsWith("25")) {
        const candidate = path.join(sdkmanDir, entry);
        if (existsSync(path.join(candidate, "bin", "java"))) return candidate;
      }
    }
  }
  return null;
}

function hasAllDistFiles(dir) {
  return DIST_FILES.every((f) => existsSync(path.join(dir, f)));
}

function sha256File(filePath) {
  return readFile(filePath).then((buf) => createHash("sha256").update(buf).digest("hex"));
}

/**
 * Build (when missing or stale and JDK 25 is available) and stage
 * `@cue2code/java-lsp-wasm` runtime artifacts into `public/runtimes/java/lsp/`.
 */
export async function stageJavaLspArtifacts(rootDir = process.cwd()) {
  const pkgDir = path.join(rootDir, "toolchains", "java-lsp-wasm");
  const buildDistDir = path.join(pkgDir, "lsp", "build", "dist");
  const destDir = path.join(rootDir, "public", "runtimes", "java", "lsp");
  const localCacheDir = path.join(rootDir, ".local", "runtime-cache", "java-lsp");
  const sharedCacheDir = path.resolve(rootDir, "..", "..", "runtime-cache", "java-lsp");

  await mkdir(destDir, { recursive: true });

  const overrideDir = process.env.CUE2CODE_JAVA_LSP_ARTIFACTS_DIR?.trim();
  const srcNewest = Math.max(
    newestMtimeMs(path.join(pkgDir, "lsp", "src")),
    existsSync(path.join(pkgDir, "lsp", "build.gradle"))
      ? statSync(path.join(pkgDir, "lsp", "build.gradle")).mtimeMs
      : 0,
  );

  let sourceDir = null;
  if (overrideDir) {
    const resolved = path.resolve(overrideDir);
    if (!hasAllDistFiles(resolved)) {
      throw new Error(`CUE2CODE_JAVA_LSP_ARTIFACTS_DIR="${resolved}" is missing required java-lsp artifacts.`);
    }
    sourceDir = resolved;
  } else {
    // Check if destDir is already up-to-date
    if (hasAllDistFiles(destDir) && existsSync(path.join(destDir, "artifacts-meta.json"))) {
      const destTime = Math.min(...DIST_FILES.map((f) => statSync(path.join(destDir, f)).mtimeMs));
      if (destTime >= srcNewest) {
        return { cached: true, destDir };
      }
    }

    // Prefer already-built distDir if fresh
    if (hasAllDistFiles(buildDistDir)) {
      const distTime = Math.min(...DIST_FILES.map((f) => statSync(path.join(buildDistDir, f)).mtimeMs));
      if (distTime >= srcNewest) {
        sourceDir = buildDistDir;
      }
    }

    // Else check local/shared caches
    if (!sourceDir) {
      for (const cacheDir of [localCacheDir, sharedCacheDir]) {
        if (hasAllDistFiles(cacheDir)) {
          const cacheTime = Math.min(...DIST_FILES.map((f) => statSync(path.join(cacheDir, f)).mtimeMs));
          if (cacheTime >= srcNewest) {
            sourceDir = cacheDir;
            break;
          }
        }
      }
    }

    // Else run Gradle :lsp:buildDist using JDK 25
    if (!sourceDir) {
      const jdk25 = findJdk25Home();
      if (!jdk25) {
        for (const fallback of [buildDistDir, localCacheDir, sharedCacheDir]) {
          if (hasAllDistFiles(fallback)) {
            sourceDir = fallback;
            break;
          }
        }
        if (!sourceDir) {
          throw new Error(
            "JDK 25 not found and no prebuilt java-lsp-wasm cache exists. Install Temurin 25 or set CUE2CODE_JAVA_LSP_ARTIFACTS_DIR.",
          );
        }
      } else {
        console.log(`[java-lsp-wasm] Building TeaVM WasmGC OpenJDK 25 LSP with ${jdk25}...`);
        execFileSync(path.join(pkgDir, "gradlew"), [":lsp:buildDist", "--console=plain"], {
          cwd: pkgDir,
          env: { ...process.env, JAVA_HOME: jdk25 },
          stdio: "inherit",
        });
        sourceDir = buildDistDir;
      }
    }
  }

  await mkdir(localCacheDir, { recursive: true });
  const hashes = {};
  for (const file of DIST_FILES) {
    const src = path.join(sourceDir, file);
    const dst = path.join(destDir, file);
    await copyFile(src, dst);
    if (!overrideDir && sourceDir !== localCacheDir) {
      await copyFile(src, path.join(localCacheDir, file));
    }
    hashes[file] = await sha256File(dst);
  }

  const wasmStat = await stat(path.join(destDir, "java-lsp.wasm"));
  const stubsStat = await stat(path.join(destDir, "jdk25-api-stubs.bin"));
  const meta = {
    engine: "@cue2code/java-lsp-wasm",
    teavmVersion: "0.14.1",
    jdkRevision: "6c48f4ed707bf0b15f9b6098de30db8aae6fa40f",
    javaLspWasmBytes: wasmStat.size,
    jdk25StubsBytes: stubsStat.size,
    sha256: hashes,
    stagedAt: new Date().toISOString(),
  };
  await writeFile(path.join(destDir, "artifacts-meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  await writeFile(path.join(localCacheDir, "artifacts-meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(
    `[java-lsp-wasm] Ready (${(wasmStat.size / 1e6).toFixed(1)} MB java-lsp.wasm + ${(stubsStat.size / 1e6).toFixed(1)} MB jdk25 stubs)`,
  );
  return { cached: false, destDir, meta };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await stageJavaLspArtifacts(process.cwd());
}
