import assert from "node:assert/strict";
import { test } from "node:test";
import { c2cEnv, c2cEnvRaw } from "../lib/env.mjs";
import {
  migrateLegacyDuoStorage,
} from "../lib/browser-data";
import {
  isBrowserDataKey,
  normalizeBrowserDataKey,
} from "../lib/snapshot-types";

test("c2cEnv and c2cEnvRaw prefer C2C_* and fall back silently to legacy names", () => {
  const keys = [
    "C2C_TEST_VAR",
    "DUO_TEST_VAR",
    "C2C_DATA_DIR",
    "CUE_DATA_DIR",
    "DUO_DATA_DIR",
  ];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) delete process.env[k];

    // Falls back silently to DUO_<SUFFIX> when no explicit legacy names are passed.
    process.env.DUO_TEST_VAR = "legacy-val";
    assert.equal(c2cEnv("TEST_VAR"), "legacy-val");
    assert.equal(c2cEnvRaw("TEST_VAR"), "legacy-val");

    // Canonical C2C_<SUFFIX> takes precedence over legacy DUO_<SUFFIX>.
    process.env.C2C_TEST_VAR = "canonical-val";
    assert.equal(c2cEnv("TEST_VAR"), "canonical-val");
    assert.equal(c2cEnvRaw("TEST_VAR"), "canonical-val");

    // c2cEnv skips empty string and falls back; c2cEnvRaw preserves explicit "".
    process.env.C2C_TEST_VAR = "";
    assert.equal(c2cEnv("TEST_VAR"), "legacy-val");
    assert.equal(c2cEnvRaw("TEST_VAR"), "");

    // Multi-legacy lookup order (CUE_DATA_DIR before DUO_DATA_DIR, C2C_DATA_DIR first).
    delete process.env.C2C_DATA_DIR;
    process.env.DUO_DATA_DIR = "/tmp/duo";
    assert.equal(c2cEnv("DATA_DIR", "CUE_DATA_DIR", "DUO_DATA_DIR"), "/tmp/duo");
    process.env.CUE_DATA_DIR = "/tmp/cue";
    assert.equal(c2cEnv("DATA_DIR", "CUE_DATA_DIR", "DUO_DATA_DIR"), "/tmp/cue");
    process.env.C2C_DATA_DIR = "/tmp/c2c";
    assert.equal(c2cEnv("DATA_DIR", "CUE_DATA_DIR", "DUO_DATA_DIR"), "/tmp/c2c");
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("normalizeBrowserDataKey and isBrowserDataKey accept canonical and legacy browser keys", () => {
  assert.equal(normalizeBrowserDataKey("c2c-problem-width"), "c2c-problem-width");
  assert.equal(normalizeBrowserDataKey("duo-problem-width"), "c2c-problem-width");
  assert.equal(
    normalizeBrowserDataKey("c2c-reflection-intake-abc"),
    "c2c-reflection-intake-abc",
  );
  assert.equal(
    normalizeBrowserDataKey("duo-reflection-intake-abc"),
    "c2c-reflection-intake-abc",
  );
  assert.equal(normalizeBrowserDataKey("c2c-reflection-intake-"), null);
  assert.equal(normalizeBrowserDataKey("duo-reflection-intake-"), null);
  assert.equal(normalizeBrowserDataKey("unrelated-key"), null);

  assert.equal(isBrowserDataKey("c2c-preferred-language"), true);
  assert.equal(isBrowserDataKey("duo-preferred-language"), true);
  assert.equal(isBrowserDataKey("arbitrary-key"), false);
});

test("migrateLegacyDuoStorage moves duo-* keys to c2c-* without overwriting existing canonical keys", () => {
  const prevStorageDesc = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  const store: Record<string, any> = {
    "duo-problem-width": "42",
    "duo-reflection-follow": "false",
    "c2c-reflection-follow": "true",
    "duo-reflection-intake-att1": '{"familiarity":"new"}',
    "duo-java-help-att1": '{"id":"h1"}',
    "duo-open-attempt": "att1",
    "unrelated-duo-key": "keep-me",
    getItem: (k: string) => (k in store && typeof store[k] === "string" ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = String(v);
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: store,
  });
  try {
    migrateLegacyDuoStorage(true);

    assert.equal(store["c2c-problem-width"], "42");
    assert.equal(store["duo-problem-width"], undefined);

    // Existing canonical key must NOT be overwritten by legacy key.
    assert.equal(store["c2c-reflection-follow"], "true");
    assert.equal(store["duo-reflection-follow"], undefined);

    assert.equal(store["c2c-reflection-intake-att1"], '{"familiarity":"new"}');
    assert.equal(store["duo-reflection-intake-att1"], undefined);

    assert.equal(store["c2c-java-help-att1"], '{"id":"h1"}');
    assert.equal(store["duo-java-help-att1"], undefined);

    assert.equal(store["c2c-open-attempt"], "att1");
    assert.equal(store["duo-open-attempt"], undefined);

    assert.equal(store["unrelated-duo-key"], "keep-me");
  } finally {
    if (prevStorageDesc) {
      Object.defineProperty(globalThis, "localStorage", prevStorageDesc);
    } else {
      Reflect.deleteProperty(globalThis, "localStorage");
    }
  }
});
