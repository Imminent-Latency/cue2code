"use client";

import {
  resolveEditorTheme,
  resolveEffectiveUiTheme,
  resolveWorkbenchThemeTokens,
  workbenchThemeStyle,
  type EditorThemeSpec,
} from "@cue2code/code-editor";
import type { StorageAdapter } from "@cue2code/vfs";
import { Menu } from "@mantine/core";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronUp,
  PanelBottomClose,
  PanelLeftClose,
  PanelRightClose,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { useEditorPreferences } from "../ext/settings";
import type { WorkbenchExtensionHost } from "../extensions";
import {
  DOCK_ZONES,
  isZoneAllowed,
  type DockZone,
  type WorkbenchFeatures,
  type WorkbenchWindowMeta,
} from "../layout";
import { SplitPane } from "./split-pane";
import type { WorkbenchLayoutController } from "./use-workbench-layout";

export type WorkbenchWindowDef = WorkbenchWindowMeta & {
  title: string;
  icon: ReactNode;
  /**
   * Whether this pane inherits the active editor theme tokens (`true` by default).
   * Coded per-pane so custom panes can opt out (`inheritTheme: false`).
   */
  inheritTheme?: boolean;
  badge?: string | number;
  headerActions?: ReactNode;
  disabled?: boolean;
  render: (ctx: { zone: DockZone; close: () => void }) => ReactNode;
};

const ZONE_LABELS: Record<DockZone, string> = {
  left: "Left",
  right: "Right",
  bottom: "Bottom",
};

const DND_MIME = "application/x-wb-window";
const LEGACY_DND_MIME = "application/x-cue2code-wb-window";

type DropTarget = {
  zone: DockZone;
  surface: "rail" | "tabs";
  itemId: string | null;
  position: "before" | "after";
};

