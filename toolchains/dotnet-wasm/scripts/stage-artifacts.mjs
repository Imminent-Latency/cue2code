import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { glob, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { unzipSync, zipSync } from "fflate";

const DIST_FILES = [
  "dotnet.js",
  "dotnet.runtime.js",
  "dotnet.native.js",
  "dotnet.native.wasm",
  "assemblies.zip",
  "bcl-refs.zip",
  "boot-manifest.json",
];

const FIXED_MTIME = new Date(2000, 0, 1);

async function buildFingerprint(pkgDir) {
  const inputs = [];
  for await (const entry of glob(
    [
      "LICENSE",
      "THIRD-PARTY-NOTICES.md",
      "scripts/stage-artifacts.mjs",
      "wasm/*.cs",
      "wasm/*.csproj",
    ],
    { cwd: pkgDir, withFileTypes: true },
  )) {
    if (entry.isFile()) {
      inputs.push(path.relative(pkgDir, path.join(entry.parentPath, entry.name)));
    }
  }
  const hash = createHash("sha256");
  for (const file of inputs.sort()) {
    hash
      .update(file)
      .update("\0")
      .update(await readFile(path.join(pkgDir, file)))
      .update("\0");
  }
  return hash.digest("hex");
}

function findDotNet10Sdk(pkgDir) {
  const candidates = [
    process.env.C2C_DOTNET_BIN?.trim(),
    process.env.CUE2CODE_DOTNET_BIN?.trim(),
    process.env.DOTNET_ROOT?.trim()
      ? path.join(process.env.DOTNET_ROOT.trim(), "dotnet")
      : undefined,
    path.join(homedir(), ".dotnet", "dotnet"),
    "/usr/share/dotnet/dotnet",
    "/usr/local/share/dotnet/dotnet",
    "/opt/homebrew/bin/dotnet",
    "dotnet",
  ].filter(Boolean);

  for (const bin of candidates) {
    if (path.isAbsolute(bin) && !existsSync(bin)) continue;
    const res = spawnSync(bin, ["--version"], { cwd: pkgDir, encoding: "utf8" });
    if (res.status !== 0) continue;
    const version = (res.stdout || "").trim();
    if (/^10\./.test(version)) {
      const resolvedBin = bin === "dotnet" ? "dotnet" : realpathSync(bin);
      const dotnetRoot =
        process.env.DOTNET_ROOT?.trim() ||
        (path.isAbsolute(resolvedBin)
          ? path.dirname(resolvedBin)
          : path.join(homedir(), ".dotnet"));
      return { bin: resolvedBin, version, dotnetRoot };
    }
  }
  throw new Error(
    "Building @cue2code/dotnet-wasm requires .NET 10 SDK (dotnet --version 10.x) and the wasm-tools workload.",
  );
}

async function findNet10RefDir(dotnetRoot, publishDir) {
  const refRoots = [
    path.join(dotnetRoot, "packs", "Microsoft.NETCore.App.Ref"),
    path.join(homedir(), ".dotnet", "packs", "Microsoft.NETCore.App.Ref"),
    "/usr/share/dotnet/packs/Microsoft.NETCore.App.Ref",
    "/usr/local/share/dotnet/packs/Microsoft.NETCore.App.Ref",
  ];
  for (const root of refRoots) {
    if (!existsSync(root)) continue;
    const versions = (await readdir(root)).filter((v) => /^10\./.test(v)).sort().reverse();
    for (const ver of versions) {
      const candidate = path.join(root, ver, "ref", "net10.0");
      if (existsSync(candidate)) return candidate;
    }
  }
  if (existsSync(publishDir)) return publishDir;
  throw new Error("Could not locate Microsoft.NETCore.App.Ref 10.x reference assemblies.");
}

async function readDist(dir) {
  const files = {};
  for (const name of DIST_FILES) {
    files[name] = await readFile(path.join(dir, name));
  }
  return files;
}

async function buildDotNetWasm(pkgDir) {
  const { bin, version, dotnetRoot } = findDotNet10Sdk(pkgDir);
  const wasmProj = path.join(pkgDir, "wasm", "Cue2Code.DotNetWasm.csproj");
  const testProj = path.join(pkgDir, "wasm.Tests", "Cue2Code.DotNetWasm.Tests.csproj");
  const publishDir = path.join(pkgDir, "wasm", "bin", "publish");
  const frameworkDir = path.join(publishDir, "wwwroot", "_framework");

  console.log(`[dotnet-wasm] Running host Roslyn C# 14 test suite (.NET ${version})...`);
  execFileSync(bin, ["run", "--project", testProj], {
    cwd: pkgDir,
    stdio: "inherit",
  });

  console.log("[dotnet-wasm] Publishing single-threaded browser-wasm bundle...");
  execFileSync(bin, ["publish", wasmProj, "-c", "Release", "-o", publishDir], {
    cwd: pkgDir,
    stdio: "inherit",
  });

  const dotnetJs = await readFile(path.join(frameworkDir, "dotnet.js"));
  const dotnetRuntimeJs = await readFile(path.join(frameworkDir, "dotnet.runtime.js"));
  const dotnetNativeJs = await readFile(path.join(frameworkDir, "dotnet.native.js"));
  const dotnetNativeWasm = await readFile(path.join(frameworkDir, "dotnet.native.wasm"));

  const dotnetJsText = dotnetJs.toString("utf8");
  const cfgMatch = /\/\*json-start\*\/([\s\S]*?)\/\*json-end\*\//.exec(dotnetJsText);
  if (!cfgMatch) {
    throw new Error("Could not locate embedded boot config in published dotnet.js.");
  }
  const bootCfg = JSON.parse(cfgMatch[1]);
  const runtimeEntries = [
    ...(bootCfg.resources?.coreAssembly ?? []),
    ...(bootCfg.resources?.assembly ?? []),
  ];

  const assemblyInputs = {};
  for (const entry of runtimeEntries) {
    const fileName = entry.name;
    assemblyInputs[fileName] = await readFile(path.join(frameworkDir, fileName));
  }
  const assembliesZip = zipSync(assemblyInputs, { level: 9, mtime: FIXED_MTIME });

  const refDir = await findNet10RefDir(dotnetRoot, publishDir);
  const refEntries = (await readdir(refDir))
    .filter((f) => f.endsWith(".dll"))
    .sort();
  const refInputs = {};
  for (const dll of refEntries) {
    refInputs[dll] = await readFile(path.join(refDir, dll));
  }
  const bclRefsZip = zipSync(refInputs, { level: 9, mtime: FIXED_MTIME });

  const roslynVerMatch = (
    await readFile(wasmProj, "utf8")
  ).match(/Include="Microsoft\.CodeAnalysis\.CSharp"\s+Version="([^"]+)"/);

  const bootManifest = Buffer.from(
    `${JSON.stringify(
      {
        engine: "@cue2code/dotnet-wasm",
        dotnetSdkVersion: version,
        roslynVersion: roslynVerMatch?.[1] ?? "5.0.0",
        mainAssemblyName: bootCfg.mainAssemblyName ?? "Cue2Code.DotNetWasm",
        assemblies: runtimeEntries.map((e) => e.name),
        bclRefs: refEntries,
      },
      null,
      2,
    )}\n`,
  );

  return {
    "dotnet.js": dotnetJs,
    "dotnet.runtime.js": dotnetRuntimeJs,
    "dotnet.native.js": dotnetNativeJs,
    "dotnet.native.wasm": dotnetNativeWasm,
    "assemblies.zip": Buffer.from(assembliesZip),
    "bcl-refs.zip": Buffer.from(bclRefsZip),
    "boot-manifest.json": bootManifest,
  };
}

