import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AOC_LOGIN_URL,
  AOC_MIN_BRIDGE_VERSION,
  initialAocConnection,
  probeAocBridge,
  watchAocLogin,
} from "../lib/aoc-bridge";

test("initialAocConnection starts in checking state", () => {
  const c = initialAocConnection(1000);
  assert.equal(c.kind, "checking");
  assert.equal(c.isSignedIn, false);
  assert.equal(c.checkedAt, 1000);
});

test("probeAocBridge detects outdated v0.1.9 extension, permissions missing, signed-out, and ready states", async () => {
  const outdated = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.9", aocPermission: true };
    throw new Error("Should not call " + op);
  }, 100);
  assert.equal(outdated.kind, "extension-outdated");
  assert.match(outdated.label, /v0\.1\.9/);
  assert.match(outdated.detail, new RegExp(AOC_MIN_BRIDGE_VERSION));

  const noPerm = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.10", aocPermission: false };
    throw new Error("Should not call " + op);
  }, 200);
  assert.equal(noPerm.kind, "permissions-missing");

  const signedOut = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.10", aocPermission: true };
    if (op === "aocStatus") return { isSignedIn: false, loginUrl: AOC_LOGIN_URL };
    throw new Error("Unexpected " + op);
  }, 300);
  assert.equal(signedOut.kind, "signed-out");
  assert.equal(signedOut.externalUrl, AOC_LOGIN_URL);
  assert.equal(signedOut.actionLabel, "Sign in to AoC");

  const ready = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.10", aocPermission: true, hasAocSessionCookie: true };
    if (op === "aocStatus") return { isSignedIn: true, username: "elf", stars: 6 };
    throw new Error("Unexpected " + op);
  }, 400);
  assert.equal(ready.kind, "ready");
  assert.equal(ready.isSignedIn, true);
  assert.equal(ready.username, "elf");
  assert.equal(ready.stars, 6);
  assert.match(ready.label, /★ 6/);
});

test("watchAocLogin closes popup once AoC connection becomes ready", async () => {
  let closed = false;
  let calls = 0;
  await new Promise<void>((resolve) => {
    watchAocLogin({
      popup: { closed: false, close: () => { closed = true; resolve(); } },
      firstDelayMs: 5,
      intervalMs: 5,
      check: async () => {
        calls++;
        if (calls >= 2) {
          return {
            kind: "ready",
            bridgeReachable: true,
            isSignedIn: true,
            label: "Ready",
            detail: "ok",
            actionLabel: "Check",
            checkedAt: Date.now(),
          };
        }
        return initialAocConnection();
      },
    });
  });
  assert.equal(closed, true);
  assert.ok(calls >= 2);
});
