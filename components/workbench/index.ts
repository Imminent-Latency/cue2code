export {
  WorkbenchShell,
  type WorkbenchWindowDef,
} from "./workbench-shell";
export {
  useWorkbenchLayout,
  type WorkbenchLayoutController,
} from "./use-workbench-layout";
export {
  EditorSurface,
  type EditorEmptyShortcut,
  type SplitRightGroupProps,
} from "./editor-surface";
export { FileExplorer } from "./file-explorer";
export {
  TerminalPane,
  type TerminalLiveRun,
  type TerminalRunRecord,
} from "./terminal-pane";
export { WorkbenchToolbar } from "./workbench-toolbar";
export {
  DOCK_ZONES,
  WORKBENCH_PRESETS,
  closeWindowTab,
  getOpenZoneWindowIds,
  resolveWorkbenchFeatures,
  type DockZone,
  type WorkbenchFeatures,
  type WorkbenchPresetId,
  type WorkbenchWindowMeta,
  type WorkbenchLayoutState,
} from "@/lib/workbench-layout";
