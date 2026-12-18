# Design rules

The rules every Cue2Code screen is held to, with the file that records each one. This file is a digest. When it disagrees with a source, the source wins and this file gets fixed in the same change.

**Sources**

| Short name | File |
| --- | --- |
| tokens | `app/globals.css`, the `:root` block and the base rules under it |
| mantine | `app/mantine.css` and the theme in `components/app-provider.tsx` |
| conventions | `.doctrack/concepts/ui-density-and-navigation-conventions.md` |
| ramp decision | `.doctrack/decisions/chose-near-neutral-ramp-and-single-accent.md` |
| sixth pass | `.doctrack/decisions/chose-two-view-ai-settings-and-inline-bridge-notices.md` |
| docs pages | `.doctrack/decisions/chose-app-tokens-and-two-views-for-docs-pages.md` |

Read the conventions note in full before a pass. It is longer than this digest and it is the one that gets updated.

## The rule that ties it together

**The chrome is neutral and quiet. Colour means selection, the primary action, a status or a data series.** (ramp decision)

The direction is settled: polish, not redesign. Keep the layout, the typefaces and the mint accent, and fix only what an audit finds.

## Colour

One ten-step near-neutral ramp (tokens). New UI takes every surface, border and text colour from it and never adds a neutral literal.

| Token | Value | Use |
| --- | --- | --- |
| `--well` | `#0f1112` | Sidebar and recessed areas |
| `--bg` | `#131516` | Page background |
| `--panel` | `#1a1d1f` | Cards and panels |
| `--panel-hover` | `#222526` | Hover: a neutral step, never a tint |
| `--panel-active` | `#2b2e2f` | Pressed and selected surfaces |
| `--line` | `#333637` | Borders |
| `--line-strong` | `#4a4e50` | Borders that must be seen |
| `--muted` | `#909497` | Third text role: captions, placeholders |
| `--text-2` | `#bbbec0` | Second text role: supporting text |
| `--text` | `#e6e8e9` | First text role |

- Three text roles only: `--text`, `--text-2`, `--muted`.
- `--mint` (`#b8eacb`) is the one accent: the selected item, the primary button, links and positive status. It does not colour progress bars, decorative icons, section headings or hover states.
- `--red` (`#ff9fa2`), `--amber` (`#e8c48b`) and `--blue` (`#8cc2ff`) carry a status or a data series. A new hue needs a meaning.
- No washes, hue gradients or glows. Progress bars and share bars are neutral (`--text-2`).
- `packages/workbench/src/workbench.css` reads the same ramp through `--wb-*` aliases with literal fallbacks, so the package stands alone.

### Site-wide 35-theme system and WCAG AA contrast contracts

- **Theme scoping & mixed UI/editor isolation:** Non-default themes (`34` built-ins outside `c2c-dark`) apply `--wb-*`, host (`--bg`, `--panel`, `--mint`, `--red`, ...), and Mantine tokens to `documentElement` alongside `data-wb-theme="<id>"` and `data-wb-scheme="light"|"dark"`. Standalone IDE and problem workbenches apply their own `[data-wb-theme]` / `[data-wb-scheme]` independently so light-dashboard / dark-editor (and reverse) combinations stay isolated. Default `c2c-dark` leaves `data-wb-theme` unset so base dark tokens remain unchanged.
- **Guaranteed semantic contrast surfaces:** `resolveWorkbenchThemeTokens` guarantees `>= 4.6:1` WCAG AA contrast for `--wb-accent`, `--wb-danger`, `--wb-warn`, and `--wb-info` against `--wb-page`, `--wb-bg`, and `--wb-well` ONLY. Do not pair semantic foreground colors (`.danger`, `.quietDanger`, active light buttons, status text) with `--wb-raised`, `--wb-active`, or `color-mix()` washes toward the foreground hue—many themes fail AA on raised/tinted backgrounds, especially on `:hover`.
- **Mantine v9 selector & autoContrast rules:** Mantine `<Button>` without an explicit `variant` prop omits the `data-variant` attribute and injects inline `style="--button-color: ..."`. Theme overrides for filled buttons must match `:is([data-variant="filled"], :not([data-variant]))` and set `--button-bg`, `--button-hover`, and `--button-color` alongside `background` and `color`. Likewise, `.mantine-InputWrapper-required` (`*`) defaults to Mantine's fixed red (`#e03131`/`#fa5252`) and fails AA unless overridden to `var(--red)`.

