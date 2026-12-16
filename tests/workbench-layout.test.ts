import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { EditorSurface } from "../packages/workbench/src/components/editor-surface";
import {
  WORKBENCH_PRESETS,
  closeWindowTab,
  collapseZone,
  createDefaultLayout,
  findWindowZone,
  getOpenZoneWindowIds,
  isLayoutCustomized,
  moveWindowToZone,
  openWindow,
  reconcileLayout,
  resolveWorkbenchFeatures,
  toggleRailWindow,
  type WorkbenchWindowMeta,
} from "../lib/workbench-layout";

const AOC_WINDOWS: WorkbenchWindowMeta[] = [
  { id: "puzzle", defaultZone: "left" },
  { id: "files", defaultZone: "left" },
  { id: "terminal", defaultZone: "bottom" },
  { id: "submissions", defaultZone: "bottom" },
  { id: "help", defaultZone: "right", defaultCollapsed: true },
];

const LEETCODE_WINDOWS: WorkbenchWindowMeta[] = [
  { id: "problem", defaultZone: "left" },
  { id: "tests", defaultZone: "bottom" },
  { id: "help", defaultZone: "right", defaultCollapsed: true },
];

test("WORKBENCH_PRESETS and resolveWorkbenchFeatures gate capabilities cleanly per mode", () => {
  assert.equal(WORKBENCH_PRESETS.leetcode.multiFileTabs, false);
  assert.equal(WORKBENCH_PRESETS.leetcode.fileExplorer, false);
  assert.equal(WORKBENCH_PRESETS.leetcode.terminal, false);
  assert.equal(WORKBENCH_PRESETS.leetcode.judgeTests, true);
  assert.equal(WORKBENCH_PRESETS.leetcode.helpChat, true);
  assert.equal(WORKBENCH_PRESETS.leetcode.runEntrySelector, false);

  assert.equal(WORKBENCH_PRESETS.aoc.multiFileTabs, true);
  assert.equal(WORKBENCH_PRESETS.aoc.fileExplorer, true);
  assert.equal(WORKBENCH_PRESETS.aoc.terminal, true);
  assert.equal(WORKBENCH_PRESETS.aoc.judgeTests, false);
  assert.equal(WORKBENCH_PRESETS.aoc.helpChat, true);
  assert.equal(WORKBENCH_PRESETS.aoc.runEntrySelector, true);

  const custom = resolveWorkbenchFeatures("aoc", {
    allowMoveWindows: false,
    helpChat: false,
  });
  assert.equal(custom.allowMoveWindows, false);
  assert.equal(custom.helpChat, false);
  assert.equal(custom.fileExplorer, true);
  assert.equal(custom.terminal, true);
});

test("createDefaultLayout sets expected dock zones and initial collapsed states", () => {
  const aoc = createDefaultLayout(AOC_WINDOWS, {
    left: false,
    right: true,
    bottom: false,
  });
  assert.deepEqual(aoc.zones.left, ["puzzle", "files"]);
  assert.deepEqual(aoc.zones.bottom, ["terminal", "submissions"]);
  assert.deepEqual(aoc.zones.right, ["help"]);
  assert.equal(aoc.activeTab.left, "puzzle");
  assert.equal(aoc.activeTab.bottom, "terminal");
  assert.equal(aoc.activeTab.right, "help");
  assert.deepEqual(aoc.collapsed, { left: false, right: true, bottom: false });

  const lc = createDefaultLayout(LEETCODE_WINDOWS);
  assert.deepEqual(lc.zones.left, ["problem"]);
  assert.deepEqual(lc.zones.bottom, ["tests"]);
  assert.deepEqual(lc.zones.right, ["help"]);
  assert.deepEqual(lc.collapsed, { left: false, right: true, bottom: false });
});

test("toggleRailWindow expands collapsed panes, switches inactive tabs, and collapses active open tabs", () => {
  let layout = createDefaultLayout(AOC_WINDOWS, {
    left: false,
    right: true,
    bottom: false,
  });

  // Clicking collapsed right-rail window opens right zone and activates it.
  layout = toggleRailWindow(layout, "help");
  assert.equal(layout.collapsed.right, false);
  assert.equal(layout.activeTab.right, "help");

  // Clicking currently active right-rail window collapses right zone again.
  layout = toggleRailWindow(layout, "help");
  assert.equal(layout.collapsed.right, true);

  // Clicking inactive tab in open left pane switches to Files without collapsing.
  layout = toggleRailWindow(layout, "files");
  assert.equal(layout.collapsed.left, false);
  assert.equal(layout.activeTab.left, "files");

  // Clicking Files again collapses left pane.
  layout = toggleRailWindow(layout, "files");
  assert.equal(layout.collapsed.left, true);

  // openWindow always opens & focuses regardless of current collapsed state.
  layout = openWindow(layout, "puzzle");
  assert.equal(layout.collapsed.left, false);
  assert.equal(layout.activeTab.left, "puzzle");

  // collapseZone toggles or sets explicitly, and empty zones stay collapsed.
  layout = collapseZone(layout, "bottom", true);
  assert.equal(layout.collapsed.bottom, true);
  layout = collapseZone(layout, "bottom", false);
  assert.equal(layout.collapsed.bottom, false);
});

