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
  - "Hosted Fresh-Profile Practice Test Plan"
summary: "Structured 15-session verification protocol for validating Cue2Code on a fresh hosted profile across onboarding, extensions, coaching, Problem Reports, and ratings."
---

# Guide: Hosted fresh-profile practice test plan

> [!abstract] At a glance
> Live QA playbook for validating Cue2Code end-to-end inside a fresh host-managed profile across three prescriber-selected Java practice batches. Covers artifact collection, grading rubrics, and Gate 1/Gate 2 fix rules after PR #9.

This test plan replaces the earlier local SQLite `test` profile cadence after more than 50 PRs merged between PR #9 on 2026-12-09 and commit `be87c95` on 2026-12-13. Run all checks in a fresh host-managed profile on the hosted Cue2Code app.

## What changed since PR #9

Major hosted capabilities now under live verification:

- **Runtime seams and client problem cache**: `lib/problem-content.ts` strips third-party LeetCode statements, examples, and raw starters from server storage while IndexedDB (`c2c-problem-cache`) sends transient `problemSnapshot` payloads on AI requests.
- **Host-managed practice profiles**: `PlatformContext` manages profiles with clean catalog seeding and `X-C2C-Data-Generation` tab isolation.
- **Onboarding and extension setup**: Welcome onboarding runs in five steps alongside the dedicated extension screen for Chrome and Firefox (`ext-v0.4.0` and newer), advancing without reloads and using the redesigned extension options page.
- **AI allowance and credit meters**: Sidebar usage meters reserve layout space from first paint, AI settings split into Models and Providers with usage bars, and sessions report AI credit usage.
- **Cue, Demo entry, and hardening**: Cue serves as the coach across practice and reflection, Today offers a browser-graded Demo exercise, loading panels reserve layout space, `app/error.tsx` and `app/global-error.tsx` handle route crashes, and trace/screenshot sanitization uses version 2.

Fixes merged in PR #9 (`b11eda7`) also need live confirmation in the hosted environment:

- **ACP and MCP permissions**: Tool calls execute without silent permission denials and log `acp.permission` trace events.
- **Turn 1 optimization guidance**: Opening messages tease optional optimizations without spoiling the technique (`lib/reflection-policy.ts`).
- **Prescription rationales**: Rationales avoid statement edge-case spoilers and repetitive phrasing (`lib/prescription.ts`).
- **Java reference help**: Module normalization (`java.base`), missing-section overviews, and expanded array/collection aliases work in Promptbook (`lib/java-reference.ts`, `lib/harnesses/reference-help/providers/java.ts`).
- **Revisit in editor**: Unrated reflection revisits launch immediately with `lib/revisit-clock.ts` timing and toolbar badges.

## Resume protocol for future sessions

Follow these steps after restarting or opening a new coding session:

1. **Check progress state**: Read this file and check the Living progress log section to see which phase, batch, or review gate is next.
2. **Collect hosted session data**: Gather artifacts from the active hosted profile across the screens and endpoints below:
   - Export human AI feedback as JSONL at the feedback endpoint (`/api/feedback?format=jsonl`) or open the Agents Feedback view.
   - Export agent traces (`/api/diagnostics?export=1`) and token summaries (`/api/diagnostics?usage=1`) or inspect the Agents Workflows and Usage views.
   - Inspect saved Problem Reports under Settings Reports (`/settings/reports` or `/api/review-flags`).
   - Review rating curves, 13-domain coverage, and attempt history across Progress views (`/progress`, `/progress/skills`, `/progress/sessions`) or `/api/ratings`, `/api/memory`, and `/api/state`.
   - Note that Settings Data & snapshots (`/api/data` and `/api/data/diagnostics`) stays hidden on hosted deployments where `localSnapshots` is disabled.
3. **Grade and log results**: Score every completed attempt with the rubric below, update the Living progress log table in this file, and ship targeted fixes only at Gate 1 and Gate 2.

## Ground rules

- **Let the prescriber pick every problem**: Never choose problems manually across Batches 1 through 3. Unassisted selection exercises onboarding calibration, 13-domain breadth, difficulty pacing, and provisional-vs-evaluated domain mapping.
- **Practice in Java for all 15 sessions**: Hold the programming language constant while tuning Question Review, Cue, and hosted runtime behavior. Hand C++ testing to a friend after Batch 3 meets exit criteria.
- **Use one dedicated fresh hosted profile**: Keep earlier attempts and memories isolated outside this profile. Launch the Demo exercise only during Phase 0.
- **Record the Step 2 starting tier**: Log the exact difficulty tier chosen during onboarding because it sets the initial skill rating prior and Easy/Medium mix.

## Test progression overview

