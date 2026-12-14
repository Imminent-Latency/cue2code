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
last_updated: 2026-12-13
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

## What it is
The presentation rules every Cue2Code page follows. They were established over four UI quality passes (2026-11-26, 2026-11-30, 2026-12-07, 2026-12-08) a visual polish pass (2026-12-10) a fifth pass that brought the public docs pages onto them (2026-12-10) and a sixth pass over the reorganised Settings tabs and the bridge-gated pages (2026-12-11), and are enforced by review and by a screenshot walkthrough, not by code. New UI is expected to meet them when it ships; the third pass existed because a week of new surfaces (Eval Suite, Advent of Code, modular workbench, feedback, reports) had not, and the fourth because the modular IDE platform (`/ide`, built-in extension panes), the six-language surfaces and the Advent of Code run configuration had not.

**Spacing and type tokens (`app/globals.css` `:root`)**
- Padding and gaps on every bordered surface come from `--space-1..6` (4/8/12/16/20/24px), `--space-8` (32px), `--space-10` (40px), `--panel-padding` (24px) and `--panel-padding-compact` (16px). Radii come from `--radius-sm`, `--radius-md`, `--radius-panel`.
- Type comes from `--type-page-title` (34px), `--type-section-title` (17px), `--type-card-title` (14px), `--type-body` (14px), `--type-caption` (12px).
- **No text below 12px**, with no exception: labels are sentence case, so the old 11px allowance for uppercase labels is gone and no rule in the three stylesheets sets a smaller size. The rule applies to SVG text at its rendered size, so charts draw at the real pixel width of their container (`useMeasuredWidth` in `components/rating-trajectory.tsx`; the Eval Suite charts measure their card) instead of scaling a fixed `viewBox`.
- Mantine `Badge` is a quiet sentence-case tag: sizes `xs`, `sm` and `md` are 12px text, `xs` and `sm` are 20px tall, corners are `--radius-sm`, weight 500, no uppercase. This is done by overriding the size tokens (`--badge-fz-xs`, `--badge-fz-sm`, `--badge-height-xs`, `--badge-height-sm`) on `.mantine-Badge-root` in `app/mantine.css`. Mantine writes `--badge-fz` inline from those tokens, so a rule that sets `--badge-fz` directly has no effect.

**Colour, type and icons (visual polish pass, 2026-12-10)**
- Surfaces, borders and text come from one near-neutral ramp in `:root`: `--well`, `--bg`, `--panel`, `--panel-hover`, `--panel-active`, `--line`, `--line-strong`, `--muted`, `--text-2`, `--text`. Three text roles only (`--text`, `--text-2`, `--muted`). New UI never adds a neutral colour literal. `packages/workbench/src/workbench.css` reads the same ramp through `--wb-*` aliases with literal fallbacks.
- Mint (`--mint`) is the one accent: the selected item, the primary button, links and positive status. Red, amber and blue carry status or a data series. Hover is a neutral surface step. No washes, hue gradients or glows; progress bars and share bars are neutral (`--text-2`).
- A control answers hover with that surface step and a text link with an underline; nothing gets both. Every `<a>` inherits the underline from `a:hover` in `app/globals.css`, so links drawn as controls (`.button`, Mantine `Button`, `Menu.Item` and `NavLink` roots, `.wb-toolbar-btn`, `.timeline-action-chip`, `.ai-usage`) and the wordmark are exempted in the rule right after it. The docs pages do the same in `components/docs/docs.module.css`.
- Weights 400 and 500 (600 is rare). Hierarchy comes from size and colour, not weight, capitals or tracking. Sizes: 12, 13, 14, 17, 20, 24, 28, 34, 44px. A size written in a `font:` shorthand counts.
- The Mantine theme (`components/app-provider.tsx`) carries the two weights: `fontWeights.medium` is `"500"` and `headings.fontWeight` is `"500"`. Without them a Mantine `Title` asks for 700 and a `SegmentedControl`, table header or input label for 600. `app/globals.css` sets `strong, b` to 500 for the same reason. Emphasis inside running text adds `--text` (coach prose, the extension setup steps). Fluid sizes (`clamp()`, `vw`) are not used for text, because they land between steps of the scale.
- Sentence case for every label, tab, button and heading. Names keep their capitals: features (Question Review, Reference Help, Debrief Synthesizer, Rating Attribution), presets ("Best Balance (Default)"), products and languages. No exclamation marks.
- Durations: a minute or more reads as timecode, the form the session clock and the recording timeline use (`01:06`, `17:07`, `1:02:45`); shorter measured durations keep their unit (`271ms`, `24.7s`). Both come from `formatTimecode` and `formatDuration` in `lib/timecode.ts`; no component builds an "Xm Ys" string. Two exceptions: timebox settings chosen in whole minutes stay "20 min" (in timecode they read as a time of day), and latency columns compared against a threshold in seconds (Eval suite) stay in seconds so a column holds one unit.
- Columns of figures align right, header and cells, so digits line up; text columns align left (Eval suite leaderboards and run list, Agents › Usage).
- Figures: `body` sets tabular figures so data aligns; headings and paragraphs opt back to proportional. Counts are not zero-padded; a rating reads once as value ± uncertainty ("1017 ± 121").
- Icons are lucide at stroke 1.5 (`.lucide` rule in `app/globals.css`), 16px by default, 14px in dense rows, tabs and inline text, 20px in empty states. No Sparkles for "AI": the coach is `MessagesSquare`, an assistant or agent is `Bot`. Pass, fail and starred states are icons with an `aria-label` (`Mark`, `LabelStar` in `components/evals-view.tsx`), never typed ✓ ✗ ★.
- Chips and badges use `--radius-sm`, not pills. Transitions use `--ease` and 120ms and never animate layout properties.
- A link that opens in a new tab ends with lucide `ArrowUpRight` at 14px (class `inline-link-icon` in `app/globals.css`), never a typed "↗". Counts use real singular and plural forms ("1 run", "8 runs"), never "run(s)", and are written as words ("6 stars", never "★ 6").
- A button's trailing icon says what the button does: `ArrowRight` goes to another page in the app, `ArrowUpRight` opens a new tab, `RotateCcw` checks or loads again ("Check again", "Retry problem list", "Refresh runtimes"). A list row that opens its record ends with `ChevronRight` (problem list, Sessions, recent workflows).
- A data series is marked by a dot in the series colour followed by its label (chart legends, the provider family beside a model on `/docs/leaderboards`), never by a coloured pill.
- Cue2Code uses the browser extension’s terminal artwork as its placeholder brand icon. It appears beside the wordmark in the sidebar, onboarding, and Docs, and supplies the browser and install icons. Lucide `Code2` retains its “code” meaning.

