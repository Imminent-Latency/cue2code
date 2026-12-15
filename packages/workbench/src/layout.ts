import {
  BrowserLocalStorageAdapter,
  type StorageAdapter,
} from "@cue2code/vfs";

export type DockZone = "left" | "right" | "bottom";
export const DOCK_ZONES: readonly DockZone[] = ["left", "right", "bottom"];

export type WorkbenchFeatures = {
  allowMoveWindows: boolean;
  allowReorderTabs: boolean;
  allowCollapseZones: boolean;
  allowLayoutReset: boolean;
  multiFileTabs: boolean;
  fileExplorer: boolean;
  terminal: boolean;
  judgeTests: boolean;
  helpChat: boolean;
  runEntrySelector: boolean;
};

export type WorkbenchPresetId = "leetcode" | "aoc" | "sandbox";

export const WORKBENCH_PRESETS: Record<WorkbenchPresetId, WorkbenchFeatures> = {
  leetcode: {
    allowMoveWindows: true,
    allowReorderTabs: true,
    allowCollapseZones: true,
    allowLayoutReset: true,
    multiFileTabs: false,
    fileExplorer: false,
    terminal: false,
    judgeTests: true,
    helpChat: true,
    runEntrySelector: false,
  },
  aoc: {
    allowMoveWindows: true,
    allowReorderTabs: true,
    allowCollapseZones: true,
    allowLayoutReset: true,
    multiFileTabs: true,
    fileExplorer: true,
    terminal: true,
    judgeTests: false,
    helpChat: true,
    runEntrySelector: true,
  },
  sandbox: {
    allowMoveWindows: true,
    allowReorderTabs: true,
    allowCollapseZones: true,
    allowLayoutReset: true,
    multiFileTabs: true,
    fileExplorer: true,
    terminal: true,
    judgeTests: false,
    helpChat: true,
    runEntrySelector: true,
  },
};

export function resolveWorkbenchFeatures(
  preset: WorkbenchPresetId,
  overrides?: Partial<WorkbenchFeatures>,
): WorkbenchFeatures {
  return {
    ...WORKBENCH_PRESETS[preset],
    ...(overrides ?? {}),
  };
}

export type WorkbenchWindowMeta = {
  id: string;
  defaultZone: DockZone;
  allowedZones?: DockZone[];
  defaultCollapsed?: boolean;
};

export type WorkbenchLayoutState = {
  version: 1;
  zones: Record<DockZone, string[]>;
  activeTab: Record<DockZone, string | null>;
  collapsed: Record<DockZone, boolean>;
  closedTabs?: string[];
};

export function getOpenZoneWindowIds(
  layout: WorkbenchLayoutState,
  zone: DockZone,
): string[] {
  const closed = layout.closedTabs;
  if (!closed || closed.length === 0) return layout.zones[zone];
  const closedSet = new Set(closed);
  return layout.zones[zone].filter((id) => !closedSet.has(id));
}

export function isZoneAllowed(
  win: WorkbenchWindowMeta | undefined,
  zone: DockZone,
): boolean {
  if (!win) return false;
  if (!win.allowedZones || win.allowedZones.length === 0) return true;
  return win.allowedZones.includes(zone);
}

export function createDefaultLayout(
  windows: WorkbenchWindowMeta[],
  initialCollapsed?: Partial<Record<DockZone, boolean>>,
): WorkbenchLayoutState {
  const zones: Record<DockZone, string[]> = {
    left: [],
    right: [],
    bottom: [],
  };

  for (const w of windows) {
    const zone = isZoneAllowed(w, w.defaultZone)
      ? w.defaultZone
      : (w.allowedZones?.[0] ?? "left");
    if (!zones[zone].includes(w.id)) {
      zones[zone].push(w.id);
    }
  }

  const activeTab: Record<DockZone, string | null> = {
    left: zones.left[0] ?? null,
    right: zones.right[0] ?? null,
    bottom: zones.bottom[0] ?? null,
  };

  const collapsed: Record<DockZone, boolean> = {
    left: true,
    right: true,
    bottom: true,
  };

  for (const zone of DOCK_ZONES) {
    const ids = zones[zone];
    if (ids.length === 0) {
      collapsed[zone] = true;
    } else if (initialCollapsed?.[zone] !== undefined) {
      collapsed[zone] = Boolean(initialCollapsed[zone]);
    } else {
      const zoneMetas = ids
        .map((id) => windows.find((w) => w.id === id))
        .filter((w): w is WorkbenchWindowMeta => Boolean(w));
      collapsed[zone] =
        zoneMetas.length > 0 &&
        zoneMetas.every((w) => Boolean(w.defaultCollapsed));
    }
  }

  return {
    version: 1,
    zones,
    activeTab,
    collapsed,
    closedTabs: [],
  };
}

