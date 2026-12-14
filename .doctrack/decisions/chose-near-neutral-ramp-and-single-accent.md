---
type: decision
status: accepted
date: 2026-12-10
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/editor-and-languages]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/agent-eval-suite]]"
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose a Near-Neutral Ramp and a Single Accent"
summary: "Polish, not redesign: keep the layout, the typefaces (DM Sans, Manrope) and the mint accent, and fix only what the audit found."
---

# Decision: Chose a Near-Neutral Ramp and a Single Accent

> [!abstract] At a glance
> Keeping existing layouts, typefaces, and `--mint` accents, this pass replaced ad-hoc teal literals, uppercase tracking, bold weights, and decorative gradients with a unified near-neutral token ramp. Colour is reserved for active selection, primary actions, status feedback, and chart series.

## Status
**Accepted** (visual polish pass, 2026-12-10)

## Context
Four UI quality passes had fixed density, navigation and page length. The visual layer had never been audited as a whole. An audit of the running app on 2026-12-10 found a screen that was mostly designed, with these signs left over from generated code:

- Surfaces read as dark teal (`#101619` and neighbours), and the stylesheets held 607 distinct colour values, 213 of them text colours.
- Mint was used for about 90 text rules, every progress bar, hover washes and several decorative icons, so it no longer marked anything.
- Decorative washes and gradients: the recommendation card, the logo tile, the significant-KPI card, the verdict banner, completed Advent of Code days, cyan-to-mint bar fills.
- Headings at weight 650 with -0.04em tracking; 27 uppercase tracked label rules; 26 font sizes and 8 weights; text as small as 6px in overridden legacy rules.
- Title Case in the Eval Suite, Progress › Skills and `/ide`; zero-padded counts ("07"); an exclamation mark and a "to unlock" hint; the rating shown twice on Today; the breadcrumb "Agents › Agents".
- The Sparkles icon standing for "AI" in nine files; ✓, ✗ and ★ typed as text in 21 places; 13 icon sizes at the default 2px stroke.
- 194 off-grid pixel values, 36 pill-shaped chips and ten corner radii.

Nothing structural was wrong: no gradient text, glows, emoji, catch-all transitions or looping decoration.

## Decision
Polish, not redesign: keep the layout, the typefaces (DM Sans, Manrope) and the mint accent, and fix only what the audit found. The rule that ties it together: **the chrome is neutral and quiet; colour means selection, the primary action, a status or a data series.**

**Colour** ([[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]])
- One ten-step near-neutral ramp in `app/globals.css` `:root`: `--well` `#0f1112`, `--bg` `#131516`, `--panel` `#1a1d1f`, `--panel-hover` `#222526`, `--panel-active` `#2b2e2f`, `--line` `#333637`, `--line-strong` `#4a4e50`, `--muted` `#909497`, `--text-2` `#bbbec0`, `--text` `#e6e8e9`. It keeps a trace of the old cool tint (hue 230, chroma at most 0.006).
- Three text roles: `--text`, `--text-2`, `--muted`. Every neutral literal in `app/globals.css`, `app/mantine.css` and `packages/workbench/src/workbench.css` was mapped to a ramp token by lightness band. Distinct colour values fell from 607 to 354; what remains is status colours, chart series and syntax colours.
- `packages/workbench/src/workbench.css` aliases the same ramp as `--wb-*` variables with literal fallbacks (`--wb-bg: var(--panel, #1a1d1f)`), so the package still stands alone.
- Mint (`--mint`) marks the selected item, the primary button, links and positive status. It no longer colours progress bars (now `--text-2`), decorative icons, section headings or hover states (hover is a neutral surface step).
- Washes and hue gradients were removed; the logo tile is a flat bordered square with the glyph in mint. (The glyph has since become the "c squared" mark, where only the 2 is mint: [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]].)
- The Monaco theme (`C2C_DARK_THEME` in `packages/code-editor/src/code-editor.tsx`), the Mantine `dark` palette (`components/app-provider.tsx`) and the PWA manifest colours use the same ramp. Syntax colours and the cursor are unchanged.

**Type**
- Weights 400 and 500; 600 remains in a small number of rules (18 at the time of the pass). Headings are 500 with normal tracking (`h1` -0.01em).
- Sizes fold to 12, 13, 14, 17, 20, 24, 28, 34 and 44px. No rule sets a size under 12px, and the uppercase exception to the 12px floor is gone because no label is uppercase any more.
- Sentence case everywhere. Feature names (Question Review, Reference Help, Debrief Synthesizer, Rating Attribution), preset names ("Best Balance (Default)", "Codex Team (Low)") and proper nouns keep their capitals.
- `body` sets `font-variant-numeric: tabular-nums` so figures align in data; headings and paragraphs set `proportional-nums`, because fixed-width digits in a heading read as gaps ("1 3 domains").
- `formatTimecode` / `formatDuration` (`lib/timecode.ts`) format durations of a minute or more as timecode (`17:07`, `01:06`), shared by `formatDurationMs` (`lib/agent-workflow-graph.ts`), pacing, Agents › Usage, workflows, and agent activity.
- Sub-minute latencies keep units (`24.7s`, `271ms`), timebox settings keep `"20 min"`, Eval suite latency stays in seconds, and revisit reads `"Revisit in editor (+10 min)"`.
- Columns of figures align right in the Eval suite: a leaderboard (`ModeScorecardTable`) carries `is-metrics` and marks its text columns `is-text`; the run list marks its numeric columns `is-num`.
- Counts are not zero-padded. A rating reads once, as value ± uncertainty ("1017 ± 121").