**Switch hierarchy (never more than three levels)**
1. Sidebar (`PRIMARY_NAV` in `components/workspace.tsx`). It lists places to practise and review. Settings, Docs and a host's account entries are in the profile menu at the foot of the sidebar.
2. `PageTabs` / `PageTabPanel` (`components/ui.tsx`), mirrored in the URL by `lib/routes.ts`.
3. `SectionSwitch` (`components/ui.tsx`) for views inside a tab (Progress › Skills, the Coach sections, Eval suite catalog "Leaderboards / All eval runs", Settings › AI "Models / Providers").
4. Below that: a compact `Select` or a disclosure, never a fourth row of tabs.

**Page length and lists**
- At 1440px wide a page should be about 1,350px tall or less. Full-height session views (live assessment, Advent of Code day, reflection workspace) never scroll the page; only their panes scroll.
- Long lists are bounded: either the first N rows followed by "Show all N (M more)" (class `earlier-show-all`), or a scrolling region with a fixed height.
- A list beside its detail shares one bounded height and each side scrolls on its own (Agents › Workflows, Reports, AI feedback; Eval suite Results matrix + inspector; Eval suite Trace inspector).
- Repeating records (trace steps, provider forms) collapse to a one-line summary and expand on demand; failures start expanded.
- Cards with the same anatomy merge into one card with a row per item (Settings › Connections "Editor languages": one row per language with its state, one line of detail and its own action, the long explanations behind a disclosure).
- Leaderboards and scorecards show 12 rows, then "Show all N (M more)"; a row the reader selected stays visible. Charts on a run Overview show one at a time behind a level-3 switch.
- Below 700px a stacked list and detail keep their bounded heights (list capped at 300px on top), so a selected record does not grow the page.
- Wide tables scroll inside their own container with a visible edge cue. No page overflows horizontally at 1440, 1024 or 760px.

