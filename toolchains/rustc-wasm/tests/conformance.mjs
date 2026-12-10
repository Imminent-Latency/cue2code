#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  checkRustWasm,
  compileAndRunRustWasm,
  parseRiwb1Bundle,
} from "../src/index.ts";

/**
 * Conformance suite for @cue2code/rustc-wasm against staged `rustc.wasm` + `sysroot-wasip1.bundle`.
 *
 * Exercises:
 * 1. std::collections (HashMap, BTreeMap, BinaryHeap, VecDeque)
 * 2. Multi-file Rust modules across nested `src/` paths
 * 3. WASI stdin, CLI args, and `input.txt` file reads
 * 4. Multi-width integers (i32..i128) + `"4".parse::<u8>()` narrow-int clif2wasm probe
 * 5. `checkRustWasm` borrow-checker (E0382) and type-checker (E0308) diagnostics
 * 6. LeetCode `impl Solution` without `fn main()` (--crate-type lib)
 */
export async function runRustConformanceSuite(opts = {}) {
  const rustcPath = path.resolve(opts.rustcPath);
  const sysrootPath = path.resolve(opts.sysrootPath);
  const requirePatched = Boolean(opts.requirePatchedNarrowInts);

  const rustcBytes = readFileSync(rustcPath);
  const sysrootBytes = readFileSync(sysrootPath);
  const rustcModule = await WebAssembly.compile(rustcBytes);
  const sysrootFiles = parseRiwb1Bundle(new Uint8Array(sysrootBytes));

  const results = [];

  // 1. std::collections (HashMap, BTreeMap, BinaryHeap, VecDeque)
  {
    const res = await compileAndRunRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "src/main.rs",
      code: `use std::collections::{BTreeMap, BinaryHeap, HashMap, VecDeque};
fn main() {
    let mut map = HashMap::new();
    map.insert("a", 3i32);
    let mut btree = BTreeMap::new();
    btree.insert(2i32, "two");
    let mut heap = BinaryHeap::new();
    heap.push(10i32);
    heap.push(25i32);
    let mut q = VecDeque::new();
    q.push_back(7i32);
    println!("{}:{}:{}:{}", map["a"], btree[&2], heap.pop().unwrap(), q.pop_front().unwrap());
}`,
    });
    assert.equal(res.ok, true, `collections failed: ${res.compileError || res.stderr}`);
    assert.equal(res.stdout.trim(), "3:two:25:7");
    results.push("collections");
  }

  // 2. Multi-file nested `mod` layout
  {
    const res = await compileAndRunRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "src/main.rs",
      code: `mod math;
fn main() {
    println!("{}", math::double_add(19, 23));
}`,
      files: {
        "src/math.rs": `pub fn double_add(a: i32, b: i32) -> i32 { (a + b) * 2 }`,
      },
    });
    assert.equal(res.ok, true, `multi-file mod failed: ${res.compileError || res.stderr}`);
    assert.equal(res.stdout.trim(), "84");
    results.push("multi-file-mod");
  }

  // 3. WASI stdin, CLI args, and workspace `input.txt`
  {
    const res = await compileAndRunRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "src/main.rs",
      stdinText: "from-stdin\n",
      args: ["--flag", "42"],
      files: { "input.txt": "line1\nline2\n" },
      code: `use std::io::Read;
fn main() {
    let mut stdin_buf = String::new();
    std::io::stdin().read_to_string(&mut stdin_buf).unwrap();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let file = std::fs::read_to_string("input.txt").unwrap();
    println!("{}|{}|{}", stdin_buf.trim(), args.join(","), file.lines().count());
}`,
    });
    assert.equal(res.ok, true, `wasi io failed: ${res.compileError || res.stderr}`);
    assert.equal(res.stdout.trim(), "from-stdin|--flag,42|2");
    results.push("wasi-io");
  }

  // 4. Integer widths (32/64/128) + narrow u8::parse probe
  {
    const wideRes = await compileAndRunRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "src/main.rs",
      code: `fn main() {
    let a: i32 = -12;
    let b: u64 = 1_000_000_000_000;
    let c: i128 = (a as i128) + (b as i128) * 2;
    println!("{}", c);
}`,
    });
    assert.equal(wideRes.ok, true, `wide-int failed: ${wideRes.compileError || wideRes.stderr}`);
    assert.equal(wideRes.stdout.trim(), "1999999999988");

    const narrowRes = await compileAndRunRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "src/main.rs",
      code: `fn main() {
    let n: u8 = "4".parse().unwrap();
    let w: u16 = (n as u16) * 3;
    let back: u8 = w as u8;
    println!("{}", back);
}`,
    });
    if (requirePatched) {
      assert.equal(
        narrowRes.ok,
        true,
        `patched narrow-int u8::parse failed: ${narrowRes.compileError || narrowRes.stderr}`,
      );
      assert.equal(narrowRes.stdout.trim(), "12");
      results.push("narrow-int-patched");
    } else if (narrowRes.ok) {
      assert.equal(narrowRes.stdout.trim(), "12");
      results.push("narrow-int-patched");
    } else {
      assert.match(
        narrowRes.compileError || "",
        /clif2wasm|uextend\.i16|ireduce/i,
        `unexpected narrow-int failure: ${narrowRes.compileError}`,
      );
      results.push("narrow-int-unpatched-hint");
    }
  }

  // 5. checkRustWasm borrow-checker (E0382) + type-checker (E0308)
  {
    const borrowRes = await checkRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "src/main.rs",
      code: `fn main() {
    let s = String::from("hi");
    let _moved = s;
    println!("{}", s);
}`,
    });
    assert.equal(borrowRes.ok, false);
    assert.ok(
      borrowRes.diagnostics.some((d) => d.code === "E0382" && d.severity === 1),
      `Expected E0382 diagnostic, got: ${JSON.stringify(borrowRes.diagnostics)}`,
    );

    const typeRes = await checkRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "src/main.rs",
      code: `fn main() {
    let x: i32 = "not-an-int";
    let _ = x;
}`,
    });
    assert.equal(typeRes.ok, false);
    assert.ok(
      typeRes.diagnostics.some((d) => d.code === "E0308" && d.severity === 1),
      `Expected E0308 diagnostic, got: ${JSON.stringify(typeRes.diagnostics)}`,
    );
    results.push("metadata-diagnostics");
  }

  // 6. LeetCode library snippet (no fn main)
  {
    const lcRes = await checkRustWasm({
      rustcModule,
      sysrootFiles,
      entryPath: "solution.rs",
      code: `pub struct Solution;
impl Solution {
    pub fn two_sum(nums: Vec<i32>, target: i32) -> Vec<i32> {
        let mut seen = std::collections::HashMap::new();
        for (i, n) in nums.iter().enumerate() {
            if let Some(&j) = seen.get(&(target - n)) {
                return vec![j as i32, i as i32];
            }
            seen.insert(*n, i);
        }
        vec![]
    }
}`,
    });
    assert.equal(lcRes.ok, true, `LeetCode snippet failed: ${JSON.stringify(lcRes.diagnostics)}`);
    assert.equal(lcRes.diagnostics.length, 0);
    results.push("leetcode-lib-snippet");
  }

  return results;
}

const isMain =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const args = process.argv.slice(2);
  const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const repoRoot = path.resolve(pkgRoot, "../..");
  let rustcPath = path.join(repoRoot, "public/runtimes/rust/rustc.wasm");
  let sysrootPath = path.join(repoRoot, "public/runtimes/rust/sysroot-wasip1.bundle");
  let requirePatched = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--rustc" && args[i + 1]) rustcPath = args[++i];
    else if (args[i] === "--sysroot" && args[i + 1]) sysrootPath = args[++i];
    else if (args[i] === "--require-patched") requirePatched = true;
  }

  const passed = await runRustConformanceSuite({
    rustcPath,
    sysrootPath,
    requirePatchedNarrowInts: requirePatched,
  });
  console.log(`PASS: @cue2code/rustc-wasm conformance suite (${passed.join(", ")})`);
}
