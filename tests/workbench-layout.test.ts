import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WORKBENCH_PRESETS,
  collapseZone,
  createDefaultLayout,
  findWindowZone,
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

test("AocWorkbench and LeetCode Workspace wire WorkbenchShell + EditorSurface with edge rails instead of top panel toggles", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const aocSrc = readFileSync(
    path.join(root, "components", "aoc-workbench.tsx"),
    "utf8",
  );
  const lcSrc = readFileSync(
    path.join(root, "components", "workspace.tsx"),
    "utf8",
  );

  // AoC uses WorkbenchShell + EditorSurface + left shared Files/Puzzle tabs without top toolbar toggles.
  assert.match(aocSrc, /resolveWorkbenchFeatures\("aoc"\)/);
  assert.match(aocSrc, /<WorkbenchShell[\s\S]*className="aoc-workbench"/);
  assert.match(aocSrc, /<EditorSurface/);
  assert.match(aocSrc, /id:\s*"files"[\s\S]*defaultZone:\s*"left"/);
  assert.match(aocSrc, /id:\s*"puzzle"[\s\S]*defaultZone:\s*"left"/);
  assert.doesNotMatch(aocSrc, /workspace-panel-actions/);

  // LeetCode uses WorkbenchShell + EditorSurface + leetcode preset and preserves existing split keys.
  assert.match(lcSrc, /resolveWorkbenchFeatures\("leetcode"\)/);
  assert.match(lcSrc, /<WorkbenchShell/);
  assert.match(lcSrc, /<EditorSurface/);
  assert.match(lcSrc, /duo-problem-width/);
  assert.match(lcSrc, /duo-java-help-width/);
  assert.match(lcSrc, /duo-editor-height-page/);
  assert.doesNotMatch(lcSrc, /workspace-panel-actions/);

  const shellSrc = readFileSync(
    path.join(
      root,
      "packages",
      "workbench",
      "src",
      "components",
      "workbench-shell.tsx",
    ),
    "utf8",
  );
  assert.match(
    shellSrc,
    /<div className="wb-center-column">[\s\S]*label="Resize editor and bottom pane"[\s\S]*\{renderRail\("bottom", bottomWindows\)\}[\s\S]*<\/div>/,
  );
});
