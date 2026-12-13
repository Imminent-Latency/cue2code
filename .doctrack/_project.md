---
project: cue2code
type: index
doctrack_version: "4.1.0"
monorepo: false
initialized: 2026-12-05
last_updated: 2026-12-13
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
    WS --> PLAT[platform-runtime-and-blob-seams]
    AS --> COACH[coaching-and-reflection]
    ED --> PB[promptbook-reference-help]
    COACH --> AR[agent-runtime-and-harness]
    PB --> AR
    COACH --> RAT[ratings-memory-and-prescription]
    EVAL --> AR
    AR --> ST
    DIAG --> ST
    PLAT --> ST
    class WS,ST,ED,LC,AS,AOC,EVAL,DIAG,COACH,PB,AR,RAT,PLAT internal-link;
```

## Features

| Feature | Note | Description | Status |
|---------|------|-------------|--------|
| storage-and-profiles | [[features/storage-and-profiles|Storage and Profiles]] | Local-first SQLite persistence, multi-profile/sandbox isolation, verified snapshots, crash recovery, and local-only HTTP boundaries | active |
| workspace-shell-and-routing | [[features/workspace-shell-and-routing|Workspace Shell and Routing]] | Persistent Next.js App Router shell, canonical path routing without unmount, forced-dark Mantine theme, modular dockable IDE workbench, file explorer, overlay toast deck, and onboarding/settings hub | active |
| editor-and-languages | [[features/editor-and-languages|Editor and Languages]] | Multi-language Monaco IDE across 6 languages (Java 25, C++23, Python 3.14, JS ES2024, TS 7, Rust), browser WASM LSPs & runners, runnable detection, comment spellchecker, Promptbook context, and research harnesses | active |
| leetcode-bridge-and-catalog | [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] | MV3 Chrome extension bridge for LeetCode/AoC sessions, problem catalog, catalog sync, 6-language starter & helper support extraction, and practice library/history | active |
| assessment-and-recording | [[features/assessment-and-recording|Assessment and Recording]] | Timed assessment lifecycle, UTF-16 event recording & checkpointed replay, active solving-time/pause accounting, test-case & judge workbench, DAW timeline projection, and background solving-chunk segmentation | active |
| agent-runtime-and-harness | [[features/agent-runtime-and-harness|Agent Runtime and Harness]] | Multi-provider agent execution (Codex app-server, ACP, OpenAI-compat HTTP), Low/Custom routing, unified tool batch dispatching, two-stage Evidence Auditor repair loop, cooperative abort, and Java/C++ LSP symbol resolution | active |
| coaching-and-reflection | [[features/coaching-and-reflection|Coaching and Reflection]] | Pre-reflection intake, 3-stage forensic Question Review, 4-rung Socratic reflection turns (classic & Monty Python SDK), background debrief synthesis, focused conceptual coaching, and replay-synchronized UI | active |
| promptbook-reference-help | [[features/promptbook-reference-help|Promptbook Reference Help]] | Spoiler-guarded 6-language API & syntax reference harness, official doc prefetch & receipt verification, multi-thread recording-anchored persistence, Promptbook UI panels, and Monaco cursor/selection binding | active |
| ratings-memory-and-prescription | [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] | Persistent FTS5 learner memory & preferences, 13-domain hierarchical Glicko/Bradley-Terry skill ratings & FSRS concept retention ledger, background rating attribution worker, anti-spoiler problem prescription & steering, and Progress visualizations (tridecagon radar, trajectory, heatmap, session insights) | active |
| advent-of-code-workbench | [[features/advent-of-code-workbench|Advent of Code Workbench]] | Untimed local-first Advent of Code 2026 workbench with per-day 6-language disk workspaces, browser WASM & NDJSON streaming runners, browser extension bridge, submission guardrails, and telemetry snapshots | active |
| diagnostics-feedback-and-reports | [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] | Profile-isolated SQLite agent trace & usage ledger, workflow DAG/waterfall visuals, live activity polling, 4-point human AI feedback with JSONL export, global DOM/screenshot problem reporting, and `/agents/...` observability hub | active |
| agent-eval-suite | [[features/agent-eval-suite|Agent Eval Suite]] | Optional local 8-mode CLI benchmarking, `/evals` dashboard (`C2C_ENABLE_EVAL_SUITE=1`), published `data/eval-benchmarks.json` snapshot, public `/docs` & model leaderboards, and model-picker hints | active |
| platform-runtime-and-blob-seams | [[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]] | Vendor-neutral `PlatformContext` hooks, capability gates, `BlobStore` screenshot abstraction, zero-verbatim problem storage + IndexedDB cache, and external WASM asset URL resolution | active |

## Views

![[_views.base#Components by feature]]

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
- [[decisions/version-java-lsp-for-local-setup|Version the Java browser bundle for local setup]]
- [[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]]
- [[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]]
- [[decisions/chose-browser-extension-bridge|Chose Browser Extension Bridge]]
- [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness over SDK Rollout]]
- [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]
- [[decisions/chose-low-effort-model-shortlist-and-profiles|Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate]]
- [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]]
- [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]
- [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector over Inline Flags]]
- [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]]
- [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]]
- [[decisions/chose-near-neutral-ramp-and-single-accent|Chose a Near-Neutral Ramp and a Single Accent]]
- [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]]
- [[decisions/chose-app-tokens-and-two-views-for-docs-pages|Chose the App's Tokens and Two Views for the Public Docs Pages]]
- [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]
- [[decisions/chose-profile-menu-for-settings-docs-and-account|Chose the Profile Menu for Settings, Docs and Account Entries]]
- [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]]
- [[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]]
- [[decisions/chose-host-managed-practice-profiles|Chose a Host-Managed Practice Profile Seam]]
- [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]
- [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]
- [[decisions/chose-pluggable-runtime-seams-and-client-problem-cache|Chose Pluggable Runtime Seams and Client Problem Cache Over Monolithic Local Bindings]]
- [[decisions/mirror-diagnostic-artifacts-before-inline-cleanup|Mirror Diagnostic Artifacts Before Inline Cleanup]]
- [[decisions/project-storage-reads-before-archiving|Project Storage Reads Before Archiving]]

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
- [[guides/setup|Setup Guide]] · [[guides/development|Development Guide]] · [[guides/testing|Testing Guide]]
- [[specs/api-routes|HTTP API Routes Specification]]

### Imported References (18)
- [[references/imported/README|README]] · [[references/imported/AGENTS|AGENTS]]
- [[references/imported/spikes-leetcode-README|LeetCode Extension Spike README]] · [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]
- [[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]] · [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]] · [[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results]] · [[references/imported/PYTHON_COACH_SDK_DESIGN|Python Coach SDK Design]]
- [[references/imported/IMPLEMENTATION|Implementation Notes]] · [[references/imported/VALIDATION|Validation Notes]] · [[references/imported/SKILL_RATINGS_DESIGN|Skill Ratings Design]] · [[references/imported/PRESCRIPTION_AND_ONBOARDING_DESIGN|Prescription and Onboarding Design]]
- [[references/imported/PEDAGOGY_LITERATURE_LIBRARY|Pedagogy Literature Library]] · [[references/imported/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL|Pedagogy Research and Design Proposal]] · [[references/imported/COACHING_UX_AND_FLOW_NOTES|Coaching UX and Flow Notes]] · [[references/imported/COACHING_FAILURE_DIAGNOSIS_2026-11-27|Coaching Failure Diagnosis 2026-11-27]] · [[references/imported/COACHING_SESSION_FINDINGS_2026-11-29|Coaching Session Findings 2026-11-29]] · [[references/imported/COACHING_SESSION_FINDINGS_2026-11-30|Coaching Session Findings 2026-11-30]]

## File Registry

The full registry lives in [[references/file-registry|File Registry]].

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
| platform-runtime-and-blob-seams | 16 | done | 0 |

### Phase 3 Checklist

| Category | Target | Created | Status |
|----------|--------|---------|--------|
| Concepts | 8 | 8 | done |
| Decisions | 25 | 25 | done |
| Interfaces | 6 | 6 | done |
| References | 18 | 18 | done |
| README | — | — | done |
| CLAUDE.md | — | — | done |
| Guides | 3 | 3 | done |
| Specs | 1 | 1 | done |
