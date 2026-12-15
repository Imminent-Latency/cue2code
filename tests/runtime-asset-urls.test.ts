import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  resolveRuntimeAssetBaseUrl,
  runtimeAssetUrl,
  runtimeFetchInit,
  runtimeWorkerUrl,
  workerRuntimeAssetUrl,
} from "../packages/runtimes/src/asset-urls";
import {
  DEFAULT_RUNTIME_ASSETS,
  resolveOfflineAssetUrl,
} from "../packages/runtimes/src/staging";

test("resolveRuntimeAssetBaseUrl defaults to /runtimes and trims trailing slashes", () => {
  const prev = process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL;
  try {
    delete process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL;
    assert.equal(resolveRuntimeAssetBaseUrl(), "/runtimes");
    assert.equal(
      resolveRuntimeAssetBaseUrl("https://assets.example.com/runtimes///"),
      "https://assets.example.com/runtimes",
    );

    process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL = "https://cdn.example.com/v1/runtimes/";
    assert.equal(resolveRuntimeAssetBaseUrl(), "https://cdn.example.com/v1/runtimes");
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL;
    else process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL = prev;
  }
});

test("runtimeWorkerUrl keeps workers same-origin and forwards external assetBase cleanly", () => {
  const prev = process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL;
  try {
    delete process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL;
    assert.equal(
      runtimeWorkerUrl("/runtimes/rust/exec-worker.js"),
      "/runtimes/rust/exec-worker.js",
    );

    const ext = "https://assets.example.com/runtimes";
    const once = runtimeWorkerUrl("/runtimes/rust/exec-worker.js", ext);
    assert.equal(
      once,
      "/runtimes/rust/exec-worker.js?assetBase=https%3A%2F%2Fassets.example.com%2Fruntimes",
    );
    assert.equal(runtimeWorkerUrl(once, ext), once);
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL;
    else process.env.NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL = prev;
  }
});

test("runtimeAssetUrl and workerRuntimeAssetUrl resolve assets both locally and externally", () => {
  assert.equal(
    runtimeAssetUrl("/runtimes/rust/rustc.wasm", "/runtimes"),
    "/runtimes/rust/rustc.wasm",
  );
  assert.equal(
    runtimeAssetUrl("/runtimes/rust/rustc.wasm", "https://cdn.example.com/runtimes/"),
    "https://cdn.example.com/runtimes/rust/rustc.wasm",
  );
  assert.equal(
    workerRuntimeAssetUrl(
      "/runtimes/java/dist/teavm",
      "https://app.example.com/runtimes/java/exec-worker.js?assetBase=https%3A%2F%2Fcdn.example.com%2Fruntimes",
    ),
    "https://cdn.example.com/runtimes/java/dist/teavm",
  );
  assert.equal(
    workerRuntimeAssetUrl(
      "/runtimes/python/pyodide/pyodide.mjs",
      "http://127.0.0.1:4318/runtimes/python/exec-worker.js",
    ),
    "/runtimes/python/pyodide/pyodide.mjs",
  );
  assert.deepEqual(
    runtimeFetchInit("https://cdn.example.com/runtimes/rust/rustc.wasm"),
    { mode: "cors", credentials: "omit" },
  );
  assert.equal(runtimeFetchInit("/runtimes/rust/rustc.wasm"), undefined);
});

test("prepare-app patches clangd bundles to forward assetBase and resolve ../assets/*", () => {
  const root = process.cwd();
  const browserMjs = readFileSync(
    path.join(root, "public/runtimes/cpp/clangd/browser.mjs"),
    "utf8",
  );
  const sharedWorker = readFileSync(
    path.join(root, "public/runtimes/cpp/clangd/clangd.shared-worker.js"),
    "utf8",
  );
  assert.match(browserMjs, /clangd\.shared-worker\.js"\+new URL\(import\.meta\.url\)\.search/);
  assert.match(sharedWorker, /function __c2cClangdAsset\(/);
  assert.match(sharedWorker, /__c2cClangdAsset\("\.\.\/assets\/clangd\.wasm"\)/);
});

test("resolveOfflineAssetUrl keeps worker entrypoints same-origin and all staged manifest files exist", () => {
  const ext = "https://cdn.example.com/runtimes";
  assert.equal(
    resolveOfflineAssetUrl("/runtimes/python/lsp-worker.js", ext),
    "/runtimes/python/lsp-worker.js",
  );
  assert.equal(
    resolveOfflineAssetUrl("/runtimes/cpp/clangd/clangd.shared-worker.js", ext),
    "/runtimes/cpp/clangd/clangd.shared-worker.js",
  );
  assert.equal(
    resolveOfflineAssetUrl("/runtimes/rust/rustc.wasm", ext),
    "https://cdn.example.com/runtimes/rust/rustc.wasm",
  );

  const root = process.cwd();
  for (const spec of Object.values(DEFAULT_RUNTIME_ASSETS)) {
    for (const url of spec.offlinePrecacheUrls) {
      const diskPath = path.join(root, "public", url.replace(/^\/+/, ""));
      assert.equal(
        existsSync(diskPath),
        true,
        `Missing staged runtime asset on disk: ${diskPath}`,
      );
    }
  }
});