export function reconcileLayout(
  saved: unknown,
  windows: WorkbenchWindowMeta[],
  initialCollapsed?: Partial<Record<DockZone, boolean>>,
): WorkbenchLayoutState {
  const fallback = createDefaultLayout(windows, initialCollapsed);
  if (!saved || typeof saved !== "object") {
    return fallback;
  }

  const raw = saved as Partial<WorkbenchLayoutState>;
  const metaById = new Map(windows.map((w) => [w.id, w]));
  const placed = new Set<string>();
  const zones: Record<DockZone, string[]> = {
    left: [],
    right: [],
    bottom: [],
  };

  for (const zone of DOCK_ZONES) {
    const candidateList = Array.isArray(raw.zones?.[zone])
      ? raw.zones![zone]
      : [];
    for (const rawId of candidateList) {
      if (typeof rawId !== "string" || placed.has(rawId)) continue;
      const meta = metaById.get(rawId);
      if (!meta || !isZoneAllowed(meta, zone)) continue;
      zones[zone].push(rawId);
      placed.add(rawId);
    }
  }

  for (const w of windows) {
    if (placed.has(w.id)) continue;
    const zone = isZoneAllowed(w, w.defaultZone)
      ? w.defaultZone
      : (w.allowedZones?.[0] ?? "left");
    zones[zone].push(w.id);
    placed.add(w.id);
  }

  const closedSet = new Set<string>();
  if (Array.isArray(raw.closedTabs)) {
    for (const rawId of raw.closedTabs) {
      if (typeof rawId === "string" && placed.has(rawId)) {
        closedSet.add(rawId);
      }
    }
  }

  const activeTab: Record<DockZone, string | null> = {
    left: null,
    right: null,
    bottom: null,
  };
  const collapsed: Record<DockZone, boolean> = {
    left: true,
    right: true,
    bottom: true,
  };

  for (const zone of DOCK_ZONES) {
    const openIds = zones[zone].filter((id) => !closedSet.has(id));
    const savedActive = raw.activeTab?.[zone];
    activeTab[zone] =
      typeof savedActive === "string" && openIds.includes(savedActive)
        ? savedActive
        : (openIds[0] ?? null);

    if (openIds.length === 0) {
      collapsed[zone] = true;
    } else if (typeof raw.collapsed?.[zone] === "boolean") {
      collapsed[zone] = raw.collapsed[zone]!;
    } else {
      collapsed[zone] = fallback.collapsed[zone];
    }
  }

  return {
    version: 1,
    zones,
    activeTab,
    collapsed,
    closedTabs: Array.from(closedSet),
  };
}

export function findWindowZone(
  layout: WorkbenchLayoutState,
  windowId: string,
): DockZone | null {
  for (const zone of DOCK_ZONES) {
    if (layout.zones[zone].includes(windowId)) {
      return zone;
    }
  }
  return null;
}

export function closeWindowTab(
  layout: WorkbenchLayoutState,
  windowId: string,
): WorkbenchLayoutState {
  const zone = findWindowZone(layout, windowId);
  if (!zone) return layout;

  const closedSet = new Set(layout.closedTabs ?? []);
  const prevOpen = layout.zones[zone].filter((id) => !closedSet.has(id));
  if (!prevOpen.includes(windowId)) return layout;

  const openIdx = prevOpen.indexOf(windowId);
  closedSet.add(windowId);
  const nextOpen = prevOpen.filter((id) => id !== windowId);

  const activeTab: Record<DockZone, string | null> = { ...layout.activeTab };
  const collapsed: Record<DockZone, boolean> = { ...layout.collapsed };

  if (nextOpen.length === 0) {
    activeTab[zone] = null;
    collapsed[zone] = true;
  } else if (layout.activeTab[zone] === windowId) {
    activeTab[zone] = nextOpen[Math.max(0, openIdx - 1)] ?? nextOpen[0]!;
  }

  return {
    ...layout,
    activeTab,
    collapsed,
    closedTabs: Array.from(closedSet),
  };
}

export function toggleRailWindow(
  layout: WorkbenchLayoutState,
  windowId: string,
): WorkbenchLayoutState {
  const zone = findWindowZone(layout, windowId);
  if (!zone) return layout;

  const closedSet = new Set(layout.closedTabs ?? []);
  const isCurrentlyActiveAndOpen =
    !layout.collapsed[zone] &&
    layout.activeTab[zone] === windowId &&
    !closedSet.has(windowId);

  if (isCurrentlyActiveAndOpen) {
    return {
      ...layout,
      collapsed: {
        ...layout.collapsed,
        [zone]: true,
      },
    };
  }

  closedSet.delete(windowId);

  return {
    ...layout,
    activeTab: {
      ...layout.activeTab,
      [zone]: windowId,
    },
    collapsed: {
      ...layout.collapsed,
      [zone]: false,
    },
    closedTabs: Array.from(closedSet),
  };
}

export function openWindow(
  layout: WorkbenchLayoutState,
  windowId: string,
): WorkbenchLayoutState {
  const zone = findWindowZone(layout, windowId);
  if (!zone) return layout;
  const closedSet = new Set(layout.closedTabs ?? []);
  closedSet.delete(windowId);
  return {
    ...layout,
    activeTab: {
      ...layout.activeTab,
      [zone]: windowId,
    },
    collapsed: {
      ...layout.collapsed,
      [zone]: false,
    },
    closedTabs: Array.from(closedSet),
  };
}