test("moveWindowToZone supports cross-zone docking, auto-collapses emptied zones, respects allowedZones, and reorders tabs", () => {
  const defaultLayout = createDefaultLayout(AOC_WINDOWS, {
    left: false,
    right: true,
    bottom: false,
  });
  let layout = defaultLayout;
  assert.equal(isLayoutCustomized(layout, defaultLayout), false);

  // Move Files from left to right.
  layout = moveWindowToZone(layout, "files", "right", AOC_WINDOWS);
  assert.equal(findWindowZone(layout, "files"), "right");
  assert.deepEqual(layout.zones.left, ["puzzle"]);
  assert.deepEqual(layout.zones.right, ["help", "files"]);
  assert.equal(layout.activeTab.right, "files");
  assert.equal(layout.collapsed.right, false);
  assert.equal(layout.activeTab.left, "puzzle");
  assert.equal(isLayoutCustomized(layout, defaultLayout), true);

  // Reorder Files before Help in the right pane.
  layout = moveWindowToZone(layout, "files", "right", AOC_WINDOWS, 0);
  assert.deepEqual(layout.zones.right, ["files", "help"]);

  // Reorder across 3 items inside a zone (before index, middle index, end index).
  const threeWindows: WorkbenchWindowMeta[] = [
    { id: "files", defaultZone: "left" },
    { id: "search", defaultZone: "left" },
    { id: "outline", defaultZone: "left" },
  ];
  let trio = createDefaultLayout(threeWindows);
  assert.deepEqual(trio.zones.left, ["files", "search", "outline"]);
  // Drag outline (idx 2) before files (idx 0) -> ["outline", "files", "search"].
  trio = moveWindowToZone(trio, "outline", "left", threeWindows, 0);
  assert.deepEqual(trio.zones.left, ["outline", "files", "search"]);
  // Drag outline (idx 0) after files (idx 1 -> drop target idx 2) -> ["files", "outline", "search"].
  trio = moveWindowToZone(trio, "outline", "left", threeWindows, 2);
  assert.deepEqual(trio.zones.left, ["files", "outline", "search"]);
  // Drag files (idx 0) to end (idx 3) -> ["outline", "search", "files"].
  trio = moveWindowToZone(trio, "files", "left", threeWindows, 3);
  assert.deepEqual(trio.zones.left, ["outline", "search", "files"]);

  // Move Puzzle (last remaining left window) to bottom -> left auto-collapses.
  layout = moveWindowToZone(layout, "puzzle", "bottom", AOC_WINDOWS);
  assert.deepEqual(layout.zones.left, []);
  assert.equal(layout.activeTab.left, null);
  assert.equal(layout.collapsed.left, true);
  assert.equal(layout.activeTab.bottom, "puzzle");

  // Respect allowedZones restrictions when specified.
  const restrictedWindows: WorkbenchWindowMeta[] = [
    { id: "fixed", defaultZone: "left", allowedZones: ["left", "bottom"] },
  ];
  const restricted = createDefaultLayout(restrictedWindows);
  const blockedMove = moveWindowToZone(restricted, "fixed", "right", restrictedWindows);
  assert.equal(findWindowZone(blockedMove, "fixed"), "left");
});

test("reconcileLayout drops disabled/unknown windows, restores new windows, and survives malformed input", () => {
  const saved = {
    version: 1,
    zones: {
      left: ["files", "nonexistent", "files"],
      right: ["puzzle", "disabled_win"],
      bottom: [],
    },
    activeTab: {
      left: "nonexistent",
      right: "puzzle",
      bottom: "terminal",
    },
    collapsed: {
      left: false,
      right: false,
      bottom: false,
    },
  };

  const reconciled = reconcileLayout(saved, AOC_WINDOWS, {
    left: false,
    right: true,
    bottom: false,
  });
  assert.deepEqual(reconciled.zones.left, ["files"]);
  assert.equal(reconciled.activeTab.left, "files");
  assert.deepEqual(reconciled.zones.right, ["puzzle", "help"]);
  assert.equal(reconciled.activeTab.right, "puzzle");
  // Missing enabled windows ("terminal", "submissions") restored to default bottom zone.
  assert.deepEqual(reconciled.zones.bottom, ["terminal", "submissions"]);
  assert.equal(reconciled.activeTab.bottom, "terminal");

  const corrupt = reconcileLayout("not-an-object", AOC_WINDOWS);
  assert.deepEqual(corrupt.zones.left, ["puzzle", "files"]);
});