export async function stageDotNetWasmArtifacts(rootDir = process.cwd(), { pack = false } = {}) {
  const pkgDir = path.join(rootDir, "toolchains/dotnet-wasm");
  const destDir = path.join(rootDir, "public/runtimes/csharp/dotnet");
  const archive = path.join(pkgDir, "prebuilt.zip");
  const overrideDir =
    process.env.C2C_DOTNET_WASM_ARTIFACTS_DIR?.trim() ||
    process.env.CUE2CODE_DOTNET_WASM_ARTIFACTS_DIR?.trim();

  let files;
  if (overrideDir && !pack) {
    files = await readDist(path.resolve(overrideDir));
  } else {
    const fingerprint = await buildFingerprint(pkgDir);
    if (pack || !existsSync(archive)) {
      files = await buildDotNetWasm(pkgDir);
      const notices = {
        LICENSE: await readFile(path.join(pkgDir, "LICENSE")),
        "THIRD-PARTY-NOTICES.md": await readFile(path.join(pkgDir, "THIRD-PARTY-NOTICES.md")),
      };
      const packed = zipSync(
        { ...files, ...notices, "sources.sha256": Buffer.from(fingerprint) },
        { level: 9, mtime: FIXED_MTIME },
      );
      const tempPath = `${archive}.${process.pid}.tmp`;
      await writeFile(tempPath, packed);
      await rename(tempPath, archive);
      console.log(
        `[dotnet-wasm] Packed prebuilt.zip (${(packed.byteLength / 1e6).toFixed(2)} MB).`,
      );
    } else {
      const bundled = unzipSync(await readFile(archive));
      if (Buffer.from(bundled["sources.sha256"]).toString() === fingerprint) {
        console.log("[dotnet-wasm] Using the bundled .NET 10 Roslyn WASM runtime.");
        files = bundled;
      } else {
        console.log("[dotnet-wasm] Toolchain sources changed. Rebuilding local .NET 10 WASM runtime.");
        files = await buildDotNetWasm(pkgDir);
      }
    }
  }

  await mkdir(destDir, { recursive: true });
  const hashes = {};
  let totalStagedBytes = 0;
  for (const name of DIST_FILES) {
    await writeFile(path.join(destDir, name), files[name]);
    hashes[name] = createHash("sha256").update(files[name]).digest("hex");
    totalStagedBytes += files[name].byteLength;
  }
  const bootInfo = JSON.parse(Buffer.from(files["boot-manifest.json"]).toString("utf8"));
  const meta = {
    engine: "@cue2code/dotnet-wasm",
    dotnetSdkVersion: bootInfo.dotnetSdkVersion,
    roslynVersion: bootInfo.roslynVersion,
    assemblyCount: bootInfo.assemblies?.length ?? 0,
    bclRefCount: bootInfo.bclRefs?.length ?? 0,
    nativeWasmBytes: files["dotnet.native.wasm"].byteLength,
    assembliesZipBytes: files["assemblies.zip"].byteLength,
    bclRefsZipBytes: files["bcl-refs.zip"].byteLength,
    totalStagedBytes,
    sha256: hashes,
    stagedAt: new Date().toISOString(),
  };
  await writeFile(path.join(destDir, "artifacts-meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(
    `[dotnet-wasm] C# 14 (.NET ${meta.dotnetSdkVersion}, Roslyn ${meta.roslynVersion}) ready (${(totalStagedBytes / 1e6).toFixed(2)} MB staged).`,
  );
  return { destDir, meta };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await stageDotNetWasmArtifacts(process.cwd(), { pack: process.argv.includes("--pack") });
}
