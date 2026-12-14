---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - components/puzzles-view.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
depends_on:
  - "[[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]"
  - "[[components/advent-of-code-workbench/systemscheck-workbench|Systems Check Workbench]]"
  - "[[interfaces/workspace-route-contract|Workspace Route Contract]]"
aliases:
  - "Collected Puzzles Hub"
summary: "Hosts untimed external puzzle collections (Advent of Code and Systems Check) under a shared Collected puzzles navigation tab at /puzzles/{collection}."
---

# Collected Puzzles Hub

> [!abstract] At a glance
> `PuzzlesView` (`components/puzzles-view.tsx`) unifies untimed puzzle collections under `/puzzles/aoc` and `/puzzles/systemscheck` with `PageTabs`, hiding the hub header when a day or mission workbench opens.

## Responsibility

Provides an extensible tab shell (`PUZZLE_COLLECTION_LABELS`) for non-assessment puzzle collections while routing LeetCode `ProblemCatalog` diagnostics to `Settings › Problem library` (`/settings/library`).

## Architecture & Key Symbols

- **`PUZZLE_COLLECTION_LABELS`**: maps `PuzzleCollectionId` (`"aoc" | "systemscheck"`) to `"Advent of Code"` and `"Systems Check"`.
- **`PuzzlesView`**:
  - When `activeAocDay !== undefined` on `"aoc"`, renders `<AocView embedded ... />` full screen.
  - When `activeSystemsCheckMission !== undefined` on `"systemscheck"`, renders `<SystemsCheckView embedded ... />` full screen.
  - Otherwise renders `<PageHeader title="Collected puzzles" />` and `<PageTabs>` across `"aoc"` and `"systemscheck"`.

## Relationships
- **Used by**: [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]] (`components/workspace.tsx`)
- **Depends on**: [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]], [[components/advent-of-code-workbench/systemscheck-workbench|Systems Check Workbench]]
