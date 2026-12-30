---
type: concept
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/agent-eval-suite]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/editor-and-languages]]"
last_updated: 2026-12-27
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "UI Density and Navigation Conventions"
summary: "The presentation rules every Cue2Code page follows."
---

# UI Density and Navigation Conventions

> [!abstract] At a glance
> Shared CSS tokens enforce a 12px type floor, a near-neutral ramp with mint accents, sentence-case UI labels, and a three-level switch hierarchy across workspace and public docs routes. Layouts keep single actions per toolbar, bounded lists with disclosures, and fixture-backed screenshot walkthrough checks.

## What it is
The presentation rules below govern every Cue2Code page across six UI quality passes and a visual polish pass, enforced by review and automated browser walkthroughs rather than compile-time checks alone.

**Spacing and type tokens (`app/globals.css` `:root`)**
- Padding and gaps on bordered surfaces use `--space-1..6` (4/8/12/16/20/24px), `--space-8` (32px), `--space-10` (40px), `--panel-padding` (24px), and `--panel-padding-compact` (16px). Radii use `--radius-sm`, `--radius-md`, and `--radius-panel`.
- Type uses `--type-page-title` (34px), `--type-section-title` (17px), `--type-card-title` (14px), `--type-body` (14px), and `--type-caption` (12px).
- **No text below 12px**: sentence-case labels replace 11px uppercase styling across all three stylesheets.
- Rendered SVG text follows the 12px floor, so charts measure container pixel widths (`useMeasuredWidth` in `components/rating-trajectory.tsx` and Eval Suite charts) instead of scaling fixed `viewBox` sizes, and small `16×16` UI icons (`FileTypeIcon`) draw pure vector SVG `<path>`/`<ellipse>` glyphs rather than scaled `<text>`.
- **Controls stay at least 24px in both directions**: interactive buttons, chips, switches, and disclosures meet WCAG 2.2 target size (`>= 24px`, audited by the walk's `tiny` probe); inline links inside sentences are exempt.
- Mantine `Badge` renders quiet sentence-case tags: sizes `xs`, `sm`, and `md` use 12px text, `--radius-sm` corners, weight 500, and 20px height on `xs`/`sm`.
- Badge sizes override `--badge-fz-xs`, `--badge-fz-sm`, `--badge-height-xs`, and `--badge-height-sm` on `.mantine-Badge-root` in `app/mantine.css`, because inline `--badge-fz` takes precedence over direct overrides.

**Colour, type and icons (visual polish pass, 2026-12-10)**
### Palette, typography and weights
- Surfaces, borders, and text share `--well`, `--bg`, `--panel`, `--panel-hover`, `--panel-active`, `--line`, `--line-strong`, `--muted`, `--text-2`, and `--text`. `packages/workbench/src/workbench.css` mirrors them via `--wb-*` aliases; new UI adds no neutral literals.
- Mint (`--mint`) marks selections, primary buttons, links, and positive status, while red, amber, and blue carry status or data series. Hovers step through neutral surfaces; progress and share bars stay `--text-2` without gradients or glows.
- Every `<a>` control responds on hover with either a surface step or an underline via `a:hover` in `app/globals.css`, never both.
- Link-styled controls exempt underline in `app/globals.css` and `components/docs/docs.module.css` across `.button`, Mantine `Button`, `Menu.Item`, `NavLink`, `.wb-toolbar-btn`, `.timeline-action-chip`, `.ai-usage`, and the wordmark.
- Weights 400 and 500 carry hierarchy through scale steps (12, 13, 14, 17, 20, 24, 28, 34, 44px; 600 is rare, `font:` shorthands count).
- `components/app-provider.tsx` sets Mantine `fontWeights.medium` and `headings.fontWeight` to `"500"`, and `app/globals.css` sets `strong, b` to 500.
- Running-text emphasis uses `--text`; fluid `clamp()` or `vw` text sizing is avoided so labels stay on fixed scale steps.
- Sentence case applies to all labels, tabs, buttons, and headings without exclamation marks; proper names (Question Review, Reference Help, Debrief Synthesizer, Rating Attribution, `"Best Balance (Default)"`, products, languages) keep capitals. Helper sentences and empty-state descriptions end with a period, while labels, buttons, tabs, and headings do not.
- Top-level navigation items and page titles use minimal, plain nouns matching their route (`Today`, `Puzzles`, `Progress`, `Web IDE`, `Agents`), avoiding redundant qualifiers such as "Collected" or "My".

### Icons, figures and durations
- `formatTimecode` and `formatDuration` in `lib/timecode.ts` format durations >=1 minute as timecode (`01:06`, `17:07`, `1:02:45`) and sub-minute readings with units (`271ms`, `24.7s`).
- Whole-minute timebox settings keep `"20 min"` and Eval Suite threshold columns stay in seconds; no component formats `"Xm Ys"`.
- Numeric columns align right across headers and cells while text columns align left (Eval Suite leaderboards and run lists, Agents › Usage).
- `body` sets tabular figures with headings and paragraphs opting back to proportional; counts avoid zero-padding and ratings display once as value +/- uncertainty (`"1017 ± 121"`).
- Lucide icons use stroke 1.5 (`.lucide` in `app/globals.css`): 16px default, 14px in dense rows/tabs/inline text, and 20px in empty states.
- Use `MessagesSquare` for coach and `Bot` for agents instead of `Sparkles`, and accessible icon components (`Mark`, `LabelStar` in `components/evals-view.tsx`) instead of typed `✓ ✗ ★`.
- Chips and badges use `--radius-sm`, not pills; transitions use `--ease` at 120ms and avoid animating layout properties.
- New-tab links end with 14px `ArrowUpRight` (`inline-link-icon` in `app/globals.css`) rather than `"↗"`, and counts use singular/plural words (`"1 run"`, `"8 runs"`, `"6 stars"`).
- Trailing icons reflect navigation or state changes (`ArrowRight`, `ArrowUpRight`, `RotateCcw` on `"Check again"` / `"Retry problem list"` / `"Refresh runtimes"`, `ChevronRight` on navigable list rows).
- Chart legends and `/docs/leaderboards` series markers pair a coloured dot with a label rather than a pill.
- Cue2Code reuses the browser extension terminal mark beside the wordmark, onboarding, and Docs, reserving `Code2` for code concepts.

**Switch hierarchy (never more than three levels)**
1. Sidebar (`PRIMARY_NAV` + `Web IDE` link in `components/workspace.tsx`) lists practice destinations and the Web IDE; Settings, Docs, and host account links live in the sidebar footer profile menu.
2. `PageTabs` / `PageTabPanel` (`components/ui.tsx`) mirror level-2 routes in `lib/routes.ts`.
3. `SectionSwitch` (`components/ui.tsx`) switches intra-tab views (Progress › Skills, Coach sections, Eval Suite catalog, Settings › AI).
4. Level-4 choices use a compact `Select` or disclosure rather than a fourth tab row.

**Page length and lists**
- At 1440px wide, standard pages stay around 1,350px tall or less; session views (`live assessment`, `Advent of Code day`, `reflection workspace`) scroll internal panes instead of the outer page.
- Long lists bind height or truncate after N rows with `"Show all N (M more)"` (`.earlier-show-all`).
- Master-detail views share one fixed height with independent scrolling panes (Workflows, Reports, AI feedback, Eval Suite matrix, Trace inspector).
- Repeating records collapse to one-line summaries and expand on click, with failures expanded initially.
- Sibling cards merge into row lists (e.g., Settings › Connections editor languages show status, summary, and action per row with details behind a disclosure).
- Leaderboards and scorecards display 12 rows plus `"Show all N (M more)"` while keeping selected rows visible; Eval Overview charts show one chart at a time via level-3 switch.
- Below 700px, stacked list panes cap height at 300px so detail selection does not expand the page.
- Wide tables scroll horizontally inside their container with edge cues; viewports of 1440px, 1024px, and 760px do not overflow horizontally.

**Toolbars, help copy and overlays**
- Each tab keeps one toolbar (filters left, actions right), and page headers keep title, one-line description, and at most one action row.
- Unavailable content uses `EmptyState` inside `Panel` (spinner while checking, recovery action when failed); limited views show `.inline-notice` above content while toasts are reserved for events.
- Multi-step setups use the onboarding shell with header step chips, single card, and Back/Next footer, advancing automatically on completion (e.g., `/extension` via `ConnectionLine`).
- Steps that contain their own primary action demote the footer advance button to secondary so two primary CTAs never compete.
- Browser extension options display one row and permission state per site, keeping host sign-in instructions inside Cue2Code onboarding.
- Settings list cards place card actions in `.settings-row` headers above items, while typed confirmations and the new profile form expand inline (`.profile-manage-row.confirming`, `.profile-create-row`). A dialog never opens a second dialog.
- Explanatory paragraphs belong in footer disclosures (`"About these logs"`, `"About these reports"`, `"About this dataset"`) rather than above primary content.
- Toast notifications (`components/overlay-toast.tsx`) anchor bottom-right on normal pages and top-right below toolbars in full-height session views to avoid blocking Run, Submit, or Report controls.
- Truncated labels always recover full text via `title` attributes or expanded views.
- Detail inspectors stack flush single-padding sections with internal code, JSON, and reply viewers capped at 280px scroll regions.
- Feedback prompts share a row with action buttons when space allows and wrap cleanly below when constrained.

**One control per action, one line per status**
- Actions appear once per screen: when the page toolbar holds Run, the terminal omits Run (`TerminalPane showRun={false}` on `/ide` and Advent of Code, keeping Stop and Clear).
- Action configuration attaches directly to its trigger, such as the Advent of Code `[Run | entry file ▾]` split button.
- Global status bars replace duplicate editor footers (`EditorSurface showStatus={false}` on `/ide`).
- Option descriptions live inside `Select` dropdown items rather than extra helper paragraphs next to controls.
- UI displays human names (`formatLanguageName`, `profileLabel`, `SESSION_PHASE_LABELS` in `components/practice-library.tsx`) instead of uppercase enum keys.
- Duplicate alerts collapse to the more specific toast (generic bridge warnings defer to C++23 runtime notices).

> [!info]- Details: shared primitives, package UI, and public docs
> - **Shared primitives (`components/ui.tsx`)**: `PageHeader`, `PageTabs`, `PageTabPanel`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton`, and `Button` replace raw Mantine buttons or custom tab controls.
> - **Package UI**: Code under `packages/` cannot import host modules (`tests/package-boundaries.test.ts`), and `packages/agents` avoids Mantine. Package panes use `.wb-*` classes in `packages/workbench/src/workbench.css` (loaded after `app/globals.css` on `/ide`), configured via host props (`showRun`, `argsLabel`, `showStatus`) instead of CSS hiding rules.
> - **Public docs pages (`/docs`, `/docs/leaderboards`, `/docs/evals`, `/docs/usage`)**: Render via `components/docs/docs-shell.tsx` and `components/docs/docs.module.css` using global `.pill`, `.earlier-show-all`, `SectionSwitch`, `Select`, `TextInput`, and `Checkbox`; `tools/export-eval-snapshot.ts` pre-formats `data/eval-benchmarks.json` labels in sentence case.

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
    CON --> ED[editor-and-languages]
    CON --> DEC[chose-condensed-nested-layouts-over-long-pages]
    CON --> DEC2[chose-one-control-per-action-and-merged-row-cards]
    CON --> DEC3[chose-near-neutral-ramp-and-single-accent]
    CON --> DEC4[chose-app-tokens-and-two-views-for-docs-pages]
    CON --> DEC5[chose-two-view-ai-settings-and-inline-bridge-notices]
    CON --> DEC6[chose-profile-menu-for-settings-docs-and-account]
    CON --> DEC7[chose-host-reported-ai-allowance-meter]
    CON --> DEC8[chose-state-derived-extension-setup]
    class CON,WS,EVAL,AOC,DIAG,COACH,PB,AR,RAT,ED,DEC,DEC2,DEC3,DEC4,DEC5,DEC6,DEC7,DEC8 internal-link;
```

- [[features/workspace-shell-and-routing|Workspace Shell and Routing]]: tokens and primitives ([[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]], [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]), toast placement ([[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]), docks ([[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]), IDE panes ([[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench]]), and [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]].
- [[features/agent-eval-suite|Agent Eval Suite]]: catalog switch, bounded run list, shared-height matrix and inspector, folded trace story, and public docs pages ([[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]]).
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]: list/detail pattern and footer disclosures ([[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]], [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]], [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]]).
- [[features/advent-of-code-workbench|Advent of Code Workbench]]: calendar grid and day workbench ([[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]).
- [[features/coaching-and-reflection|Coaching and Reflection]]: reply stack rows and Takeaways order ([[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]]).
- [[features/promptbook-reference-help|Promptbook Reference Help]]: Promptbook bar and width-aware feedback layout ([[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]]).
- [[features/agent-runtime-and-harness|Agent Runtime and Harness]]: collapsed provider rows and model pickers ([[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]).
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]: Progress tabs and measured-width charts ([[components/ratings-memory-and-prescription/progress-and-skill-visuals|Progress and Skill Visuals]]).
- [[features/editor-and-languages|Editor and Languages]]: readable language names in pickers, the status bar, and per-language runtime rows.

## Key decisions & contracts
- [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]] covers early December 2026 nested layout choices.
- [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]] covers standalone IDE, AoC run controls, merged editor-language card, and Eval chart switches.
- [[decisions/chose-near-neutral-ramp-and-single-accent|Chose a Near-Neutral Ramp and a Single Accent]] covers the visual polish ramp, mint accent, sentence case, weights, and icon stroke.
- [[decisions/chose-app-tokens-and-two-views-for-docs-pages|Chose the App's Tokens and Two Views for the Public Docs Pages]] covers public docs CSS tokens, two-view leaderboards, and pre-formatted labels.
- [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]] covers two-view AI settings, profiles card, bridge notices, and Mantine weights.
- [[decisions/chose-profile-menu-for-settings-docs-and-account|Chose the Profile Menu for Settings, Docs and Account Entries]] explains moving secondary destinations from the sidebar into the footer profile menu.
- [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]] records sidebar meter thresholds (80% amber, red at limit) and reset time visibility.
- [[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]] covers three-stage `/extension` setup and onboarding progression.
- [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]] records the retired logo mark and rejected candidates.
- [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]: level-2 tabs stay in URLs while level-3 switches remain local component state.
- Presentation changes must preserve existing data flow, API calls, route contracts, and feature reachability.
- UI assertions live in `tests/ui-modules.test.ts` (`renderToStaticMarkup`), `tests/overlay-toast.test.ts`, `tests/report-problem.test.ts`, `tests/practice-metrics.test.ts`, `tests/ide-extensions.test.ts`, and `tools/verify-ide-e2e.mjs`.

## How it is verified
- Walkthroughs run against a second dev server (`npm run dev:test` sandbox from `CONTRIBUTING.md`, never port 4318) over a read-only data copy with GET-only requests so `next build`, state, and model quotas remain untouched.
- External font requests for DM Sans and Manrope (`@import` in `app/globals.css`) are allowed for accurate layout measurement while all other external traffic is aborted.
- `.agents/skills/ui-review/` (`SKILL.md`, `references/`, `scripts/` holding `walk.mjs`, `pages.mjs`, `summary.mjs`, `compare.mjs`, `crop.mjs`) and `.agents/ui-review.md` define probes and fixture templates.
- Probes visit every `lib/routes.ts` URL at 1440px, 1024px, and 760px after late-mounting views finish loading, logging height, scroll panes, overflow, clipped elements, sub-12px text, and console errors.
- Today and onboarding text actions keep at least 24px clickable height, including compact layouts.

**Loading.** Navigation and ready controls stay interactive while reads settle; `LoadingRows` frames sections, pulse skeletons wait 240ms (still under reduced motion), real zeroes wait for successful reads, and search keeps stale results visible.
