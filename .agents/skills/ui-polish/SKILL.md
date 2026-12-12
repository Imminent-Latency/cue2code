---
name: ui-polish
description: >
  Activate when asked for a UI quality pass, a polish pass, to "unslop" the
  app, or to check new or changed screens against the design rules. Runs two
  steps in order. First a measured walk of every route at 1440, 1024 and 760px
  on an isolated sandbox, with fixture states, screenshot review, fixes and a
  second walk compared against the baseline. Then the unslop skill in polish
  mode, with the direction already chosen. Presentation only: behaviour, data
  flow and routes do not change.
metadata:
  version: "1.0"
---

# UI Polish Skill

New screens ship faster than they get looked at as a whole. This pass is how the app catches up: measure every page, fix what the numbers and the screenshots show, then audit the visual layer against a direction that is already settled.

One run = sandbox → baseline → states → review → fix → compare → unslop → compare → checks → docs → report.

The pass has two steps and they stay in this order. Step 1 fixes structure: length, overflow, clipping, size, weight, targets. Step 2 fixes the surface: spacing, colour, icons, copy, type, details. Polishing a page that still overflows wastes the polish.

## Read first

- [references/design-rules.md](references/design-rules.md): the rules, with the file that records each one.
- [references/measurements.md](references/measurements.md): what each number means and how to read it.
- `.doctrack/concepts/ui-density-and-navigation-conventions.md`: the full conventions note. It is the one that gets updated at the end.
- [../unslop/SKILL.md](../unslop/SKILL.md): the skill step 2 follows. It is a vendored copy; do not edit it.

## Guardrails

These hold for the whole run.

1. **Work in your own worktree and your own sandbox.** Follow `CONTRIBUTING.md`: a sibling worktree, `npm run setup:dev`, then the sandbox on a free loopback port with a data folder inside the worktree.
2. **Never use a running practice server, its checkout or its data.** A practice session runs the production build with real data on port 4318. `npm run build` in that checkout rewrites the build underneath it. Do not build, start, stop or walk there. The scripts refuse port 4318.
3. **Only GET requests reach the server.** The scripts answer every other request with a 409 in the browser and abort every outside host except Google Fonts. Nothing is written and no model call starts. Every state that needs a write, a signed-in bridge or a populated list is a fixture in the browser.
4. **Presentation changes must not change behaviour.** No change to data flow, API calls or route contracts, and every capability stays reachable. If a fix needs one, stop and say so.
5. **Baseline first.** Walk the unchanged branch before editing anything. A pass without before and after numbers cannot show that it made nothing worse.
6. **Screenshots and reports stay under `.local/`**, which git ignores. Never commit them.

## Preconditions

- The worktree is bootstrapped (`npm run setup:dev` passes).
- Chromium for Playwright is installed: `npx playwright install chromium`.
- You know what the pass is for: the commits or pull requests since the last pass, or the surface named in the request. `git log --stat -- app components packages` narrows it.

## Step 1: UI quality pass

### 1. Start the sandbox

From the worktree root, on a free port (4319 is the contributor default):

```sh
C2C_ENABLE_EVAL_SUITE=1 C2C_DATA_DIR="$PWD/.local/ui-qa/data" C2C_PORT=4319 npm run dev:test
```

Leave it running in its own shell. `C2C_ENABLE_EVAL_SUITE=1` includes the Eval Suite pages; without it they are the not-found page. Check that `http://127.0.0.1:4319/api/state` answers 200 with `"sandboxMode":true`.

A new data folder is an empty sandbox: every page renders, most with their empty state. That is the default and it is enough for the walk. Populated lists come from fixtures in step 3, not from anyone's practice data.

### 2. Walk the baseline

```sh
export QA_BASE=http://127.0.0.1:4319
S=.agents/skills/ui-polish/scripts

node $S/walk.mjs --out .local/ui-qa/warmup     # first walk after a start compiles every route
node $S/walk.mjs --out .local/ui-qa/baseline
node $S/summary.mjs .local/ui-qa/baseline
```

The walk opens every page in `scripts/pages.mjs` at 1440, 1024 and 760px, waits for the workspace state and late-mounting views, takes a full-page screenshot and records one measurement row per render: page height, horizontal overflow, clipped elements, sideways scrollers, text under 12px, weights over 500, sizes off the type scale, font families, targets under 24px, console errors and failed requests.

Options worth knowing:

| Option | Use |
| --- | --- |
| `--only settings,=today` | Page-name prefixes, or `=name` for one exact page |
| `--bridge signed` | Answer as the browser extension, so the problem list and Advent of Code render past their bridge gate. Also `signedout`, `checking`, `listfail`. |
| `--widths 1440,1180` | Other widths |
| `--serial` | One width at a time on a slow machine |
| `--pages <module>` | Another page list |

