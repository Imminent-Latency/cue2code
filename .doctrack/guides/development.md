---
type: guide
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
---

# Guide: Development

Step-by-step workflow for running the local Cue2Code server, managing practice/sandbox databases, and developing safely. See [[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]] and [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]] for background.

## Running the server

All server commands run through `tools/practice-server.mjs` and bind strictly to `127.0.0.1:4318` (override port with `DUO_PORT`). Never bind to `0.0.0.0`.

1. **Development server (with HMR)**:
   ```bash
   npm run dev
   ```
   Runs `node tools/prepare-app.mjs` then launches `next dev --hostname 127.0.0.1 --port 4318`.

2. **Production server (recommended for daily practice)**:
   ```bash
   npm run build
   npm start
   ```
   Runs recovery + legacy bootstrap + daily backup before starting `next start`.

3. **Sandbox / test mode**:
   ```bash
   npm run dev:test
   ```
   Sets `DUO_MODE=test` so the UI runs against isolated sandbox SQLite databases without touching personal practice data.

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
