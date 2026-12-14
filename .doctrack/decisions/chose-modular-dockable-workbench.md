---
type: decision
status: accepted
date: 2026-12-05
related_features:
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/editor-and-languages]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/assessment-and-recording]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Modular Dockable Workbench"
summary: "Build a unified, preset-driven modular workbench (components/workbench/, lib/workbench-layout.ts) shared across LeetCode and Advent of Code, paired with IntelliJ-style Monaco gutter runnable icons (lib/runnable-lines.ts)."
---

# Decision: Chose Modular Dockable Workbench

> [!abstract] At a glance
> LeetCode assessments and Advent of Code workspaces share one preset-driven dockable workbench (`WorkbenchShell`) whose panes stay mounted across tab switches. Runnable entry points appear as Monaco gutter icons (`lib/runnable-lines.ts`) rather than crowding file tree rows.

## Status
**Accepted**

## Context
Cue2Code hosts multiple coding environments that share the same core primitives—Monaco editing with Java 25 / C++23 LSPs, Promptbook reference chat (`JavaHelpChat` / `AocHelpChat`), problem statements, test/submission tabs, and multi-file disk workspaces (Advent of Code 2026)—but differ in which tools should be active:
- **Timed LeetCode Assessment (`"leetcode"` preset)**: Single-file ("Solution.java" / "solution.cpp"), problem statement, sample tests & judge results, and Promptbook `help`—without file explorer or local terminal execution.
- **Advent of Code 2026 Workbench (`"aoc"` preset)**: Multi-file disk workspace (`FileExplorer`), puzzle Part 1/2 viewer, streaming NDJSON `TerminalPane`, `submissions` tab with guardrails, and Promptbook `help`, plus runnable entry-point execution (`main()`) directly from code.
- **Layout & state preservation**: Learners customize pane proportions and dock locations (`left`, `right`, `bottom` around `center`), and switching dock tabs (e.g., `files` vs. `puzzle`, `tests` vs. `judge`, or toggling `help`) must never unmount Monaco, test input edits, or in-progress Promptbook composers.
- **Discoverable runnable entry points without tree clutter**: In multi-file AoC projects, learners need an immediate visual way to run a `main()` class/file from the code they are editing without adding noisy play icons or runnable badges inline next to every filename in the file tree.

## Decision
Build a **unified, preset-driven modular workbench (`components/workbench/`, `lib/workbench-layout.ts`)** shared across LeetCode and Advent of Code, paired with **IntelliJ-style Monaco gutter runnable icons (`lib/runnable-lines.ts`)**:

- **Preset-governed shell (`WorkbenchShell`, `useWorkbenchLayout`, `lib/workbench-layout.ts`)**:
  - `WORKBENCH_PRESETS` (`"leetcode"`, `"aoc"`, `"sandbox"`) toggles feature flags (`allowMoveWindows`, `allowReorderTabs`, `allowCollapseZones`, `allowLayoutReset`, `multiFileTabs`, `fileExplorer`, `terminal`, `judgeTests`, `helpChat`, `runEntrySelector`) via `resolveWorkbenchFeatures()`.
  - `WorkbenchShell` renders three nested `<SplitPane>` containers flanked by `.wb-rail-left`, `.wb-rail-right`, and `.wb-rail-bottom` edge rails, supporting HTML5 drag-and-drop (`application/x-cue2code-wb-window`) across zones and tabs plus a `"Dock in"` Mantine menu.
  - `reconcileLayout()` safely merges persisted `localStorage` layouts (e.g., `cue2code-wb-layout-v1:aoc`) against current `WorkbenchWindowDef[]` definitions, while inactive dock tab panels and collapsed `SplitPane` halves stay mounted (`display: none`).
