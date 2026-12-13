---
feature: "[[features/storage-and-profiles]]"
type: guide
files:
  - tools/storage-baseline.ts
status: active
last_updated: 2026-12-11
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
aliases:
  - "Storage inventory and baseline"
---

# Storage inventory and baseline

## Persisted data and consumers

| Family | Writers and shape | Readers and portability | Retention and isolation |
| --- | --- | --- | --- |
| Reports | The workspace inspector and report API write status, capture summary, and redacted bundle to `review_flags`. The bundle can include attempt context and a copied trace. Screenshots go directly to the blob adapter. | Settings → Reports lists summaries and opens one bundle. Attempt overlays use the projected message ID, evaluation time, trace ID, replay focus, and editor coordinates. Review Flags downloads the full JSON bundle, and the screenshot endpoint reads image bytes separately. | The diagnostics database is profile and mode scoped. Trace pruning does not remove captured copies. Profile deletion removes local diagnostic files. The practice snapshot does not package report bundles or screenshots. |
| AI feedback | Feedback prompts upsert `ai_feedback` by subject key. Summary and query columns carry the latest sentiment and note. The bundle snapshots settings, context, and copied trace events. | Inline prompts look up subject keys. Agents → AI feedback lists summaries and hydrates selected records. JSONL export serializes full records and currently buffers the collection. | Scoped to diagnostics. Feedback remains readable when source traces are deleted. The practice snapshot does not include feedback. |
| Agent traces | The live agent harness writes `agent_runs` and ordered `agent_events`. `agent_usage_ledger` has independent usage accounting. Startup recovery marks interrupted runs and synchronizes usage. | Workflows, activity, eval tools, bundle capture, diagnostic exports, and usage queries. Some eval tools query the event table directly. Family export and activity reads batch events across runs. | Retention and clear delete trace families, with usage totals and copied report/feedback captures surviving. |
| AoC | `AocStore` owns day metadata, live workspace files, sessions, solutions, activity, immutable snapshot manifests, and the content-addressed `aoc_file_blobs` table. | AoC workspace, session and solution history, activity API, and snapshot hydration. The manifest stores per-file hashes; hydration loads the row and all unique file bodies in two queries. The live workspace and snapshot manifests exclude personal input from snapshot bodies. | Profile and sandbox paths are separate. Snapshot capture shares file hashes within the database. The practice snapshot does not yet package AoC state or files. |
| Practice and replay | `AttemptStore` maintains the attempt JSON, sequence-ordered edits, checkpoints, current source, phase and deadline. Related repositories own ratings, learner memory, and imported evidence. | State and the session library consume attempt summaries. Recommendations, rating profiles, and insights use history metadata. Reopening an attempt loads its row, events, and checkpoints. Replay seeks from the nearest checkpoint. Snapshot and library export hydrate full recordings. | Practice and test databases are independent. Reset, profile deletion, and restore use the existing scoped library operations. |
| Profile backups | Local daily and manual practice backups use verified SQLite snapshots. `captureSnapshot()` emits a versioned and hashed JSON archive with practice and sandbox libraries plus selected profile extras. | Settings data export and restore use snapshot validation, dry run, and a recovery journal. The legacy practice library export remains separately importable. | Backups retain local SQLite reachability. Portable practice archives contain their own events and checkpoints. Future reference-backed diagnostic and AoC archives must package the referenced content themselves. |

The report overlay was the only SQL reader extracting specific fields from the diagnostic `bundle` column. Detail reads, status responses, and exports still use the full portable records. New report summaries expose the linked trace ID as an optional field. The overlay projection is written in the same transaction as the report. A legacy row can still supply the overlay from its bundle, and old writers can keep using the six-column table.

The zero-verbatim policy strips third-party prompt material from structured records. A screenshot can include visible problem text or diagrams despite JSON redaction. A raw SQLite copy can also contain bytes from rows written before the policy was adopted. Audit both paths before packaging attachments or old databases into a new portable format. The benchmark uses generated source and notes and attaches no screenshots.

## Reproduce the measurements

After contributor setup, run:

```sh
for size in small typical large; do
  ./node_modules/.bin/tsx tools/storage-baseline.ts "$size"
done
```