**Toolbars, help copy and overlays**
- One toolbar per tab: filters on the left, actions on the right. Page headers hold the title, a one-line description and at most one action row.
- A page that cannot show its content says so with `EmptyState` inside a `Panel`: a spinner while it is checking, the fix as its action otherwise. A page that works with a limit shows one `.inline-notice` row above the content, a sentence on the left and its action on the right (the problem list and the Advent of Code puzzle pane while the bridge is reachable and signed out). Neither is a toast; toasts are for events.
- A setup that takes several steps in order gets the onboarding shell: step chips in the header, one card, and a footer with Back on the left and the advance button on the right. The screen moves on by itself when the step is done elsewhere (browser extension setup at `/extension`), and its status rows use `ConnectionLine`. Where a step offers its own filled action (a sign-in), the footer's advance button is secondary, so a screen never shows a filled action that competes with the one the step is about.
- The browser’s extension options show one row and one permission status per site. Keep account sign-in guidance in Cue2Code’s setup screen.
- A settings card that owns a list puts the list's action in the card's first row (`.settings-row`: title, one line of help, action) and the rows below it (Settings › Profiles). A confirmation that needs typing opens inside its row: the prompt on its own line, then the field and the buttons (`.profile-manage-row.confirming`).
- Explanatory copy lives in a footer disclosure ("About these logs", "About these reports", "About this dataset") rather than above the content.
- The toast deck (`components/overlay-toast.tsx`) sits bottom-right of the main column on ordinary pages and top-right below the toolbar and pane-header rows in full-height session views, so it never covers the breadcrumb bar, page title, Run, Submit, Compare changes or Report a problem.
- Truncation is allowed only where a `title` or an expanded state recovers the full text.
- Detail panels are stacks of flush sections with one side padding; code, JSON, replies and thinking summaries inside them stop at 280px and scroll.
- A prompt and its buttons share a row whenever both fit and the buttons drop below otherwise (the per-reply feedback prompt measures its content, not a fixed width).

**One control per action, one line per status**
- A view shows each action once. When the page toolbar carries Run, the terminal pane omits its own (`TerminalPane showRun={false}` on `/ide` and the Advent of Code day page; Stop and Clear stay in the terminal). Controls that configure an action attach to it: the Advent of Code run configuration is the second half of the toolbar's split button `[Run | entry file ▾]`.
- A view shows each status once. Where a global status bar carries diagnostics, cursor and language, the editor pane's footer is omitted (`EditorSurface showStatus={false}` on `/ide`).
- An explanation of each option lives in the option (a second line in the `Select` dropdown, as in Platform preset and the model pickers), not in a paragraph beside the control.
- People see names, not ids: "JavaScript", "C++", "Python 3.14" rather than "JAVASCRIPT", "CPP", "TS" (`formatLanguageName` in the status-bar extension, `profileLabel` in onboarding). A session's phase reads "Coding", "Paused", "Review", "Focused practice" or "Completed" (`SESSION_PHASE_LABELS` in `components/practice-library.tsx`, shared by the Sessions list and the tab title).
- Two notices that say the same thing collapse to the more specific one (the generic bridge alert is skipped while the C++23 bridge toast covers the same issue).

