import { AsyncLocalStorage } from "node:async_hooks";
import type { BlobStore } from "./types";

const globalBlobState = globalThis as typeof globalThis & {
  __c2cBlobStoreStorage?: AsyncLocalStorage<{ value: BlobStore | undefined }>;
  __c2cDefaultBlobStore?: BlobStore | undefined;
};

const blobStorage = (globalBlobState.__c2cBlobStoreStorage ??=
  new AsyncLocalStorage<{ value: BlobStore | undefined }>());

/** Bind a `BlobStore` for all async work running inside `fn`. */
export function withBlobStore<T>(
  store: BlobStore | undefined,
  fn: () => T,
): T {
  return blobStorage.run({ value: store }, fn);
}

/** Return the active async-local or process-default `BlobStore`. */
export function getBlobStore(): BlobStore | undefined {
  const box = blobStorage.getStore();
  if (box !== undefined) return box.value;
  return globalBlobState.__c2cDefaultBlobStore;
}

/** Set a process-wide default `BlobStore` fallback. */
export function setDefaultBlobStore(store: BlobStore | undefined): void {
  globalBlobState.__c2cDefaultBlobStore = store;
}