## Type

- Families: DM Sans for text (`--font`), Manrope for headings (`--heading`). They load from Google Fonts through the `@import` on the first line of `app/globals.css`.
- **Sizes: 12, 13, 14, 17, 20, 24, 28, 34 and 44px.** Nothing under 12px, including SVG text at its rendered size. A size written in a `font:` shorthand counts. Fluid sizes (`clamp()`, `vw`) are not used for text, because they land between steps.
- Named steps (tokens): `--type-page-title` 34px, `--type-section-title` 17px, `--type-card-title` 14px, `--type-body` 14px, `--type-caption` 12px.
- **Weights: 400 and 500.** Hierarchy comes from size and colour, not from weight, capitals or tracking. `strong`, `b` and `th` are 500 (tokens). The Mantine theme sets `fontWeights.medium` and `headings.fontWeight` to `"500"` (mantine); without them a `Title` asks for 700.
- 600 is kept on purpose in a few rules: the wordmark, dialog titles, avatar initials and onboarding step numbers (sixth pass). The walk reports them under `heavy`; they are not findings.
- Headings have normal tracking (`h1` is -0.01em). No uppercase labels.
- `body` sets tabular figures so data aligns; headings and paragraphs opt back to proportional.
- Mantine `Badge` is a quiet tag: 12px text, 20px tall at `xs` and `sm`, `--radius-sm` corners, weight 500, no uppercase (mantine).

## Copy

- **Sentence case** for every label, tab, button and heading. Names keep their capitals: features (Question Review, Reference Help), presets ("Best Balance (Default)"), products and languages.
- **Concise navigation and page titles:** top-level sidebar destinations and page titles use minimal, plain nouns matching their route (`Today`, `Puzzles`, `Progress`, `Agents`) without redundant qualifiers (such as "Collected" or "My").
- No exclamation marks. Counts are not zero-padded and use real singular and plural forms ("1 run", "8 runs"), written as words ("6 stars").
- A duration of a minute or more reads as timecode (`17:07`), from `formatTimecode` and `formatDuration` in `lib/timecode.ts`. Shorter measured durations keep their unit (`271ms`, `24.7s`). Timebox settings in whole minutes stay "20 min".
- A rating reads once, as value ± uncertainty ("1017 ± 121").
- People see names, not ids: "JavaScript", "C++", "Python 3.14".
- Explanatory copy lives in a footer disclosure ("About these logs"), not above the content. An option's explanation lives in the option, as a second line in the dropdown.

## Icons

- lucide only, stroke 1.5 (the `.lucide` rule in tokens). Sizes: 16 by default, 14 in dense rows, tabs and inline text, 20 in empty states.
- No Sparkles for "AI". The coach is `MessagesSquare`, an assistant or agent is `Bot`, a stage or audit step is `ListChecks`.
- Pass, fail and starred are icons with an `aria-label`, never typed ✓ ✗ ★.
- A button's trailing icon says what the button does: `ArrowRight` goes to another page in the app, `ArrowUpRight` opens a new tab, `RotateCcw` checks or loads again. A list row that opens its record ends with `ChevronRight`.
- A link that opens a new tab ends with `ArrowUpRight` at 14px (class `inline-link-icon`), never a typed "↗".

## Spacing, radii and motion

