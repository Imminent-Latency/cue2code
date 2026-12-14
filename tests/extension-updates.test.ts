import assert from "node:assert/strict";
import test from "node:test";
import { latestManualRelease } from "../lib/extension-updates";

test("manual extension updates follow only published releases with the matching artifact", () => {
  const releases = [
    { tag_name: "v3.1.0", assets: [{ name: "cue2code-bridge-v3.1.0-sideload.zip" }] },
    { tag_name: "ext-v0.5.1", draft: true, assets: [{ name: "cue2code-bridge-v0.5.1-sideload.zip" }] },
    { tag_name: "ext-v0.6.0", prerelease: true, assets: [{ name: "cue2code-bridge-v0.6.0-firefox.zip" }] },
    { tag_name: "ext-v0.4.2", assets: [{ name: "cue2code-bridge-v0.4.2-sideload.zip" }] },
    { tag_name: "ext-v0.4.9", assets: [{ name: "cue2code-bridge-v0.4.9-firefox.zip" }] },
    { tag_name: "ext-v0.4.10", assets: [{ name: "cue2code-bridge-v0.4.10-firefox.zip" }] },
    { tag_name: "ext-v0.5.0", assets: [] },
  ];
  const chromium = latestManualRelease(releases, false);
  const firefox = latestManualRelease(releases, true);
  assert.equal(chromium?.version, "0.4.2");
  assert.match(chromium?.href ?? "", /ext-v0\.4\.2\/cue2code-bridge-v0\.4\.2-sideload\.zip$/);
  assert.equal(firefox?.version, "0.4.10");
  assert.match(firefox?.href ?? "", /ext-v0\.4\.10\/cue2code-bridge-v0\.4\.10-firefox\.zip$/);
  assert.equal(latestManualRelease([], true), undefined);
});

test("Chromium asks the store updater only for a user-triggered check", async (t) => {
  const { checkExtensionUpdate } = await import("../lib/extension-updates");
  const { resetActiveExtensionId } = await import("../lib/browser");
  const oldId = process.env.NEXT_PUBLIC_C2C_EXTENSION_ID;
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const id = "abcdefghijklmnopabcdefghijklmnop";
  const operations: string[] = [];
  let reply = { status: "update_available", version: "0.4.8" };
  t.after(() => {
    resetActiveExtensionId();
    if (oldId === undefined) delete process.env.NEXT_PUBLIC_C2C_EXTENSION_ID;
    else process.env.NEXT_PUBLIC_C2C_EXTENSION_ID = oldId;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  process.env.NEXT_PUBLIC_C2C_EXTENSION_ID = id;
  resetActiveExtensionId();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      navigator: { userAgent: "Chrome/145.0" },
      chrome: {
        runtime: {
          sendMessage(target: string, request: { op: string }, respond: (value: unknown) => void) {
            assert.equal(target, id);
            operations.push(request.op);
            respond({
              ok: true,
              data: request.op === "extensionInfo" ? { installType: "normal", version: "0.4.1" } : reply,
            });
          },
        },
      },
    },
  });

  assert.deepEqual(await checkExtensionUpdate("0.4.1"), {
    channel: "chromium-store", installed: "0.4.1", status: "managed",
  });
  assert.deepEqual(operations, ["extensionInfo"]);
  assert.deepEqual(await checkExtensionUpdate("0.4.1", true), {
    channel: "chromium-store", installed: "0.4.1", status: "available", available: "0.4.8",
  });
  assert.deepEqual(operations, ["extensionInfo", "extensionInfo", "checkStoreUpdate"]);
  reply = { status: "throttled", version: "" };
  assert.equal((await checkExtensionUpdate("0.4.1", true)).status, "unknown");
});
