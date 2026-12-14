---
type: decision
status: accepted
date: 2026-12-10
related_features:
  - "[[features/agent-eval-suite]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/leetcode-bridge-and-catalog]]"
  - "[[features/agent-runtime-and-harness]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose the App's Tokens and Two Views for the Public Docs Pages"
summary: "One set of tokens. components/docs/docs.module.css holds no colour literal and no size outside the app's scale."
---

# Decision: Chose the App's Tokens and Two Views for the Public Docs Pages

> [!abstract] At a glance
> Moving `components/docs/docs.module.css` onto `:root` tokens eliminated sub-12px text and off-ramp colour washes across public documentation routes. Splitting `/docs/leaderboards` into `Recommended picks` and `Benchmark explorer` with measured-width SVG charts brought page height into guideline bounds.

## Status
**Accepted** (fifth UI quality pass, 2026-12-10)

## Context
The public docs pages (`/docs`, `/docs/leaderboards`, `/docs/evals`, `/docs/usage`) shipped after the visual polish pass with their own stylesheet, `components/docs/docs.module.css`. A walkthrough of every route at 1440, 1024 and 760px on 2026-12-10 found no page overflow and no console errors anywhere, and found that the docs pages were the only place the conventions in [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]] did not hold:

- The only text below 12px in the app: 315 instances on `/docs/leaderboards` at 1440px (11px tags, 11.5px table headers and model specs). The chart scaled a fixed 760×220 `viewBox`, so its labels rendered at 9.8px at 1024px and 10px at 760px.
- Hard-coded colours outside the neutral ramp; mint, blue, amber and purple washed pills for provider families, gates and counts; mint pass-rate bars.
- Uppercase tracked labels ("DOCS", "DOCUMENTATION"), Title Case headings, ten weight-600 rules, and the sizes 11, 11.5, 12.5, 13.5, 15, 18 and 30px.
- `/docs/leaderboards` was 4,113px tall at 1440px (5,692px at 760px): six role cards, a chart and an unbounded 27-row table on one page.
- The eight benchmarks were a row of chip buttons that wrapped to two rows, a fourth style of switch.
- Arrows typed as text ("Inspect 60 cases ↓"), pill "buttons" inside cards that were already links, "Open Weights", and gate labels written as `False Positive Rate <= 10%`.

The same walkthrough found four leftovers in the workspace: an 11px rule that the earlier floor missed because it used the `font:` shorthand (`.test-area textarea`), "↗" typed after three links, the Sessions list printing the raw phase id ("complete"), and counts written as "run(s)".

## Decision
1. **One set of tokens.** `components/docs/docs.module.css` holds no colour literal and no size outside the app's scale. Surfaces, borders, text, radii, spacing and type come from the `:root` tokens in `app/globals.css`. Tags use the global `.pill`; the bounded table uses the global `.earlier-show-all`.
2. **A provider family is a data series.** It shows as a dot and a label (`Family` in `components/docs/model-leaderboards-client.tsx`), with the same colour in the chart, its legend, the table and the role cards: `--mint` open weights, `--blue` OpenAI, `--amber` Anthropic, `--wf-tone-analysis` Google Gemini, `--muted` other.
3. **Two views, one at a time.** `/docs/leaderboards` puts "Recommended picks" and "Benchmark explorer" behind a level-3 `SectionSwitch`. The "N cases" link on a role card opens the explorer on that role's benchmark.
4. **The workspace's controls.** The explorer uses Mantine `Select`, `TextInput` and `Checkbox`: one `Select` for the eight benchmarks (each option carries its case count), one for the provider family, a search field and a sort `Select`. Sort options appear only where they apply ("Most gates passed" on gated benchmarks, "Highest judge score" on opening, checkpoint and rollout).
5. **The chart draws at its real width.** `SpeedAccuracyChart` measures its container via `useMeasuredWidth` at one SVG unit per pixel (`role="img"`, hover-only points with table parity below).

> [!info]- Details: chart highlight rendering
> - Highlighted point labels render last above the point with a card-colour halo so labels never fall below 12px at narrow viewports.
6. **A bounded table of figures.** 12 rows, then "Show all N (M more)". Figure columns align right. Gates read as plain `5/5` text, mint when every gate passed and amber otherwise. The pass-rate bar is neutral. A row's metrics wrap between metrics and never inside one.
7. **Labels are fixed where they are written.** Gate labels are sentence case with ≤ and ≥ in `tools/export-eval-snapshot.ts` and in the published `data/eval-benchmarks.json`; `PROVIDER_FAMILY_LABELS` reads "Open weights"; counts in the Eval suite and the provider connection test use real singular and plural forms.
8. **The docs pages follow the app's copy rules.** Sentence-case headings and navigation, brand-first tab titles ("Cue2Code · Docs · Model leaderboards"), and the Settings labels quoted in `/docs/usage` match the labels the app shows.
9. **Workspace leftovers.** `.test-area textarea` renders at 12px and external links end with 14px `ArrowUpRight` (`inline-link-icon`). `SESSION_PHASE_LABELS` moved to `components/practice-library.tsx` (`"Completed"`, `"Paused"`, `"Coding"`), shared with workspace tab titles.

## Alternatives considered
- **Restyle the leaderboards page and keep it as one page.** Rejected: restyled, with the table bounded to 12 rows, it still measured 2,773px at 1440px, twice the page-length guideline. The two halves answer different questions (which model to pick, and how every model scored).
- **Separate routes for the two views.** Rejected: level-3 switches are local state everywhere else in the app, and nothing links to one view from outside the page.
- **Keep a chip per benchmark.** Rejected: eight chips wrap at 1024px and add a fourth style of switch below the three the app allows. A `Select` holds eight options in one row and leaves room for the case count.
- **Keep coloured pills for provider families.** Rejected: mint is reserved for selection, primary actions, links and positive status, and washes were removed in the polish pass. A family is a series, and series are marked by a dot in the series colour, as in a chart legend.
- **Keep the scaled chart.** Rejected: a scaled `viewBox` shrinks text with the viewport, which is how the 9.8px labels happened.
- **Make every chart point focusable.** Rejected: that puts up to 27 tab stops in front of a table that lists the same figures.
- **Let the model spec wrap so the table fits at 1024px.** Rejected: rows grew to three lines (70px) and the columns still needed more than the 670px available. The spec stays on one line and the table scrolls inside its card at 1024 and 760px, as wide tables do elsewhere.
- **Tidy the gate labels in the component.** Rejected: the exporter writes them, so a mapping in the component would drift the next time a gate is added.

## Consequences
- `/docs/leaderboards` at 1440px went from 4,113px to 1,261px (Recommended picks) and 1,684px (Benchmark explorer). Text below 12px on the docs pages went from 315 instances to none, at all three widths.
- The explorer view is still about 330px over the page-length guideline: a chart and 12 two-line rows. Fewer rows would break the 12-row convention the other leaderboards use.
- At 1024 and 760px the last two table columns are reached by scrolling the table sideways.
- Re-running `tools/export-eval-snapshot.ts` keeps the new gate labels. Benchmark descriptions still come from `lib/eval-suite-store.ts` and are shared with the in-app Eval suite.
- No test asserted the changed labels. `npm test` (595) and `npm run leetcode:test` (33) pass.
- New docs UI is expected to use the tokens and the shared controls; a new colour literal or a size outside the scale in `docs.module.css` is a regression.
