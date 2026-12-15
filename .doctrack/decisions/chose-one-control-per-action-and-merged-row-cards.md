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
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose One Control per Action and Merged Row Cards"
summary: "Bring the new surfaces under the conventions by restructuring presentation only (no changes to lib/, API routes, route contracts or storage keys; every capability stays reachable)."
---

# Decision: Chose One Control per Action and Merged Row Cards

> [!abstract] At a glance
> This fourth UI pass eliminated duplicate Run buttons, status footers, and sibling cards across `/ide`, Advent of Code, Settings, Eval Suite, and Agents without altering `lib/`, routes, or storage keys. Similar controls were merged into row cards, props replaced CSS hiding, and charts moved behind level-3 switches.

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
- Language names are readable everywhere ("JavaScript", "C++"). "Cache Offline" became "Install offline" (persisted as `"Installed offline"` via `OfflineAssetManager`).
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
- The three runtime cards merged into `"Editor languages"` (`"N of 6 installed · M of 6 warmed up"`, `"Warm up all"`, separate `Offline` and `Memory` badges plus `Install`/`Remove` and `Warm up` row actions, and `"About these runtimes"` disclosure for Third-Party Runtime Notices).
- Each platform preset's explanation is the second line of its option in the `Select`; the row help is one line.
- The LeetCode `"Extension setup"` disclosure no longer opens by itself when the browser is unsupported.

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
- **Measured result (1440 / 1024 / 760)**: Page heights dropped across Connections, Settings, Evals, Run Overviews, Progress Skills, and Workflows, while `/ide` widened the initial editor column from 643px to 1,036px with zero horizontal overflow, console errors, or sub-12px text.
- **Still above target**: Settings › General, Settings › Connections, Progress › Skills (at 1024/760), Results Matrices, 12-model Run Overviews, and the Agents roster remain taller than target bounds.
- **Known trade-offs**: Run Overviews show one chart at a time, collapsed AoC Files hide `"Fetch input.txt"` one click deeper, two leaderboards still scroll horizontally at 1440px, and Eval Suite tabs wrap at 1024/760.
- **Left for a behaviour change**: Command palette shortcuts in `DefaultWorkbench`, JS document symbols in Outline, Promptbook model copy in `lib/agent-settings.ts`, `lib/eval-suite-store.ts` title counts, AoC history language filtering, and reloaded `"Looking up…"` buttons await logic changes.

> [!info]- Details: measured page heights and deferred items
> - **Measurements**: `/settings/connections` 1,649 -> 1,441 / 2,016 -> 1,655 / 2,518 -> 2,135; `/settings` 1,547 -> 1,473 / 1,712 -> 1,566 / 2,018 -> 1,938; `/evals` 1,538 -> 1,032 / 1,528 -> 1,022 / 1,570 -> 1,063; run Overviews 968–1,293 -> 900–1,196 (1440) and 1,466–1,918 -> 912–1,446 (1024/760); `/progress/skills` 1,380 -> 1,346 (1440); workflow run at 760 2,207 -> 1,347.
> - **Above target**: Settings › General (1,473px), Connections (1,441px) at 1440; Progress › Skills (2,000–2,100px) and Results Matrices (1,290px) at 1024/760; 12-model Overviews (1,506px); Agents roster (1,580px / 1,728px).
> - **Notes**: Input still auto-syncs when connected and `input.txt` is missing; Reference Help and Rating leaderboards scroll inside cards at 1440.
> - **Behaviour backlog**: `/ide` lists Search / Go to Symbol / Settings shortcuts unbound by `DefaultWorkbench`; JavaScript emits no document symbols; `lib/agent-settings.ts` copy still says `"Java 25 or C++23"`; some leaderboard titles from `lib/eval-suite-store.ts` state wrong counts; AoC run history shows all languages; mid-lookup assessment reload combines `"Looking up…"`, Stop, and `"Retry saved question"`.

## Related Documentation
- [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]
- [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]]
- [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]
- [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]
- [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]