Without `--bridge` the problem list and Advent of Code show "Cue2Code Bridge not detected" with an "Open extension setup" action. That is a real state and counts as a loaded page (`bridgeGate` in the report). Walk them again with `--bridge signed --only catalog,aoc --out .local/ui-qa/baseline-bridge`.

When a route was added, renamed or removed since the last pass, update `scripts/pages.mjs` in the same change.

### 3. Capture the states the walk cannot reach

Open menus, dialogs, confirmations, loading and error states, bridge states and populated lists. Copy the template and list the states your change touches:

```sh
cp $S/states.example.mjs .local/ui-qa/states.mjs
# edit: the lib.mjs import path, then the STATES list
node .local/ui-qa/states.mjs --out .local/ui-qa/states-baseline
```

The template shows the four ways to reach a state: a bridge mode, a GET response rewritten on its way to the page, a GET answered with a fixed status, and an interaction after the page settles. Fixture data is invented. Do not copy names, code or history from a real data folder into a script.

Page-specific state scripts go stale quickly, so they live in `.local/` and are rewritten per pass. Only the template is tracked.

### 4. Read the screenshots

Numbers find defects. They do not find a page that is correct and still looks wrong. Open every 1440px screenshot, and the 1024 and 760px ones for any page whose layout folds. For a tall page, cut bands:

```sh
node $S/crop.mjs .local/ui-qa/baseline/settings-ai-1440.png .local/ui-qa/crops/settings-ai-a.png 0 900
```

Look for, in this order:

1. Anything cut off, overlapping or scrolling the wrong way.
2. Length: a page far over 1,350px at 1440px, a list with no bound, a detail panel that grows the page.
3. More than three levels of switching, two toolbars, the same action or status twice.
4. Alignment: columns of figures, icons and labels on one line, equal things with equal sizes.
5. Copy: Title Case, a missing or extra period, ids shown as names, a label that changed meaning at a narrow width.
6. States: an empty state without a way forward, an error as a toast where the page cannot work.

### 5. Fix

Write the findings as a list before fixing: where, what, the rule. Then fix each at the right level:

- A token or a base rule when the defect is everywhere.
- A shared primitive in `components/ui.tsx` when several pages build the same thing by hand.
- The page's own CSS last.

A shell rule changed in `app/globals.css` is mirrored in `packages/workbench/src/workbench.css`. New CSS takes colours, spacing and radii from the tokens and sizes from the scale. Leave a finding alone when fixing it would change behaviour, and list it under "Left as they are".

### 6. Walk again and compare

```sh
node $S/walk.mjs --out .local/ui-qa/after
node $S/compare.mjs .local/ui-qa/baseline .local/ui-qa/after
```

The comparison lists height changes over 40px, every probe that got worse or better per render, pages gained or lost, and totals. Repeat fix and walk until nothing is worse than the baseline and every height change has a reason. Run the state script again and compare its screenshots by eye.

While iterating, walk only what you touched and compare with `--partial`:

```sh
node $S/walk.mjs --only settings --out .local/ui-qa/check-1
node $S/compare.mjs .local/ui-qa/baseline .local/ui-qa/check-1 --partial
```

The last comparison of the step is a full walk.

## Step 2: unslop, polish mode

unslop is a skill by Damir Sokolovsky, licensed CC BY 4.0 and vendored unmodified from <https://github.com/heydamir/unslop> (see [../unslop/PROVENANCE.md](../unslop/PROVENANCE.md)).

Follow [../unslop/SKILL.md](../unslop/SKILL.md) on the surfaces in scope, with these answers already given. Do not ask the owner for them again.

- **Mode: polish.** The app is "mostly designed with a few signs left". Fix only what the audit finds. Bigger ideas go into the report as suggestions, not changes.
- **Direction: settled on 2026-12-10** and recorded in `.doctrack/decisions/chose-near-neutral-ramp-and-single-accent.md`. Near-neutral ramp, one mint accent, sentence case, weights 400 and 500, DM Sans and Manrope, lucide at stroke 1.5. The chrome is neutral and quiet; colour means selection, the primary action, a status or a data series. Skip the skill's "set the direction and stop" wait, and show the audit in the report instead.
- **Audit first.** Go through `../unslop/references/signs.md` against the after-screenshots from step 1 and list each sign with where it lives. If the audit finds nothing, say so and stop; do not change a good screen to have something to report.
- **Nine passes, in the skill's order:** spacing, colour, icons, copy, type, layout, details, visuals, motion. Finish a pass across the scope before the next. Exact values come from [references/design-rules.md](references/design-rules.md) where it and `../unslop/references/tokens.md` differ, because the app's tokens are the existing brand.
- **At most three check renders.** A render is one run of the walk or the state script over the surfaces in scope. Use `--only`, and `compare.mjs --partial` to read a filtered walk against the baseline.
- **No new visuals.** No generated hero image and no story video unless the owner asks.
- **Stop and ask** only if the audit shows heavy slop in a new surface that the settled direction does not answer, or a fix would need a new hue, a third weight or a new type size.