- **Composable shared surfaces**:
  - `WorkbenchToolbar`: Standardized header with title, badges, center controls, actions, and `<ReportProblemButton compact />`.
  - `EditorSurface`: Center editor stage supporting either single-file header badge (`leetcode`) or closable multi-file tab strip (`aoc`), plus save/LSP diagnostic status bar.
  - `FileExplorer` (`lib/file-tree.ts`): Safe path-normalized tree with inline CRUD, drag-and-drop reparenting, and a portal context menu (`"Set as Run entry"`), keeping file rows clean (`Code2`/`FileText` icon + filename only).
  - `TerminalPane` & `PromptbookPanel` (`components/chat/`): Shared streaming/historical terminal output and thread-aware Promptbook composer reused by `JavaHelpChat` and `AocHelpChat`.
- **IntelliJ-style gutter runnable icons (`components/code-editor.tsx`, `lib/runnable-lines.ts`)**:
  - `findRunnableGutterLines()` masks comments, strings, raw literals, and `#` preprocessor directives while preserving line offsets, then detects runnable Java `class` / `main` methods (including Java 25 parameterless `void main()`) and C++ `int main(...)` / `auto main(...) -> int` outside `extern` blocks.
  - `mountRunGlyphs()` renders left-lane play button `IGlyphMarginWidget`s in Monaco's glyph margin alongside a dedicated lane spacer (`editor-gutter-lane-spacer`) so play icons coexist cleanly with the Promptbook `?` context-menu glyph.

```mermaid
flowchart TD
    PRESET[WORKBENCH_PRESETS] --> LAYOUT[useWorkbenchLayout + reconcileLayout]
    LAYOUT --> SHELL[modular-workbench-shell]
    SHELL --> TB[WorkbenchToolbar]
    SHELL --> EXP[file-explorer-and-tree]
    SHELL --> ES[editor-surface-and-terminal]
    SHELL --> TERM[TerminalPane]
    SHELL --> PB[promptbook-panel-and-composer]
    ES --> MON[monaco-code-editor]
    MON --> RUN[findRunnableGutterLines + mountRunGlyphs]
    class SHELL,EXP,ES,PB,MON internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Separate bespoke split-pane layouts for LeetCode `Assessment` and `AocWorkbench` | Tailored per-view CSS without a layout state machine | Duplicates toolbar, split-pane persistence, Promptbook embedding, and editor chrome; prevents docking windows across left/right/bottom zones | Maintaining two diverging IDE shells increases UI drift and doubles bug fixes for focus, `inert` pause locking, and resizing |
| Inline play icons or runnable badges on filenames in `FileExplorer` | Visible in the tree without opening a file | Crowds narrow sidebar tree rows alongside folder chevrons, file icons, long names, and hover actions; cannot target specific classes inside a Java file | Placing play icons in Monaco's gutter (matching IntelliJ) keeps the file tree clean, supports class- vs. method-level run targets, and keeps `"Set as Run entry"` one right-click away in the tree's portal menu |
| Unmounting inactive dock tabs or using a heavy external docking library | Slightly lower idle DOM node count (if unmounting) or prebuilt floating windows | Unmounting resets test inputs, scroll offsets, and Promptbook drafts; external docking libraries add bundle weight and conflict with Mantine theme tokens and `SplitPane` responsive stacking (`< 720px`) | Keeping tabs mounted with `display: none` over nested `SplitPane`s preserves all transient workbench state with minimal complexity |

## Consequences
- **Unified UX & cross-feature reuse**: `Assessment` (`components/workspace.tsx`) and `AocWorkbench` (`components/aoc-workbench.tsx`) share one design language, keyboard-accessible `SplitPane` dividers, and `<ReportProblemButton compact />` toolbar integration.
- **Safe layout evolution**: Because `reconcileLayout()` deduplicates and filters persisted `localStorage` layouts against the active `WorkbenchWindowDef[]`, adding, renaming, or disabling dock windows never corrupts saved user layouts.
- **Lightweight lexical runnable detection**: `findRunnableGutterLines()` parses syntax lexically without waiting on full browser JVM (`javacs`) or `clangd` initialization, though exotic C++ macro-generated `main` definitions remain intentionally outside its heuristic.

## Related Documentation
- [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]
- [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]
- [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]
- [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]
- [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]
- [[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]]
