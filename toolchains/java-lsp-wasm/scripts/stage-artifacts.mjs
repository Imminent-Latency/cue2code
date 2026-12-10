import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { glob, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { unzipSync, zipSync } from "fflate";

const DIST_FILES = [
  "java-lsp.wasm",
  "java-lsp.wasm-runtime.js",
  "jdk25-api-stubs.bin",
  "jdk25-class-index.json",
];

async function buildFingerprint(pkgDir) {
  const inputs = [];
  for await (const entry of glob([
    "gradle/**/*", "gradlew", "gradle.properties", "*.gradle",
    "javac/build.gradle", "lsp/build.gradle", "lsp/src/**/*",
  ], { cwd: pkgDir, withFileTypes: true })) {
    if (entry.isFile()) inputs.push(path.relative(pkgDir, path.join(entry.parentPath, entry.name)));
  }
  const hash = createHash("sha256");
  for (const file of inputs.sort()) {
    hash.update(file).update("\0").update(await readFile(path.join(pkgDir, file))).update("\0");
  }
  return hash.digest("hex");
}

async function readDist(dir) {
  const files = {};
  for (const name of DIST_FILES) files[name] = await readFile(path.join(dir, name));
  return files;
}

async function buildJavaLsp(pkgDir) {
  const candidates = [
    process.env.C2C_JDK25_HOME || process.env.CUE2CODE_JDK25_HOME,
    process.env.JAVA_HOME,
    "",
  ];
  const sdkmanJava = path.join(homedir(), ".sdkman/candidates/java");
  for await (const name of glob("25*", { cwd: sdkmanJava })) candidates.push(path.join(sdkmanJava, name));
  let javaHome;
  for (const dir of candidates) {
    if (dir === undefined) continue;
    const java = dir ? path.join(dir, "bin", "java") : "java";
    const version = spawnSync(java, ["-XshowSettings:properties", "-version"], { encoding: "utf8" });
    const output = version.stderr + version.stdout;
    if (version.status === 0 && /version "25\b/.test(output)) {
      javaHome = output.match(/^\s*java\.home = (.+)$/m)?.[1].trim();
      if (javaHome) break;
    }
  }
  if (!javaHome) {
    throw new Error("Building the Java language server requires JDK 25. Set JAVA_HOME or C2C_JDK25_HOME to its installation directory.");
  }
  execFileSync(path.join(pkgDir, "gradlew"), [":lsp:buildDist", ":lsp:runHostTests", "--console=plain"], {
    cwd: pkgDir,
    env: { ...process.env, JAVA_HOME: javaHome },
    stdio: "inherit",
  });
  return readDist(path.join(pkgDir, "lsp", "build", "dist"));
}

export async function stageJavaLspArtifacts(rootDir = process.cwd(), { pack = false } = {}) {
  const pkgDir = path.join(rootDir, "toolchains/java-lsp-wasm");
  const destDir = path.join(rootDir, "public/runtimes/java/lsp");
  const archive = path.join(pkgDir, "prebuilt.zip");
  const overrideDir =
    process.env.C2C_JAVA_LSP_ARTIFACTS_DIR?.trim() ||
    process.env.CUE2CODE_JAVA_LSP_ARTIFACTS_DIR?.trim();
  const properties = await readFile(path.join(pkgDir, "gradle.properties"), "utf8");
  const versions = await readFile(path.join(pkgDir, "gradle/libs.versions.toml"), "utf8");
  const jdkRevision = properties.match(/^jdk\.revision=(\w+)$/m)?.[1];
  const teavmVersion = versions.match(/^teavm\s*=\s*"([^"]+)"/m)?.[1];
  if (!jdkRevision || !teavmVersion) throw new Error("Missing pinned Java toolchain versions.");
  let files;
  if (overrideDir && !pack) {
    files = await readDist(path.resolve(overrideDir));
  } else {
    const fingerprint = await buildFingerprint(pkgDir);
    if (pack) {
      files = await buildJavaLsp(pkgDir);
      const notices = {
        "LICENSE": await readFile(path.join(pkgDir, "LICENSE")),
        "THIRD-PARTY-NOTICES.md": await readFile(path.join(pkgDir, "THIRD-PARTY-NOTICES.md")),
      };
      const jdkSource = path.join(pkgDir, "javac/build/jdk", `jdk25u-${jdkRevision}`);
      for (const name of ["LICENSE", "ADDITIONAL_LICENSE_INFO", "ASSEMBLY_EXCEPTION"]) {
        notices[`OpenJDK/${name}`] = await readFile(path.join(jdkSource, name));
      }
      const packed = zipSync({ ...files, ...notices, "sources.sha256": Buffer.from(fingerprint) }, {
        level: 9,
        mtime: new Date(2000, 0, 1),
      });
      const tempPath = `${archive}.${process.pid}.tmp`;
      await writeFile(tempPath, packed);
      await rename(tempPath, archive);
    } else {
      const bundled = unzipSync(await readFile(archive));
      if (Buffer.from(bundled["sources.sha256"]).toString() === fingerprint) {
        console.log("[java-lsp-wasm] Using the bundled Java language server.");
        files = bundled;
      } else {
        console.log("[java-lsp-wasm] Toolchain sources changed. Building the local version.");
        files = await buildJavaLsp(pkgDir);
      }
    }
  }

  await mkdir(destDir, { recursive: true });
  const hashes = {};
  for (const name of DIST_FILES) {
    await writeFile(path.join(destDir, name), files[name]);
    hashes[name] = createHash("sha256").update(files[name]).digest("hex");
  }
  const meta = {
    engine: "@cue2code/java-lsp-wasm",
    teavmVersion,
    jdkRevision,
    javaLspWasmBytes: files["java-lsp.wasm"].byteLength,
    jdk25StubsBytes: files["jdk25-api-stubs.bin"].byteLength,
    sha256: hashes,
    stagedAt: new Date().toISOString(),
  };
  await writeFile(path.join(destDir, "artifacts-meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log("[java-lsp-wasm] Java 25 language server ready.");
  return { destDir, meta };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await stageJavaLspArtifacts(process.cwd(), { pack: process.argv.includes("--pack") });
}
