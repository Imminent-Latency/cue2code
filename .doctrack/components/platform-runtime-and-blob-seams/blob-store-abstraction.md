---
feature: "[[features/platform-runtime-and-blob-seams]]"
type: component
aliases:
  - "Blob Store Abstraction"
summary: "Defines the async BlobStore contract for binary objects, a local NodeFsBlobStore that writes private files with sidecar metadata, AsyncLocalStorage binding of the active store, and a shared conformance suite for backends."
used_by:
  - "[[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]"
related:
  - "[[components/platform-runtime-and-blob-seams/platform-context-and-capabilities|Platform Context and Capabilities]]"
  - "[[components/platform-runtime-and-blob-seams/zero-verbatim-problem-policy|Zero-Verbatim Problem Policy]]"
  - "[[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]]"
  - "[[guides/storage-baseline|Storage Inventory and Baseline]]"
  - "[[decisions/chose-pluggable-runtime-seams-and-client-problem-cache|Chose Pluggable Runtime Seams and Client Problem Cache]]"
files:
  - lib/blob/types.ts
  - lib/blob/node-fs.ts
  - lib/blob/context.ts
  - lib/blob/conformance.ts
  - lib/blob/index.ts
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
---

# Blob Store Abstraction

## Responsibility
Stores and reads binary objects by string key behind one async interface, so screenshots and JSON artifacts can live on local disk or in a backend that a host binds per request.

## Contract
`BlobStore` in `lib/blob/types.ts` has five async methods:

- `put` takes a key, a `Buffer` or `Uint8Array` body and a content type. It returns the key, the byte size and an optional `etag`.
- `get` returns a `BlobObject` (`body`, `contentType`, `size`, optional `etag`) or `null`.
- `head` returns `BlobMetadata` (`contentType`, `size`, optional `etag`) or `null`.
- `exists` returns a boolean.
- `delete` returns `true` only when the key existed.

A second `put` to the same key replaces the body and the content type.

## Local filesystem store
`NodeFsBlobStore` in `lib/blob/node-fs.ts` takes a root directory and resolves it to an absolute path.

Its private `resolveKey` rejects a key before any file access. A key fails when it is empty after trimming or contains a NUL byte or a backslash. An absolute key fails. A key fails when any slash-separated segment is empty, `.` or `..`. A key also fails when its resolved path does not start with the root directory plus a separator. Each failure throws an `Error`.

`put` creates parent directories with mode `0o700`. It computes a SHA-256 hex digest of the body as the `etag`. It writes the body, then a sidecar file named after the object with a `.meta.json` suffix. The sidecar holds `contentType`, `size` and `etag`. An empty content type falls back to `inferContentType`.

`writePrivateFile` writes each file to a temporary sibling named with a `randomUUID()` and a `.tmp` suffix. It opens that file with flag `wx` and mode `0o600`, renames it over the target, and removes the temporary file in a `finally` block.

`inferContentType` maps the key's extension. It returns `image/png` for `.png`, `image/jpeg` for `.jpg` and `.jpeg`, `image/webp` for `.webp`, `application/json` for `.json`, and `application/octet-stream` for anything else.

`get` reads the body and takes `contentType` and `etag` from the sidecar when it parses. Otherwise it infers the type and hashes the body. `head` returns the sidecar's figures when its `contentType` is a string and its `size` is a number. Otherwise it falls back to `statSync` and the inferred type, with no `etag`. `delete` unlinks the object and its sidecar.

## Binding the active store
`lib/blob/context.ts` keeps one `AsyncLocalStorage` on `globalThis` as `__c2cBlobStoreStorage` and a default as `__c2cDefaultBlobStore`.

- `withBlobStore` runs `fn` with a store bound. Passing `undefined` clears an inherited store for that call tree.
- `getBlobStore` returns the bound store inside a run and the process default outside one.
- `setDefaultBlobStore` sets the process default.

The pattern matches `withPlatformContext` in the platform context component. A host binds a tenant's store per request with `withBlobStore`.

## Consumers
`ReviewFlags` in `lib/review-flags.ts` picks its screenshot store in `resolveBlobStore`. A store passed to its constructor wins. Without an explicit screenshot directory it next tries `getBlobStore()`. The last fallback is a `NodeFsBlobStore` rooted at the trace file's `.screenshots` sibling. Screenshot reads also try the legacy `review-screenshots` directory when no custom or bound store exists.

`lib/blob/json-artifact.ts` publishes versioned JSON artifacts through this contract. That file and its diagnostic consumers are covered by [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]].

## Conformance suite
`runBlobStoreConformanceSuite` in `lib/blob/conformance.ts` registers two `node:test` cases for any backend factory:

- The first checks that a missing key returns `null` from `get` and `head` and `false` from `exists` and `delete`. It then puts an image under a nested key, reads it back with `head` and `get`, overwrites it with an `image/webp` body, deletes it, and checks that a second delete returns `false`.
- The second checks that `put` rejects an empty key, an absolute key, and keys that climb out of the root with a `..` segment.

`tests/blob-store.test.ts` runs the suite against `NodeFsBlobStore` in a temporary directory and against an in-memory `MemoryBlobStore`, which the consumer tests in that file reuse.

`lib/blob/index.ts` re-exports the suite, the context functions, `NodeFsBlobStore` and the three types.
