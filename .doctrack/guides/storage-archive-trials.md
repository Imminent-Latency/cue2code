---
feature: "[[features/storage-and-profiles]]"
type: guide
files:
  - tools/storage-archive-trials.ts
status: active
last_updated: 2026-12-14
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
aliases:
  - "Archive layout trials"
summary: "Benchmarks SQLite inline reads versus packed and segmented archive layouts across agent traces, AoC snapshots, and practice recordings via tools/storage-archive-trials.ts."
---

# Archive layout trials

> [!abstract] At a glance
> Benchmarks SQLite inline storage against packed and segmented object layouts for trace families, AoC snapshots, and practice recordings using `tools/storage-archive-trials.ts`. Open this guide before changing persistence layouts or re-running storage read benchmarks.

Run `./node_modules/.bin/tsx tools/storage-archive-trials.ts` after contributor setup. The experiment generates a completed parent and nested child trace, an AoC snapshot with small and large files, and a sealed recording with 600 events. The script writes only to a temporary directory and leaves the application's storage format untouched.

Results below are from Node 26.13.1 on Apple Silicon with the local filesystem adapter. Each operation had a warm-up and 21 measured runs. Payload sizes include the parts listed in the table and exclude common metadata and SQLite headers. The trials measure warm local reads. A hosted adapter would have different latency and request costs.

| Read | Total payload | Median / p95 | Object requests |
| --- | ---: | ---: | ---: |
| Trace family, SQLite | 580.1 KB | 1.01 / 1.30 ms | 0 |
| Trace family, one packed object | 125.9 KB | 1.59 / 1.70 ms | 1 |
| Trace family, 16-event per-run segments with index | 134.1 KB | 1.38 / 2.08 ms | 8 |
| One child trace, packed family | 125.9 KB | 1.49 / 1.79 ms | 1 |
| One child trace, per-run segments | 134.1 KB | 0.70 / 1.06 ms | 4 |
| AoC snapshot, SQLite | 435.8 KB | 0.10 / 0.11 ms | 0 |
| AoC snapshot, per-file objects with manifest | 139.2 KB | 2.34 / 4.31 ms | 41 |
| AoC snapshot, packed bodies | 118.2 KB | 1.09 / 1.18 ms | 1 |
| AoC snapshot, inline small files and one packed object | 151.0 KB | 0.95 / 0.98 ms | 1 |
| Practice, reopened SQLite seek | 127.9 KB | 0.60 / 0.63 ms | 0 |
| Practice, hydrated SQLite seek | 127.9 KB | 0.004 / 0.005 ms | 0 |
| Practice, checkpoint plus bounded event segment | 71.4 KB | 0.095 / 0.22 ms | 1 |
| Practice, all event segments decoded and ordered | 71.4 KB | 0.69 / 0.75 ms | 10 |

## Compatibility checks

- Trace round trips preserve the run tree, metadata, event order and payloads. The packed fixture remains readable after clearing the source trace.
- Every AoC layout returns the exact paths and bodies in SQLite's snapshot. The fixture places personal input in the live workspace and checks its exclusion from the snapshot.
- The practice trial checks all 601 sequence positions against independently generated UTF-16 source strings, including pause and resume. It restores the reconstructed event stream into a fresh SQLite library and compares saved pause and post-seal continuation metadata and final source.

## Decisions supported by this run

AoC stays inline for local snapshot reads. One packed body is the candidate for a future storage-constrained or remote mode. Per-file object storage multiplies requests, and the baseline SQLite layout already deduplicates unchanged bodies across snapshots. Future tests should compare multiple revisions because one packed snapshot lacks per-file cross-revision deduplication.

A compact trace family artifact is a candidate for complete, sealed families. A per-run layout improves selective child reads locally and costs more requests. Measure actual hosted adapter latency and resolve direct SQL event readers, late events, and retention ownership before choosing the format or moving production traces.

Practice recordings stay inline. Segments improve a cold seek against the existing full reopen and preserve replay exactly in this fixture. They add an object read to a hydrated seek and need ten requests for full restore. The prototype leaves source checkpoints inline. Prefer smaller SQL reads for sessions that already have a recording in memory, and validate multi-profile restore and remote latency before a reference-backed rollout.

See [[guides/storage-baseline|Storage Inventory and Baseline]] and [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]].
