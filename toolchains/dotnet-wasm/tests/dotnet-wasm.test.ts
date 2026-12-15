import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  CSHARP_LSP_DEFAULT_URI,
  DOTNET_WASM_ASSET_URLS,
  normalizeCSharpRelPath,
  resolveCSharpUri,
} from "../src/index";

test("normalizeCSharpRelPath and resolveCSharpUri handle URIs and relative paths cleanly", () => {
  assert.equal(normalizeCSharpRelPath(), "Solution.cs");
  assert.equal(normalizeCSharpRelPath(""), "Solution.cs");
  assert.equal(normalizeCSharpRelPath("file:///files/project/Program.cs"), "Program.cs");
  assert.equal(normalizeCSharpRelPath("./src\\Helper.cs"), "src/Helper.cs");
  assert.equal(resolveCSharpUri("Solution.cs"), CSHARP_LSP_DEFAULT_URI);
  assert.equal(resolveCSharpUri("src/Program.cs"), "file:///files/project/src/Program.cs");
  assert.equal(resolveCSharpUri("file:///custom/Foo.cs"), "file:///custom/Foo.cs");
});

test("DOTNET_WASM_ASSET_URLS and staged artifacts-meta.json match SHA-256 checksums", () => {
  const root = path.resolve(process.cwd());
  const metaDisk = path.join(root, "public", DOTNET_WASM_ASSET_URLS.meta.replace(/^\/+/, ""));
  assert.equal(existsSync(metaDisk), true, `Missing staged .NET metadata at ${metaDisk}`);

  const meta = JSON.parse(readFileSync(metaDisk, "utf8"));
  assert.equal(meta.engine, "@cue2code/dotnet-wasm");
  assert.ok(meta.dotnetSdkVersion, "Expected dotnetSdkVersion in artifacts-meta.json");

  for (const [key, url] of Object.entries(DOTNET_WASM_ASSET_URLS)) {
    if (key === "meta") continue;
    const diskPath = path.join(root, "public", url.replace(/^\/+/, ""));
    assert.equal(existsSync(diskPath), true, `Missing staged .NET runtime asset: ${diskPath}`);
    const filename = path.basename(diskPath);
    if (meta.sha256?.[filename]) {
      const actual = createHash("sha256").update(readFileSync(diskPath)).digest("hex");
      assert.equal(actual, meta.sha256[filename], `SHA-256 mismatch for ${filename}`);
    }
  }
});