test("closeWindowTab closes individual dock tabs, collapses emptied zones, and reopens via rail/expand/drag", () => {
  const defaultLayout = createDefaultLayout(AOC_WINDOWS, {
    left: false,
    right: false,
    bottom: false,
  });
  let layout = defaultLayout;
  assert.equal(isLayoutCustomized(layout, defaultLayout), false);

  // Closing inactive tab in left pane leaves active tab open and pane expanded.
  layout = closeWindowTab(layout, "files");
  assert.deepEqual(getOpenZoneWindowIds(layout, "left"), ["puzzle"]);
  assert.equal(layout.activeTab.left, "puzzle");
  assert.equal(layout.collapsed.left, false);
  assert.equal(isLayoutCustomized(layout, defaultLayout), true);

  // Closing last open tab in left pane auto-collapses left and clears activeTab.
  layout = closeWindowTab(layout, "puzzle");
  assert.deepEqual(getOpenZoneWindowIds(layout, "left"), []);
  assert.equal(layout.activeTab.left, null);
  assert.equal(layout.collapsed.left, true);

  // Closing active tab with an open sibling switches activeTab to remaining sibling before collapsing on empty.
  layout = closeWindowTab(layout, "terminal");
  assert.deepEqual(getOpenZoneWindowIds(layout, "bottom"), ["submissions"]);
  assert.equal(layout.activeTab.bottom, "submissions");
  assert.equal(layout.collapsed.bottom, false);
  layout = closeWindowTab(layout, "submissions");
  assert.deepEqual(getOpenZoneWindowIds(layout, "bottom"), []);
  assert.equal(layout.activeTab.bottom, null);
  assert.equal(layout.collapsed.bottom, true);

  // Closing right tab closes right pane.
  layout = closeWindowTab(layout, "help");
  assert.deepEqual(getOpenZoneWindowIds(layout, "right"), []);
  assert.equal(layout.activeTab.right, null);
  assert.equal(layout.collapsed.right, true);

  // Reopening a single closed tab via toggleRailWindow or openWindow opens ONLY that tab.
  layout = toggleRailWindow(layout, "files");
  assert.deepEqual(getOpenZoneWindowIds(layout, "left"), ["files"]);
  assert.equal(layout.activeTab.left, "files");
  assert.equal(layout.collapsed.left, false);

  // Expanding an all-closed zone reopens its first docked window cleanly.
  layout = collapseZone(layout, "bottom", false);
  assert.deepEqual(getOpenZoneWindowIds(layout, "bottom"), ["terminal"]);
  assert.equal(layout.activeTab.bottom, "terminal");
  assert.equal(layout.collapsed.bottom, false);

  // Moving a closed rail item to another zone reopens it there.
  layout = moveWindowToZone(layout, "puzzle", "right", AOC_WINDOWS);
  assert.deepEqual(getOpenZoneWindowIds(layout, "right"), ["puzzle"]);
  assert.equal(layout.activeTab.right, "puzzle");
  assert.equal(layout.collapsed.right, false);

  // reconcileLayout preserves valid closedTabs and drops unknown IDs.
  const reconciled = reconcileLayout(
    {
      ...layout,
      closedTabs: ["help", "files", "puzzle", "unknown-id"],
      collapsed: { left: false, right: false, bottom: false },
    },
    AOC_WINDOWS,
  );
  assert.deepEqual(reconciled.closedTabs?.sort(), ["files", "help", "puzzle"]);
  // Both left windows ("files", "puzzle") are closed so left stays collapsed.
  assert.equal(reconciled.collapsed.left, true);
  assert.equal(reconciled.activeTab.left, null);
});

test("EditorSurface clears stale diagnostics and meta when all tabs are closed", () => {
  const html = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorSurface, {
        multiFileTabs: true,
        openTabs: [],
        editor: createElement("div"),
        saveStatus: "Saved",
        diagnosticErrors: 2,
        diagnosticStatus: "Python unavailable",
        retryLabel: "Retry Python checks",
        onRetryDiagnostics: () => {},
        statusMeta: "main.py · Part 1 · Python 3.14",
      }),
    ),
  );
  assert.doesNotMatch(html, /Python unavailable/);
  assert.doesNotMatch(html, /Retry Python checks/);
  assert.doesNotMatch(html, /main\.py/);
  assert.doesNotMatch(html, /error-text/);
});
