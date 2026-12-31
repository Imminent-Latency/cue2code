---
project: cue2code
type: index
doctrack_version: "4.1.0"
monorepo: false
initialized: 2026-12-05
last_updated: 2026-12-31
tags:
  - doctrack/type/index
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Cue2Code"
---

# Cue2Code

A local-first Next.js 16 + SQLite coding practice, coaching, Advent of Code workbench, and agent evaluation platform ("Cue2Code · A little better, every session").

## System Architecture

```mermaid
flowchart TD
    WS[workspace-shell-and-routing] --> ST[storage-and-profiles]
    WS --> ED[editor-and-languages]
    WS --> LC[leetcode-bridge-and-catalog]
    WS --> AS[assessment-and-recording]
    WS --> AOC[advent-of-code-workbench]
    WS --> EVAL[agent-eval-suite]
    WS --> DIAG[diagnostics-feedback-and-reports]
    AS --> COACH[coaching-and-reflection]
    ED --> PB[promptbook-reference-help]
    COACH --> AR[agent-runtime-and-harness]
    PB --> AR
    COACH --> RAT[ratings-memory-and-prescription]
    EVAL --> AR
    AR --> ST
    DIAG --> ST
    class WS,ST,ED,LC,AS,AOC,EVAL,DIAG,COACH,PB,AR,RAT internal-link;
```

## Features

