import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getBlobStore,
  NodeFsBlobStore,
  runBlobStoreConformanceSuite,
  withBlobStore,
  type BlobMetadata,
  type BlobObject,
  type BlobStore,
} from "../lib/blob";
import { TraceStore } from "../lib/agent-traces";
import { ReviewFlags } from "../lib/review-flags";

class MemoryBlobStore implements BlobStore {
  readonly items = new Map<string, BlobObject>();

  private assertSafeKey(key: string) {
    if (!key || key.includes("..") || key.startsWith("/") || key.includes("\\")) {
      throw new Error(`Invalid blob key: ${key}`);
    }
  }

  async put(key: string, body: Buffer | Uint8Array, contentType: string) {
    this.assertSafeKey(key);
    const buf = Buffer.from(body);
    this.items.set(key, { body: buf, contentType, size: buf.length, etag: String(buf.length) });
    return { key, size: buf.length, etag: String(buf.length) };
  }

  async get(key: string): Promise<BlobObject | null> {
    this.assertSafeKey(key);
    return this.items.get(key) ?? null;
  }

  async delete(key: string): Promise<boolean> {
    this.assertSafeKey(key);
    return this.items.delete(key);
  }

  async head(key: string): Promise<BlobMetadata | null> {
    this.assertSafeKey(key);
    const item = this.items.get(key);
    return item ? { contentType: item.contentType, size: item.size, etag: item.etag } : null;
  }

  async exists(key: string): Promise<boolean> {
    this.assertSafeKey(key);
    return this.items.has(key);
  }
}

const fsRoots: string[] = [];
runBlobStoreConformanceSuite("NodeFsBlobStore", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-blob-nodefs-"));
  fsRoots.push(dir);
  return new NodeFsBlobStore(dir);
});

runBlobStoreConformanceSuite("MemoryBlobStore", () => new MemoryBlobStore());

test("cleanup NodeFsBlobStore temp dirs", () => {
  for (const dir of fsRoots) {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("withBlobStore isolates concurrent async tenants without cross-leakage", async () => {
  const storeA = new MemoryBlobStore();
  const storeB = new MemoryBlobStore();

  await Promise.all([
    withBlobStore(storeA, async () => {
      await getBlobStore()!.put("shared-name.png", Buffer.from("AAA"), "image/png");
      await getBlobStore()!.put("tenant-a-only.png", Buffer.from("A1"), "image/png");
      await new Promise((r) => setTimeout(r, 15));
      const got = await getBlobStore()!.get("shared-name.png");
      assert.equal(got?.body.toString(), "AAA");
      assert.equal(await storeB.exists("tenant-a-only.png"), false);
    }),
    withBlobStore(storeB, async () => {
      await getBlobStore()!.put("shared-name.png", Buffer.from("BBB"), "image/png");
      await getBlobStore()!.put("tenant-b-only.png", Buffer.from("B1"), "image/png");
      await new Promise((r) => setTimeout(r, 10));
      const got = await getBlobStore()!.get("shared-name.png");
      assert.equal(got?.body.toString(), "BBB");
      assert.equal(await storeA.exists("tenant-b-only.png"), false);
    }),
  ]);
});

test("ReviewFlags stores and reads screenshots via BlobStore without touching disk", async () => {
  const memStore = new MemoryBlobStore();
  const emptySsDir = mkdtempSync(path.join(os.tmpdir(), "c2c-unused-ss-"));
  const log = await TraceStore.open(":memory:");
  try {
    const flags = await ReviewFlags.open(log, undefined, memStore);
    const reportId = "77777777-1111-4222-8333-444444444444";
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+2N1kAAAAASUVORK5CYII=";
    const created = await flags.create(
      {
        id: reportId,
        category: "UI / Layout",
        note: "Memory blob screenshot test",
        target: {
          kind: "page-report",
          url: "http://127.0.0.1:4318/",
          viewport: { width: 1280, height: 800 },
          capturedAt: Date.now(),
          screenshotDataUrl: `data:image/png;base64,${tinyPngBase64}`,
        },
      },
      { mode: () => "practice", settings: () => ({}) },
    );
    assert.equal(created.hasScreenshot, true);
    assert.equal(readdirSync(emptySsDir).length, 0);
    assert.equal(memStore.items.size, 1);

    const fetched = await flags.getScreenshot(reportId);
    assert.ok(fetched);
    assert.equal(fetched.mime, "image/png");
    assert.equal(fetched.bytes.toString("base64"), tinyPngBase64);
    const otherLog = await TraceStore.open(":memory:");
    try {
      const otherFlags = await ReviewFlags.open(otherLog, undefined, memStore);
      assert.equal(await otherFlags.getScreenshot(reportId), null);
    } finally {
      await otherLog.close();
    }
  } finally {
    await log.close();
    rmSync(emptySsDir, { recursive: true, force: true });
  }
});
