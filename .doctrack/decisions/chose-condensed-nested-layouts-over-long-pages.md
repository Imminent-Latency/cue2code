---
type: decision
status: accepted
date: 2026-12-07
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/agent-eval-suite]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/agent-runtime-and-harness]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Condensed, Nested Layouts over Long Pages"
summary: "Bring every new surface under the shared conventions by restructuring presentation only (no changes to lib/, API routes, route contracts or state semantics; every capability stays reachable)."
---

# Decision: Chose Condensed, Nested Layouts over Long Pages

> [!abstract] At a glance
> The third UI quality pass condensed sprawling multi-thousand-pixel views across Eval Suite, Settings, Advent of Code, Agents hub, and Reflection into bounded master-detail panes, collapsible trace stories, and level-3 switches without altering API or route behavior. Every action stayed reachable within the 1,350px height guideline and 12px badge floor.

## Status
**Accepted** (third UI quality pass, 2026-12-07)

## Context
Between 2026-12-01 and 2026-12-06 the app gained the Eval Suite, the Advent of Code workbench, the modular dockable workbench, Promptbook threads, human AI feedback, the report-a-problem inspector, the toast deck, path routing, the OpenAI-compatible providers card and the six-card agents roster. These shipped without the presentation rules in [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]. Measured at 1440px wide before the pass:

- `/evals` was 8,440px tall (73 runs at about 95px a row); `/evals/docs` was 16,866px and overflowed horizontally; a question-review trace was 10,762px (every tool call expanded); the auditor Results Matrix was 4,420px.
- `/settings/connections` was 1,926px with three provider forms permanently open, and their actions were raw Mantine buttons that read as disabled.
- The toast deck sat top-centre over the breadcrumb bar and page title.
- About 6,300 text nodes across the walkthrough rendered below 12px, most of them Mantine `xs`/`sm` badges and scaled SVG labels.
- `/aoc` logged a hydration error on every load (server and client disagreed on the unlock countdown).

## Decision
Bring every new surface under the shared conventions by restructuring presentation only (no changes to `lib/`, API routes, route contracts or state semantics; every capability stays reachable).

**Eval Suite** ([[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]])
- The page header keeps the title, a one-line description and Refresh. The Single run / Compare switch, run selectors and run facts (mode, harness, auditor, model count, suite) moved into a run bar shown on Overview and Results Matrix only.
- The catalog tab uses a level-3 `SectionSwitch` ("Leaderboards" / "All Eval Runs (N)"); run rows are 37px and the list shows 15 rows, then "Show all N (M more)".
- All eight modes share one Overview tile layout; gate thresholds render as a pass/fail pill; charts draw at the measured card width so labels are 12px.
- Every Results Matrix puts cases in rows and models in columns; matrix and inspector share one bounded height.
- Docs is a document list with an "On this page" outline beside an article that scrolls internally.
- Trace Inspector: list and detail share one bounded height; story steps collapse to a one-line summary with "Expand all / Collapse all"; failed cells, rejected audits and replies start open; code and JSON blocks are capped at 280px.

**Shell** ([[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]], [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]], [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]])
- The toast deck moved to the bottom-right of the main column on ordinary pages, and to the top-right below the toolbar and pane-header rows in full-height session views.
- The report-a-problem picker bar moved to bottom-centre so the breadcrumb bar and toolbars can be picked; screenshot previews scale to fit so the highlight box lands on the picked element (same fix in Agents › Reports).
- Eval Suite and Progress breadcrumbs show the active tab; unknown paths render `app/not-found.tsx` instead of the framework's white default.
- `.button.compact` and pressed `.toggle` states are styled once in the shared base classes; small Mantine badges are raised to 11px by overriding the size tokens in `app/mantine.css`.

**Workbench and Advent of Code** ([[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]])
- The bottom-edge tab rail shows only while the bottom dock is collapsed or empty; when the dock is expanded its own header carries the same tabs, Move, Reset and Collapse.
- The calendar grid is six columns at 1440 with content-sized cards; the countdown text carries `suppressHydrationWarning`.
- The left dock tab is "Puzzle"; run-history options are time-first ("08:14:21 AM · Main.java").

**Settings** ([[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]], [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]])
- Each provider is one row (name, host, key status, pinned-model count, enable switch) that expands to its form, one at a time; actions use the shared `Button`.
- When LeetCode and Advent of Code report the same browser-bridge failure, the message and its single "Retry check" (which re-checks both) appear once, on the LeetCode card.
- The five team-profile cards became one "Team profile" `Select`; model pickers show the model name with its eval benchmark as a muted second line.

