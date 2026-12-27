# Measurements

What the walk records for each render, how each number is taken, and how to read it. The probe is `measure()` in `scripts/lib.mjs`; keep this file and that function in step.

A render is one page at one width. The viewport is 900px tall and the screenshot is the full page.

## The probes

| Field | Definition | Target |
| --- | --- | --- |
| `docHeight` | `document.documentElement.scrollHeight` | See page length below |
| `mainScrollHeight` | Scroll height of `.app-main`, the workspace's main column. Absent outside the shell (docs, `/ide`, the not-found page). | At 1440px, about 1,350px or less |
| `pageOverflowX` | The document is more than 1px wider than the window. | Never, at any width |
| `clipped` | Elements whose content is wider than their box by more than 1px while `overflow-x` is not `auto` or `scroll`, and that are not inline. The label ends with `[title]` when the element has a `title`. | None without `[title]` |
| `sideways` | Elements that do scroll sideways at this width: label, visible width, content width. | Expected for wide tables; each needs a visible edge cue |
| `scrollers` | Regions over 80px tall that scroll vertically inside the page by more than 40px. The five tallest. | Informational: a page locked to the viewport hides its length here |
| `smallText` | Visible text nodes rendered under 12px (the comparison is against 11.95). SVG text is scaled by its transform, so a shrunken `viewBox` counts. | Zero |
| `heavy` | Visible text with a computed weight over 500, grouped by weight and class. | Only the listed exceptions |
| `offScale` | HTML text whose size, rounded to 0.1px, is not 12, 13, 14, 17, 20, 24, 28, 34 or 44, and any text with `text-transform: uppercase` (prefixed `upper`). SVG text is not checked against the scale. | Only the listed exceptions |
| `families` | Count of text nodes by first font family. | DM Sans and Manrope, plus a monospace family for code |
| `tiny` | Links, buttons, summaries, selects, inputs and elements with a button, tab or menu-item role that are under 24px wide or tall. Inline links are skipped. | See below |
| `contrast`, `contrastTotal` | Visible HTML text failing WCAG AA contrast (`4.5:1` normal text, `3.0:1` large text) after compositing alpha backgrounds up the tree. Skips Monaco, xterm, disabled controls and pending slots. | Zero |
| `occluded` | Visible interactive controls whose center hits a `fixed` or `sticky` overlay (excluding toasts and Next dev portals) when tested with `elementsFromPoint`. | Zero |
| `rootTheme`, `wbTheme` | Active `data-wb-theme` on `documentElement` and `.wb-workbench` (`null` on default `c2c-dark`). | Matches requested `--theme` |
| `errors` | Uncaught page errors, console errors, and every response of 400 or more with its method and path. Lines caused by the read-only guard are dropped. | Zero |
| `blockedWrites` | Requests other than GET and HEAD that the page sent while loading, each answered 409 by the guard. | Usually none on load |
| `status`, `finalPath` | HTTP status of the navigation, and the path the page ended on. | 200, and the path asked for |
| `readyOk` | The page's late-mounting view was found. | `true` |
| `bridgeGate` | The page is showing "Open extension setup", the state of the problem list and Advent of Code when no browser extension answers. | Expected without `--bridge` |
| `toasts` | Text of the toasts on screen. They are hidden for the screenshot. | Informational |

The Monaco editor and the terminal are skipped by every probe; they size their own text.

## Reading the numbers

**A height of exactly 900.** Either the page locks to the viewport, which is right for session views and for short pages, or it was captured before it loaded. The summary table shows every height, and under "check by eye" it names the pages outside the workspace shell that are exactly one viewport tall. Open the screenshot; a page still showing "Loading…" or Today with zero counts was captured too early. Walk that page again on its own with `--only =name`.

**The first walk after a server start is slow and can be wrong.** The dev server compiles each route on first request. Take the baseline after one warm-up walk, or walk twice and keep the second. Two walks of unchanged code should agree on every probe; if they do not, the difference is noise and the baseline is not ready.

**"The page reloaded N times while loading."** The dev server was recompiling and reloading the page in a loop. The scripts end that page after five reloads instead of waiting it out. Stop the walk, let the server go quiet (or restart it), and run again.

**Sandbox mode refuses two requests.** `GET /api/library` and `GET /api/data` answer 400 in the sandbox ("Practice library is unavailable in test mode."). Progress › Sessions and Settings › Data render without their lists, and the two failed requests appear under `errors` in the baseline and the after walk alike. Their populated layouts are fixture states.

**Fonts decide every width.** The walk lets the two Google Fonts hosts through for that reason. A walk taken offline falls back to system fonts and measures a different layout: `families` shows it at once.

**`clipped` with `[title]`** is truncation that a tooltip recovers, which the rules allow. Without `[title]`, open the screenshot: it is either real clipping or a decorative element larger than its box.

**`heavy` and `offScale` exceptions.** Weight 600 is kept on purpose for the wordmark, dialog titles, avatar initials and onboarding step numbers. Avatar initials are also uppercase. Anything else in these lists is a finding.

**`tiny` in dense data.** Heatmap cells and chart points are marks, not controls to aim at; they need a tooltip and keyboard access, and they dominate the count on pages that have them. Read the rest of the list: text buttons, disclosures and checkboxes under 24px are findings.

**`sideways` is not `clipped`.** A table that scrolls inside its own container is the intended behaviour at narrow widths. Check that the edge cue is visible in the screenshot.

**An empty sandbox is short.** Most pages show their empty state. Length, bounded lists and list-and-detail layouts only show with records, so those are checked in the state script with fixtures.

## The widths

1440, 1024 and 760px, the three widths the conventions note names. Page length is judged at 1440. The stylesheet's breakpoints fall between 1180 and 600px, so 1024 and 760 each catch a different set of folded layouts. Pass `--widths` to add one when a change touches a breakpoint the three do not cross.

## Before and after

Every pass starts with a baseline walk on the unchanged branch and ends with a walk on the changed one, compared with `scripts/compare.mjs`:

- No probe may be worse than its baseline on any render.
- A height change over 40px needs a reason in the report (content moved, a list became bounded, a notice was added).
- A page that appears only in the baseline was lost. A page that appears only in the after walk is new and gets its own screenshot review.
- When the after walk was filtered with `--only`, pass `--partial` so the pages it skipped are not counted as lost.

Use `--strict` to fail on regressions or incomparable pairs. Even a partial run needs at least one matched render and a baseline for every page in that subset. Compare one report per run. Duplicate keys, changed roles, different URLs or destinations, different status codes and failed or unready pages invalidate the comparison. Check the requested cases and intended routes manually too. A pair of identical login redirects can still hide a missing screen.

## What the walk cannot see

Open menus, dialogs, confirmations, loading and error states, signed-in and signed-out bridge states, and populated lists in an empty sandbox. Those come from a state script (`scripts/states.example.mjs` is the template). Hover-state contrast (`measureHoverContrast` in `lib.mjs`) and alternative themes (`--theme` on `walk.mjs` or the multi-theme sweep in `scripts/themes.mjs`) must be triggered explicitly rather than assuming default `c2c-dark` passes everywhere. Colour, alignment, rhythm, copy and icon choice come from reading the screenshots. The numbers find defects; they do not find a page that is correct and still looks wrong.
