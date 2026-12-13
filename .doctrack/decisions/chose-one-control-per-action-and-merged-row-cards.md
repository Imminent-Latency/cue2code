---
type: decision
status: accepted
date: 2026-12-09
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
last_updated: 2026-12-09
tags:
  - doctrack/type/decision
  - doctrack/status/accepted
  - doctrack/audience/agent
aliases:
  - "Decision: Chose One Control per Action and Merged Row Cards"
summary: "Between 2026-12-07 and 2026-12-08 the app gained the modular IDE platform (the workbench moved into packages/workbench, plus packages/ide, packages/agents and a standalone /ide page with Search,..."
---

# Decision: Chose One Control per Action and Merged Row Cards

## Status
**Accepted** (fourth UI quality pass, 2026-12-08)

## Context
Between 2026-12-07 and 2026-12-08 the app gained the modular IDE platform (the workbench moved into `packages/workbench`, plus `packages/ide`, `packages/agents` and a standalone `/ide` page with Search, Outline, Settings and AI Assistant panes, a command palette, a status bar and split editor groups), six practice languages on every picker and status surface, an Advent of Code run-configuration popover, Promptbook chat bubbles with an auto-sizing composer, reflection leave actions, and platform presets in Settings. None of it had been checked against [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]. Measured at 1440px wide before the pass:

- `/ide` showed Run twice (toolbar and terminal), diagnostics twice (editor footer and status bar, and the status bar always read "0 errors"), language ids in capitals ("JAVASCRIPT", "CPP"), a Settings pane open by default at 350px, and extension-pane text at 11px. At 1024 the file tree stacked on top of the editor.
- The Advent of Code day page showed three run controls at once: Run in the toolbar, a run-configuration button in the editor header and Run in the terminal bar; "Fetch input.txt" appeared twice.
- `/settings/connections` had grown from 1,342px to 1,649px: three separate cards for editor runtimes (Java, C++23, and one card for Python, JavaScript, TypeScript and Rust), each with a three-line description, two status paragraphs and its own button.
- `/evals` had grown from 1,094px to 1,538px: the auditor leaderboard now lists 27 models at full length and its last column was cut off at the card edge. Run Overviews were 1,466 to 1,918px at 1024 and 760 because their charts stack below 1080px.
- A selected workflow run at 760 was 2,207px; the new event-detail sections (thinking summary, replies, error blocks) had unpadded text, their own card styling and no height limit.
- The reflection timeline cut its rightmost marker in half and ended its chip strip on a sliced chip; the conversation opened about 50px short of its end.
- Ten text nodes per width rendered below 12px across the walkthrough.

## Decision
Bring the new surfaces under the conventions by restructuring presentation only (no changes to `lib/`, API routes, route contracts or storage keys; every capability stays reachable). The rule that ties most of it together: **a view shows each action and each status once, and things built the same way share one container.**

**Standalone IDE** ([[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench]])
- Run lives once, in the toolbar, next to the language select; the terminal omits its own (`TerminalPane showRun={false}`) and keeps Stop, Clear and Enter-to-run.
- One status line: the global status bar now receives live diagnostics and shows the engine's own text; the editor footer is omitted (`EditorSurface showStatus={false}`). The always-on "Online (Cache Ready)" item was removed; an "Offline" warning shows only while offline.
- First visit: the right dock starts collapsed (each extension already asked for that; the preset was dropping `defaultCollapsed`), split initials are left 24 / right 78, and below 900px the left dock starts collapsed too.
- Language names are readable everywhere ("JavaScript", "C++"). "Cache Offline" became "Save Offline".
- Settings pane: two labelled sections with switches and a 380px cap so controls sit beside their labels. Search, Outline, the command palette and the AI Assistant moved from inline styles to `.wb-*` classes at 12px or larger; the assistant uses the same bubble pattern as Promptbook.

**Workbench shell** ([[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]], [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]])
- Hosts change what a pane shows through props (`showRun`, `argsLabel`, `showStatus`), not CSS that hides parts of it.
- A split editor shares one header divided at the same point as the editors below; the split toggle closes the split.
- Tab labels cap at 180px with a `title`; dock tab strips fade at the edge; the explorer context menu fits itself inside the window from its real size.
- `packages/workbench/src/workbench.css` and `app/globals.css` now agree for the shell classes; a shell rule changed in one is mirrored in the other.

