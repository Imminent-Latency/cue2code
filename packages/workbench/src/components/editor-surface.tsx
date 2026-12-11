"use client";

import { Button, Paper } from "@mantine/core";
import { Code2, Columns2, FileText, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { VirtualEditorTab } from "../extensions";

export type SplitRightGroupProps = {
  activeFile?: string;
  openTabs?: string[];
  onSelectTab?: (path: string) => void;
  onCloseTab?: (path: string) => void;
  onCloseSplit: () => void;
  editor: ReactNode;
};

export function EditorSurface({
  multiFileTabs,
  singleFileLabel,
  openTabs = [],
  activeFile,
  activeEntryPath: _activeEntryPath,
  onSelectTab,
  onCloseTab,
  virtualTabs = [],
  activeVirtualTabId,
  onSelectVirtualTab,
  onCloseVirtualTab,
  renderVirtualTab,
  splitRight,
  onToggleSplit,
  breadcrumbs,
  headerControls,
  editor,
  saveStatus,
  diagnosticErrors,
  diagnosticStatus,
  diagnosticDetail,
  retryLabel,
  onRetryDiagnostics,
  statusMeta,
  showStatus = true,
}: {
  multiFileTabs: boolean;
  singleFileLabel?: string;
  openTabs?: string[];
  activeFile?: string;
  activeEntryPath?: string;
  onSelectTab?: (path: string) => void;
  onCloseTab?: (path: string) => void;
  virtualTabs?: VirtualEditorTab[];
  activeVirtualTabId?: string;
  onSelectVirtualTab?: (id: string) => void;
  onCloseVirtualTab?: (id: string) => void;
  renderVirtualTab?: (tab: VirtualEditorTab) => ReactNode;
  splitRight?: SplitRightGroupProps | null;
  onToggleSplit?: () => void;
  breadcrumbs?: ReactNode;
  headerControls?: ReactNode;
  editor: ReactNode;
  saveStatus: string;
  diagnosticErrors: number;
  diagnosticStatus: string;
  diagnosticDetail?: string;
  retryLabel?: string;
  onRetryDiagnostics?: () => void;
  statusMeta: string;
  /** Omit the `.editor-status` footer for hosts with their own global status bar. */
  showStatus?: boolean;
}) {
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = tabsRef.current;
    const active = strip?.querySelector<HTMLElement>(".aoc-open-tab.active");
    if (!strip || !active) return;
    const start = active.offsetLeft - strip.offsetLeft;
    const end = start + active.offsetWidth + 16;
    if (start < strip.scrollLeft) strip.scrollLeft = start;
    else if (end > strip.scrollLeft + strip.clientWidth)
      strip.scrollLeft = end - strip.clientWidth;
  }, [activeFile, activeVirtualTabId, openTabs.length, virtualTabs.length]);

  const activeVirtualTab = activeVirtualTabId
    ? virtualTabs.find((t) => t.id === activeVirtualTabId)
    : undefined;

  const hasHeaderRight = Boolean(headerControls || onToggleSplit);

  const primaryTabs = multiFileTabs ? (
    <div
      ref={tabsRef}
      className="aoc-file-tabs"
      role="tablist"
      aria-label="Open project files"
    >
      {openTabs.map((tabPath) => {
        const labelName = tabPath.split("/").pop() ?? tabPath;
        const isActiveTab = !activeVirtualTab && tabPath === activeFile;
        return (
          <div
            key={tabPath}
            className={"aoc-open-tab" + (isActiveTab ? " active" : "")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActiveTab}
              className="aoc-open-tab-btn"
              title={tabPath}
              onClick={() => onSelectTab?.(tabPath)}
            >
              <Code2 size={14} />
              <span>{labelName}</span>
            </button>
            {openTabs.length > 1 && onCloseTab && (
              <button
                type="button"
                className="aoc-open-tab-close"
                aria-label={`Close ${tabPath}`}
                onClick={() => onCloseTab(tabPath)}
              >
                <X size={14} />
              </button>
            )}
          </div>
        );
      })}
      {virtualTabs.map((vtab) => {
        const isActiveV = activeVirtualTab?.id === vtab.id;
        return (
          <div
            key={`vtab:${vtab.id}`}
            className={
              "aoc-open-tab wb-virtual-tab" + (isActiveV ? " active" : "")
            }
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActiveV}
              className="aoc-open-tab-btn"
              title={vtab.title}
              onClick={() => onSelectVirtualTab?.(vtab.id)}
            >
              <FileText size={14} />
              <span>{vtab.title}</span>
            </button>
            {onCloseVirtualTab && (
              <button
                type="button"
                className="aoc-open-tab-close"
                aria-label={`Close ${vtab.title}`}
                onClick={() => onCloseVirtualTab(vtab.id)}
              >
                <X size={14} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  ) : (
    <span className="file-tab">
      <Code2 size={16} /> {singleFileLabel}
    </span>
  );

  const splitTabs = splitRight ? (
    <div
      className="aoc-file-tabs"
      role="tablist"
      aria-label="Split editor files"
    >
      {(
        splitRight.openTabs ??
        (splitRight.activeFile ? [splitRight.activeFile] : [])
      ).map((tabPath) => {
        const labelName = tabPath.split("/").pop() ?? tabPath;
        const isActive = tabPath === splitRight.activeFile;
        return (
          <div
            key={`split:${tabPath}`}
            className={"aoc-open-tab" + (isActive ? " active" : "")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              className="aoc-open-tab-btn"
              title={tabPath}
              onClick={() => splitRight.onSelectTab?.(tabPath)}
            >
              <Code2 size={14} />
              <span>{labelName}</span>
            </button>
          </div>
        );
      })}
    </div>
  ) : null;

  const headerRight = hasHeaderRight ? (
    <div className="wb-editor-controls">
      {headerControls}
      {onToggleSplit && (
        <button
          type="button"
          className="wb-dock-action-btn"
          title={splitRight ? "Close split editor" : "Split editor right"}
          aria-label={splitRight ? "Close split editor" : "Split editor right"}
          aria-pressed={Boolean(splitRight)}
          onClick={onToggleSplit}
        >
          <Columns2 size={14} />
        </button>
      )}
    </div>
  ) : null;

  return (
    <Paper radius={0} className="panel coding-pane wb-center-pane">
      {splitRight ? (
        // With a split, the header is divided at the same point as the editor
        // groups below it, so each group's tabs sit directly above its editor
        // and both editors start on the same line. The split toggle (pressed)
        // closes the split; without a toggle the group gets its own close.
        <div className="pane-title wb-editor-header is-split">
          <div className="wb-editor-header-group">{primaryTabs}</div>
          <div
            className="wb-editor-header-group"
            aria-label="Split editor group tabs"
          >
            {splitTabs}
            {headerRight}
            {!onToggleSplit && (
              <button
                type="button"
                className="wb-dock-action-btn"
                aria-label="Close split editor pane"
                title="Close split editor"
                onClick={splitRight.onCloseSplit}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="pane-title wb-editor-header">
          {primaryTabs}
          {headerRight}
        </div>
      )}
      {breadcrumbs}
      <div className="editor-section">
        {splitRight ? (
          <div className="wb-editor-groups">
            <div className="wb-editor-group">
              <div
                className="editor-area"
                style={{ display: activeVirtualTab ? "none" : undefined }}
              >
                {editor}
              </div>
              {activeVirtualTab && renderVirtualTab && (
                <div className="editor-area" style={{ overflow: "auto" }}>
                  {renderVirtualTab(activeVirtualTab)}
                </div>
              )}
            </div>
            <div className="wb-editor-group" aria-label="Split editor group">
              <div className="editor-area">{splitRight.editor}</div>
            </div>
          </div>
        ) : (
          <>
            <div
              className="editor-area"
              style={{ display: activeVirtualTab ? "none" : undefined }}
            >
              {editor}
            </div>
            {activeVirtualTab && renderVirtualTab && (
              <div className="editor-area" style={{ overflow: "auto" }}>
                {renderVirtualTab(activeVirtualTab)}
              </div>
            )}
          </>
        )}
        {showStatus && (
        <div className="editor-status">
          <span>{saveStatus}</span>
          <span className={diagnosticErrors ? "error-text" : ""} role="status">
            <span title={diagnosticDetail || undefined}>{diagnosticStatus}</span>
            {onRetryDiagnostics && retryLabel && (
              <Button
                variant="subtle"
                size="xs"
                className="button ghost compact"
                onClick={onRetryDiagnostics}
              >
                {retryLabel}
              </Button>
            )}
          </span>
          <span>{statusMeta}</span>
        </div>
        )}
      </div>
    </Paper>
  );
}