export function WorkbenchShell({
  className,
  inert,
  ariaHidden,
  toolbar,
  center,
  statusBar,
  windows,
  features,
  layoutController,
  extensionHost,
  splitStorageKeys,
  splitStorage,
  splitInitials,
  theme,
  customThemes,
}: {
  className?: string;
  inert?: boolean;
  ariaHidden?: boolean;
  toolbar: ReactNode;
  center: ReactNode;
  statusBar?: ReactNode;
  windows: WorkbenchWindowDef[];
  features: WorkbenchFeatures;
  layoutController: WorkbenchLayoutController;
  extensionHost?: WorkbenchExtensionHost;
  splitStorageKeys: { left: string; right: string; bottom: string };
  splitStorage?: StorageAdapter;
  splitInitials?: { left?: number; right?: number; bottom?: number };
  theme?: string | null;
  customThemes?: EditorThemeSpec[];
}) {
  const [storedPrefs] = useEditorPreferences();
  const effectiveTheme = theme === undefined ? storedPrefs.theme : theme;
  const effectiveUiTheme = resolveEffectiveUiTheme(storedPrefs, customThemes);
  const resolvedEditorTheme = effectiveTheme
    ? resolveEditorTheme(effectiveTheme, customThemes)
    : null;
  const wbTokens = effectiveTheme
    ? resolveWorkbenchThemeTokens(effectiveTheme, customThemes, {
        includeDefault: resolvedEditorTheme !== effectiveUiTheme,
      })
    : null;
  const wbStyle = workbenchThemeStyle(wbTokens);

  const [, setHostRev] = useState(0);
  useEffect(() => {
    if (!extensionHost) return;
    return extensionHost.subscribe(() => setHostRev((n) => n + 1));
  }, [extensionHost]);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  const mergedWindows: WorkbenchWindowDef[] = [...windows];
  if (extensionHost) {
    const existingIds = new Set(mergedWindows.map((w) => w.id));
    for (const pane of extensionHost.getDockPanes()) {
      if (existingIds.has(pane.id)) continue;
      mergedWindows.push({
        id: pane.id,
        title: pane.title,
        icon: pane.icon,
        defaultZone: pane.defaultZone,
        allowedZones: pane.allowedZones,
        inheritTheme: pane.inheritTheme,
        badge: pane.badge,
        headerActions: pane.headerActions,
        render: pane.render,
      });
    }
  }

  const enabledWindows = mergedWindows.filter((w) => !w.disabled);
  const windowMap = new Map(enabledWindows.map((w) => [w.id, w]));
  const { layout } = layoutController;

  const zoneWindows = (zone: DockZone): WorkbenchWindowDef[] =>
    layout.zones[zone]
      .map((id) => windowMap.get(id))
      .filter((w): w is WorkbenchWindowDef => Boolean(w));

  const closedSet = new Set(layout.closedTabs ?? []);
  const openZoneWindows = (zone: DockZone): WorkbenchWindowDef[] =>
    zoneWindows(zone).filter((w) => !closedSet.has(w.id));

  const leftWindows = zoneWindows("left");
  const rightWindows = zoneWindows("right");
  const bottomWindows = zoneWindows("bottom");

  const openLeftWindows = openZoneWindows("left");
  const openRightWindows = openZoneWindows("right");
  const openBottomWindows = openZoneWindows("bottom");

  const leftHidden = openLeftWindows.length === 0 || layout.collapsed.left;
  const rightHidden = openRightWindows.length === 0 || layout.collapsed.right;
  const bottomHidden = openBottomWindows.length === 0 || layout.collapsed.bottom;

  const readDragWindowId = (e: DragEvent): string | null => {
    const payload =
      e.dataTransfer?.getData(DND_MIME) ||
      e.dataTransfer?.getData(LEGACY_DND_MIME);
    if (payload && windowMap.has(payload)) return payload;
    if (draggingId && windowMap.has(draggingId)) return draggingId;
    return null;
  };

  const canDropInZone = (winId: string | null, zone: DockZone): boolean => {
    if (!winId) return false;
    const def = windowMap.get(winId);
    if (!def || !isZoneAllowed(def, zone)) return false;
    const currentZone = layoutController.findZone(winId);
    if (currentZone === zone) return features.allowReorderTabs;
    return features.allowMoveWindows;
  };

  const handleDragStart = (e: DragEvent, winId: string) => {
    if (!features.allowMoveWindows && !features.allowReorderTabs) {
      e.preventDefault();
      return;
    }
    setDraggingId(winId);
    try {
      e.dataTransfer.setData(DND_MIME, winId);
      e.dataTransfer.setData(LEGACY_DND_MIME, winId);
      e.dataTransfer.setData("text/plain", winId);
      e.dataTransfer.effectAllowed = "move";
    } catch {}
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDropTarget(null);
  };

  const renderRail = (zone: DockZone, items: WorkbenchWindowDef[]) => {
    const draggedDef = draggingId ? windowMap.get(draggingId) : undefined;
    const isDropZoneAllowed =
      Boolean(draggingId) &&
      features.allowMoveWindows &&
      Boolean(draggedDef && isZoneAllowed(draggedDef, zone));
    const canDropHere = Boolean(draggingId && canDropInZone(draggingId, zone));

    if (items.length === 0 && !isDropZoneAllowed) {
      return null;
    }

    const activeId = layout.activeTab[zone];
    const isCollapsed = layout.collapsed[zone];
    const hasOpenItems = openZoneWindows(zone).length > 0;
    const isSideRail = zone === "left" || zone === "right";
    const canDragRail = features.allowMoveWindows || features.allowReorderTabs;

    if (zone === "bottom" && hasOpenItems && !isCollapsed) {
      return null;
    }

    const isRailEndDrop =
      dropTarget?.zone === zone &&
      dropTarget.surface === "rail" &&
      dropTarget.itemId === null;

    return (
      <div
        className={
          `wb-rail wb-rail-${zone}` +
          (canDropHere ? " wb-drop-eligible" : "") +
          (isRailEndDrop ? " wb-drop-active" : "") +
          (items.length === 0 ? " is-empty-target" : "")
        }
        aria-label={`${ZONE_LABELS[zone]} dock bar`}
        onDragOver={(e) => {
          const wid = readDragWindowId(e);
          if (!canDropInZone(wid, zone)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setDropTarget({
            zone,
            surface: "rail",
            itemId: null,
            position: "after",
          });
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropTarget((prev) =>
              prev?.zone === zone && prev.surface === "rail" ? null : prev,
            );
          }
        }}
        onDrop={(e) => {
          const wid = readDragWindowId(e);
          if (!canDropInZone(wid, zone) || !wid) return;
          e.preventDefault();
          layoutController.moveWindow(wid, zone);
          handleDragEnd();
        }}
      >
        <div className="wb-rail-items">
          {items.map((w, idx) => {
            const active =
              !isCollapsed && !closedSet.has(w.id) && activeId === w.id;
            const isItemDrop =
              dropTarget?.zone === zone &&
              dropTarget.surface === "rail" &&
              dropTarget.itemId === w.id &&
              draggingId !== w.id;
            const rawIdx = layout.zones[zone].indexOf(w.id);
            const baseIdx = rawIdx >= 0 ? rawIdx : idx;
            return (
              <button
                key={w.id}
                type="button"
                className={
                  "wb-rail-btn" +
                  (active ? " active" : "") +
                  (draggingId === w.id ? " is-dragging" : "") +
                  (isItemDrop
                    ? dropTarget.position === "before"
                      ? " wb-drop-before"
                      : " wb-drop-after"
                    : "")
                }
                draggable={canDragRail}
                onDragStart={(e) => handleDragStart(e, w.id)}
                onDragEnd={handleDragEnd}
                onDragOver={(e) => {
                  const wid = readDragWindowId(e);
                  if (!canDropInZone(wid, zone)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pos: "before" | "after" = isSideRail
                    ? e.clientY < rect.top + rect.height / 2
                      ? "before"
                      : "after"
                    : e.clientX < rect.left + rect.width / 2
                      ? "before"
                      : "after";
                  setDropTarget({
                    zone,
                    surface: "rail",
                    itemId: w.id,
                    position: pos,
                  });
                }}
                onDrop={(e) => {
                  const wid = readDragWindowId(e);
                  if (!canDropInZone(wid, zone) || !wid) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const pos: "before" | "after" = isSideRail
                    ? e.clientY < rect.top + rect.height / 2
                      ? "before"
                      : "after"
                    : e.clientX < rect.left + rect.width / 2
                      ? "before"
                      : "after";
                  layoutController.moveWindow(
                    wid,
                    zone,
                    baseIdx + (pos === "after" ? 1 : 0),
                  );
                  handleDragEnd();
                }}
                aria-label={w.title}
                aria-pressed={active}
                title={
                  active
                    ? `Collapse ${w.title}`
                    : `Open ${w.title} in ${ZONE_LABELS[zone]} pane`
                }
                onClick={() => layoutController.toggleWindow(w.id)}
              >
                <span className="wb-rail-icon">{w.icon}</span>
                {!isSideRail && (
                  <span className="wb-rail-label">{w.title}</span>
                )}
                {w.badge !== undefined && w.badge !== "" && (
                  <span className="wb-rail-badge">{w.badge}</span>
                )}
              </button>
            );
          })}
          {items.length > 0 && isRailEndDrop && (
            <div className="wb-rail-drop-end" aria-hidden="true" />
          )}
          {items.length === 0 && isDropZoneAllowed && (
            <span
              className="wb-rail-drop-hint"
              title={`Drop in ${ZONE_LABELS[zone]}`}
              aria-label={`Drop in ${ZONE_LABELS[zone]}`}
            >
              {isSideRail ? (
                <ArrowLeftRight size={14} aria-hidden="true" />
              ) : (
                `Drop in ${ZONE_LABELS[zone]}`
              )}
            </span>
          )}
        </div>
        {zone === "bottom" && (
          <div className="wb-rail-trailing">
            {features.allowLayoutReset && layoutController.isCustomized && (
              <button
                type="button"
                className="wb-rail-util-btn"
                title="Reset window layout to defaults"
                onClick={() => layoutController.resetLayout()}
              >
                <RotateCcw size={14} />
                <span>Reset layout</span>
              </button>
            )}
            {features.allowCollapseZones && items.length > 0 && (
              <button
                type="button"
                className="wb-rail-util-btn"
                aria-label={
                  isCollapsed ? "Expand bottom pane" : "Collapse bottom pane"
                }
                title={
                  isCollapsed ? "Expand bottom pane" : "Collapse bottom pane"
                }
                onClick={() => layoutController.setZoneCollapsed("bottom")}
              >
                {isCollapsed ? (
                  <ChevronUp size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderCollapseIcon = (zone: DockZone) => {
    if (zone === "left") return <PanelLeftClose size={14} />;
    if (zone === "right") return <PanelRightClose size={14} />;
    return <PanelBottomClose size={14} />;
  };

  const renderDockPane = (zone: DockZone, items: WorkbenchWindowDef[]) => {
    if (items.length === 0) return null;
    const activeId =
      layout.activeTab[zone] && items.some((w) => w.id === layout.activeTab[zone])
        ? layout.activeTab[zone]!
        : items[0].id;
    const activeWin = items.find((w) => w.id === activeId) ?? items[0];

    return (
      <section
        className={`wb-dock-pane wb-dock-${zone}`}
        aria-label={`${ZONE_LABELS[zone]} dock pane`}
      >
        <div
          className={
            "wb-dock-header" +
            (dropTarget?.zone === zone &&
            dropTarget.surface === "tabs" &&
            dropTarget.itemId === null
              ? " wb-drop-active"
              : "")
          }
          onDragOver={(e) => {
            const wid = readDragWindowId(e);
            if (!canDropInZone(wid, zone)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget({
              zone,
              surface: "tabs",
              itemId: null,
              position: "after",
            });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDropTarget((prev) =>
                prev?.zone === zone && prev.surface === "tabs" ? null : prev,
              );
            }
          }}
          onDrop={(e) => {
            const wid = readDragWindowId(e);
            if (!canDropInZone(wid, zone) || !wid) return;
            e.preventDefault();
            layoutController.moveWindow(wid, zone);
            handleDragEnd();
          }}
        >
          <div
            className="wb-dock-tabs"
            role="tablist"
            aria-label={`${ZONE_LABELS[zone]} pane tabs`}
          >
            {items.map((w, idx) => {
              const selected = w.id === activeId;
              const canCloseTab = features.allowCollapseZones || items.length > 1;
              const rawZoneIdx = layout.zones[zone].indexOf(w.id);
              const dropIdx = rawZoneIdx >= 0 ? rawZoneIdx : idx;
              const isTabDrop =
                dropTarget?.zone === zone &&
                dropTarget.surface === "tabs" &&
                dropTarget.itemId === w.id &&
                draggingId !== w.id;
              return (
                <div
                  key={w.id}
                  draggable={features.allowMoveWindows || features.allowReorderTabs}
                  onDragStart={(e) => handleDragStart(e, w.id)}
                  onDragEnd={handleDragEnd}
                  onDragOver={(e) => {
                    const wid = readDragWindowId(e);
                    if (!canDropInZone(wid, zone)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "move";
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos: "before" | "after" =
                      e.clientX < rect.left + rect.width / 2
                        ? "before"
                        : "after";
                    setDropTarget({
                      zone,
                      surface: "tabs",
                      itemId: w.id,
                      position: pos,
                    });
                  }}
                  onDrop={(e) => {
                    const wid = readDragWindowId(e);
                    if (!canDropInZone(wid, zone) || !wid) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pos: "before" | "after" =
                      e.clientX < rect.left + rect.width / 2
                        ? "before"
                        : "after";
                    layoutController.moveWindow(
                      wid,
                      zone,
                      dropIdx + (pos === "after" ? 1 : 0),
                    );
                    handleDragEnd();
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && canCloseTab) {
                      e.preventDefault();
                      layoutController.closeWindow(w.id);
                    }
                  }}
                  className={
                    "wb-dock-tab" +
                    (selected ? " active" : "") +
                    (draggingId === w.id ? " is-dragging" : "") +
                    (isTabDrop
                      ? dropTarget.position === "before"
                        ? " wb-drop-before"
                        : " wb-drop-after"
                      : "")
                  }
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className="wb-dock-tab-btn"
                    title={
                      features.allowMoveWindows
                        ? `${w.title} (drag to reorder or dock in another pane)`
                        : w.title
                    }
                    onClick={() => layoutController.openWindow(w.id)}
                  >
                    {w.icon}
                    <span>{w.title}</span>
                    {w.badge !== undefined && w.badge !== "" && (
                      <span className="wb-tab-badge">{w.badge}</span>
                    )}
                  </button>
                  {canCloseTab && (
                    <button
                      type="button"
                      className="wb-dock-tab-close"
                      aria-label={`Close ${w.title} tab`}
                      title={`Close ${w.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        layoutController.closeWindow(w.id);
                      }}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="wb-dock-actions">
            {activeWin.headerActions}
            {features.allowMoveWindows && (
              <Menu withinPortal={false} position="bottom-end">
                <Menu.Target>
                  <button
                    type="button"
                    className="wb-dock-action-btn"
                    title={`Move ${activeWin.title} to another pane`}
                    aria-label={`Move ${activeWin.title}`}
                  >
                    <ArrowLeftRight size={14} />
                  </button>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>Dock “{activeWin.title}” in</Menu.Label>
                  {DOCK_ZONES.filter(
                    (z) => z !== zone && isZoneAllowed(activeWin, z),
                  ).map((targetZone) => (
                    <Menu.Item
                      key={targetZone}
                      onClick={() =>
                        layoutController.moveWindow(activeWin.id, targetZone)
                      }
                    >
                      Move to {ZONE_LABELS[targetZone]}
                    </Menu.Item>
                  ))}
                  {features.allowLayoutReset && layoutController.isCustomized && (
                    <>
                      <Menu.Divider />
                      <Menu.Item
                        leftSection={<RotateCcw size={14} />}
                        onClick={() => layoutController.resetLayout()}
                      >
                        Reset layout
                      </Menu.Item>
                    </>
                  )}
                </Menu.Dropdown>
              </Menu>
            )}
            {features.allowCollapseZones && (
              <button
                type="button"
                className="wb-dock-action-btn"
                title={`Collapse ${ZONE_LABELS[zone].toLowerCase()} pane`}
                aria-label={`Collapse ${ZONE_LABELS[zone].toLowerCase()} pane`}
                onClick={() => layoutController.setZoneCollapsed(zone, true)}
              >
                {renderCollapseIcon(zone)}
              </button>
            )}
          </div>
        </div>

        <div className="wb-dock-body">
          {items.map((w) => {
            const visible = w.id === activeId;
            const inheritsTheme = w.inheritTheme !== false;
            return (
              <div
                key={w.id}
                role="tabpanel"
                data-inherit-theme={inheritsTheme ? "true" : "false"}
                className={
                  "wb-dock-window" +
                  (inheritsTheme ? " wb-theme-inherit" : " wb-theme-isolated")
                }
                style={{ display: visible ? "flex" : "none" }}
              >
                {w.render({
                  zone,
                  close: () => layoutController.closeWindow(w.id),
                })}
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="assessment-content">
      <div
        className={
          "assessment-workbench wb-workbench" + (className ? ` ${className}` : "")
        }
        style={wbStyle as CSSProperties | undefined}
        data-wb-theme={wbTokens?.themeId}
        data-wb-scheme={wbTokens?.colorScheme}
        data-dragging={draggingId ? "true" : undefined}
        inert={inert || undefined}
        aria-hidden={ariaHidden || undefined}
      >
        {toolbar}
        <div className="wb-body">
          <div className="wb-middle-row">
            {renderRail("left", leftWindows)}
            <div className="wb-stage">
              <SplitPane
                label="Resize workspace and right pane"
                storageKey={splitStorageKeys.right}
                storage={splitStorage}
                initial={splitInitials?.right ?? 74}
                secondHidden={rightHidden}
                first={
                  <SplitPane
                    label="Resize left pane and editor"
                    storageKey={splitStorageKeys.left}
                    storage={splitStorage}
                    initial={splitInitials?.left ?? 36}
                    firstHidden={leftHidden}
                    first={renderDockPane("left", openLeftWindows)}
                    second={
                      <div className="wb-center-column">
                        <div className="wb-center-stack">
                          <SplitPane
                            label="Resize editor and bottom pane"
                            direction="vertical"
                            storageKey={splitStorageKeys.bottom}
                            storage={splitStorage}
                            initial={splitInitials?.bottom ?? 64}
                            secondHidden={bottomHidden}
                            first={center}
                            second={renderDockPane("bottom", openBottomWindows)}
                          />
                        </div>
                        {renderRail("bottom", bottomWindows)}
                      </div>
                    }
                  />
                }
                second={renderDockPane("right", openRightWindows)}
              />
            </div>
            {renderRail("right", rightWindows)}
          </div>
          {statusBar}
        </div>
      </div>
    </div>
  );
}