```mermaid
flowchart LR
    P0["Phase 0: Fresh profile smoke pass"] --> B1["Batch 1: Problems 1 to 5 (Onboarding)"]
    B1 --> G1["Gate 1: Audit and fix pass"]
    G1 --> B2["Batch 2: Problems 6 to 10 (Core tuning)"]
    B2 --> G2["Gate 2: Deep QR and Cue tuning"]
    G2 --> B3["Batch 3: Problems 11 to 15 (Frozen holdout)"]
    B3 --> CPP["C++ friend handoff"]
```

## Phase 0: Fresh hosted profile and Day-0 smoke pass

Run all six checks before launching prescribed Problem 1.

| Check | Steps on hosted app | Pass criteria |
|---|---|---|
| 1. Profile creation and isolation | Create a fresh profile in the profile menu or Settings Profiles. Open a second tab to switch profiles and test deleting a temporary profile. | Catalog is seeded, attempts/ratings/memory/feedback are empty, profile switching updates only the initiating tab via `X-C2C-Data-Generation`, and deleted profiles fail closed in other tabs. |
| 2. Welcome onboarding | Finish all five steps: Language (Java), Difficulty (record tier), Preferences (time cap), Extension, and Ready. | Account menu stays reachable during setup, dark theme renders cleanly without flicker, and Today loads upon completion. |
| 3. Extension setup and options | Walk through onboarding Step 4 and the Extension setup view (Install, Site access, Sign in) on Chrome or Firefox. Open the extension options page. | Stages advance without full page reloads, idle tabs emit zero background server polls, browser detection/manual install options match the browser, and options save cleanly. |
| 4. Today Demo and WASM IDE | Start the Demo from Today. Edit and run Java code, trigger completions, and ask Promptbook a syntax question. | Java loads by default, no LeetCode bridge error banners appear inside Demo mode, Java LSP and WASM execution work, and Cue copy appears throughout. |
| 5. AI meters, Settings, and layout | Check the sidebar meter, Settings AI/Profiles/Account/IDE/Connections/Reports, and loading states on Today and Progress. | Sidebar meter and loading skeletons reserve space from first paint without layout shift, Settings AI hides Providers when managed by host and renders Usage bars, and Data & snapshots stays hidden if `localSnapshots` is disabled. |
| 6. Problem reporting and sanitization | Submit one test report with the Report Problem button and inspect it under Settings Reports. | Report saves with a masked screenshot and `sanitizationVersion: 2` trace metadata, without storing leaked secrets or third-party problem statements verbatim on the server. |

## Practice batches and review gates

### Batch 1: Onboarding, calibration, and hosted fidelity (Problems 1 through 5)

Problems 1 through 4 cover the four onboarding prescription slots, and Problem 5 checks the first post-onboarding prescription.

- **Client problem cache and reloads**: Verify statements and LeetCode diagrams render. Reload once mid-attempt and once mid-reflection to confirm `c2c-problem-cache` restores content and AI steps still receive `problemSnapshot`.
- **PR #9 live behavior**: Confirm zero silent tool denials in Agents Workflows, Turn 1 hints at optional optimizations without spoilers, and rationales avoid edge-case leaks or boilerplate wording.
- **Java reference help**: Ask Promptbook at least one lookup for a method missing from Java standard arrays (such as reversing an `int[]` array) to verify `java.base` normalization and overview fallbacks.
- **Revisit in editor**: Trigger Revisit in editor at least once from reflection and verify the unrated toolbar badge and clock behavior.
- **AI credit consumption**: Record sidebar or Settings AI usage before and after each full problem session to measure real credit burn per session.

### Gate 1 reassessment (after Problem 5)

Export feedback JSONL and agent traces, review Progress ratings and Settings Reports, and grade Problems 1 through 5. Audit hosted cache hydration bugs, per-session AI credit cost, onboarding difficulty pacing, and any PR #9 regressions. Ship one focused fix pass before starting Batch 2.

### Batch 2: Post-onboarding prescriber, Question Review depth, and Cue coaching (Problems 6 through 10)

Batch 2 exercises post-onboarding prescription modes (`growth`, `breadth`, `concept-probe`, `consolidation`, `easy-reinforcement`).

- **Domain breadth and drift**: Track whether prescriptions expand into trees, graphs, heaps, and dynamic programming across the 13 domains, and check for provisional-vs-evaluated domain mismatches.
- **Pause, resume, and revisit clocks**: Pause and resume at least once to confirm active time excludes pause intervals and replay markers match. Check both remaining-time and bonus-time revisit badges when finishing early versus at timeout.
- **Natural struggle handling**: Do not fake errors, but keep any natural timeout or incomplete attempt to evaluate struggle coaching and focused conceptual coaching.
- **Question Review dataset**: Collect 10 total hosted recordings with item-level Question Review ratings for Gate 2 tuning.

### Gate 2 deep tuning pass (after Problem 10)

Export feedback JSONL, traces, ratings, memory, and reports across Problems 1 through 10. Tune Question Review relevance, deduplication, and Stage 1 through 3 cost and latency. Refine Cue reflection turns, debriefs, prescriber domain pacing, and AI credit limits.