**Icons**
- lucide only, stroke 1.5 (`.lucide { stroke-width: 1.5 }` in `app/globals.css`), sizes 16 (default), 14 (dense rows, tabs, inline) and 20 (empty states).
- Sparkles is not used. The coach is `MessagesSquare`, an assistant or agent is `Bot`, a stage or audit step is `ListChecks`.
- Pass, fail and "has a human label" in the Eval Suite are lucide `Check`, `X` and `Star` through `Mark` and `LabelStar` in `components/evals-view.tsx`, coloured by `.eval-mark.is-ok | .is-bad | .is-label`, each with an `aria-label`.

**Spacing, radii and motion**
- Spacing values sit on the 4px grid, with 6 and 10px steps inside small controls. `--panel-padding` is 24px (was 23) and `--page-pad-top` 40px (was 42).
- Chips and badges use `--radius-sm` instead of pill corners. Pixel radii fold to 4, 6 and 8.
- One easing curve, `--ease: cubic-bezier(0.22, 1, 0.36, 1)` (`--wb-ease` in the package), and 120ms for hover and focus changes. The report picker's highlight no longer animates `left/top/width/height`.

**Verification.** 165 page renders (55 routes at 1440, 1024 and 760px) with no horizontal overflow, no text under 12px and no console errors; page heights within 40px of the measurements taken before the pass. `tsc` clean; 570 of 571 tests pass (after the timecode tests were added), the one failure being `tests/runtime-asset-urls.test.ts`, which reads the staged, git-ignored clangd bundle under `public/runtimes/` and does not touch any file this pass changed.

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|---|---|---|---|
| Keep the teal-tinted surfaces and only reduce the number of colours | Smallest visual change; the tint was familiar | The background itself reads as a colour, so mint stops reading as the accent; people look at these surfaces for hours | The owner chose near-neutral surfaces when asked |
| Fully neutral greys (chroma 0) | Simplest ramp | Flat and slightly warm beside the mint and the blue-leaning syntax colours | A trace of the old hue keeps the surfaces related to the accent at no cost to neutrality |
| Full redesign on the "tech table" direction from the Cue2Code design system artifact | A stronger product character; a mono family for readouts | Touches every layout and component; the audit found light, not heavy, slop | The owner chose polish; the direction is recorded as a suggestion |
| Off-white primary button with mint kept only for selection | Often reads as more deliberate on dark themes | Changes the most recognisable control in the app | Out of scope for polish; mint on the primary action is the existing brand |
| One icon size everywhere (16px) | Strictly one size | 90 icons in dense rows, tabs and inline text were already 14px and 16px crowds them | Two steps (16 default, 14 dense) with one stroke |
| Tabular figures only on named data classes | No effect on prose | Needs every table, stat and readout class listed and kept up to date | Set it on `body` and opt headings and paragraphs out |
| Keep ✓ ✗ ★ as text | No component needed | Renders in the fallback font at a different weight and baseline; not announced to screen readers | Icons from the one set with labels |
| Sentence-case the preset names in `lib/agent-settings.ts` | Fully consistent casing | They are names the eval reports and tests refer to | Treated as names, like the feature names |
| Timecode for every duration, including sub-minute latencies (`00:24.7`) | One format everywhere | Leading zeros add noise to the commonest values; a tenth of a second is the part worth reading in a latency, and Eval suite gates are stated in seconds | Timecode from a minute up, units below |
| Timecode for timebox settings ("Reset to 20:00") | Matches the session clock | Reads as a time of day | Whole-minute settings stay "20 min" |
| Run prettier over every touched file | Uniform formatting | 47 of the 62 changed files were already unformatted at HEAD; formatting them would bury the change in noise | Only files that were clean before were kept clean |

## Consequences
- New UI takes colours from the ramp tokens and never adds a neutral literal; a new hue needs a meaning (status or series).
- A label that needs emphasis gets size or colour, not weight, capitals or tracking.
- Text assertions in `tests/practice-metrics.test.ts` and `tests/ide-extensions.test.ts` and the labels typed by `tools/verify-ide-e2e.mjs` follow the sentence-case strings.
- **Known trade-offs**: progress bars are neutral, so a full bar no longer looks "rewarding"; the status text beside it carries the meaning. Icon sizes use two steps instead of one. Legacy base rules that used to set 6 to 11px now say 12px; every rendered size was already 12px or larger through later rules, so the walkthrough shows no change.
- **Settled for now**: the `</>` glyph in the brand tile was replaced by a placeholder logo mark, see [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]].
- **Open**: the "tech table" system stays unadopted; the owner wants to see variations first.
