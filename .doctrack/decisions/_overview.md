---
type: overview
summary: "Map of the 25 decision notes in decisions."
tags:
  - doctrack/type/overview
  - doctrack/status/active
  - doctrack/audience/human
generated: true
generated_hash: "sha256:d0f60f98cab5b65eb903fd21c8b3cc36d758e097e4e5d626a62d741a02825560"
---

# Decisions

> [!abstract] At a glance
> Map of the 25 decision notes in decisions.
> The [[_map.canvas|project map]] shows how the features connect.

| Decision | What was chosen | Status | Date |
| --- | --- | --- | --- |
| [Chose a Host-Managed Practice Profile Seam](./chose-host-managed-practice-profiles.md) | The host owns the list, the selection and the storage. | accepted | 2026-12-12 |
| [Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step](./chose-state-derived-extension-setup.md) | Three stages, derived from the two probes. | accepted | 2026-12-12 |
| [Chose a Host-Reported AI Allowance Meter](./chose-host-reported-ai-allowance-meter.md) | The host reports; the app displays. | accepted | 2026-12-11 |
| [Chose the Profile Menu for Settings, Docs and Account Entries](./chose-profile-menu-for-settings-docs-and-account.md) | The sidebar lists only practice destinations. | accepted | 2026-12-11 |
| [Chose Two Views for AI Settings and Inline Notices for Bridge States](./chose-two-view-ai-settings-and-inline-bridge-notices.md) | Settings › AI is two views. | accepted | 2026-12-11 |
| [Chose the App's Tokens and Two Views for the Public Docs Pages](./chose-app-tokens-and-two-views-for-docs-pages.md) | One set of tokens. | accepted | 2026-12-10 |
| [Chose the "c squared" Mark as a Placeholder Logo](./chose-c-squared-placeholder-logo.md) | The mark is "c squared": a lowercase c with a raised 2 (candidate H1a on the canvas). | superseded | 2026-12-10 |
| [Chose a Near-Neutral Ramp and a Single Accent](./chose-near-neutral-ramp-and-single-accent.md) | Polish, not redesign: keep the layout, the typefaces (DM Sans, Manrope) and the mint accent, and fix only what the audit found. | accepted | 2026-12-10 |
| [Chose Modular, Language-Agnostic IDE Platform Architecture with Progressive Install Model](./chose-modular-ide-platform-architecture.md) | Eight npm workspace packages with strict isolated folders and subpath exports (Option A). | accepted | 2026-12-09 |
| [Chose One Control per Action and Merged Row Cards](./chose-one-control-per-action-and-merged-row-cards.md) | Bring the new surfaces under the conventions by restructuring presentation only (no changes to lib/, API routes, route contracts or storage keys; every capability stays… | accepted | 2026-12-09 |
| [Chose Six-Language Browser WASM Runtimes and Licensing Compliance Architecture](./chose-six-language-browser-wasm-runtimes.md) | Six zero-companion browser runtimes + LSPs staged under public/runtimes/ (tools/prepare-app.mjs). | accepted | 2026-12-09 |
| [Version the Java browser bundle for local setup](./version-java-lsp-for-local-setup.md) | A fresh checkout previously compiled the Java language server with JDK 25, Gradle and TeaVM. | accepted | 2026-12-09 |
| [Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate](./chose-low-effort-model-shortlist-and-profiles.md) | Maintain one cross-provider Best Balance (Default) (hybrid-eval, placed first and marked recommended: true when >= 2 providers exist) plus four provider-specific profiles, exposed via availableTeamProfiles()… | accepted | 2026-12-08 |
| [Chose Condensed, Nested Layouts over Long Pages](./chose-condensed-nested-layouts-over-long-pages.md) | Bring every new surface under the shared conventions by restructuring presentation only (no changes to lib/, API routes, route contracts or state semantics; every capability… | accepted | 2026-12-07 |
| [Chose ACP and OpenAI-Compat Runtimes](./chose-acp-and-openai-compat-runtimes.md) | Keep AgentRuntime (lib/agent-runtime.ts) as a single HMR-safe facade that dispatches by model-ID prefix across three complementary runtimes, configurable per feature slot in AgentSettings (lib/agent-settings.ts, lib/agent-settings-store.ts). | accepted | 2026-12-05 |
| [Chose Browser Extension Bridge](./chose-browser-extension-bridge.md) | Implement a Manifest V3 Chrome extension (Cue2Code Local Bridge, v0.1.10, spikes/leetcode/extension/) communicating with the local web app (http://127.0.0.1:4318 / http://localhost:4318) via chrome.runtime.onMessageExternal (protocol: 1), paired… | accepted | 2026-12-05 |
| [Chose Global Report Inspector Over Inline Flags](./chose-global-report-inspector-over-inline-flags.md) | Replace scattered inline ReviewFlagButton controls with a two-part architecture. | accepted | 2026-12-05 |
| [Chose Local SQLite per Profile](./chose-local-sqlite-per-profile.md) | Use Node's built-in node:sqlite (DatabaseSync) with WAL mode (PRAGMA journal_mode=WAL) and foreign keys (PRAGMA foreign_keys=ON), partitioned into independent SQLite files per profile and domain inside… | accepted | 2026-12-05 |
| [Chose Modular Dockable Workbench](./chose-modular-dockable-workbench.md) | Build a unified, preset-driven modular workbench (components/workbench/, lib/workbench-layout.ts) shared across LeetCode and Advent of Code, paired with IntelliJ-style Monaco gutter runnable icons (lib/runnable-lines.ts). | accepted | 2026-12-05 |
| [Chose Persistent Workspace Path Routing](./chose-persistent-workspace-path-routing.md) | Route all pages through Next.js App Router (app/page.tsx + catch-all app/[...slug]/page.tsx) backed by a canonical AppRoute contract (lib/routes.ts), while driving in-app navigation via the browser… | accepted | 2026-12-05 |
| [Chose Unified Harness Over SDK Rollout](./chose-unified-harness-over-sdk-rollout.md) | Reject global Python SDK rollout (NO-GO globally; retain --harness=sdk only as an explicit eval/opt-in path in lib/harnesses/reflection-turn/orchestrator.ts) and adopt a modular TypeScript Unified Agent Harness… | accepted | 2026-12-05 |
| [Chose Async SqlDatabase Adapter over DocumentDB and ORMs](./chose-async-sql-database-adapter.md) | Introduce a thin, asynchronous SqlDatabase / SqlExecutor interface (lib/db/types.ts) with a local NodeSqliteAdapter (lib/db/node-sqlite.ts), an AsyncLocalStorage-backed StorageProvider injection seam (lib/db/context.ts), and a shared conformance suite… | accepted |  |
| [Chose Pluggable Runtime Seams and Client Problem Cache Over Monolithic Local Bindings](./chose-pluggable-runtime-seams-and-client-problem-cache.md) | Vendor-Neutral PlatformContext (lib/platform/): Introduce an AsyncLocalStorage-backed PlatformContext covering RuntimeCapabilities, requestAuthorized, scoped settings/provider stores, JobDispatcher, RunCoordinator, LlmGatewayHooks, TracePreprocessor, and withLlmPriority. | accepted |  |
| [Mirror Diagnostic Artifacts Before Inline Cleanup](./mirror-diagnostic-artifacts-before-inline-cleanup.md) | The first artifact migration copies verified, policy-compliant diagnostic bodies into content-addressed JSON objects scoped by diagnostics database. | accepted |  |
| [Project Storage Reads Before Archiving](./project-storage-reads-before-archiving.md) | SQL projects practice summaries directly from their authoritative rows. | accepted |  |

<!-- Generated by `doctrack obsidian`. Edits here are overwritten: change the notes it lists, then run `doctrack obsidian`. -->
