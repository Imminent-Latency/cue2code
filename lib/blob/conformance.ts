import { test } from "node:test";
import assert from "node:assert/strict";
import type { BlobStore } from "./types";

/** Shared contract suite for any `BlobStore` backend. */
export function runBlobStoreConformanceSuite(
  suiteName: string,
  createStore: () => Promise<BlobStore> | BlobStore,
): void {
  test(`${suiteName}: put, get, head, exists, overwrite, and delete`, async () => {
    const store = await createStore();

    assert.equal(await store.get("missing.bin"), null);
    assert.equal(await store.head("missing.bin"), null);
    assert.equal(await store.exists("missing.bin"), false);
    assert.equal(await store.delete("missing.bin"), false);

    const payload1 = Buffer.from([1, 2, 3, 4, 5]);
    const put1 = await store.put("nested/img.png", payload1, "image/png");
    assert.equal(put1.key, "nested/img.png");
    assert.equal(put1.size, 5);

    assert.equal(await store.exists("nested/img.png"), true);
    const meta = await store.head("nested/img.png");
    assert.ok(meta);
    assert.equal(meta.contentType, "image/png");
    assert.equal(meta.size, 5);

    const obj1 = await store.get("nested/img.png");
    assert.ok(obj1);
    assert.equal(obj1.contentType, "image/png");
    assert.equal(obj1.size, 5);
    assert.deepEqual(obj1.body, payload1);

    // Overwrite same key with new content + type.
    const payload2 = new Uint8Array([9, 8, 7]);
    await store.put("nested/img.png", payload2, "image/webp");
    const obj2 = await store.get("nested/img.png");
    assert.ok(obj2);
    assert.equal(obj2.contentType, "image/webp");
    assert.equal(obj2.size, 3);
    assert.deepEqual(obj2.body, Buffer.from(payload2));

    assert.equal(await store.delete("nested/img.png"), true);
    assert.equal(await store.exists("nested/img.png"), false);
    assert.equal(await store.get("nested/img.png"), null);
    assert.equal(await store.head("nested/img.png"), null);
    assert.equal(await store.delete("nested/img.png"), false);
  });

  test(`${suiteName}: rejects unsafe path traversal keys`, async () => {
    const store = await createStore();
    for (const badKey of ["", "../escape.png", "/abs/path.png", "a/../b.png"]) {
      await assert.rejects(async () => {
        await store.put(badKey, Buffer.from("x"), "application/octet-stream");
      });
    }
  });
}
