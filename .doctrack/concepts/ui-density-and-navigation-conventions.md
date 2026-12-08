---
type: concept
related_features:
  - workspace-shell-and-routing
  - agent-eval-suite
  - advent-of-code-workbench
  - diagnostics-feedback-and-reports
  - coaching-and-reflection
  - promptbook-reference-help
  - agent-runtime-and-harness
  - ratings-memory-and-prescription
last_updated: 2026-12-07
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/claude
---

# UI Density and Navigation Conventions

## What it is
The presentation rules every Cue2Code page follows. They were established over three UI quality passes (2026-11-26, 2026-11-30, 2026-12-07) and are enforced by review and by a screenshot walkthrough, not by code. New UI is expected to meet them when it ships; the third pass existed because a week of new surfaces (Eval Suite, Advent of Code, modular workbench, feedback, reports) had not.

**Spacing and type tokens (`app/globals.css` `:root`)**
- Padding and gaps on every bordered surface come from `--space-1..6` (4/8/12/16/20/24px), `--space-8` (32px), `--space-10` (40px), `--panel-padding` (23px) and `--panel-padding-compact` (16px). Radii come from `--radius-sm`, `--radius-md`, `--radius-panel`.
- Type comes from `--type-page-title` (34px), `--type-section-title` (17px), `--type-card-title` (14px), `--type-body` (14px), `--type-caption` (12px).
- **No readable text below 12px.** 11px is allowed only for uppercase labels. The rule applies to SVG text at its rendered size, so charts draw at the real pixel width of their container (`useMeasuredWidth` in `components/rating-trajectory.tsx`; the Eval Suite charts measure their card) instead of scaling a fixed `viewBox`.
- Mantine `Badge` sizes `xs` and `sm` are raised to 11px/18px by overriding the size tokens (`--badge-fz-xs`, `--badge-fz-sm`, `--badge-height-xs`, `--badge-height-sm`) on `.mantine-Badge-root` in `app/mantine.css`. Mantine writes `--badge-fz` inline from those tokens, so a rule that sets `--badge-fz` directly has no effect.

**Switch hierarchy (never more than three levels)**
1. Sidebar (`PRIMARY_NAV` in `components/workspace.tsx`).
2. `PageTabs` / `PageTabPanel` (`components/ui.tsx`), mirrored in the URL by `lib/routes.ts`.
3. `SectionSwitch` (`components/ui.tsx`) for views inside a tab (Progress › Skills, the Coach sections, Eval Suite catalog "Leaderboards / All Eval Runs").
4. Below that: a compact `Select` or a disclosure, never a fourth row of tabs.

**Page length and lists**
- At 1440px wide a page should be about 1,350px tall or less. Full-height session views (live assessment, Advent of Code day, reflection workspace) never scroll the page; only their panes scroll.
- Long lists are bounded: either the first N rows followed by "Show all N (M more)" (class `earlier-show-all`), or a scrolling region with a fixed height.
- A list beside its detail shares one bounded height and each side scrolls on its own (Agents › Workflows, Reports, AI Feedback; Eval Suite Results Matrix + inspector; Eval Suite Trace Inspector).
- Repeating records (trace steps, provider forms) collapse to a one-line summary and expand on demand; failures start expanded.
- Wide tables scroll inside their own container with a visible edge cue. No page overflows horizontally at 1440, 1024 or 760px.

**Toolbars, help copy and overlays**
- One toolbar per tab: filters on the left, actions on the right. Page headers hold the title, a one-line description and at most one action row.
- Explanatory copy lives in a footer disclosure ("About these logs", "About these reports", "About this dataset") rather than above the content.
- The toast deck (`components/overlay-toast.tsx`) sits bottom-right of the main column on ordinary pages and top-right below the toolbar and pane-header rows in full-height session views, so it never covers the breadcrumb bar, page title, Run, Submit, Compare changes or Report a problem.
- Truncation is allowed only where a `title` or an expanded state recovers the full text.

**Shared primitives.** `PageHeader`, `PageTabs`, `PageTabPanel`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton` and `Button` in `components/ui.tsx`. Feature code uses these instead of raw Mantine buttons or parallel tab components (the provider card's actions were nearly invisible until they moved to the shared `Button`).

## Where it appears

```mermaid
graph LR
    CON[ui-density-and-navigation-conventions] --> WS[workspace-shell-and-routing]
    CON --> EVAL[agent-eval-suite]
    CON --> AOC[advent-of-code-workbench]
    CON --> DIAG[diagnostics-feedback-and-reports]
    CON --> COACH[coaching-and-reflection]
    CON --> PB[promptbook-reference-help]
    CON --> AR[agent-runtime-and-harness]
    CON --> RAT[ratings-memory-and-prescription]
    CON --> DEC[chose-condensed-nested-layouts-over-long-pages]
    class CON,WS,EVAL,AOC,DIAG,COACH,PB,AR,RAT,DEC internal-link;
```

- [[features/workspace-shell-and-routing|Workspace Shell and Routing]] — tokens and shared primitives ([[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]], [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]), toast placement ([[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]), workbench rails and docks ([[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]), Settings ([[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]).
- [[features/agent-eval-suite|Agent Eval Suite]] — catalog switch, bounded run list, shared-height matrix and inspector, folded trace story ([[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]]).
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — list/detail pattern and footer disclosures ([[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]], [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]], [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]]).
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — calendar grid and day workbench ([[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]).
- [[features/coaching-and-reflection|Coaching and Reflection]] — reply stack rows and Takeaways order ([[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]]).
- [[features/promptbook-reference-help|Promptbook Reference Help]] — Promptbook bar and the feedback prompt's width-aware layouts ([[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]]).
- [[features/agent-runtime-and-harness|Agent Runtime and Harness]] — collapsed provider rows and model pickers ([[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]).
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — Progress tabs and measured-width charts ([[components/ratings-memory-and-prescription/progress-and-skill-visuals|Progress and Skill Visuals]]).

## Key decisions & contracts
- [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]] records the choices made for the surfaces added in early December 2026 and the alternatives rejected.
- [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]: level-2 tabs are part of the URL; level-3 switches are local state and are not deep-linkable.
- Presentation changes must not change behaviour: no changes to data flow, API calls or route contracts, and every capability stays reachable.
- Tests assert on class names and literal markup in component source (`tests/ui-modules.test.ts`, `tests/overlay-toast.test.ts`, `tests/report-problem.test.ts`, `tests/reflection-ux.test.ts`); check them before renaming a class or string.

## How it is verified
- UI work is checked on a second dev server on another port with a read-only copy of the data directory, because the owner's practice server serves the production build and `next build` would rewrite it underneath. The browser script lets only GET requests through, so nothing is written and no model call starts.
- A walkthrough visits every route in `lib/routes.ts` by URL at 1440, 1024 and 760px and records page height, internal scroll regions, horizontal overflow, clipped elements, text below 12px (including SVG text at rendered size) and console errors. States the walkthrough cannot reach (open menus, populated lists where the data is empty, error and loading states) are rendered with fixtures.