**Shared primitives.** `PageHeader`, `PageTabs`, `PageTabPanel`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton` and `Button` in `components/ui.tsx`. Feature code uses these instead of raw Mantine buttons or parallel tab components (the provider card's actions were nearly invisible until they moved to the shared `Button`).

**Package UI.** Code under `packages/` cannot import `components/ui.tsx` or anything else from the host app (`tests/package-boundaries.test.ts`), and `packages/agents` cannot use Mantine. Package UI is plain elements with `.wb-*` classes from `packages/workbench/src/workbench.css`, held to the same tokens and the same 12px floor. That file is the package's stand-alone copy of the shell styles; `/ide` loads `app/globals.css` and then `workbench.css`, which wins ties, so a shell rule changed in one file is mirrored in the other. A host changes what a shell pane shows through its props (`showRun`, `argsLabel`, `showStatus`), not through CSS that hides parts of it.

**Public docs pages.** `/docs`, `/docs/leaderboards`, `/docs/evals` and `/docs/usage` render outside the workspace shell (`components/docs/docs-shell.tsx`) and follow the same rules through `components/docs/docs.module.css`, which holds no colour literal and no size outside the scale. They reuse the global `.pill` and `.earlier-show-all` classes, `SectionSwitch`, and the Mantine `Select`, `TextInput` and `Checkbox` the workspace uses. Labels printed from `data/eval-benchmarks.json` (gate labels, provider family names) are written in sentence case by `tools/export-eval-snapshot.ts`, so the page does not rewrite them.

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

- [[features/workspace-shell-and-routing|Workspace Shell and Routing]] — tokens and shared primitives ([[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]], [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]), toast placement ([[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]), workbench rails and docks ([[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]), the standalone IDE and its extension panes ([[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench]]), Settings ([[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]).
- [[features/agent-eval-suite|Agent Eval Suite]] — catalog switch, bounded run list, shared-height matrix and inspector, folded trace story, and the public docs pages with their two-view leaderboards ([[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]]).
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — list/detail pattern and footer disclosures ([[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]], [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]], [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]]).
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — calendar grid and day workbench ([[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]).
- [[features/coaching-and-reflection|Coaching and Reflection]] — reply stack rows and Takeaways order ([[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]]).
- [[features/promptbook-reference-help|Promptbook Reference Help]] — Promptbook bar and the feedback prompt's width-aware layouts ([[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]]).
- [[features/agent-runtime-and-harness|Agent Runtime and Harness]] — collapsed provider rows and model pickers ([[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]).
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — Progress tabs and measured-width charts ([[components/ratings-memory-and-prescription/progress-and-skill-visuals|Progress and Skill Visuals]]).
- [[features/editor-and-languages|Editor and Languages]] — readable language names in pickers, the status bar and the per-language runtime rows.

## Key decisions & contracts
- [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]] records the choices made for the surfaces added in early December 2026 and the alternatives rejected.
- [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]] records the fourth pass: the standalone IDE, the Advent of Code run controls, the merged editor-language card, the Eval Suite chart switch, and the alternatives rejected.
- [[decisions/chose-near-neutral-ramp-and-single-accent|Chose a Near-Neutral Ramp and a Single Accent]] records the visual polish pass: the neutral ramp, mint as the one accent, sentence case, two weights, one icon stroke, and the alternatives rejected.
- [[decisions/chose-app-tokens-and-two-views-for-docs-pages|Chose the App's Tokens and Two Views for the Public Docs Pages]] records the fifth pass: the docs stylesheet on the app's tokens, the two-view leaderboards page, labels fixed where they are written, and the alternatives rejected.
- [[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]] records the sixth pass: Settings › AI as two views, the profiles card, the bridge states, the theme weights, and the alternatives rejected.
- [[decisions/chose-profile-menu-for-settings-docs-and-account|Chose the Profile Menu for Settings, Docs and Account Entries]] records why the sidebar lists only practice destinations and what moved into the profile menu.
- [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]] records the sidebar meter: a neutral bar and a percentage, amber from 80%, red with "AI limit reached" at the limit, the reset time shown only from amber, and the figures in Settings › AI.
- [[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]] records browser extension setup: three stages derived from the bridge probes, the `/extension` screen, the optional onboarding step, and the alternatives rejected.
- [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]] records the retired mark and the candidates rejected, including two that resembled other developer-tool logos.
- [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]]: level-2 tabs are part of the URL; level-3 switches are local state and are not deep-linkable.
- Presentation changes must not change behaviour: no changes to data flow, API calls or route contracts, and every capability stays reachable.
- UI tests assert on rendered component output (`renderToStaticMarkup` in `tests/ui-modules.test.ts`, `tests/overlay-toast.test.ts`, `tests/report-problem.test.ts`); check them when changing rendered labels or ARIA attributes. `tests/practice-metrics.test.ts` and `tests/ide-extensions.test.ts` also match label text, and `tools/verify-ide-e2e.mjs` types command names into the palette.

## How it is verified
- UI work is checked on a second dev server on another port with a read-only copy of the data directory, because the owner's practice server serves the production build and `next build` would rewrite it underneath. The browser script lets only GET requests through, so nothing is written and no model call starts. The typefaces (DM Sans, Manrope) load from Google Fonts through the `@import` at the top of `app/globals.css` and set every text width, so the script lets those two font hosts through and aborts every other outside request; a screenshot without them measures a different layout.
- The pass is written up as an agent skill in `.agents/skills/ui-polish/` (`SKILL.md`, the rules digest and probe definitions under `references/`). Its `scripts/` hold the walkthrough (`walk.mjs`, with the page list in `pages.mjs`), `summary.mjs`, `compare.mjs` for baseline against after, `crop.mjs` and a template for fixture states. The skill's default sandbox is the contributor one from `CONTRIBUTING.md` (`npm run dev:test`) with an empty data folder inside the worktree, and it refuses port 4318. The project procedure lives in `.agents/ui-polish.md`. The unified skill selects visual references as needed and applies the standalone writing skill to UI copy.
- A walkthrough visits every route in `lib/routes.ts` by URL at 1440, 1024 and 760px and records page height, internal scroll regions, horizontal overflow, clipped elements, text below 12px (including SVG text at rendered size) and console errors. The walkthrough waits for the app state request and for late-mounting views (reflection workspace, Advent of Code day, `/ide`) before it measures, because under load a page can still be showing Today with zero counts. States the walkthrough cannot reach (open menus, populated lists where the data is empty, error and loading states) are rendered with fixtures.

Today and onboarding text actions keep at least 24px of clickable height, including in the compact layout.

**Loading.** Keep navigation and available controls usable while each independent read resolves. Use `LoadingRows` for form sections and match the existing layout for statistics, meters and list rows. Decorative shapes pulse only after 240ms and stay still under reduced motion. Show real zeroes only after a successful read. Keep existing results visible while updating a search. Check the transition with the guarded loading example in the UI polish procedure.