**Advent of Code** ([[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]])
- Run and its configuration are one split button in the toolbar, `[Run | entry file ▾]`; the terminal's Run is omitted, so Run appears once and stays visible when the bottom dock is collapsed.
- "Fetch input.txt" stays only in the Files pane footer, beside the file it writes.
- "Reset" became "Reset Main.java" (the current language's starter file), the only control left in the editor header.
- The calendar's separate meta row was removed (its countdown repeated the next day's card); each day card's language pill shows the real language instead of "Java 25" for everything except C++.

**Settings** ([[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]])
- The three runtime cards became one "Editor languages" card: a status line ("N of 6 languages ready"), "Warm up all", one row per language (state, one line of detail with the full text in a `title`, its own "Warm up"), and the long explanations plus the Third-Party Runtime Notices link behind "About these runtimes".
- Each platform preset's explanation is the second line of its option in the `Select`; the row help is one line.
- The LeetCode "Extension setup" disclosure no longer opens by itself when the browser is unsupported.

**Eval Suite** ([[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]])
- Leaderboards show 12 rows, then "Show all N (M more)"; headers wrap before their thresholds so the table fits its card, and scrolls inside it with an edge cue when it cannot.
- Run Overview charts show one at a time behind a level-3 switch (Pass rate / Failures / Latency vs tokens / Rollout outcomes) at every width.
- The judge rationale folds into a "Full rationale" disclosure at 12px.

**Agents hub** ([[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]])
- Event-detail sections are flush blocks with one side padding; replies, thinking summaries, code and JSON stop at 280px.
- Below 700px the stacked list and detail keep bounded heights (list capped at 300px).
- Usage follows the Workflows toolbar pattern, with its description in an "About these totals" footer disclosure.

**Reflection, Promptbook, shell** ([[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]], [[components/assessment-and-recording/timeline-markers-and-replay|Timeline Markers and Replay]], [[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]], [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]], [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]])
- Timeline markers keep 11px from either lane end; a collapsed chip strip hides chips that do not fully fit; the conversation re-checks its scroll position for 2.5 seconds after opening and stops as soon as the learner scrolls up.
- "Was this question review helpful?" moved to the end of the question review.
- The per-reply feedback prompt puts its prompt and buttons on one row whenever both fit and drops the buttons below otherwise. **This replaces the fixed 400px threshold recorded in [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]]**; the 2×2 layout below 300px stays.
- "+ New chat" is the first option in the Promptbook thread switcher; a user bubble's saved code context is a footer line under a divider.
- The generic bridge alert is skipped while the C++23 bridge toast covers the same issue; the engine-error line in the start modal and the pause card is styled as an error with its Retry button at the top right.
- Today shows "—" instead of "00" for its two counts until the app state has loaded.