| Feature | Note | Description | Status |
|---------|------|-------------|--------|
| storage-and-profiles | [[features/storage-and-profiles\|Storage and Profiles]] | Local-first SQLite persistence, multi-profile/sandbox isolation, verified snapshots, crash recovery, and local-only HTTP boundaries | active |
| workspace-shell-and-routing | [[features/workspace-shell-and-routing\|Workspace Shell and Routing]] | Persistent Next.js App Router shell, canonical path routing without unmount, forced-dark Mantine theme, modular dockable IDE workbench, file explorer, overlay toast deck, and onboarding/settings hub | active |
| editor-and-languages | [[features/editor-and-languages\|Editor and Languages]] | Multi-language Monaco IDE across 7 languages (Java 25, C++23, Python 3.14, JS ES2024, TS 7, Rust, C# 14), browser WASM LSPs & runners, runnable detection, comment spellchecker, Promptbook context, and research harnesses | active |
| leetcode-bridge-and-catalog | [[features/leetcode-bridge-and-catalog\|LeetCode Bridge and Catalog]] | MV3 Chromium and Firefox extension bridge for LeetCode/AoC sessions, problem catalog, catalog sync, 7-language starter & helper support extraction, and practice library/history | active |
| assessment-and-recording | [[features/assessment-and-recording\|Assessment and Recording]] | Timed assessment lifecycle, UTF-16 event recording & checkpointed replay, active solving-time/pause accounting, test-case & judge workbench, DAW timeline projection, and background solving-chunk segmentation | active |
| agent-runtime-and-harness | [[features/agent-runtime-and-harness\|Agent Runtime and Harness]] | Multi-provider agent execution (Codex app-server, ACP, OpenAI-compat HTTP), Low/Custom routing, unified tool batch dispatching, two-stage Evidence Auditor repair loop, cooperative abort, and Java/C++ LSP symbol resolution | active |
| coaching-and-reflection | [[features/coaching-and-reflection\|Coaching and Reflection]] | Pre-reflection intake, 3-stage forensic Question Review, 4-rung Socratic reflection turns (classic & Monty Python SDK), background debrief synthesis, focused conceptual coaching, and replay-synchronized UI | active |
| promptbook-reference-help | [[features/promptbook-reference-help\|Promptbook Reference Help]] | Spoiler-guarded 7-language API & syntax reference harness, official doc prefetch & receipt verification, multi-thread recording-anchored persistence, Promptbook UI panels, and Monaco cursor/selection binding | active |
| ratings-memory-and-prescription | [[features/ratings-memory-and-prescription\|Ratings, Memory, and Prescription]] | Persistent FTS5 learner memory & preferences, 13-domain hierarchical Glicko/Bradley-Terry skill ratings & FSRS concept retention ledger, background rating attribution worker, anti-spoiler problem prescription & steering, and Progress visualizations (tridecagon radar, trajectory, heatmap, session insights) | active |
| advent-of-code-workbench | [[features/advent-of-code-workbench\|Advent of Code Workbench]] | Untimed local-first Advent of Code 2026 workbench with per-day 7-language disk workspaces, browser WASM & NDJSON streaming runners, browser extension bridge, submission guardrails, and telemetry snapshots | active |
| diagnostics-feedback-and-reports | [[features/diagnostics-feedback-and-reports\|Diagnostics, Feedback, and Reports]] | Profile-isolated SQLite agent trace & usage ledger, workflow DAG/waterfall visuals, live activity polling, 4-point human AI feedback with JSONL export, global DOM/screenshot problem reporting, and `/agents/...` observability hub | active |
| agent-eval-suite | [[features/agent-eval-suite\|Agent Eval Suite]] | Optional local 8-mode CLI benchmarking, `/evals` dashboard (`C2C_ENABLE_EVAL_SUITE=1`), published `data/eval-benchmarks.json` snapshot, public `/docs` & model leaderboards, and model-picker hints | active |
| platform-runtime-and-blob-seams | [[features/platform-runtime-and-blob-seams\|Platform Runtime and Blob Seams]] | Vendor-neutral `PlatformContext` hooks, capability gates, `BlobStore` screenshot abstraction, zero-verbatim problem storage + IndexedDB cache, and external WASM asset URL resolution | active |

## Knowledge Graph Entry Points

### Concepts
- [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]
- [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]
- [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]
- [[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]]
- [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
- [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]
- [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]
- [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]

### Decisions

| Decision |
| --- |
| [[decisions/version-java-lsp-for-local-setup\|Version the Java browser bundle for local setup]] |
| [[decisions/chose-local-sqlite-per-profile\|Chose Local SQLite per Profile]] |
| [[decisions/chose-async-sql-database-adapter\|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]] |
| [[decisions/chose-background-owned-extension-state\|Chose Background-Owned Extension State]] |
| [[decisions/chose-git-worktrees-for-agent-versions\|Chose Git Worktrees for Agent Versions]] |
| [[decisions/chose-declarative-page-drafts\|Chose Declarative Page Drafts]] |
| [[decisions/chose-browser-extension-bridge\|Chose Browser Extension Bridge]] |
| [[decisions/chose-unified-harness-over-sdk-rollout\|Chose Unified Harness over SDK Rollout]] |
| [[decisions/chose-acp-and-openai-compat-runtimes\|Chose ACP and OpenAI-Compat Runtimes]] |
| [[decisions/chose-low-effort-model-shortlist-and-profiles\|Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate]] |
| [[decisions/chose-persistent-workspace-path-routing\|Chose Persistent Workspace Path Routing]] |
| [[decisions/chose-modular-dockable-workbench\|Chose Modular Dockable Workbench]] |
| [[decisions/chose-global-report-inspector-over-inline-flags\|Chose Global Report Inspector over Inline Flags]] |
| [[decisions/chose-condensed-nested-layouts-over-long-pages\|Chose Condensed, Nested Layouts over Long Pages]] |
| [[decisions/chose-calibration-overtime-with-a-hidden-clock\|Chose Calibration Overtime with a Hidden Clock]] |
| [[decisions/chose-one-control-per-action-and-merged-row-cards\|Chose One Control per Action and Merged Row Cards]] |
| [[decisions/chose-near-neutral-ramp-and-single-accent\|Chose a Near-Neutral Ramp and a Single Accent]] |
| [[decisions/chose-c-squared-placeholder-logo\|Chose the "c squared" Mark as a Placeholder Logo]] |
| [[decisions/chose-app-tokens-and-two-views-for-docs-pages\|Chose the App's Tokens and Two Views for the Public Docs Pages]] |
| [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices\|Chose Two Views for AI Settings and Inline Notices for Bridge States]] |
| [[decisions/chose-profile-menu-for-settings-docs-and-account\|Chose the Profile Menu for Settings, Docs and Account Entries]] |
| [[decisions/chose-host-reported-ai-allowance-meter\|Chose a Host-Reported AI Allowance Meter]] |
| [[decisions/chose-state-derived-extension-setup\|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]] |
| [[decisions/chose-host-managed-practice-profiles\|Chose a Host-Managed Practice Profile Seam]] |
| [[decisions/chose-six-language-browser-wasm-runtimes\|Chose Six-Language Browser WASM Runtimes]] |
| [[decisions/chose-dotnet-10-roslyn-browser-wasm\|Chose .NET 10 Roslyn Browser WASM]] |
| [[decisions/chose-modular-ide-platform-architecture\|Chose Modular IDE Platform Architecture]] |
| [[decisions/chose-pluggable-runtime-seams-and-client-problem-cache\|Chose Pluggable Runtime Seams and Client Problem Cache Over Monolithic Local Bindings]] |

### Interfaces
- [[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]]
- [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
- [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]
- [[interfaces/workspace-route-contract|Workspace Route Contract]]
- [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]
- [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]

### Guides & Specs
- [[guides/storage-archive-trials|Archive Layout Trials]]
- [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]]
- [[guides/storage-baseline|Storage Inventory and Baseline]]
- [[guides/setup|Setup Guide]] · [[guides/development|Development Guide]] · [[guides/testing|Testing Guide]] · [[guides/hosted-practice-test-plan|Hosted Fresh-Profile Practice Test Plan]]
- [[specs/api-routes|HTTP API Routes Specification]]

### Imported References (18)
- [[references/imported/README|README]] · [[references/imported/AGENTS|AGENTS]]
- [[references/imported/spikes-leetcode-README|LeetCode Extension Spike README]] · [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]
- [[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]] · [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]] · [[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results]] · [[references/imported/PYTHON_COACH_SDK_DESIGN|Python Coach SDK Design]]
- [[references/imported/IMPLEMENTATION|Implementation Notes]] · [[references/imported/VALIDATION|Validation Notes]] · [[references/imported/SKILL_RATINGS_DESIGN|Skill Ratings Design]] · [[references/imported/PRESCRIPTION_AND_ONBOARDING_DESIGN|Prescription and Onboarding Design]]
- [[references/imported/PEDAGOGY_LITERATURE_LIBRARY|Pedagogy Literature Library]] · [[references/imported/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL|Pedagogy Research and Design Proposal]] · [[references/imported/COACHING_UX_AND_FLOW_NOTES|Coaching UX and Flow Notes]] · [[references/imported/COACHING_FAILURE_DIAGNOSIS_2026-11-27|Coaching Failure Diagnosis 2026-11-27]] · [[references/imported/COACHING_SESSION_FINDINGS_2026-11-29|Coaching Session Findings 2026-11-29]] · [[references/imported/COACHING_SESSION_FINDINGS_2026-11-30|Coaching Session Findings 2026-11-30]]

## File Registry

| Source File                                                | Feature                          | Component                         |
| ---------------------------------------------------------- | -------------------------------- | --------------------------------- |
| lib/db/types.ts                                            | storage-and-profiles             | sql-database-adapter              |
| lib/db/node-sqlite.ts                                      | storage-and-profiles             | sql-database-adapter              |
| lib/db/context.ts                                          | storage-and-profiles             | sql-database-adapter              |
| lib/db/conformance.ts                                      | storage-and-profiles             | sql-database-adapter              |
| lib/db/index.ts                                            | storage-and-profiles             | sql-database-adapter              |
| tools/storage-archive-trials.ts                            | storage-and-profiles             | storage-archive-trials           |
| tools/storage-baseline.ts                                  | storage-and-profiles             | sqlite-attempt-store             |
| lib/store.ts                                               | storage-and-profiles             | sqlite-attempt-store              |
| lib/types.ts                                               | storage-and-profiles             | sqlite-attempt-store              |
| lib/demo.ts                                                | storage-and-profiles             | sqlite-attempt-store              |
| lib/env.mjs                                                | storage-and-profiles             | profile-registry                  |
| lib/env.d.ts                                               | storage-and-profiles             | profile-registry                  |
| lib/profiles.ts                                            | storage-and-profiles             | profile-registry                  |
| lib/practice-storage.mjs                                   | storage-and-profiles             | profile-registry                  |
| lib/data-environment.ts                                    | storage-and-profiles             | profile-registry                  |
| lib/browser-data.ts                                        | storage-and-profiles             | profile-registry                  |
| app/api/profiles/route.ts                                  | storage-and-profiles             | profile-registry                  |
| components/profile-switcher.tsx                            | storage-and-profiles             | profile-registry                  |
| lib/snapshots.ts                                           | storage-and-profiles             | snapshot-export-import            |
| lib/snapshot-schema.ts                                     | storage-and-profiles             | snapshot-export-import            |
| lib/snapshot-types.ts                                      | storage-and-profiles             | snapshot-export-import            |
| app/api/data/route.ts                                      | storage-and-profiles             | snapshot-export-import            |
| tools/practice-server.mjs                                  | storage-and-profiles             | practice-server-lifecycle         |
| tools/recover-data.ts                                      | storage-and-profiles             | practice-server-lifecycle         |
| tools/prepare-app.mjs                                      | storage-and-profiles             | practice-server-lifecycle         |
| tools/run-tests.mjs                                        | storage-and-profiles             | practice-server-lifecycle         |
| app/api/state/route.ts                                     | storage-and-profiles             | practice-server-lifecycle         |
| lib/http.ts                                                | storage-and-profiles             | http-and-validation               |
| lib/validation.ts                                          | storage-and-profiles             | http-and-validation               |
| components/diagnostic-archives.tsx                         | storage-and-profiles             | data-management-ui               |
| app/api/data/diagnostics/route.ts                          | storage-and-profiles             | snapshot-export-import           |
| components/data-management.tsx                             | storage-and-profiles             | data-management-ui                |
| components/brand-icon.tsx                                  | workspace-shell-and-routing      | app-router-and-paths              |
| app/layout.tsx                                             | workspace-shell-and-routing      | app-router-and-paths              |
| app/page.tsx                                               | workspace-shell-and-routing      | app-router-and-paths              |
| app/[...slug]/page.tsx                                     | workspace-shell-and-routing      | app-router-and-paths              |
| app/not-found.tsx                                          | workspace-shell-and-routing      | app-router-and-paths              |
| app/error.tsx                                              | workspace-shell-and-routing      | app-router-and-paths              |
| app/global-error.tsx                                       | workspace-shell-and-routing      | app-router-and-paths              |
| app/page-load-error.tsx                                    | workspace-shell-and-routing      | app-router-and-paths              |
| app/page-load-error.module.css                             | workspace-shell-and-routing      | app-router-and-paths              |
| lib/routes.ts                                              | workspace-shell-and-routing      | app-router-and-paths              |
| components/puzzles-view.tsx                                | workspace-shell-and-routing      | collected-puzzles-hub             |
| lib/timecode.ts                                            | workspace-shell-and-routing      | app-router-and-paths              |
| components/app-provider.tsx                                | workspace-shell-and-routing      | app-router-and-paths              |
| lib/site-theme.ts                                          | workspace-shell-and-routing      | app-router-and-paths              |
| app/mantine.css                                            | workspace-shell-and-routing      | app-router-and-paths              |
| app/globals.css                                            | workspace-shell-and-routing      | app-router-and-paths              |
| components/workspace.tsx                                   | workspace-shell-and-routing      | workspace-controller              |
| components/today-view.tsx                                  | workspace-shell-and-routing      | workspace-controller              |
| lib/sidebar-session.ts                                     | workspace-shell-and-routing      | workspace-controller              |
| lib/workbench-layout.ts                                    | workspace-shell-and-routing      | modular-workbench-shell           |
| components/workbench/index.ts                              | workspace-shell-and-routing      | modular-workbench-shell           |
| components/workbench/workbench-shell.tsx                   | workspace-shell-and-routing      | modular-workbench-shell           |
| components/workbench/workbench-toolbar.tsx                 | workspace-shell-and-routing      | modular-workbench-shell           |
| components/workbench/use-workbench-layout.ts               | workspace-shell-and-routing      | modular-workbench-shell           |
| components/split-pane.tsx                                  | workspace-shell-and-routing      | modular-workbench-shell           |
| lib/file-tree.ts                                           | workspace-shell-and-routing      | file-explorer-and-tree            |
| components/workbench/file-explorer.tsx                     | workspace-shell-and-routing      | file-explorer-and-tree            |
| components/workbench/editor-surface.tsx                    | workspace-shell-and-routing      | editor-surface-and-terminal       |
| components/workbench/terminal-pane.tsx                     | workspace-shell-and-routing      | editor-surface-and-terminal       |
| packages/workbench/src/components/workbench-shell.tsx      | workspace-shell-and-routing      | modular-workbench-shell           |
| packages/workbench/src/components/workbench-toolbar.tsx    | workspace-shell-and-routing      | modular-workbench-shell           |
| packages/workbench/src/components/split-pane.tsx           | workspace-shell-and-routing      | modular-workbench-shell           |
| packages/workbench/src/workbench.css                       | workspace-shell-and-routing      | modular-workbench-shell           |
| packages/workbench/src/components/editor-surface.tsx       | workspace-shell-and-routing      | editor-surface-and-terminal       |
| packages/workbench/src/components/terminal-pane.tsx        | workspace-shell-and-routing      | editor-surface-and-terminal       |
| packages/workbench/src/components/file-explorer.tsx        | workspace-shell-and-routing      | file-explorer-and-tree            |
| components/ui.tsx                                          | workspace-shell-and-routing      | editor-surface-and-terminal       |
| lib/toast-queue.ts                                         | workspace-shell-and-routing      | overlay-toast-system              |
| components/overlay-toast.tsx                               | workspace-shell-and-routing      | overlay-toast-system              |
| components/welcome-onboarding.tsx                          | workspace-shell-and-routing      | onboarding-and-settings           |
| components/onboarding-ide-step.tsx                         | workspace-shell-and-routing      | onboarding-and-settings           |
| components/onboarding-ide-workbench.tsx                    | workspace-shell-and-routing      | onboarding-and-settings           |
| components/editor-preferences-controls.tsx                 | workspace-shell-and-routing      | onboarding-and-settings           |
| components/platform-walkthrough.tsx                        | workspace-shell-and-routing      | onboarding-and-settings           |
| lib/onboarding-ide.ts                                      | workspace-shell-and-routing      | onboarding-and-settings           |
| lib/platform-walkthrough.ts                                | workspace-shell-and-routing      | onboarding-and-settings           |
| components/settings-view.tsx                               | workspace-shell-and-routing      | onboarding-and-settings           |
| components/ai-connections.tsx | workspace-shell-and-routing | onboarding-and-settings |
| components/ide-settings.tsx | workspace-shell-and-routing | onboarding-and-settings |
| components/profile-settings.tsx | workspace-shell-and-routing | onboarding-and-settings |
| components/connections-view.tsx                            | workspace-shell-and-routing      | onboarding-and-settings           |
| components/extension-setup.tsx                             | workspace-shell-and-routing      | onboarding-and-settings           |
| components/extension-update.tsx                            | workspace-shell-and-routing      | onboarding-and-settings          |
| lib/extension-updates.ts                                   | workspace-shell-and-routing      | onboarding-and-settings          |
| lib/extension-setup.ts                                     | workspace-shell-and-routing      | onboarding-and-settings           |
| components/code-editor.tsx                                 | editor-and-languages             | monaco-code-editor                |
| lib/editor-context.ts                                      | editor-and-languages             | monaco-code-editor                |
| lib/runnable-lines.ts                                      | editor-and-languages             | monaco-code-editor                |
| lib/java.ts                                                | editor-and-languages             | java-browser-lsp                  |
| lib/java-lsp.ts                                            | editor-and-languages             | java-browser-lsp                  |
| app/api/java/lsp/route.ts                                  | editor-and-languages             | java-browser-lsp                  |
| lib/browser-runtimes/workers/java-lsp-worker.ts            | editor-and-languages             | java-browser-lsp                  |
| toolchains/java-lsp-wasm/src/index.ts                      | editor-and-languages             | java-browser-lsp                  |
| toolchains/java-lsp-wasm/scripts/stage-artifacts.mjs       | editor-and-languages             | java-browser-lsp                  |
| lib/java-completions.ts                                    | editor-and-languages             | java-browser-lsp                  |
| lib/java-imports.ts                                        | editor-and-languages             | java-browser-lsp                  |
| lib/engine-lifecycle.ts                                    | editor-and-languages             | java-browser-lsp                  |
| spikes/java-browser/tools/prepare.mjs                      | editor-and-languages             | java-browser-lsp                  |
| spikes/java-browser/public/worker.js                       | editor-and-languages             | java-browser-lsp                  |
| spikes/java-browser/public/lsp-client.js                   | editor-and-languages             | java-browser-lsp                  |
| lib/cpp.ts                                                 | editor-and-languages             | cpp-clangd-lsp                    |
| lib/cpp-lsp.ts                                             | editor-and-languages             | cpp-clangd-lsp                    |
| app/api/cpp/lsp/route.ts                                   | editor-and-languages             | cpp-clangd-lsp                    |
| lib/languages.ts                                           | editor-and-languages             | language-registry-and-runnables   |
| lib/language-snippets.ts                                   | editor-and-languages             | language-registry-and-runnables   |
| lib/java-snippets.ts                                       | editor-and-languages             | language-registry-and-runnables   |
| lib/cpp-snippets.ts                                        | editor-and-languages             | language-registry-and-runnables   |
| lib/browser-lsp/index.ts                                   | editor-and-languages             | browser-lsp-engines               |
| lib/browser-lsp/types.ts                                   | editor-and-languages             | browser-lsp-engines               |
| lib/browser-lsp/worker-rpc.ts                              | editor-and-languages             | browser-lsp-engines               |
| lib/browser-lsp/python-engine.ts                           | editor-and-languages             | browser-lsp-engines               |
| lib/browser-lsp/jsts-engine.ts                             | editor-and-languages             | browser-lsp-engines               |
| lib/browser-lsp/rust-engine.ts                             | editor-and-languages             | browser-lsp-engines               |
| lib/browser-runtimes/asset-cache.ts                        | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/runner.ts                             | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/python-lsp-worker.ts          | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/python-exec-worker.ts         | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/js-exec-worker.ts             | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/ts-check-worker.ts            | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/cpp-exec-worker.ts            | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/java-exec-worker.ts           | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/rust-lsp-worker.ts            | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/rust-exec-worker.ts           | editor-and-languages             | browser-wasm-runners              |
| tools/generate-third-party-notices.mjs                     | storage-and-profiles             | practice-server-lifecycle         |
| tools/verify-six-languages-e2e.mjs                         | agent-eval-suite                 | cli-eval-runners                  |
| components/editor-spelling.ts                              | editor-and-languages             | comment-spellchecker              |
| lib/spelling.ts                                            | editor-and-languages             | comment-spellchecker              |
| lib/spelling-client.ts                                     | editor-and-languages             | comment-spellchecker              |
| lib/spelling-worker.ts                                     | editor-and-languages             | comment-spellchecker              |
| lib/java-reference.ts                                      | editor-and-languages             | language-reference-research       |
| lib/java-research.ts                                       | editor-and-languages             | language-reference-research       |
| lib/cpp-reference.ts                                       | editor-and-languages             | language-reference-research       |
| lib/cpp-research.ts                                        | editor-and-languages             | language-reference-research       |
| spikes/leetcode/client.mjs                                 | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/aoc-client.mjs                             | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/systemscheck-client.mjs                    | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/manifest.json                    | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/permission-scopes.mjs          | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/setup.css                     | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/setup.html                     | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/setup.mjs                      | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/chromium-background.mjs          | leetcode-bridge-and-catalog      | chrome-extension-bridge          |
| spikes/leetcode/extension/firefox-background.html          | leetcode-bridge-and-catalog      | chrome-extension-bridge          |
| spikes/leetcode/extension/firefox-content.js               | leetcode-bridge-and-catalog      | chrome-extension-bridge          |
| spikes/leetcode/extension/background.mjs                   | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/bridge.mjs                       | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/browser-session.mjs              | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/client.mjs                       | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/aoc-client.mjs                   | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/systemscheck-client.mjs          | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/judge-headers.mjs                | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/origins.mjs                      | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/extension/acp-relay.mjs                    | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/tools/prepare-extension.mjs                | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/tools/generate-icons.mjs                   | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| spikes/leetcode/tools/package-extension.mjs                | leetcode-bridge-and-catalog      | chrome-extension-bridge           |
| lib/leetcode-bridge.ts                                     | leetcode-bridge-and-catalog      | bridge-client-and-alerts          |
| lib/connection-alerts.ts                                   | leetcode-bridge-and-catalog      | bridge-client-and-alerts          |
| tests/extension-updates.test.ts                            | leetcode-bridge-and-catalog      | bridge-client-and-alerts         |
| lib/browser.ts                                             | leetcode-bridge-and-catalog      | bridge-client-and-alerts          |
| lib/extension-acp-client.ts                                | agent-runtime-and-harness        | acp-provider-pool                 |
| lib/leetcode-support.ts                                    | leetcode-bridge-and-catalog      | catalog-sync-and-support          |
| lib/catalog-sync.ts                                        | leetcode-bridge-and-catalog      | catalog-sync-and-support          |
| lib/history-seed.ts                                        | leetcode-bridge-and-catalog      | catalog-sync-and-support          |
| app/api/catalog-sync/route.ts                              | leetcode-bridge-and-catalog      | catalog-sync-and-support          |
| app/api/library/route.ts                                   | leetcode-bridge-and-catalog      | catalog-sync-and-support          |
| components/problem-catalog.tsx                             | leetcode-bridge-and-catalog      | problem-catalog-ui                |
| components/problem-description.tsx                         | leetcode-bridge-and-catalog      | problem-catalog-ui                |
| components/practice-library.tsx                            | leetcode-bridge-and-catalog      | practice-library-and-history      |
| lib/recording.ts                                           | assessment-and-recording         | event-recorder-and-clock          |
| lib/assessment-time.ts                                     | assessment-and-recording         | event-recorder-and-clock          |
| lib/attempt-phases.ts                                      | assessment-and-recording         | event-recorder-and-clock          |
| components/attempt-time-breakdown.tsx                      | coaching-and-reflection          | reflection-and-coaching-ui        |
| lib/revisit-clock.ts                                       | assessment-and-recording         | attempt-api-and-lifecycle         |
| app/api/attempts/[id]/route.ts                             | assessment-and-recording         | attempt-api-and-lifecycle         |
| components/assessment-menu.tsx                             | assessment-and-recording         | attempt-api-and-lifecycle         |
| lib/test-cases.ts                                          | assessment-and-recording         | test-cases-and-judge-workbench    |
| components/test-workbench.tsx                              | assessment-and-recording         | test-cases-and-judge-workbench    |
| lib/timeline-markers.ts                                    | assessment-and-recording         | timeline-markers-and-replay       |
| components/timeline-markers.tsx                            | assessment-and-recording         | timeline-markers-and-replay       |
| lib/solving-chunks.ts                                      | assessment-and-recording         | solving-chunks-segmentation       |
| lib/harnesses/solving-chunks/index.ts                      | assessment-and-recording         | solving-chunks-segmentation       |
| lib/harnesses/solving-chunks/runner.ts                     | assessment-and-recording         | solving-chunks-segmentation       |
| lib/work-segments.ts                                       | assessment-and-recording         | work-segments-and-completion      |
| lib/assessment-completion.ts                               | assessment-and-recording         | work-segments-and-completion      |
| lib/implementation-evidence.ts                             | assessment-and-recording         | work-segments-and-completion      |
| lib/agent-runtime.ts                                       | agent-runtime-and-harness        | agent-runtime-core                |
| lib/agents.ts                                              | agent-runtime-and-harness        | agent-runtime-core                |
| lib/agent-formatting.ts                                    | agent-runtime-and-harness        | agent-runtime-core                |
| lib/agent-evidence.ts                                      | agent-runtime-and-harness        | agent-runtime-core                |
| lib/research-types.ts                                      | agent-runtime-and-harness        | agent-runtime-core                |
| components/research-sources.tsx                            | agent-runtime-and-harness        | agent-runtime-core                |
| lib/acp-runtime.ts                                         | agent-runtime-and-harness        | acp-provider-pool                 |
| tools/acp-mcp-bridge.mjs                                   | agent-runtime-and-harness        | acp-provider-pool                 |
| tools/acp-companion-framing.mjs                            | agent-runtime-and-harness        | acp-provider-pool                 |
| tools/cue2code-acp-host.mjs                                | agent-runtime-and-harness        | acp-provider-pool                 |
| tools/setup-acp-companion.mjs                              | agent-runtime-and-harness        | acp-provider-pool                 |
| lib/openai-compat-runtime.ts                               | agent-runtime-and-harness        | openai-compat-runtime             |
| lib/openai-compat-store.ts                                 | agent-runtime-and-harness        | openai-compat-runtime             |
| lib/local-llm-bridge.ts                                    | agent-runtime-and-harness        | local-llm-bridge-relay            |
| lib/local-ollama-bridge.ts                                 | agent-runtime-and-harness        | local-llm-bridge-relay            |
| app/api/agent/local-llm/route.ts                           | agent-runtime-and-harness        | local-llm-bridge-relay            |
| components/use-local-llm-bridge.ts                         | agent-runtime-and-harness        | local-llm-bridge-relay            |
| app/api/agent/providers/route.ts                           | agent-runtime-and-harness        | openai-compat-runtime             |
| components/openai-providers-card.tsx                       | agent-runtime-and-harness        | openai-compat-runtime             |
| lib/agent-settings.ts                                      | agent-runtime-and-harness        | agent-settings-and-routing        |
| lib/agent-settings-store.ts                                | agent-runtime-and-harness        | agent-settings-and-routing        |
| app/api/agent/settings/route.ts                            | agent-runtime-and-harness        | agent-settings-and-routing        |
| components/agent-settings.tsx                              | agent-runtime-and-harness        | agent-settings-and-routing        |
| lib/harness/dispatcher.ts                                  | agent-runtime-and-harness        | unified-harness-dispatcher        |
| lib/harness/receipts.ts                                    | agent-runtime-and-harness        | unified-harness-dispatcher        |
| lib/harness/round-guard.ts                                 | agent-runtime-and-harness        | unified-harness-dispatcher        |
| lib/harness/types.ts                                       | agent-runtime-and-harness        | unified-harness-dispatcher        |
| lib/harnesses/evidence-auditor/auditor.ts                  | agent-runtime-and-harness        | evidence-auditor-harness          |
| lib/harnesses/evidence-auditor/hydrator.ts                 | agent-runtime-and-harness        | evidence-auditor-harness          |
| lib/harnesses/evidence-auditor/index.ts                    | agent-runtime-and-harness        | evidence-auditor-harness          |
| lib/harnesses/evidence-auditor/repair-loop.ts              | agent-runtime-and-harness        | evidence-auditor-harness          |
| lib/harnesses/evidence-auditor/tools.ts                    | agent-runtime-and-harness        | evidence-auditor-harness          |
| lib/harnesses/evidence-auditor/types.ts                    | agent-runtime-and-harness        | evidence-auditor-harness          |
| lib/agent-abort.ts                                         | agent-runtime-and-harness        | agent-symbols-and-abort           |
| lib/agent-retry.ts                                         | agent-runtime-and-harness        | agent-symbols-and-abort           |
| lib/agent-symbols.ts                                       | agent-runtime-and-harness        | agent-symbols-and-abort           |
| app/api/agent/symbols/route.ts                             | agent-runtime-and-harness        | agent-symbols-and-abort           |
| components/use-agent-symbols.ts                            | agent-runtime-and-harness        | agent-symbols-and-abort           |
| lib/reflection.ts                                          | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/reflection-service.ts                                  | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/reflection-policy.ts                                   | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/reflection-coach-sdk.ts                                | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/harnesses/reflection-turn/index.ts                     | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/harnesses/reflection-turn/orchestrator.ts              | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/harnesses/reflection-turn/policy.ts                    | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/harnesses/reflection-turn/runner.ts                    | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/harnesses/reflection-turn/schema.ts                    | coaching-and-reflection          | reflection-turn-orchestrator      |
| app/api/agent/route.ts                                     | coaching-and-reflection          | reflection-turn-orchestrator      |
| lib/question-review.ts                                     | coaching-and-reflection          | question-review-pipeline          |
| lib/question-review-policy.ts                              | coaching-and-reflection          | question-review-pipeline          |
| lib/question-review-runner.ts                              | coaching-and-reflection          | question-review-pipeline          |
| lib/harnesses/question-review/index.ts                     | coaching-and-reflection          | question-review-pipeline          |
| lib/harnesses/question-review/receipt-validator.ts         | coaching-and-reflection          | question-review-pipeline          |
| lib/harnesses/question-review/recording-indexer.ts         | coaching-and-reflection          | question-review-pipeline          |
| lib/harnesses/question-review/runtime-runner.ts            | coaching-and-reflection          | question-review-pipeline          |
| lib/harnesses/question-review/tools.ts                     | coaching-and-reflection          | question-review-pipeline          |
| lib/harnesses/debrief-synthesizer/index.ts                 | coaching-and-reflection          | debrief-synthesizer               |
| lib/harnesses/debrief-synthesizer/policy.ts                | coaching-and-reflection          | debrief-synthesizer               |
| lib/harnesses/debrief-synthesizer/runner.ts                | coaching-and-reflection          | debrief-synthesizer               |
| lib/harnesses/debrief-synthesizer/schema.ts                | coaching-and-reflection          | debrief-synthesizer               |
| lib/harnesses/debrief-synthesizer/types.ts                 | coaching-and-reflection          | debrief-synthesizer               |
| lib/harnesses/debrief-synthesizer/validator.ts             | coaching-and-reflection          | debrief-synthesizer               |
| lib/coaching.ts                                            | coaching-and-reflection          | focused-coaching-loop             |
| lib/coaching-service.ts                                    | coaching-and-reflection          | focused-coaching-loop             |
| lib/harnesses/focused-coach/index.ts                       | coaching-and-reflection          | focused-coaching-loop             |
| lib/harnesses/focused-coach/policy.ts                      | coaching-and-reflection          | focused-coaching-loop             |
| lib/harnesses/focused-coach/runner.ts                      | coaching-and-reflection          | focused-coaching-loop             |
| lib/reflection-intake.ts                                   | coaching-and-reflection          | reflection-intake-and-development |
| lib/reflection-development.ts                              | coaching-and-reflection          | reflection-intake-and-development |
| lib/reflection-notebook.ts                                 | coaching-and-reflection          | reflection-notebook-sandbox       |
| components/reflection-workspace.tsx                        | coaching-and-reflection          | reflection-and-coaching-ui        |
| components/reflection-intake.tsx                           | coaching-and-reflection          | reflection-and-coaching-ui        |
| components/reflection-development.tsx                      | coaching-and-reflection          | reflection-and-coaching-ui        |
| components/focused-learning.tsx                            | coaching-and-reflection          | reflection-and-coaching-ui        |
| components/question-review-details.tsx                     | coaching-and-reflection          | reflection-and-coaching-ui        |
| components/coach-text.tsx                                  | coaching-and-reflection          | reflection-and-coaching-ui        |
| lib/harnesses/reference-help/index.ts                      | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/runner.ts                     | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/policy.ts                     | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/registry.ts                   | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/doc-index.ts                  | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/spoiler-guard.ts              | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/types.ts                      | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/providers/java.ts             | promptbook-reference-help        | java-and-cpp-doc-providers        |
| lib/harnesses/reference-help/providers/cpp.ts              | promptbook-reference-help        | java-and-cpp-doc-providers        |
| lib/harnesses/reference-help/providers/web-doc-provider.ts | promptbook-reference-help        | reference-help-harness            |
| lib/harnesses/reference-help/providers/python.ts           | promptbook-reference-help        | six-language-doc-providers        |
| lib/harnesses/reference-help/providers/javascript.ts       | promptbook-reference-help        | six-language-doc-providers        |
| lib/harnesses/reference-help/providers/typescript.ts       | promptbook-reference-help        | six-language-doc-providers        |
| lib/harnesses/reference-help/providers/rust.ts             | promptbook-reference-help        | six-language-doc-providers        |
| lib/promptbook.ts                                          | promptbook-reference-help        | promptbook-threads-and-service    |
| lib/java-help.ts                                           | promptbook-reference-help        | promptbook-threads-and-service    |
| lib/java-help-service.ts                                   | promptbook-reference-help        | promptbook-threads-and-service    |
| app/api/java-help/route.ts                                 | promptbook-reference-help        | promptbook-threads-and-service    |
| components/chat/index.ts                                   | promptbook-reference-help        | promptbook-panel-and-composer     |
| components/chat/promptbook-panel.tsx                       | promptbook-reference-help        | promptbook-panel-and-composer     |
| components/chat/chat-composer.tsx                          | promptbook-reference-help        | promptbook-panel-and-composer     |
| components/chat/composer-sizing.ts                         | promptbook-reference-help        | promptbook-panel-and-composer     |
| components/java-help.tsx                                   | promptbook-reference-help        | promptbook-panel-and-composer     |
| components/aoc-help.tsx                                    | promptbook-reference-help        | promptbook-panel-and-composer     |
| components/use-editor-chat.ts                              | promptbook-reference-help        | editor-chat-binding               |
| components/chat-code-context.tsx                           | promptbook-reference-help        | editor-chat-binding               |
| lib/learner-memory.ts                                      | ratings-memory-and-prescription  | learner-memory-store              |
| lib/learner-memory-types.ts                                | ratings-memory-and-prescription  | learner-memory-store              |
| lib/learner-context.ts                                     | ratings-memory-and-prescription  | learner-memory-store              |
| app/api/memory/route.ts                                    | ratings-memory-and-prescription  | learner-memory-store              |
| components/coach-memory.tsx                                | ratings-memory-and-prescription  | learner-memory-store              |
| lib/skill-ratings.ts                                       | ratings-memory-and-prescription  | skill-ratings-and-worker          |
| lib/rating-store.ts                                        | ratings-memory-and-prescription  | skill-ratings-and-worker          |
| lib/rating-profile.ts                                      | ratings-memory-and-prescription  | skill-ratings-and-worker          |
| lib/rating-worker.ts                                       | ratings-memory-and-prescription  | skill-ratings-and-worker          |
| lib/practice-metrics.ts                                    | ratings-memory-and-prescription  | skill-ratings-and-worker          |
| app/api/ratings/route.ts                                   | ratings-memory-and-prescription  | skill-ratings-and-worker          |
| lib/harnesses/rating-attribution/facts.ts                  | ratings-memory-and-prescription  | rating-attribution-harness        |
| lib/harnesses/rating-attribution/index.ts                  | ratings-memory-and-prescription  | rating-attribution-harness        |
| lib/harnesses/rating-attribution/policy.ts                 | ratings-memory-and-prescription  | rating-attribution-harness        |
| lib/harnesses/rating-attribution/runner.ts                 | ratings-memory-and-prescription  | rating-attribution-harness        |
| lib/harnesses/rating-attribution/schema.ts                 | ratings-memory-and-prescription  | rating-attribution-harness        |
| lib/prescription.ts                                        | ratings-memory-and-prescription  | prescription-planner              |
| lib/prescription-types.ts                                  | ratings-memory-and-prescription  | prescription-planner              |
| lib/chat-style.ts                                          | ratings-memory-and-prescription  | prescription-planner              |
| lib/recommendation.ts                                      | ratings-memory-and-prescription  | prescription-planner              |
| app/api/prescription/route.ts                              | ratings-memory-and-prescription  | prescription-planner              |
| lib/harnesses/prescription-steerer/index.ts                | ratings-memory-and-prescription  | prescription-steerer              |
| lib/harnesses/prescription-steerer/policy.ts               | ratings-memory-and-prescription  | prescription-steerer              |
| lib/harnesses/prescription-steerer/runner.ts               | ratings-memory-and-prescription  | prescription-steerer              |
| lib/harnesses/prescription-steerer/schema.ts               | ratings-memory-and-prescription  | prescription-steerer              |
| components/cue-thinking.tsx                                | ratings-memory-and-prescription  | prescription-ui-and-coach         |
| components/problem-prescription.tsx                        | ratings-memory-and-prescription  | prescription-ui-and-coach         |
| components/prescription-coach.tsx                          | ratings-memory-and-prescription  | prescription-ui-and-coach         |
| components/progress-view.tsx                               | ratings-memory-and-prescription  | progress-and-skill-visuals        |
| components/skill-profile.tsx                               | ratings-memory-and-prescription  | progress-and-skill-visuals        |
| components/domain-tridecagon.tsx                           | ratings-memory-and-prescription  | progress-and-skill-visuals        |
| components/rating-trajectory.tsx                           | ratings-memory-and-prescription  | progress-and-skill-visuals        |
| components/practice-heatmap.tsx                            | ratings-memory-and-prescription  | progress-and-skill-visuals        |
| components/session-insights.tsx                            | ratings-memory-and-prescription  | progress-and-skill-visuals        |
| lib/aoc-types.ts                                           | advent-of-code-workbench         | aoc-disk-workspace-and-store      |
| lib/aoc-project.ts                                         | advent-of-code-workbench         | aoc-disk-workspace-and-store      |
| lib/aoc-workspace.ts                                       | advent-of-code-workbench         | aoc-disk-workspace-and-store      |
| lib/aoc-store.ts                                           | advent-of-code-workbench         | aoc-disk-workspace-and-store      |
| lib/aoc-runner.ts                                          | advent-of-code-workbench         | aoc-local-runner                  |
| lib/aoc-public.ts                                          | advent-of-code-workbench         | aoc-calendar-and-bridge           |
| lib/aoc-bridge.ts                                          | advent-of-code-workbench         | aoc-calendar-and-bridge           |
| app/api/aoc/route.ts                                       | advent-of-code-workbench         | aoc-api-routes                    |
| app/api/aoc/day/[day]/route.ts                             | advent-of-code-workbench         | aoc-api-routes                    |
| app/api/aoc/run/route.ts                                   | advent-of-code-workbench         | aoc-api-routes                    |
| app/api/aoc/help/route.ts                                  | advent-of-code-workbench         | aoc-api-routes                    |
| app/api/aoc/activity/route.ts                              | advent-of-code-workbench         | aoc-api-routes                    |
| components/aoc-view.tsx                                    | advent-of-code-workbench         | aoc-workbench-ui                  |
| components/aoc-file-tree.tsx                               | advent-of-code-workbench         | aoc-workbench-ui                  |
| components/aoc-workbench.tsx                               | advent-of-code-workbench         | aoc-workbench-ui                  |
| lib/systemscheck-types.ts                                  | advent-of-code-workbench         | systemscheck-workbench            |
| lib/systemscheck-workspace.ts                              | advent-of-code-workbench         | systemscheck-workbench            |
| lib/systemscheck-store.ts                                  | advent-of-code-workbench         | systemscheck-workbench            |
| lib/systemscheck-bridge.ts                                 | advent-of-code-workbench         | systemscheck-workbench            |
| app/api/systemscheck/route.ts                              | advent-of-code-workbench         | systemscheck-workbench            |
| app/api/systemscheck/mission/[mission]/route.ts            | advent-of-code-workbench         | systemscheck-workbench            |
| app/api/systemscheck/run/route.ts                          | advent-of-code-workbench         | systemscheck-workbench            |
| app/api/systemscheck/help/route.ts                         | advent-of-code-workbench         | systemscheck-workbench            |
| app/api/systemscheck/activity/route.ts                     | advent-of-code-workbench         | systemscheck-workbench            |
| components/systemscheck-view.tsx                           | advent-of-code-workbench         | systemscheck-workbench            |
| components/systemscheck-workbench.tsx                      | advent-of-code-workbench         | systemscheck-workbench            |
| components/systemscheck-help.tsx                           | advent-of-code-workbench         | systemscheck-workbench            |
| lib/agent-traces.ts                                        | diagnostics-feedback-and-reports | agent-traces-and-workflow-graph   |
| lib/secret-redaction.ts                                    | diagnostics-feedback-and-reports | agent-traces-and-workflow-graph   |
| lib/agent-trace-types.ts                                   | diagnostics-feedback-and-reports | agent-traces-and-workflow-graph   |
| lib/agent-trace-presentation.ts                            | diagnostics-feedback-and-reports | agent-traces-and-workflow-graph   |
| lib/agent-workflow-graph.ts                                | diagnostics-feedback-and-reports | agent-traces-and-workflow-graph   |
| app/api/diagnostics/route.ts                               | diagnostics-feedback-and-reports | agent-traces-and-workflow-graph   |
| lib/agent-activity.ts                                      | diagnostics-feedback-and-reports | live-agent-activity               |
| lib/agent-activity-types.ts                                | diagnostics-feedback-and-reports | live-agent-activity               |
| app/api/agent/activity/route.ts                            | diagnostics-feedback-and-reports | live-agent-activity               |
| components/agent-activity.tsx                              | diagnostics-feedback-and-reports | live-agent-activity               |
| lib/ai-feedback.ts                                         | diagnostics-feedback-and-reports | human-ai-feedback-system          |
| lib/ai-feedback-types.ts                                   | diagnostics-feedback-and-reports | human-ai-feedback-system          |
| app/api/feedback/route.ts                                  | diagnostics-feedback-and-reports | human-ai-feedback-system          |
| components/feedback/index.ts                               | diagnostics-feedback-and-reports | human-ai-feedback-system          |
| components/feedback/ai-feedback-prompt.tsx                 | diagnostics-feedback-and-reports | human-ai-feedback-system          |
| components/feedback/ai-feedback-view.tsx                   | diagnostics-feedback-and-reports | human-ai-feedback-system          |
| lib/page-inspector.ts                                      | diagnostics-feedback-and-reports | report-problem-page-inspector     |
| components/report-problem.tsx                              | diagnostics-feedback-and-reports | report-problem-page-inspector     |
| packages/page-tools-extension/src/manifest-data.mjs        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/manifest-data.d.ts       | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/chrome-types.ts          | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/protocol.ts              | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/main-probe.ts            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/probe-bridge.ts          | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/background.ts            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/overlay.css.ts           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/markdown-lite.tsx        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/bg-client.ts             | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/themes.ts                | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/dock-layout.ts           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/ui-prefs.ts              | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/appearance.tsx           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/agent-dock.tsx           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/region-capture.ts        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/sketch.ts                | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/page-anchor.ts           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/page-pane.ts             | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/selection-shots.ts       | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/selection-picture.tsx    | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/saved-comments.ts        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/state-store.ts           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/comment-sync.ts          | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/chat-state.ts            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/chat-manager.ts          | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/turn-runner.ts           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/use-chat.ts              | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/chat-list.tsx            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/confirm-button.tsx       | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/project-copies.ts        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/preview-manager.ts       | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/version-bar.tsx          | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/preview-finder.ts        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/preview-settings.tsx     | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/dock-send.ts             | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/drafts.ts                | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/draft-page.ts            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/draft-bar.tsx            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/explore.ts               | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/mark-sync.ts             | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/saved-marks.ts           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/shrink-picture.ts        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/clipboard.ts             | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/overlay-events.ts        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/tooltip.tsx              | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/make-menu.tsx            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/field.tsx                | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/field-page.ts            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/private-field.tsx        | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/private-field-link.ts    | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/screenshot-redaction.ts  | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/native-host/web-folders.mjs  | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/web-folder.ts            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/web-folder-row.tsx       | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/overlay-ui.tsx           | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/content.tsx              | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/src/options.tsx              | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/scripts/build.mjs            | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/scripts/install-native-host.mjs | diagnostics-feedback-and-reports | page-tools-extension           |
| packages/page-tools-extension/native-host/framing.mjs      | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/native-host/acp-manager.mjs  | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/native-host/host.mjs         | diagnostics-feedback-and-reports | page-tools-extension              |
| packages/page-tools-extension/native-host/project-copies.mjs | diagnostics-feedback-and-reports | page-tools-extension            |
| packages/page-tools-extension/native-host/preview-server.mjs | diagnostics-feedback-and-reports | page-tools-extension            |
| packages/page-tools/src/index.ts                           | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/types.ts                           | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/id.ts                              | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/inspector.ts                       | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/capture.ts                         | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/modes.ts                           | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/context-registry.ts                | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/transport.ts                       | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/source-location.ts                 | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/format.ts                          | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/controller.ts                      | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/agent-types.ts                     | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/a2a-client.ts                      | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/acp-client.ts                      | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/agent-targets.ts                   | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/react/index.ts                     | diagnostics-feedback-and-reports | page-tools-package                |
| packages/page-tools/src/react/provider.tsx                 | diagnostics-feedback-and-reports | page-tools-package                |
| lib/review-flags.ts                                        | diagnostics-feedback-and-reports | review-flags-store-and-ui         |
| lib/review-flag-types.ts                                   | diagnostics-feedback-and-reports | review-flags-store-and-ui         |
| app/api/review-flags/route.ts                              | diagnostics-feedback-and-reports | review-flags-store-and-ui         |
| components/review-flags.tsx                                | diagnostics-feedback-and-reports | review-flags-store-and-ui         |
| components/agents-hub.tsx                                  | diagnostics-feedback-and-reports | agents-hub-and-diagnostics-ui     |
| components/agent-diagnostics.tsx                           | diagnostics-feedback-and-reports | agents-hub-and-diagnostics-ui     |
| components/usage-diagnostics.tsx                           | diagnostics-feedback-and-reports | agents-hub-and-diagnostics-ui     |
| components/workflow-trace-visuals.tsx                      | diagnostics-feedback-and-reports | agents-hub-and-diagnostics-ui     |
| lib/eval-suite-store.ts                                    | agent-eval-suite                 | eval-suite-store-and-hints        |
| lib/eval-suite-types.ts                                    | agent-eval-suite                 | eval-suite-store-and-hints        |
| lib/eval-model-hints.ts                                    | agent-eval-suite                 | eval-suite-store-and-hints        |
| lib/coaching-eval.ts                                       | agent-eval-suite                 | coaching-rollout-and-judge        |
| lib/coaching-rollout.ts                                    | agent-eval-suite                 | coaching-rollout-and-judge        |
| lib/agy-judge.ts                                           | agent-eval-suite                 | coaching-rollout-and-judge        |
| app/api/evals/route.ts                                     | agent-eval-suite                 | eval-api-routes                   |
| app/api/evals/labels/route.ts                              | agent-eval-suite                 | eval-api-routes                   |
| app/api/evals/trace/route.ts                               | agent-eval-suite                 | eval-api-routes                   |
| components/evals-view.tsx                                  | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| components/evals-charts.tsx                                | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| components/evals-trace-viewer.tsx                          | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| tools/coaching-model-eval.ts                               | agent-eval-suite                 | cli-eval-runners                  |
| tools/coaching-eval.ts                                     | agent-eval-suite                 | cli-eval-runners                  |
| tools/evals/auditor-eval.ts                                | agent-eval-suite                 | cli-eval-runners                  |
| tools/evals/debrief-eval.ts                                | agent-eval-suite                 | cli-eval-runners                  |
| tools/evals/mine-auditor-fixtures.ts                       | agent-eval-suite                 | cli-eval-runners                  |
| tools/evals/question-review-eval.ts                        | agent-eval-suite                 | cli-eval-runners                  |
| tools/evals/rating-eval.ts                                 | agent-eval-suite                 | cli-eval-runners                  |
| tools/evals/reference-help-eval.ts                         | agent-eval-suite                 | cli-eval-runners                  |
| tools/acp-smoke.ts                                         | agent-eval-suite                 | cli-eval-runners                  |
| tools/acp-companion-smoke.ts                               | agent-eval-suite                 | cli-eval-runners                  |
| tools/acp-workflow-eval.ts                                 | agent-eval-suite                 | cli-eval-runners                  |
| tools/agent-smoke.ts                                       | agent-eval-suite                 | cli-eval-runners                  |
| tools/java-help-eval.ts                                    | agent-eval-suite                 | cli-eval-runners                  |
| tools/memory-eval.ts                                       | agent-eval-suite                 | cli-eval-runners                  |
| tools/notebook-benchmark-eval.ts                           | agent-eval-suite                 | cli-eval-runners                  |
| tools/question-review-eval.ts                              | agent-eval-suite                 | cli-eval-runners                  |
| tools/ransom-note-acceptance.ts                            | agent-eval-suite                 | cli-eval-runners                  |
| tools/reflection-calibration-eval.ts                       | agent-eval-suite                 | cli-eval-runners                  |
| tools/reflection-development-eval.ts                       | agent-eval-suite                 | cli-eval-runners                  |
| tools/reflection-eval.ts                                   | agent-eval-suite                 | cli-eval-runners                  |
| tools/reflection-fixture.ts                                | agent-eval-suite                 | cli-eval-runners                  |
| tools/reflection-intake-eval.ts                            | agent-eval-suite                 | cli-eval-runners                  |
| tools/replay-focus-eval.ts                                 | agent-eval-suite                 | cli-eval-runners                  |
| tools/research-live-eval.ts                                | agent-eval-suite                 | cli-eval-runners                  |
| tools/research-regression-eval.ts                          | agent-eval-suite                 | cli-eval-runners                  |
| tools/solving-chunks-eval.ts                               | agent-eval-suite                 | cli-eval-runners                  |
| tools/stock-retrospective-eval.ts                          | agent-eval-suite                 | cli-eval-runners                  |
| tools/trace-smoke.ts                                       | agent-eval-suite                 | cli-eval-runners                  |
| tools/prepare-pages-history.ts                             | agent-eval-suite                 | cli-eval-runners                  |
| tools/validate-pages-history.ts                            | agent-eval-suite                 | cli-eval-runners                  |
| lib/cue2code-intellisense.ts                               | editor-and-languages             | monaco-code-editor                |
| packages/vfs/src/index.ts                                  | editor-and-languages             | modular-ide-platform              |
| packages/runtimes/src/index.ts                             | editor-and-languages             | modular-ide-platform              |
| packages/intellisense/src/index.ts                         | editor-and-languages             | modular-ide-platform              |
| packages/languages/src/index.ts                            | editor-and-languages             | modular-ide-platform              |
| packages/code-editor/src/index.ts                          | editor-and-languages             | monaco-code-editor                |
| packages/workbench/src/index.ts                            | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/agents/src/index.ts                               | agent-runtime-and-harness        | modular-ide-platform              |
| packages/ide/src/index.ts                                  | editor-and-languages             | modular-ide-platform              |
| packages/languages/src/python/symbols.ts                   | editor-and-languages             | modular-ide-platform              |
| packages/languages/src/jsts/stdlib-dts.ts                  | editor-and-languages             | modular-ide-platform              |
| lib/rust-lsp.ts                                            | editor-and-languages             | modular-ide-platform              |
| app/api/rust/lsp/route.ts                                  | editor-and-languages             | modular-ide-platform              |
| app/ide/page.tsx                                           | workspace-shell-and-routing      | modular-dockable-workbench        |
| components/standalone-ide.tsx                              | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/ide/src/default-workbench.tsx                     | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/vfs/src/pwa.ts                                    | editor-and-languages             | modular-ide-platform              |
| packages/workbench/src/ext/search.tsx                      | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/workbench/src/ext/outline.tsx                     | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/workbench/src/ext/command-palette.tsx             | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/workbench/src/ext/settings.tsx                    | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/workbench/src/ext/status-bar.tsx                  | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/agents/src/ext/ai-assistant.tsx                   | workspace-shell-and-routing      | modular-dockable-workbench        |
| public/ide-sw.js                                           | workspace-shell-and-routing      | modular-dockable-workbench        |
| public/brand/icon-32.png                                   | workspace-shell-and-routing      | app-router-and-paths              |
| public/brand/icon-48.png                                   | workspace-shell-and-routing      | app-router-and-paths              |
| public/brand/icon-180.png                                  | workspace-shell-and-routing      | app-router-and-paths              |
| public/brand/icon-192.png                                  | workspace-shell-and-routing      | app-router-and-paths              |
| public/brand/icon-512.png                                  | workspace-shell-and-routing      | app-router-and-paths              |
| public/manifest.webmanifest                                | workspace-shell-and-routing      | modular-dockable-workbench        |
| packages/companion/src/server.mjs                          | leetcode-bridge-and-catalog      | modular-ide-platform              |
| packages/companion/src/security.mjs                        | leetcode-bridge-and-catalog      | modular-ide-platform              |
| packages/companion/src/protocol.mjs                        | leetcode-bridge-and-catalog      | modular-ide-platform              |
| packages/companion/src/cli.mjs                             | leetcode-bridge-and-catalog      | modular-ide-platform              |
| toolchains/rustc-wasm/src/index.ts                         | editor-and-languages             | browser-wasm-runners              |
| toolchains/rustc-wasm/scripts/stage-artifacts.mjs          | editor-and-languages             | browser-wasm-runners              |
| toolchains/rustc-wasm/tests/conformance.mjs                | editor-and-languages             | browser-wasm-runners              |
| app/api/rust/run/route.ts                                  | editor-and-languages             | browser-wasm-runners              |
| .github/workflows/build-rustc-wasm.yml                     | editor-and-languages             | browser-wasm-runners              |
| toolchains/dotnet-wasm/src/index.ts                        | editor-and-languages             | browser-wasm-runners              |
| toolchains/dotnet-wasm/scripts/stage-artifacts.mjs         | editor-and-languages             | browser-wasm-runners              |
| toolchains/dotnet-wasm/wasm/CSharpEngineCore.cs            | editor-and-languages             | browser-wasm-runners              |
| toolchains/dotnet-wasm/wasm/DotNetWasmExports.cs           | editor-and-languages             | browser-wasm-runners              |
| .github/workflows/build-dotnet-wasm.yml                    | editor-and-languages             | browser-wasm-runners              |
| packages/languages/src/csharp/engine.ts                    | editor-and-languages             | modular-ide-platform              |
| packages/languages/src/csharp/runnable.ts                  | editor-and-languages             | modular-ide-platform              |
| lib/browser-lsp/csharp-engine.ts                           | editor-and-languages             | modular-ide-platform              |
| lib/browser-runtimes/workers/csharp-runtime.ts             | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/csharp-lsp-worker.ts          | editor-and-languages             | browser-wasm-runners              |
| lib/browser-runtimes/workers/csharp-exec-worker.ts         | editor-and-languages             | browser-wasm-runners              |
| lib/harnesses/reference-help/providers/csharp.ts           | promptbook-reference-help        | modular-ide-platform              |
| lib/platform/types.ts                                      | platform-runtime-and-blob-seams  | platform-context-and-capabilities |
| lib/ai-allowance.ts                                        | platform-runtime-and-blob-seams  | platform-context-and-capabilities |
| app/api/agent/allowance/route.ts                           | platform-runtime-and-blob-seams  | platform-context-and-capabilities |
| components/ai-allowance.tsx                                | platform-runtime-and-blob-seams  | platform-context-and-capabilities |
| lib/platform/context.ts                                    | platform-runtime-and-blob-seams  | platform-context-and-capabilities |
| lib/platform/capabilities.ts                               | platform-runtime-and-blob-seams  | platform-context-and-capabilities |
| lib/platform/index.ts                                      | platform-runtime-and-blob-seams  | platform-context-and-capabilities |
| lib/blob/json-artifact.ts                                  | platform-runtime-and-blob-seams   | diagnostic-artifact-rollback     |
| lib/diagnostic-bundle-artifacts.ts                          | diagnostics-feedback-and-reports  | diagnostic-artifact-rollback     |
| lib/diagnostic-bundle-archive.ts                            | diagnostics-feedback-and-reports  | diagnostic-artifact-rollback     |
| lib/boundary-pii.ts                                         | diagnostics-feedback-and-reports  | diagnostic-artifact-rollback     |
| tests/sanitization-canary.test.ts                           | diagnostics-feedback-and-reports  | diagnostic-artifact-rollback     |
| tests/report-redaction-canary.test.ts                       | diagnostics-feedback-and-reports  | report-problem-page-inspector    |
| tests/page-tools.test.ts                                    | diagnostics-feedback-and-reports  | page-tools-package               |
| tests/page-tools-agents.test.ts                             | diagnostics-feedback-and-reports  | page-tools-package               |
| tests/page-tools-extension.test.ts                          | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-comments.test.ts                           | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-chats.test.ts                              | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-previews.test.ts                           | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-copies.test.ts                             | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-acp-host.test.ts                           | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-overlay.test.ts                            | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-private-field.test.ts                      | diagnostics-feedback-and-reports  | page-tools-extension             |
| e2e/page-tools-chromium.spec.ts                             | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-marks.test.ts                              | diagnostics-feedback-and-reports  | page-tools-extension             |
| tests/page-tools-work.ts                                    | diagnostics-feedback-and-reports  | page-tools-extension             |
| tools/mirror-diagnostic-bundles.ts                          | diagnostics-feedback-and-reports  | diagnostic-artifact-rollback     |
| tools/diagnostic-bundle-archive.ts                           | diagnostics-feedback-and-reports  | diagnostic-artifact-rollback     |
| tests/diagnostic-bundle-artifacts.test.ts                    | diagnostics-feedback-and-reports  | diagnostic-artifact-rollback     |
| tests/hosted-profiles.test.ts                                | storage-and-profiles              | profile-registry                 |
| lib/blob/types.ts                                          | platform-runtime-and-blob-seams  | blob-store-abstraction            |
| lib/blob/node-fs.ts                                        | platform-runtime-and-blob-seams  | blob-store-abstraction            |
| lib/blob/context.ts                                        | platform-runtime-and-blob-seams  | blob-store-abstraction            |
| lib/blob/conformance.ts                                    | platform-runtime-and-blob-seams  | blob-store-abstraction            |
| lib/blob/index.ts                                          | platform-runtime-and-blob-seams  | blob-store-abstraction            |
| lib/problem-content.ts                                     | platform-runtime-and-blob-seams  | zero-verbatim-problem-policy      |
| lib/client-problem-cache.ts                                | platform-runtime-and-blob-seams  | zero-verbatim-problem-policy      |
| packages/runtimes/src/asset-urls.ts                        | platform-runtime-and-blob-seams  | browser-wasm-runners              |
| lib/eval-benchmarks.ts                                     | agent-eval-suite                 | eval-suite-store-and-hints        |
| data/eval-benchmarks.json                                  | agent-eval-suite                 | eval-suite-store-and-hints        |
| tools/export-eval-snapshot.ts                              | agent-eval-suite                 | cli-eval-runners                  |
| components/docs/docs.module.css                            | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| components/docs/docs-shell.tsx                             | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| components/docs/model-leaderboards-client.tsx              | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| app/docs/layout.tsx                                        | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| app/docs/page.tsx                                          | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| app/docs/leaderboards/page.tsx                             | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| app/docs/evals/page.tsx                                    | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |
| app/docs/usage/page.tsx                                    | agent-eval-suite                 | evals-dashboard-and-trace-viewer  |

## Init Progress

Current phase: **complete**

### Modules

| Module | Files | Status | Components |
|--------|-------|--------|------------|
| storage-and-profiles | 25 | done | 7 |
| workspace-shell-and-routing | 25 | done | 7 |
| editor-and-languages | 23 | done | 6 |
| leetcode-bridge-and-catalog | 21 | done | 5 |
| assessment-and-recording | 14 | done | 6 |
| agent-runtime-and-harness | 31 | done | 7 |
| coaching-and-reflection | 38 | done | 7 |
| promptbook-reference-help | 20 | done | 5 |
| ratings-memory-and-prescription | 32 | done | 7 |
| advent-of-code-workbench | 15 | done | 5 |
| diagnostics-feedback-and-reports | 25 | done | 6 |
| agent-eval-suite | 41 | done | 5 |

### Phase 3 Checklist

| Category | Target | Created | Status |
|----------|--------|---------|--------|
| Concepts | 8 | 8 | done |
| Decisions | 10 | 10 | done |
| Interfaces | 6 | 6 | done |
| References | 18 | 18 | done |
| README | — | — | done |
| CLAUDE.md | — | — | done |
| Guides | 3 | 3 | done |
| Specs | 1 | 1 | done |

`lib/demo-judge.ts` builds first-party test drivers for all seven browser languages and converts execution results to recorded judge jobs.