Then walk and compare once more against the step 1 baseline. The same gate applies: nothing worse, height changes explained.

Every report and pull request description from this step carries the line:

> The polish pass follows the unslop skill by Damir Sokolovsky (CC BY 4.0).

## Checks

Run in the worktree, after the last edit:

```sh
npm run typecheck
npm test
```

Label and ARIA changes can break tests that assert on rendered text; the design rules list them. Run `npm run build` only when the change touches build configuration, and only with the sandbox stopped. If a test fails, show it failing on the unchanged branch before calling it pre-existing.

## Update the docs

1. `doctrack impact <file>` for each changed file, and update the notes it names. Refresh `last_updated`.
2. Add what the pass established to `.doctrack/concepts/ui-density-and-navigation-conventions.md`. A rule the pass relied on that no note records belongs there.
3. A pass that chose between alternatives gets a decision note in `.doctrack/decisions/` with the alternatives and why each was rejected.
4. `doctrack validate <vault-relative-path>` on every note changed.
5. If a rule changed, change [references/design-rules.md](references/design-rules.md) to match.

## Stop the sandbox

Stop the dev server with Ctrl+C in its shell. Then `git status`: only the files you meant to change should show. `.local/` and `next-env.d.ts` are ignored.

## Report

Fill every heading. Write "none" where there is nothing, and say plainly what was not verified. Numbers come from `summary.mjs` and `compare.mjs`, not from memory.

```markdown
## UI polish pass: <what changed since the last pass>

**Scope.** <surfaces walked; the commits or pull requests that prompted the pass>
**Sandbox.** <worktree and branch>, sandbox mode, data folder inside the worktree. Only GET requests reached the server.

### Step 1: UI quality pass

<N> pages x 3 widths = <N> renders, plus <N> fixture states.

| Probe | Baseline | After |
| --- | ---: | ---: |
| Renders that failed to load | | |
| Pages with horizontal overflow | | |
| Text under 12px | | |
| Clipped elements | | |
| Sideways scrollers | | |
| Weights over 500, outside the exceptions | | |
| Sizes off the scale | | |
| Targets under 24px, outside dense data | | |
| Console errors and failed requests | | |
| Tallest page at 1440px | | |

| # | Where | Finding | Fix |
| --- | --- | --- | --- |
| 1 | <page, width, selector> | <what the number or the screenshot showed> | <what changed, in which file> |

**Height changes over 40px:** <page@width, before → after, the reason>
**Left as they are:** <findings not fixed, each with a reason>

### Step 2: unslop, polish mode

**Audit.** <one line per sign, with where it lives; or "No signs found.">
**Direction.** Unchanged: near-neutral ramp, single mint accent, sentence case, weights 400 and 500.
**Passes.** <spacing, colour, icons, copy, type, layout, details, visuals, motion: a line each, "no change" where true>
**Suggestions, not applied:** <bigger ideas the audit raised>
**Check renders used:** <1 to 3>

The polish pass follows the unslop skill by Damir Sokolovsky (CC BY 4.0).

### Checks

| Check | Result |
| --- | --- |
| `npm run typecheck` | |
| `npm test` | <counts> |
| Walk compared with baseline | <nothing worse, or what is worse and why> |
| `doctrack validate` on changed notes | |

**Behaviour.** No change to data flow, API calls or route contracts.
**Docs.** <notes updated; decision note added>
**Not verified.** <what could not be run or seen, and why>
**Decisions to confirm.** <choices the owner may want to reverse>
```

A finding has a place: page, width and selector, or a screenshot and a band. "Left as they are" is not optional.

## Commits and pull requests

Commit and push only when asked. Follow the credit rule in `AGENTS.md`: a `Co-authored-by` trailer for the coding agent on each commit, after a blank line, and the agent named in the pull request description. Keep the unslop credit line in the pull request description as well.

## Files

| File | Purpose |
| --- | --- |
| `scripts/walk.mjs` | The walk: every page at every width, screenshots and `report.json` |
| `scripts/pages.mjs` | The page list. Change it when routes change. |
| `scripts/summary.mjs` | One row per page, then every probe aggregated |
| `scripts/compare.mjs` | Baseline against after; `--partial` for a filtered walk, `--strict` exits 1 when anything is worse |
| `scripts/crop.mjs` | Cut a band out of a full-page screenshot |
| `scripts/states.example.mjs` | Template for fixture states |
| `scripts/lib.mjs` | The read-only guard, the bridge stand-in, settling and the measurement probe |
| `references/design-rules.md` | The rules and their sources |
| `references/measurements.md` | Probe definitions and how to read them |