The command creates fresh temporary databases and workspaces, restores practice into a separate store, reports measurements as JSONL, and removes its fixtures. It does not use a browser login, provider credentials, existing profile files, or a network service. To reproduce the baseline, copy the benchmark source into a separate checkout of `5e737bc` after contributor setup there.

The measurements below use Node 26.13.1 on Apple Silicon. Repeated operations show the median of five runs. Archive export uses three runs. Initial population, first AoC capture, and restore use one run each. SQL read bytes count serialized results at the adapter boundary, not physical page reads. Timing includes that instrumentation. Object requests were zero because fixtures have no external artifacts.

### Baseline payload and database sizes

| Fixture | Attempts / edit events | Practice / diagnostics / AoC SQLite | Report / feedback / trace payloads | AoC bodies | Profile archive |
| --- | --- | --- | --- | --- | --- |
| Small | 8 / 64 | 250 / 356 / 115 KB | 103 / 86 / 57 KB | 2 KB | 40 KB |
| Typical | 60 / 1,440 | 1.68 / 12.53 / 0.22 MB | 4.64 / 4.37 / 3.24 MB | 0.10 MB | 1.32 MB |
| Large | 240 / 15,360 | 29.95 / 189.80 / 1.45 MB | 79.86 / 56.08 / 51.56 MB | 1.31 MB | 27.99 MB |

### Baseline operation costs

Each cell shows milliseconds. The final column gives SQL reads and writes for the large profile.

| Operation | Small | Typical | Large | Large reads / writes |
| --- | ---: | ---: | ---: | ---: |
| List attempts | 0.07 | 1.13 | 28.36 | 1 / 0 |
| Reopen attempt | 0.04 | 0.08 | 0.22 | 3 / 0 |
| Replay the last saved sequence | <0.01 | <0.01 | <0.01 | 0 / 0 |
| Capture new AoC snapshot | 0.64 | 1.26 | 9.38 | 1 / 42 |
| Hydrate AoC snapshot | 0.04 | 0.12 | 0.99 | 2 / 0 |
| List report summaries | 0.03 | 0.09 | 0.09 | 2 / 0 |
| Open one report bundle | 0.04 | 0.14 | 0.50 | 1 / 0 |
| Export feedback JSONL | 0.29 | 14.72 | 164.88 | 1 / 0 |
| Export completed traces | 0.31 | 14.44 | 172.32 | 4 / 0 |
| Export profile archive | 2.22 | 21.79 | 208.12 | 510 / 0 |
| Validate archive and restore practice | 3.43 | 22.56 | 331.24 | 1 / 16,089 |

### Projected reads

| Fixture | Attempt list before → after | Adapter result bytes before → after | Attempt report overlay before → after |
| --- | ---: | ---: | ---: |
| Small | 0.07 → 0.13 ms | 19,065 → 2,753 | 0.04 → 0.04 ms |
| Typical | 1.13 → 1.04 ms | 660,631 → 20,801 | 0.08 → 0.04 ms |
| Large | 28.36 → 11.69 ms | 9,709,111 → 83,541 | 0.24 → 0.04 ms |

The attempt list and attempt overlay each still use one SQL read in the measured steady state. Expiring attempts takes a separate transaction only when needed. The large diagnostics database grew by roughly 74 KB from the index and projections. The synthetic source repeats lines and therefore cannot establish production compression ratios.

## Gates for subsequent increments

- Start with full diagnostic bundles. Their large-profile payloads total 136 MB out of a 190 MB diagnostics database. Measure representative compression ratios and the 95th-percentile detail and export latency on the actual adapter before deciding which sizes to offload. Confirm that list and overlay requests make zero artifact reads.
- Require portable restore into a fresh profile, with zero failed integrity checks and no dependency on original storage paths, before enabling reference-only writes. Keep an inline rollback path until that test passes.
- Preserve the two-read AoC snapshot hydration shape. Compare packed snapshot and hybrid alternatives with a bounded number of object operations before selecting a threshold. The baseline already deduplicates common file bodies.
- Keep practice recordings inline until segment prototypes show exact replay checkpoints and a measurable space improvement without regressing seek or restore latency. A SQLite list projection reduces read cost without touching the recording format.

See [[features/storage-and-profiles|Storage and Profiles]], [[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]], and [[decisions/project-storage-reads-before-archiving|Project Storage Reads Before Archiving]].