```mermaid
flowchart TD
    CON[ui-density-and-navigation-conventions] --> DEC[chose-one-control-per-action-and-merged-row-cards]
    PREV[chose-condensed-nested-layouts-over-long-pages] --> DEC
    IDEARCH[chose-modular-ide-platform-architecture] --> DEC
    DEC --> IDE[modular-dockable-workbench]
    DEC --> ES[editor-surface-and-terminal]
    DEC --> AOC[aoc-workbench-ui]
    DEC --> SET[onboarding-and-settings]
    DEC --> EV[evals-dashboard-and-trace-viewer]
    DEC --> HUB[agents-hub-and-diagnostics-ui]
    DEC --> REF[reflection-and-coaching-ui]
    DEC --> PB[promptbook-panel-and-composer]
    class CON,DEC,PREV,IDEARCH,IDE,ES,AOC,SET,EV,HUB,REF,PB internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Keep Run in both the toolbar and the terminal | Run is beside the output | Two primary buttons for one action; on `/ide` and the day page both were visible at once | The toolbar Run stays visible when the bottom dock is collapsed; the terminal keeps Stop and Clear |
| Drop the toolbar Run and keep the terminal's | One button, next to the output | Run disappears when the bottom dock is collapsed | The toolbar is always visible |
| Hide the terminal Run and the editor footer on `/ide` with scoped CSS | No change to shared components | Hidden elements stay in the accessibility tree; the next host repeats the trick | Optional props on `TerminalPane` and `EditorSurface` with defaults that change nothing |
| Keep the run-configuration button in the editor header | Close to the code | A third run control, away from Run; the header also held Reset | It configures Run, so it is the second half of the Run button |
| Keep both diagnostics lines on `/ide` | Familiar from the assessment view | The status bar's copy was stale ("0 errors" beside "1 JS error") | One line fed by the editor's own diagnostics |
| Keep three runtime cards and shorten their text | No restructuring | Still three cards, three buttons and about 500px for one kind of thing | Same anatomy and same kind of action, so one card with a row per language |
| Merge the LeetCode and Advent of Code cards as well | One fewer card | Already rejected in the previous pass: different actions in every state but one | Not re-opened |
| Show the Overview chart switch only below 1080px | Wide screens keep every chart visible | The layout differs by width; at 1440 three-chart modes kept an empty half column and 12-model runs about 450px of blank space | One chart at a time at every width. Reversible: the charts and their data are unchanged |
| Bound leaderboards with an internal scroll region | Constant card height | Hides the "Show all" affordance and nests a scroller inside a horizontal scroller | "Show all N (M more)", as the run list already does |
| Keep the fixed 400px threshold for the feedback prompt | Simple rule | Prompt lengths differ, so a 437px row that needed 445px still wrapped oddly | Wrap by content |
| Icon-only dock tabs when a dock is narrow | Every tab stays visible | A second tab style; the strip already scrolls and the rail lists every pane | Edge fade, matching the editor tab strip |
| Copy the explorer, tab-strip, terminal and status rules into `workbench.css` | The package stylesheet would stand alone | About 400 lines kept twice | Left for a decision on which file owns them; the shell note records it |
| Put the radar or the domain table on Progress › Skills behind another switch | Shorter page at 1024 and 760 | A fourth level of switches | Kept; the page is 1,346px at 1440 |

## Consequences
- **Measured result (1440 / 1024 / 760)**: `/settings/connections` 1,649 → 1,441 / 2,016 → 1,655 / 2,518 → 2,135; `/settings` 1,547 → 1,473 / 1,712 → 1,566 / 2,018 → 1,938; `/evals` 1,538 → 1,032 / 1,528 → 1,022 / 1,570 → 1,063; run Overviews 968–1,293 → 900–1,196 at 1440 and 1,466–1,918 → 912–1,446 at 1024 and 760; `/progress/skills` 1,380 → 1,346 at 1440; a selected workflow run at 760 2,207 → 1,347. On `/ide` at 1440 the editor column on a first visit went from 643px to 1,036px. No page overflows horizontally at any of the three widths, no route logs a console error, and no text renders below 12px (11px for uppercase labels).
- **Still above target**: Settings › General (1,473px) and Connections (1,441px) at 1440; Progress › Skills at 1024 and 760 (about 2,000 to 2,100px); Results Matrices at 1024 and 760 (about 1,290px); Overviews of 12-model runs (about 1,506px); the Agents roster at 1024 and 760 (1,580 and 1,728px).
- **Known trade-offs**: on a run Overview only one chart is visible at a time; with the Files dock collapsed on the Advent of Code day page, "Fetch input.txt" is one click further away (the input still syncs by itself when the extension is connected and `input.txt` is missing); two leaderboards (Reference Help, Rating) scroll a little inside their card at 1440; the five Eval Suite tabs still wrap onto two rows at 1024 and 760.
- **Left for a behaviour change**: the `/ide` command palette lists shortcuts (Search, Go to Symbol, Settings) that `DefaultWorkbench` does not bind; the JavaScript engine returns no document symbols, so Outline is empty for the JavaScript starter; `lib/agent-settings.ts` still describes Promptbook as "Java 25 or C++23" (overridden in the Settings UI only); some leaderboard titles from `lib/eval-suite-store.ts` state wrong model counts; Advent of Code run history is not filtered by language; a live assessment reloaded mid-lookup shows "Looking up…", Stop and "Retry saved question" together.

## Related Documentation
- [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]
- [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]]
- [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]
- [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]
- [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]
- [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- [[features/advent-of-code-workbench|Advent of Code Workbench]]
- [[features/agent-eval-suite|Agent Eval Suite]]
- [[features/editor-and-languages|Editor and Languages]]
