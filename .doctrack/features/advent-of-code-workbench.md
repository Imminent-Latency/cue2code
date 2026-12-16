---
feature: advent-of-code-workbench
type: feature
doctrack_version: "4.1.0"
files:
  - lib/aoc-types.ts
  - lib/aoc-project.ts
  - lib/aoc-workspace.ts
  - lib/aoc-store.ts
  - lib/aoc-runner.ts
  - lib/aoc-public.ts
  - lib/aoc-bridge.ts
  - app/api/aoc/route.ts
  - app/api/aoc/day/[day]/route.ts
  - app/api/aoc/run/route.ts
  - app/api/aoc/help/route.ts
  - app/api/aoc/activity/route.ts
  - components/aoc-view.tsx
  - components/aoc-file-tree.tsx
  - components/aoc-workbench.tsx
  - lib/systemscheck-types.ts
  - lib/systemscheck-workspace.ts
  - lib/systemscheck-store.ts
  - lib/systemscheck-bridge.ts
  - app/api/systemscheck/route.ts
  - app/api/systemscheck/mission/[mission]/route.ts
  - app/api/systemscheck/run/route.ts
  - app/api/systemscheck/help/route.ts
  - app/api/systemscheck/activity/route.ts
  - components/systemscheck-view.tsx
  - components/systemscheck-workbench.tsx
  - components/systemscheck-help.tsx
  - lib/browser-runtimes/runner.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Advent of Code Workbench"
summary: "Provides an untimed, local-first Advent of Code 2026 workbench (/aoc and /aoc/day/[day]) across all 6 languages with browser WASM or local toolchain execution, extension-bridge puzzle sync, submission guardrails, and telemetry isolated from LeetCode ratings."
---

# Advent of Code Workbench

> [!abstract] At a glance
> Delivers an untimed Advent of Code 2026 IDE (`/aoc` and `/aoc/day/[day]`) across all six languages using real disk directories (`dayNN/<language>`), browser WASM or local execution, and extension-bridge puzzle sync. Read this feature note for overall architecture, API routes, and component links.

## Purpose
Provides an untimed, local-first Advent of Code 2026 workbench (`/aoc` and `/aoc/day/[day]`) where learners solve multi-file projects across **all 6 languages** (**Java 25**, **C++23**, **Python 3.14**, **JavaScript**, **TypeScript 7**, and **Rust**) on real disk directories (`dayNN/<language>`), execute code either zero-companion in-browser via WebAssembly (`runInBrowser`) or locally via NDJSON streaming (`python3`, `node`, `tsx`, `rustc`, `javac/java`, `clang++/g++`), fetch public or authenticated puzzle HTML and personal `input.txt` via the Chrome extension bridge, submit answers with client-side guardrails, and record content-addressed snapshots and session activity telemetry—completely isolated from Cue2Code's timed LeetCode skill ratings, coaching, and prescriptions.

## Architecture

```mermaid
flowchart TD
    UI[aoc-workbench-ui] --> API[aoc-api-routes]
    UI --> BRIDGE[aoc-calendar-and-bridge]
    API --> STORE[aoc-disk-workspace-and-store]
    API --> RUN[aoc-local-runner]
    API --> BRIDGE
    RUN --> STORE
    UI --> SHELL[workspace-shell-and-routing]
    UI --> ED[editor-and-languages]
    API --> PRH[promptbook-reference-help]
    STORE --> ST[storage-and-profiles]
    BRIDGE --> LC[leetcode-bridge-and-catalog]
    UI --> DIAG[diagnostics-feedback-and-reports]
    class UI,API,BRIDGE,STORE,RUN,SHELL,ED,PRH,ST,LC,DIAG internal-link;
```

### Components
- [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]] — 12-day calendar dashboard (`AocView`), disk tree adapter (`AocFileTree`), and dockable multi-file IDE (`AocWorkbench`) with NDJSON streaming terminal, inline Submissions tab guardrails, and visit telemetry.
- [[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]] — Next.js Node.js endpoints (`/api/aoc`, `/api/aoc/day/[day]`, `/api/aoc/run`, `/api/aoc/help`, `/api/aoc/activity`) for state, disk FS CRUD, streaming/batch execution, Promptbook help, and session/snapshot telemetry.
- [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]] — Domain types and `computeSubmissionGuardrails` (`lib/aoc-types.ts`), multi-file project/entry utilities (`lib/aoc-project.ts`), path-safe per-day/per-language disk FS (`lib/aoc-workspace.ts`), and SQLite `AocStore` (`lib/aoc-store.ts`) with SHA-256 blob snapshots and telemetry tables.
- [[components/advent-of-code-workbench/aoc-local-runner|AoC Local Runner]] — Probes local JDK 25+, C++23 (`clang++`/`g++`), `python3`, `node`, `tsx`, and `rustc` toolchains (`probeAocToolchains`), with process-group cancellation (`stopAocRun`), NDJSON-streamed terminal execution (`runAocTerminal`), and temp-sandboxed multi-target batch runs (`runAocBatch`), paired in `AocWorkbench` with zero-companion Browser WASM execution (`runInBrowser` via Pyodide 3.14, QuickJS-NG, YoWASP Clang, and TeaVM).
- [[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]] — Throttled 2s-interval public AoC 2026 HTML fetcher (`lib/aoc-public.ts`) and Chrome extension bridge probe + OAuth popup watcher (`lib/aoc-bridge.ts`).
- [[components/advent-of-code-workbench/systemscheck-workbench|Systems Check Workbench]] — Untimed Systems Check (`https://systemscheck.dev`) missions (`/puzzles/systemscheck` and `/puzzles/systemscheck/mission/{1..999}`) sharing SQLite via `SystemsCheckStore`, dynamic `1..N` part submissions, and 6-language execution.

