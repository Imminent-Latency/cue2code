import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { runRustConformanceSuite } from "../toolchains/rustc-wasm/tests/conformance.mjs";

import {
  buildWasiDirMap,
  extractSingleFilesFromTar,
  formatRustCompileError,
  parseArtifactsLock,
  parseRiwb1Bundle,
  parseRustcJsonDiagnostics,
} from "@cue2code/rustc-wasm";
import { Directory, File } from "@bjorn3/browser_wasi_shim";
import { POST as rustRunPost } from "@/app/api/rust/run/route";
import { shouldFallbackToLocalRust } from "@/lib/browser-runtimes/runner";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const encoder = new TextEncoder();

function buildUstarTar(entries: Array<{ path: string; body: string }>): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (const entry of entries) {
    const data = encoder.encode(entry.body);
    const hdr = new Uint8Array(512);
    const writeStr = (off: number, maxLen: number, str: string) => {
      const b = encoder.encode(str);
      hdr.set(b.subarray(0, maxLen), off);
    };
    if (entry.path.length <= 100) {
      writeStr(0, 100, entry.path);
    } else {
      const idx = entry.path.lastIndexOf("/");
      writeStr(345, 155, entry.path.slice(0, idx));
      writeStr(0, 100, entry.path.slice(idx + 1));
    }
    writeStr(100, 8, "0000644\0");
    writeStr(108, 8, "0000000\0");
    writeStr(116, 8, "0000000\0");
    writeStr(124, 12, `${data.byteLength.toString(8).padStart(11, "0")}\0`);
    writeStr(136, 12, "00000000000\0");
    hdr.fill(0x20, 148, 156);
    hdr[156] = "0".charCodeAt(0);
    writeStr(257, 6, "ustar\0");
    writeStr(263, 2, "00");
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i]!;
    writeStr(148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
    blocks.push(hdr);

    const padded = new Uint8Array(Math.ceil(data.byteLength / 512) * 512);
    padded.set(data, 0);
    blocks.push(padded);
  }
  blocks.push(new Uint8Array(1024));
  const total = blocks.reduce((s, b) => s + b.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const b of blocks) {
    out.set(b, off);
    off += b.byteLength;
  }
  return out;
}

function buildSyntheticRiwb1(entries: Array<{ p: string; content: string }>): Uint8Array {
  let offset = 0;
  const blobs = entries.map((e) => {
    const bytes = encoder.encode(e.content);
    const meta = { p: e.p, o: offset, l: bytes.byteLength };
    offset += bytes.byteLength;
    return { bytes, meta };
  });
  const indexBytes = encoder.encode(
    JSON.stringify({ files: blobs.map((b) => b.meta) }),
  );
  const magic = encoder.encode("RIWB1\n");
  const out = new Uint8Array(10 + indexBytes.byteLength + offset);
  out.set(magic, 0);
  new DataView(out.buffer).setUint32(6, indexBytes.byteLength, true);
  out.set(indexBytes, 10);
  let pos = 10 + indexBytes.byteLength;
  for (const b of blobs) {
    out.set(b.bytes, pos);
    pos += b.bytes.byteLength;
  }
  return out;
}

test("parseArtifactsLock reads checked-in artifacts.lock with valid sha256 entries", () => {
  const lockText = readFileSync(
    path.join(ROOT, "toolchains/rustc-wasm/artifacts.lock"),
    "utf8",
  );
  const parsed = parseArtifactsLock(lockText);
  assert.equal(parsed.repo, "AngelOnFira/wasm-rustc");
  assert.equal(parsed.tag, "artifacts-test-7");
  assert.equal(parsed.assets.length, 2);
  for (const asset of parsed.assets) {
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
  }
});

test("parseRiwb1Bundle parses RIWB1 sysroot format and skips manifest.json", () => {
  const bundle = buildSyntheticRiwb1([
    { p: "manifest.json", content: "[]" },
    { p: "lib/rustlib/wasm32-wasip1/lib/libstd.rlib", content: "RSTD_BYTES" },
    { p: "lib/rustlib/wasm32-wasip1/lib/libcore.rlib", content: "RCORE_BYTES" },
  ]);
  const map = parseRiwb1Bundle(bundle);
  assert.equal(map.has("manifest.json"), false);
  assert.equal(
    new TextDecoder().decode(map.get("lib/rustlib/wasm32-wasip1/lib/libstd.rlib")),
    "RSTD_BYTES",
  );
  assert.equal(
    new TextDecoder().decode(map.get("lib/rustlib/wasm32-wasip1/lib/libcore.rlib")),
    "RCORE_BYTES",
  );
});

test("extractSingleFilesFromTar extracts USTAR nested path matching wanted basename", () => {
  const tar = buildUstarTar([
    { path: "rustc/README.txt", body: "ignore" },
    { path: "rustc/sysroot-wasip1/sysroot-wasip1.bundle", body: "RIWB1\npayload" },
  ]);
  const extracted = extractSingleFilesFromTar(tar, new Set(["sysroot-wasip1.bundle"]));
  assert.equal(extracted.size, 1);
  assert.equal(
    new TextDecoder().decode(extracted.get("sysroot-wasip1.bundle")),
    "RIWB1\npayload",
  );
});

