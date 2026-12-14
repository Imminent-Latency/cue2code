---
type: overview
summary: "Map of the 75 component notes in components, across 12 folders."
tags:
  - doctrack/type/overview
  - doctrack/status/active
  - doctrack/audience/human
generated: true
generated_hash: "sha256:aef824812e4852a209600f7d15cffd5a6a2aaca50406158bc1daffb34fcf471d"
---

# Components

> [!abstract] At a glance
> Map of the 75 component notes in components, across 12 folders.
> The [[_map.canvas|project map]] shows how the features connect.

## Folders

| Folder | Notes | What it covers |
| --- | --- | --- |
| [Advent of Code Workbench](./advent-of-code-workbench/_overview.md) | 5 | Provides an untimed, local-first Advent of Code 2026 workbench (/aoc and /aoc/day/[day]) across all 6 languages with browser WASM or local toolchain execution, extension-bridge puzzle sync, submission guardrails, and telemetry isolated from LeetCode ratings. |
| [Agent Eval Suite](./agent-eval-suite/_overview.md) | 5 | Provides Cue2Code's optional isolated offline/live benchmarking infrastructure (evalSuite capability, off by default; opt in locally via C2C_ENABLE_EVAL_SUITE=1 or npm run dev:evals), multi-turn simulated learner rollouts, agy CLI structured LLM-as-judge scoring, Phase 1-5 unified harness quality gates, /evals analytics dashboard, human spot-labeling with Cohen's kappa calibration, published data/eval-benchmarks.json snapshots (npm run eval:publish-snapshot), public /docs documentation & BYOK Model Leaderboards (/docs, /docs/leaderboards, /docs/evals, /docs/usage), and model-picker performance hints. |
| [Agent Runtime and Harness](./agent-runtime-and-harness/_overview.md) | 8 | Provides Cue2Code's multi-provider AI execution layer (Codex app-server, ACP subprocess adapters, and OpenAI-compatible HTTP endpoints), per-feature Low/Custom model routing, unified parallel/serial tool dispatch, two-stage evidence auditing and repair, cooperative abort/stall recovery, and live Java/C++ LSP symbol resolution. |
| [Assessment and Recording](./assessment-and-recording/_overview.md) | 6 | Manages the timed coding assessment lifecycle, immutable UTF-16 edit/event recording and checkpointed replay, active solving-time and pause accounting, LeetCode test-case editing and judge result inspection, background solving-chunk segmentation, completion classification, and interactive DAW-style timeline replay projection. |
| [Coaching and Reflection](./coaching-and-reflection/_overview.md) | 7 | Drives Cue2Code's evidence-grounded post-assessment coaching lifecycle across the "review" and "learn" phases: pre-reflection intake, a 3-stage forensic Question Review pipeline over recorded coding sessions, replay-synchronized Socratic reflection turns (via classic tool harness or two-phase Monty Python SDK), asynchronous debrief & exercise synthesis, focused conceptual practice, and source-verified UI rendering. |
| [Diagnostics, Feedback, and Reports](./diagnostics-feedback-and-reports/_overview.md) | 6 | Provides Cue2Code's local-first AI observability, token/usage accounting, live in-chat agent activity projection, structured human-AI feedback dataset capture, and global visual problem reporting with DOM element picking and JPEG screenshots, isolated from practice history in a dedicated per-profile SQLite diagnostics database. |
| [Editor and Languages](./editor-and-languages/_overview.md) | 6 | Delivers Cue2Code's Monaco IDE across Java, C++, Python, JavaScript, TypeScript, and Rust using browser WASM language servers with optional local fallbacks, runnable gutters, comment spellchecking, and verified research tools. |
| [LeetCode Bridge and Catalog](./leetcode-bridge-and-catalog/_overview.md) | 5 | Bridges the Cue2Code web app (https://cue2code.com and local dev) to the user's authenticated browser sessions on LeetCode and Advent of Code 2026 via an MV3 Chrome extension (Cue2Code Bridge, v0.4.0) without ever exporting login cookies, powers the live problem catalog and sanitized problem descriptions, syncs catalog metadata into local SQLite, extracts LeetCode helper types (ListNode, TreeNode, Node, API classes) for local Java/C++ LSPs, and manages the saved practice session library, backups, and JSON exports. |
| [Promptbook Reference Help](./promptbook-reference-help/_overview.md) | 5 | Provides Promptbook, Cue2Code's spoiler-guarded, multi-thread API and syntax reference assistant across all 6 languages (Java 25, C++23, Python 3.14, JavaScript, TypeScript 7, and Rust). |
| [Ratings, Memory, and Prescription](./ratings-memory-and-prescription/_overview.md) | 7 | Drives Cue2Code's longitudinal learning loop: extracts and indexes dated skill evidence and revisioned coaching preferences in SQLite (LearnerMemory), attributes completed timed attempts to a 13-domain hierarchical Glicko/Bradley-Terry rating ledger and 24-concept FSRS retention tracker (skill-ratings, rating-attribution-harness, rating-worker), plans and steers personalized next-problem prescriptions without selection spoilers (prescription-planner, prescription-steerer), and visualizes rating trajectories, domain radars, heatmaps, and session insights (progress-and-skill-visuals). |
| [Storage and Profiles](./storage-and-profiles/_overview.md) | 7 | Provides Cue2Code's local-first persistence layer, multi-profile filesystem/SQLite isolation, sandbox separation, crash-safe snapshot backup/restore/reset workflows, local-only HTTP security boundaries, and server startup/recovery lifecycle. |
| [Workspace Shell and Routing](./workspace-shell-and-routing/_overview.md) | 8 | Owns the persistent Next.js App Router shell, canonical path routing without unmounting client state, Mantine dark theme and design tokens, the feature-flagged dockable IDE workbench (WorkbenchShell, FileExplorer, EditorSurface, TerminalPane, SplitPane), priority-ordered ToastDeck notifications, and the onboarding/settings/connections surfaces that coordinate every user-facing feature in Cue2Code. |

<!-- Generated by `doctrack obsidian`. Edits here are overwritten: change the notes it lists, then run `doctrack obsidian`. -->