### Batch 3: Holdout validation (Problems 11 through 15, frozen)

Keep all prompts, Question Review settings, Cue policies, and prescriber weights frozen across Problems 11 through 15. Hand off C++ testing to a friend once Batch 3 meets every exit criterion:

- **Session quality**: At least 4 of 5 holdout attempts earn Grade A or B.
- **Hosted reliability**: Zero client-cache hydration losses, UI crashes, or silent tool denials across all 5 sessions.
- **AI credit predictability**: Session credit usage stays predictable within expected host limits.
- **Feedback signal**: Turn 1 and individual Question Review item ratings stay predominantly `helpful`.

## Per-session lightweight feedback checklist

| Moment | Where in UI | What to rate or note |
|---|---|---|
| Prescription rationale | Today hero card before starting | Mark `mixed` or `poor` if the rationale spoils edge cases, repeats canned phrases, or misreads recent history. |
| Promptbook reference help | Editor Promptbook drawer | Note slow responses, missing `java.base` sections, or accidental algorithmic hints. |
| Cue Turn 1 opening | Reflection chat first message | Rate conciseness, confirm-before-probing discipline, optimization spoiler restraint, and plain coaching language. |
| Question Review items | Takeaways, expand "Inspect the question and evidence review" | Rate 1 or 2 individual items (`helpful`, `mixed`, `poor`) with a short note on evidence grounding and novelty. Highest value input for Gate 2. |
| Session wrap-up and debrief | End of reflection | Rate whether the summary and takeaways accurately reflect what happened in the editor. |
| Hosted telemetry | Sidebar meter and Report Problem button | Note approximate AI credit delta in the log below and file a Problem Report right away for any diagram, reload, or LSP fault. |

## Attempt quality grading rubric

| Grade | Hosted and execution fidelity | Cue, Question Review, and prescriber quality | Action |
|---|---|---|---|
| A | Cache, diagrams, LSP, judge, and traces run cleanly with accurate evidence grounding | Cue turns and QR items feel sharp and well-paced; feedback logged | Keep as baseline |
| B | Minor friction such as latency or minor UI rough edge, zero broken flows | Small issues such as one redundant QR item or stiff wording | Log note for next Gate |
| C | Noticeable fault such as reload hydration loss, Turn 1/rationale spoiler, Promptbook lookup failure, or wrong citation | Prescriber mismatch or inaccurate coaching interpretation | Queue fix at next Gate |
| D | Broken session: crash, lost recording, hydration failure, silent tool error, or unusable coaching | Unusable reflection or broken session loop | File Problem Report; fix immediately if systemic |

## Living progress log

### Profile metadata

- **Hosted URL**:
- **Profile name and ID**:
- **Browser and extension version**:
- **Starting tier selected in Step 2**:
- **Date started**:

### Phase 0 checklist

| Check | Status | Date | Notes |
|---|---|---|---|
| 1. Profile creation and isolation | pending | | |
| 2. Welcome onboarding (5 steps) | pending | | |
| 3. Extension setup and options | pending | | |
| 4. Today Demo and WASM IDE | pending | | |
| 5. AI meters, Settings, and layout | pending | | |
| 6. Problem reporting and sanitization | pending | | |

### Practice session log

| # | Batch | Date | Problem (difficulty and slot) | Outcome | Checks (reload / revisit / Promptbook) | AI credit delta | Rated (Rx / T1 / QR / Wrap) | Grade | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Batch 1 | | | | | | | | |
| 2 | Batch 1 | | | | | | | | |
| 3 | Batch 1 | | | | | | | | |
| 4 | Batch 1 | | | | | | | | |
| 5 | Batch 1 | | | | | | | | |
| Gate 1 | Gate 1 | | Audit Problems 1 to 5 and ship fixes | | | | | | |
| 6 | Batch 2 | | | | | | | | |
| 7 | Batch 2 | | | | | | | | |
| 8 | Batch 2 | | | | | | | | |
| 9 | Batch 2 | | | | | | | | |
| 10 | Batch 2 | | | | | | | | |
| Gate 2 | Gate 2 | | Deep QR, Cue, and prescriber tuning | | | | | | |
| 11 | Batch 3 | | | | | | | | |
| 12 | Batch 3 | | | | | | | | |
| 13 | Batch 3 | | | | | | | | |
| 14 | Batch 3 | | | | | | | | |
| 15 | Batch 3 | | | | | | | | |

## Related

- [[guides/testing|Testing Guide]]
- [[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]]
- [[features/storage-and-profiles|Storage and Profiles]]
- [[features/coaching-and-reflection|Coaching and Reflection]]
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]
- [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- [[decisions/chose-host-managed-practice-profiles|Chose a Host-Managed Practice Profile Seam]]
- [[decisions/chose-pluggable-runtime-seams-and-client-problem-cache|Chose Pluggable Runtime Seams and Client Problem Cache Over Monolithic Local Bindings]]
- [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]]
- [[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]]
- [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]
- [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]