test("parseRustcJsonDiagnostics converts rustc spans and annotates clif2wasm errors", () => {
  const raw = [
    "riwl-timing: total_ms=13 load_ms=7",
    JSON.stringify({
      $message_type: "diagnostic",
      level: "error",
      message: "borrow of moved value: `v`",
      code: { code: "E0382" },
      spans: [
        {
          is_primary: true,
          line_start: 4,
          line_end: 4,
          column_start: 22,
          column_end: 23,
        },
      ],
      rendered: "\u001b[1merror[E0382]\u001b[0m: borrow of moved value at /work/src/main.rs:4:22",
    }),
  ].join("\n");

  const parsed = parseRustcJsonDiagnostics(raw, {
    workPath: "/work/src/main.rs",
    entryAlias: "src/main.rs",
  });
  assert.deepEqual(parsed.linkPhases, { total_ms: 13, load_ms: 7 });
  assert.equal(parsed.diagnostics.length, 1);
  assert.equal(parsed.diagnostics[0]?.code, "E0382");
  assert.deepEqual(parsed.diagnostics[0]?.range, {
    start: { line: 3, character: 21 },
    end: { line: 3, character: 22 },
  });
  assert.match(parsed.diagnostics[0]?.rendered ?? "", /src\/main\.rs:4:22/);

  const unimpl = formatRustCompileError(
    {
      diagnostics: [],
      linkPhases: null,
      cleanedLog:
        "error: wasm emission failed: translating function foo: lowering uextend.i16: extend to i16 unimplemented",
    },
    1,
  );
  assert.match(unimpl, /clif2wasm/);
  assert.match(unimpl, /Local \(rustc\)/);
});

test("buildWasiDirMap builds nested Directory trees and strips parent traversal", () => {
  const dirMap = buildWasiDirMap([
    ["src/utils/math.rs", "pub fn add() {}"],
    ["../escape.txt", "safe"],
  ]);
  const srcNode = dirMap.get("src");
  assert.ok(srcNode instanceof Directory);
  assert.ok(dirMap.get("escape.txt") instanceof File);
});

test("POST /api/rust/run validates local requests and handles missing or available rustc cleanly", async () => {
  const port = process.env.DUO_PORT || "4318";
  const badOriginReq = new Request(`http://127.0.0.1:${port}/api/rust/run`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: `127.0.0.1:${port}`,
      origin: "https://evil.example",
    },
    body: JSON.stringify({ code: "fn main() {}" }),
  });
  const badRes = await rustRunPost(badOriginReq);
  assert.equal(badRes.status, 400);

  const req = new Request(`http://127.0.0.1:${port}/api/rust/run`, {
    method: "POST",
    headers: { "content-type": "application/json", host: `127.0.0.1:${port}` },
    body: JSON.stringify({
      code: 'fn main() { println!("rust-api-ok"); }',
      entryPath: "src/main.rs",
    }),
  });
  const res = await rustRunPost(req);
  assert.equal(res.status, 200);
  const data = (await res.json()) as any;
  assert.equal(typeof data.ok, "boolean");
  assert.match(String(data.engine), /local rustc/);
  if (data.ok) {
    assert.match(data.stdout, /rust-api-ok/);
  } else {
    assert.ok(Boolean(data.compileError));
  }
});

test("staged rustc.wasm + sysroot-wasip1.bundle passes runtime conformance suite", async (t) => {
  const rustcPath = path.join(ROOT, "public/runtimes/rust/rustc.wasm");
  const sysrootPath = path.join(ROOT, "public/runtimes/rust/sysroot-wasip1.bundle");
  if (!existsSync(rustcPath) || !existsSync(sysrootPath)) {
    t.skip("Staged Rust WASM runtime artifacts not present (run npm run prepare-app)");
    return;
  }
  const passed = await runRustConformanceSuite({ rustcPath, sysrootPath });
  assert.ok(passed.includes("collections"));
  assert.ok(passed.includes("multi-file-mod"));
  assert.ok(passed.includes("wasi-io"));
  assert.ok(passed.includes("metadata-diagnostics"));
  assert.ok(passed.includes("leetcode-lib-snippet"));
});

test("shouldFallbackToLocalRust detects clif2wasm and unstaged asset errors only", () => {
  assert.equal(
    shouldFallbackToLocalRust(
      "error: wasm emission failed: translating function parse_num: lowering uextend.i16: extend to i16 unimplemented",
    ),
    true,
  );
  const formattedUnimpl = formatRustCompileError(
    {
      diagnostics: [],
      linkPhases: null,
      cleanedLog: "error: wasm emission failed: ireduce i16 -> i8 unimplemented",
    },
    1,
  );
  assert.equal(shouldFallbackToLocalRust(formattedUnimpl), true);
  assert.equal(
    shouldFallbackToLocalRust("Browser Rust compiler (/runtimes/rust/rustc.wasm) not staged (HTTP 404)"),
    true,
  );
  assert.equal(shouldFallbackToLocalRust("TypeError: Failed to fetch"), true);

  assert.equal(shouldFallbackToLocalRust("error[E0382]: borrow of moved value: `v`"), false);
  assert.equal(shouldFallbackToLocalRust("error[E0308]: mismatched types"), false);
  assert.equal(shouldFallbackToLocalRust(""), false);
  assert.equal(shouldFallbackToLocalRust(undefined), false);
});
