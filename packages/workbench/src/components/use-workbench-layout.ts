"use client";

import type { StorageAdapter } from "@cue2code/vfs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  closeWindowTab,
  collapseZone,
  createDefaultLayout,
  findWindowZone,
  getOpenZoneWindowIds,
  isLayoutCustomized,
  loadWorkbenchLayout,
  moveWindowToZone,
  openWindow,
  reconcileLayout,
  saveWorkbenchLayout,
  toggleRailWindow,
  type DockZone,
  type WorkbenchFeatures,
  type WorkbenchLayoutState,
  type WorkbenchWindowMeta,
} from "../layout";

export type WorkbenchLayoutController = {
  layout: WorkbenchLayoutState;
  defaultLayout: WorkbenchLayoutState;
  isCustomized: boolean;
  isWindowOpen: (id: string) => boolean;
  findZone: (id: string) => DockZone | null;
  openWindow: (id: string) => void;
  closeWindow: (id: string) => void;
  toggleWindow: (id: string) => void;
  setZoneCollapsed: (zone: DockZone, collapsed?: boolean) => void;
  moveWindow: (id: string, targetZone: DockZone, targetIndex?: number) => void;
  resetLayout: () => void;
};

export function useWorkbenchLayout({
  storageKey,
  storage,
  windows,
  features,
  initialCollapsed,
}: {
  storageKey: string;
  storage?: StorageAdapter;
  windows: WorkbenchWindowMeta[];
  features: WorkbenchFeatures;
  initialCollapsed?: Partial<Record<DockZone, boolean>>;
}): WorkbenchLayoutController {
  const metaKey = windows
    .map((w) => `${w.id}:${w.defaultZone}:${(w.allowedZones ?? []).join(",")}`)
    .join("|");

  const stableWindows = useMemo(() => windows, [metaKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const defaultLayout = useMemo(
    () => createDefaultLayout(stableWindows, initialCollapsed),
    [stableWindows], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const [layout, setLayout] = useState<WorkbenchLayoutState>(() =>
    createDefaultLayout(stableWindows, initialCollapsed),
  );
  const hydratedRef = useRef(false);

  useEffect(() => {
    const loaded = loadWorkbenchLayout(
      storageKey,
      stableWindows,
      initialCollapsed,
      storage,
    );
    hydratedRef.current = true;
    setLayout(loaded);
  }, [storageKey, storage, metaKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateAndSave = useCallback(
    (updater: (prev: WorkbenchLayoutState) => WorkbenchLayoutState) => {
      setLayout((prev) => {
        const next = reconcileLayout(
          updater(prev),
          stableWindows,
          initialCollapsed,
        );
        if (hydratedRef.current) {
          saveWorkbenchLayout(storageKey, next, storage);
        }
        return next;
      });
    },
    [storageKey, storage, stableWindows], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const openWindowFn = useCallback(
    (id: string) => {
      updateAndSave((prev) => openWindow(prev, id));
    },
    [updateAndSave],
  );

  const closeWindowFn = useCallback(
    (id: string) => {
      updateAndSave((prev) => {
        const zone = findWindowZone(prev, id);
        if (!zone) return prev;
        if (
          !features.allowCollapseZones &&
          getOpenZoneWindowIds(prev, zone).length <= 1
        ) {
          return prev;
        }
        return closeWindowTab(prev, id);
      });
    },
    [features.allowCollapseZones, updateAndSave],
  );

  const toggleWindowFn = useCallback(
    (id: string) => {
      if (!features.allowCollapseZones) {
        updateAndSave((prev) => openWindow(prev, id));
        return;
      }
      updateAndSave((prev) => toggleRailWindow(prev, id));
    },
    [features.allowCollapseZones, updateAndSave],
  );

  const setZoneCollapsedFn = useCallback(
    (zone: DockZone, collapsed?: boolean) => {
      if (!features.allowCollapseZones && collapsed !== false) return;
      updateAndSave((prev) => collapseZone(prev, zone, collapsed));
    },
    [features.allowCollapseZones, updateAndSave],
  );

  const moveWindowFn = useCallback(
    (id: string, targetZone: DockZone, targetIndex?: number) => {
      if (!features.allowMoveWindows && !features.allowReorderTabs) return;
      updateAndSave((prev) => {
        const src = findWindowZone(prev, id);
        if (src === targetZone && !features.allowReorderTabs) return prev;
        if (src !== targetZone && !features.allowMoveWindows) return prev;
        return moveWindowToZone(prev, id, targetZone, stableWindows, targetIndex);
      });
    },
    [features.allowMoveWindows, features.allowReorderTabs, stableWindows, updateAndSave],
  );

  const resetLayoutFn = useCallback(() => {
    const fresh = createDefaultLayout(stableWindows, initialCollapsed);
    setLayout(fresh);
    if (hydratedRef.current) {
      saveWorkbenchLayout(storageKey, fresh, storage);
    }
  }, [storageKey, storage, stableWindows]); // eslint-disable-line react-hooks/exhaustive-deps

  const isWindowOpen = useCallback(
    (id: string) => {
      const zone = findWindowZone(layout, id);
      if (!zone) return false;
      if ((layout.closedTabs ?? []).includes(id)) return false;
      return !layout.collapsed[zone] && layout.activeTab[zone] === id;
    },
    [layout],
  );

  const findZone = useCallback(
    (id: string) => findWindowZone(layout, id),
    [layout],
  );

  const customized = useMemo(
    () => isLayoutCustomized(layout, defaultLayout),
    [layout, defaultLayout],
  );

  return {
    layout,
    defaultLayout,
    isCustomized: customized,
    isWindowOpen,
    findZone,
    openWindow: openWindowFn,
    closeWindow: closeWindowFn,
    toggleWindow: toggleWindowFn,
    setZoneCollapsed: setZoneCollapsedFn,
    moveWindow: moveWindowFn,
    resetLayout: resetLayoutFn,
  };
}