## Key Files
- `lib/aoc-types.ts`, `lib/aoc-project.ts`, `lib/aoc-workspace.ts`, `lib/aoc-store.ts` — Core types, submission guardrails, multi-file rules, real-disk workspace FS (`<year>/dayNN/<language>/`), and SQLite store (`aoc_days`, `aoc_snapshots`, `aoc_file_blobs`, `aoc_sessions`, `aoc_solutions`, `aoc_activity_events`).
- `lib/aoc-runner.ts` — Local Java 25 and C++23 compiler/executor supporting both streamed terminal runs and isolated batch target evaluation.
- `lib/aoc-public.ts`, `lib/aoc-bridge.ts` — Public calendar/day scraping and browser extension bridge status + login polling (`AOC_MIN_BRIDGE_VERSION = "0.1.10"`).
- `app/api/aoc/route.ts`, `app/api/aoc/day/[day]/route.ts`, `app/api/aoc/run/route.ts`, `app/api/aoc/help/route.ts`, `app/api/aoc/activity/route.ts` — Localhost-guarded HTTP and NDJSON streaming API layer.
- `components/aoc-view.tsx`, `components/aoc-file-tree.tsx`, `components/aoc-workbench.tsx` — Calendar grid, file explorer wrapper, and dockable workbench shell.

## Dependencies
- **Internal**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/editor-and-languages|Editor and Languages]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/storage-and-profiles|Storage and Profiles]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]]
- **Decisions**: [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]], [[decisions/chose-browser-extension-bridge|Chose Browser Extension Bridge]], [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]], [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]]
- **Interfaces**: [[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]], [[interfaces/workspace-route-contract|Workspace Route Contract]]
- **External**: `node:sqlite`, `zod`, `dompurify`, `@mantine/core`, `lucide-react`

## API Surface
- **HTTP Endpoints**:
  - `GET /api/aoc` & `POST /api/aoc` (calendar, day save/fetch, `input.txt`, submission recording, `fs-*` disk CRUD, entry-file selection)
  - `GET /api/aoc/day/[day]` (hydrates `AocDayRecord`, starters, and ensures `java` + `cpp` disk workspaces)
  - `POST /api/aoc/run` (`toolchain`, `stop`, `run`, and NDJSON-streaming `run-terminal`)
  - `GET /api/aoc/help` & `POST /api/aoc/help` (`ask`, `stop`, `clear` backed by `answerJavaReference`)
  - `GET /api/aoc/activity` & `POST /api/aoc/activity` (telemetry summary/sessions/solutions/events, `?snapshot=<id>` hydration, `session-open`/`session-pause`/`session-leave`)
- **Routes**: `/aoc` (calendar) and `/aoc/day/{1..25}` (per-day workbench).
- **Bridge Actions**: `aocStatus`, `aocCalendar`, `aocDay`, `aocInput`, `aocSubmit`.

## Notes
- **Disk Layout & Legacy VFS Migration**: Per-day workspaces live on disk at `<aocWorkspacesRoot>/<year>/dayNN/<language>/` (defaulting to `"src/Main.java"` or `"src/main.cpp"` plus `input.txt`). On first access (`ws-init:<year>:<day>:<language>`), `AocStore.ensureProjectForDay` migrates any custom legacy `aoc_project_files` or `aoc_days.sources` entries onto disk.
- **Submission Guardrails**: `computeSubmissionGuardrails` prevents redundant AoC submissions on solved parts, active rate-limit cooldowns, exact duplicate wrong guesses, and integers outside known `too-low`/`too-high` `BigInt` bounds—surfaced directly inside the `Submissions` bottom tab alongside the `Use last line` shortcut.
- **Promptbook Help UI**: `AocWorkbench` embeds `AocHelpChat` (`components/aoc-help.tsx`) in the right dock, backed by `/api/aoc/help`.
- **IDE Execution & Chrome Parity**: Both `AocWorkbench` and `SystemsCheckWorkbench` share persisted execution timeouts with a 1–300s `Custom` input (matching the `clampTimeout <= 300_000` / `maxDuration = 300` server limit in `lib/aoc-runner.ts` and `/api/{aoc,systemscheck}/run`), clean browser WASM `AbortController` stop handling, `input.txt` client-cache merging on day/mission transitions, `.pyi`/`.jsx`/`.tsx`/shebang file language detection (`editorLanguageForPath`), dynamic status metadata with resolved tab size and file language, and inline (`withinPortal={false}`) themed selects and run-config popovers.

The calendar and day routes check the browser bridge before loading any puzzle data. A signed-out bridge can read public calendars and puzzle descriptions. Personal input and submission require Advent of Code sign-in.

When filesystem projects are unavailable, each day opens one saved solution per language. The browser runs the solution, and autosave and session leave persist source in the practice database. Local installations can also use multi-file projects and native toolchains.
