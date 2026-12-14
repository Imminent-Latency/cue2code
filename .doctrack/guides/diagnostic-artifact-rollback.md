---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: guide
files:
  - lib/blob/json-artifact.ts
  - lib/diagnostic-bundle-artifacts.ts
  - lib/diagnostic-bundle-archive.ts
  - tools/diagnostic-bundle-archive.ts
  - tools/mirror-diagnostic-bundles.ts
status: draft
last_updated: 2026-12-14
tags:
  - doctrack/type/guide
  - doctrack/status/draft
  - doctrack/audience/human
aliases:
  - "Diagnostic artifact compatibility and rollback"
summary: "The diagnostic stores can read legacy inline bundles, verified mirrors, and artifact references."
---

# Diagnostic artifact compatibility and rollback

> [!abstract] At a glance
> Explains how diagnostic SQLite stores read inline bundles, verified mirrors, and artifact references while keeping inline writes reversible (`tools/mirror-diagnostic-bundles.ts`, `tools/diagnostic-bundle-archive.ts`). Read this guide before mirroring report/feedback records or testing portable diagnostic archives.

The diagnostic stores can read legacy inline bundles, verified mirrors, and artifact references. The application still writes inline bundles by default. The migration tool mirrors specific records after an explicit database selection. It does not remove inline copies. The standalone archive tools can restore report and feedback JSON into a fresh diagnostics database with no access to the original artifact repository.

## Mirror a bounded set of records

Point the command at the diagnostics SQLite file for the intended profile and mode. Start with a read-only dry run.

```sh
./node_modules/.bin/tsx tools/mirror-diagnostic-bundles.ts \
  --database /path/to/diagnostics.sqlite --family reports --limit 25
```

After checking the scope and counts, repeat with `--apply`. Use `--family feedback` for feedback bundles. When the result includes `nextAfter`, pass it as `--after` on the next run. A reported failure leaves the inline row usable. Resume a failed batch by rerunning it from its starting cursor. The reference update checks that the original bytes are still current. Repeating a verified publication reuses the same content hash in the same scope.

Local objects are stored beside the specific diagnostics file under its `.artifacts` sibling directory. Injected providers use their declared scope plus the practice or sandbox mode. No remote service is required.

Each version 1 JSON reference includes the logical key, stored SHA-256 and byte length, media type, encoding, and decoded SHA-256 and length. The writer verifies stored bytes before publishing a pointer. The reader checks both byte representations and derives the expected key from the bound scope. The mirrored read path falls back to the inline bytes if the object is missing, invalid, or inaccessible. If an older process revises an inline feedback record, its newer bytes win over a stale mirror.

## Verify a portable diagnostic restore

In Settings → Data & snapshots, choose Practice or Test under Diagnostic archives. Download an archive or pick a file to preview the counts. Restore adds only missing records to that library in the current profile. Both families commit together. For a standalone archive and a new diagnostics database, use the commands below.

```sh
./node_modules/.bin/tsx tools/diagnostic-bundle-archive.ts export \
  --database /path/to/source-diagnostics.sqlite --scope practice --archive /path/to/bundles.json
./node_modules/.bin/tsx tools/diagnostic-bundle-archive.ts restore \
  --database /path/to/fresh-diagnostics.sqlite --scope practice --archive /path/to/bundles.json
./node_modules/.bin/tsx tools/diagnostic-bundle-archive.ts restore \
  --database /path/to/fresh-diagnostics.sqlite --scope practice --archive /path/to/bundles.json --apply
```

Use `--scope test` for the isolated sandbox database. The archive stores complete report and feedback JSON, including captured trace copies, with an integrity checksum and scope. Restore verifies before creating a new destination file, then inserts both families in one SQLite transaction. It preserves stable IDs and feedback subject keys. The archive is limited to 256 MiB and excludes opaque screenshot attachments and internal artifact paths. The test verifies restore after removing the original store.

The feedback endpoint exports newline-delimited JSON in bounded batches. It prepares a consistent snapshot before sending the download.

## Rollout boundary

- Inline removal and automatic expiry of unreferenced artifacts are disabled. Related references disappear with their records, while files remain available for recovery. A later cleanup must respect an explicitly measured grace period, in-flight publication, and the backup retention window.
- Settings exposes diagnostic archives alongside practice snapshots. Keeping their formats separate preserves compatibility for existing practice archives and gives a one-database restore a single commit and rollback boundary.
- Screenshot capture excludes visible problem descriptions and an open personal input file. The picker omits their text but keeps the geometry. New local screenshots are stored beside the scoped diagnostics database. The report row authorizes screenshot access, including legacy path fallback. Legacy screenshots are opaque and stay out of the portable format.
- Measure the artifact path on representative diagnostics before treating the synthetic baseline as a storage cutoff. The local mirrored mode intentionally trades temporary duplicate bytes for compatibility.
