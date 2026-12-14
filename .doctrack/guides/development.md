---
type: guide
doctrack_version: "4.1.0"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
aliases:
  - "Guide: Development"
summary: "Step-by-step workflow for running the local Cue2Code server, managing practice/sandbox databases, and developing safely."
---

# Guide: Development

> [!abstract] At a glance
> Explains how to bootstrap a task worktree (`npm run setup:dev`), launch an isolated sandbox server (`C2C_DATA_DIR`), back up and restore SQLite snapshots, and validate `.doctrack/` changes. Read this before developing or testing against Cue2Code locally.

Step-by-step workflow for running the local Cue2Code server, managing practice/sandbox databases, and developing safely. See [[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]] and [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]] for background.

## Contributor bootstrap

The [contributor guide](../../CONTRIBUTING.md) is the runbook for humans and agents. In a task worktree, run `npm run setup:dev` to install locked dependencies, stage assets, generate route types and typecheck. Follow [[guides/testing|Testing]] for automated checks. The bridge, native toolchains and authenticated AI smoke tests have separate instructions for tasks that need them.

Launch a sandbox with `C2C_DATA_DIR="$PWD/.local/contributor-data" C2C_PORT=4319 npm run dev:test` in a shell without personal data path overrides. Confirm `/api/state` reports sandbox mode. `npm run dev` starts the practice-mode development server. For normal practice use [[guides/setup|Setup]].

## Backup and restore workflow

1. **Manual snapshot backup**:
   ```bash
   npm run practice:backup
   ```
2. **Restore from snapshot to a new database path** (refuses overwriting active profile files):
   ```bash
   npm run practice:restore -- /path/to/snapshot.sqlite /path/to/new-db.sqlite
   ```
3. **In-app export / import / reset**:
   - Navigate to `/settings/data` (`components/data-management.tsx` + `app/api/data/route.ts`).

## Documentation workflow

1. Before changing a module, check `.doctrack/_project.md` and read the relevant `features/*.md`, `components/{feature}/*.md`, `decisions/*.md`, and `interfaces/*.md`.
2. After changing code, update affected vault notes and run `doctrack-mcp --validate-note <note>` and `doctrack-mcp --coverage`.

## Related
- [[guides/setup|Setup Guide]]
- [[guides/testing|Testing Guide]]
- [[specs/api-routes|HTTP API Routes Spec]]