- Spacing sits on the 4px grid: `--space-1` to `--space-6` (4, 8, 12, 16, 20, 24px), `--space-8` (32px), `--space-10` (40px). 6 and 10px are allowed inside small controls. Panels use `--panel-padding` (24px) or `--panel-padding-compact` (16px).
- Page frame: `--page-max-width` 1400px, `--page-gutter` 44px, `--page-pad-top` 40px, `--page-pad-bottom` 60px.
- Radii: `--radius-sm` (6px), `--radius-md` (8px), `--radius-panel` (16px). Chips and badges use `--radius-sm`, not pill corners.
- One easing curve, `--ease`, and 120ms for hover and focus changes. Transitions never animate layout properties.
- A control answers hover with a surface step, a text link with an underline, and nothing gets both. Every `<a>` inherits the underline from `a:hover` in `app/globals.css`, so a link drawn as a control (a button, menu item, nav row, chip or card) is named in the list right after that rule, or sets `text-decoration: none` in its own hover rule.

## Status and data marks

- A data series is a dot in the series colour followed by its label, never a coloured pill (conventions, docs pages).
- A view shows each status once, and each action once (conventions, "One control per action, one line per status").
- Two notices that say the same thing collapse to the more specific one.

## Structure

- **Switch hierarchy, never more than three levels:** sidebar, then `PageTabs` (mirrored in the URL), then `SectionSwitch` inside a tab. Below that, a compact `Select` or a disclosure.
- **Page length:** at 1440px a page is about 1,350px tall or less. Full-height session views never scroll the page; only their panes scroll.
- **Lists are bounded:** the first N rows and "Show all N (M more)" (class `earlier-show-all`), or a scrolling region with a fixed height. A list beside its detail shares one bounded height.
- Repeating records collapse to a one-line summary and expand on demand. Failures start expanded.
- Cards with the same anatomy merge into one card with a row per item.
- **No page overflows horizontally at 1440, 1024 or 760px.** Wide tables scroll inside their own container with a visible edge cue.
- One toolbar per tab: filters left, actions right. A page header holds the title, a one-line description and at most one action row.
- A page that cannot show its content uses `EmptyState` inside a `Panel`: a spinner while checking, the fix as its action otherwise. A page that works with a limit shows one `.inline-notice` row above the content. Neither is a toast; toasts are for events.
- Truncation is allowed only where a `title` or an expanded state recovers the full text.
- Feature code uses the shared primitives in `components/ui.tsx` (`PageHeader`, `PageTabs`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton`, `Button`) instead of raw Mantine buttons or parallel tab components.
- Code under `packages/` cannot import from the host app. Package UI is plain elements with `.wb-*` classes, held to the same tokens and the same 12px floor. A shell rule changed in `app/globals.css` is mirrored in `packages/workbench/src/workbench.css`.

## Confirmation

- A confirmation opens where the action is. `ConfirmButton` (`components/ui.tsx`) swaps the button for "Confirm" and "Cancel" in place.
- A confirmation that needs typing opens inside its row: the prompt on its own line, then the field and the buttons (`.profile-manage-row.confirming` in tokens; sixth pass).

## Conventions the passes apply that no vault note records yet

These were checked against the code on 2026-12-11. If a pass relies on one, add it to the conventions note as part of that pass.

- **A destructive action is red text, with a red-tinted border when the button stands alone.** Seen in `.profile-manage-row .button.profile-delete-confirm` (`color: var(--red)` and a red-tinted border), `.aoc-tree-context-item.danger` and `.settings-card.danger-card`. It is never a filled red button.
- **A status reads as a word; colour accompanies it and is never the only carrier.** A dot and a word, or a quiet tag (`.pill`, Mantine `Badge`) with coloured text.
- **Controls are at least 24px in both directions.** This is the walk's `tiny` probe, and the target size floor in WCAG 2.2 (2.5.8). Links inside a sentence are exempt.
- **Helper sentences and empty-state descriptions end with a period; labels, buttons, tabs and headings do not.** Every `description` string in `components/` ends with one.

## What must not change

Presentation changes must not change behaviour: no changes to data flow, API calls or route contracts, and every capability stays reachable (conventions).

UI tests assert on rendered output (`tests/ui-modules.test.ts`, `tests/overlay-toast.test.ts`, `tests/report-problem.test.ts`), and `tests/practice-metrics.test.ts`, `tests/ide-extensions.test.ts` and `tools/verify-ide-e2e.mjs` match label text. Check them when a label or an ARIA attribute changes.