export function collapseZone(
  layout: WorkbenchLayoutState,
  zone: DockZone,
  collapsed?: boolean,
): WorkbenchLayoutState {
  if (layout.zones[zone].length === 0) {
    return {
      ...layout,
      collapsed: {
        ...layout.collapsed,
        [zone]: true,
      },
    };
  }
  const nextCollapsed = collapsed ?? !layout.collapsed[zone];
  const openIds = getOpenZoneWindowIds(layout, zone);
  if (!nextCollapsed && openIds.length === 0) {
    const reopenId = layout.zones[zone][0]!;
    const closedSet = new Set(layout.closedTabs ?? []);
    closedSet.delete(reopenId);
    return {
      ...layout,
      activeTab: {
        ...layout.activeTab,
        [zone]: reopenId,
      },
      collapsed: {
        ...layout.collapsed,
        [zone]: false,
      },
      closedTabs: Array.from(closedSet),
    };
  }
  return {
    ...layout,
    collapsed: {
      ...layout.collapsed,
      [zone]: nextCollapsed,
    },
  };
}

export function moveWindowToZone(
  layout: WorkbenchLayoutState,
  windowId: string,
  targetZone: DockZone,
  windows: WorkbenchWindowMeta[],
  targetIndex?: number,
): WorkbenchLayoutState {
  const meta = windows.find((w) => w.id === windowId);
  if (!meta || !isZoneAllowed(meta, targetZone)) {
    return layout;
  }

  const sourceZone = findWindowZone(layout, windowId);
  if (!sourceZone) return layout;

  const zones: Record<DockZone, string[]> = {
    left: [...layout.zones.left],
    right: [...layout.zones.right],
    bottom: [...layout.zones.bottom],
  };

  const oldIdx = zones[sourceZone].indexOf(windowId);
  if (oldIdx >= 0) {
    zones[sourceZone].splice(oldIdx, 1);
  }

  const dest = zones[targetZone];
  let insertIdx =
    targetIndex !== undefined
      ? Math.max(0, Math.min(dest.length, targetIndex))
      : dest.length;
  if (
    sourceZone === targetZone &&
    oldIdx >= 0 &&
    targetIndex !== undefined &&
    oldIdx < targetIndex
  ) {
    insertIdx = Math.max(0, Math.min(dest.length, targetIndex - 1));
  }
  dest.splice(insertIdx, 0, windowId);

  const closedSet = new Set(layout.closedTabs ?? []);
  closedSet.delete(windowId);

  const activeTab: Record<DockZone, string | null> = {
    ...layout.activeTab,
    [targetZone]: windowId,
  };
  const collapsed: Record<DockZone, boolean> = {
    ...layout.collapsed,
    [targetZone]: false,
  };

  if (sourceZone !== targetZone) {
    const remainingOpenSource = zones[sourceZone].filter(
      (id) => !closedSet.has(id),
    );
    if (remainingOpenSource.length === 0) {
      activeTab[sourceZone] = null;
      collapsed[sourceZone] = true;
    } else if (activeTab[sourceZone] === windowId) {
      activeTab[sourceZone] =
        remainingOpenSource[Math.min(oldIdx, remainingOpenSource.length - 1)] ??
        remainingOpenSource[0]!;
    }
  }

  return {
    version: 1,
    zones,
    activeTab,
    collapsed,
    closedTabs: Array.from(closedSet),
  };
}

export function isLayoutCustomized(
  layout: WorkbenchLayoutState,
  defaultLayout: WorkbenchLayoutState,
): boolean {
  const aClosed = new Set(layout.closedTabs ?? []);
  const bClosed = new Set(defaultLayout.closedTabs ?? []);
  if (aClosed.size !== bClosed.size) return true;
  for (const id of aClosed) {
    if (!bClosed.has(id)) return true;
  }
  for (const zone of DOCK_ZONES) {
    const a = layout.zones[zone];
    const b = defaultLayout.zones[zone];
    if (a.length !== b.length) return true;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return true;
    }
  }
  return false;
}

const defaultBrowserStorage = new BrowserLocalStorageAdapter();

export function loadWorkbenchLayout(
  storageKey: string,
  windows: WorkbenchWindowMeta[],
  initialCollapsed?: Partial<Record<DockZone, boolean>>,
  storage: StorageAdapter = defaultBrowserStorage,
): WorkbenchLayoutState {
  try {
    const raw = storage.get(storageKey);
    if (!raw) return createDefaultLayout(windows, initialCollapsed);
    return reconcileLayout(JSON.parse(raw), windows, initialCollapsed);
  } catch {
    return createDefaultLayout(windows, initialCollapsed);
  }
}

export function saveWorkbenchLayout(
  storageKey: string,
  layout: WorkbenchLayoutState,
  storage: StorageAdapter = defaultBrowserStorage,
): void {
  storage.set(storageKey, JSON.stringify(layout));
}
