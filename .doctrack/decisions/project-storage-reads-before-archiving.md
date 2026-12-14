---
feature: "[[features/storage-and-profiles]]"
type: decision
status: accepted
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Project Storage Reads Before Archiving"
summary: "SQL projects practice summaries directly from their authoritative rows."
---

# Project Storage Reads Before Archiving

> [!abstract] At a glance
> Projecting practice list rows directly in SQL and storing report overlay keys in an additive side table avoids loading full code, coaching, and screenshot bundles on summary queries. This keeps list reads fast while remaining compatible with existing writers before artifact offloading.

## Context

A practice list query transmitted the complete attempt JSON, including source and coaching payloads. Attempt report markers extracted fields from potentially large diagnostic bundles. Both operations can return useful data without hydrating the full record.

## Decision

SQL projects practice summaries directly from their authoritative rows. When a list finds overdue active attempts, it reloads the expiry candidates inside a write transaction and uses the existing expiry path. The state endpoint shares one practice history read between insights and rating profile construction.

Report attempt overlays use an additive, indexed side table populated in the report transaction. Old records resolve through a bundle projection, and the original six-column report table still accepts old writer statements. Report detail, feedback, recordings, and backups keep their original payloads during this increment.

## Alternatives considered

- Duplicating every attempt summary in another table would speed some projections, but it requires a migration and synchronized writes for high-frequency edits. The benchmark showed a single SQL projection was sufficient to reduce transferred bytes.
- Adding report columns would break the positional insert used by older writers. A side table supports mixed-version databases continuously.
- Offloading report and recording bodies first would put artifact reads on paths that only need summary fields. Establishing the projection boundary keeps those reads out of the later migration.

See [[guides/storage-baseline|Storage Inventory and Baseline]], [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]], and [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]].