**Agents hub, reflection, Promptbook** ([[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]], [[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]], [[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]], [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]])
- Reports and AI Feedback follow the Workflows pattern: filters left, actions right, help text in a footer disclosure, list and detail at one bounded height.
- Roster cards show the short model name and effort; the full provider path is in the tooltip and the detail panel.
- "Follow coach" moved from the right pane's tab row to the recording heading beside "Compare changes"; the Takeaways tab leads with the summary and ends with its feedback prompt; the marker chip strip offers "Show all N (M more)".
- The per-reply feedback prompt is plain text buttons at 12px that measure their own width: one row at 400px and wider, prompt above buttons from 300px, 2×2 below. (The fixed 400px threshold was replaced on 2026-12-08 by content-based wrapping; see [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]].)

```mermaid
flowchart TD
    CON[ui-density-and-navigation-conventions] --> DEC[chose-condensed-nested-layouts-over-long-pages]
    DEC --> EV[evals-dashboard-and-trace-viewer]
    DEC --> TOAST[overlay-toast-system]
    DEC --> WB[modular-workbench-shell]
    DEC --> AOC[aoc-workbench-ui]
    DEC --> PROV[openai-compat-runtime]
    DEC --> HUB[agents-hub-and-diagnostics-ui]
    DEC --> REF[reflection-and-coaching-ui]
    DEC --> PB[promptbook-panel-and-composer]
    class CON,DEC,EV,TOAST,WB,AOC,PROV,HUB,REF,PB internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Keep long pages and add anchor links or "back to top" | No restructuring | An 8,000 to 17,000px page still hides what matters; list and detail drift apart | Does not meet the page-length rule; bounded regions and switches do |
| Server-side pagination of eval runs and traces | Constant DOM size | Needs API and store changes | Behaviour changes were out of scope; "Show all" and internal scroll handle 73 runs and 360 traces without virtualisation |
| A step-kind filter in the trace story | Finer control | A fourth control beside Story / Workflow map / Event log | Folding plus "Expand all" keeps the story readable |
| Catalog sub-view ("Leaderboards" / "All Eval Runs") in the URL | Deep-linkable | Changes the route contract in `lib/routes.ts` | Level-3 switches are local state by convention; revisit only with a route-contract change |
| Keep the toast deck top-centre and pad pages around it | Familiar position | Still covers the breadcrumb bar and title; padding wastes space when no toast shows | Bottom-right is clear of every header on ordinary pages |
| Toast deck bottom-right in session views too | One position everywhere | Covers "Continue reflection", the submit bar and the terminal | Top-right below the toolbar covers only scrollable content |
| Merge the LeetCode and Advent of Code connection cards into one "Browser bridge" card | One fewer card | The two have different actions in every state except the shared failure | Deduplicated only the shared-failure message |
| Horizontal labels on the workbench rails | Easier to read | Rails grow from about 34px to 80px on both sides | Vertical 12px labels with titles read well enough |
| Hide the side rails while a side dock is expanded | Removes duplicated window names | The pane edge would jump on every collapse, and rails are the only control when collapsed | Applied only to the bottom rail, where the dock header already has the tabs |
| Icon-only or hover-only feedback ratings | Least chrome | Four grades are not readable from icons; hidden prompts get no ratings | Plain text buttons stay visible but quiet |
| Keep the team-profile card grid | Profiles visible at a glance | About 380px of cards above the feature table | A `Select` applies the same profiles |

## Consequences
- **Measured result at 1440px**: `/evals` 8,440 → 1,094; `/evals/docs` 16,866 → 935; question-review trace 10,762 → 1,101; auditor matrix 4,420 → 1,011; `/settings/connections` 1,926 → 1,342. No page overflows horizontally at 1440, 1024 or 760, no route logs a console error, and no text renders below 12px (11px for uppercase labels).
- **Still above target**: Settings › General is about 1,500px (six feature rows plus the auditor fallback row); Eval Suite overviews are about 1,530 to 1,790px at 1024 and 760 because charts stack in one column below 1080px; Progress › Skills is 1,366px at 1440 and about 2,070px at 1024.
- **Known trade-offs**: the catalog sub-view is not deep-linkable; a persistent toast in the reflection workspace at 1440 covers about 115px at the top of the scrollable conversation; at 760 the reflection workspace's third tab sits partly behind a fade; at 760 the five Eval Suite tabs wrap onto two rows.
- **Left for a behaviour change**: toast priority in `lib/toast-queue.ts` ranks a new success notice below standing errors (only the report confirmation was raised); `computeSubmissionGuardrails` in `lib/aoc-types.ts` shows "Compute or enter an answer first." before anything is typed.

## Related Documentation
- [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]
- [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]
- [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]
- [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector over Inline Flags]]
