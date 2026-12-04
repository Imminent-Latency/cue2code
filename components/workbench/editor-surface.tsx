"use client";

import type { ReactNode } from "react";
import { Code2, X } from "lucide-react";
import { Button, Panel } from "@/components/ui";

export function EditorSurface({
  multiFileTabs,
  singleFileLabel,
  openTabs = [],
  activeFile,
  activeEntryPath,
  onSelectTab,
  onCloseTab,
  headerControls,
  editor,
  saveStatus,
  diagnosticErrors,
  diagnosticStatus,
  diagnosticDetail,
  retryLabel,
  onRetryDiagnostics,
  statusMeta,
}: {
  multiFileTabs: boolean;
  singleFileLabel?: string;
  openTabs?: string[];
  activeFile?: string;
  activeEntryPath?: string;
  onSelectTab?: (path: string) => void;
  onCloseTab?: (path: string) => void;
  headerControls?: ReactNode;
  editor: ReactNode;
  saveStatus: string;
  diagnosticErrors: number;
  diagnosticStatus: string;
  diagnosticDetail?: string;
  retryLabel?: string;
  onRetryDiagnostics?: () => void;
  statusMeta: string;
}) {
  return (
    <Panel className="coding-pane wb-center-pane">
      <div className="pane-title wb-editor-header">
        {multiFileTabs ? (
          <div
            className="aoc-file-tabs"
            role="tablist"
            aria-label="Open project files"
          >
            {openTabs.map((tabPath) => {
              const labelName = tabPath.split("/").pop() ?? tabPath;
              const isActiveTab = tabPath === activeFile;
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
                    <Code2 size={13} />
                    <span>{labelName}</span>
                    {tabPath === activeEntryPath && (
                      <span className="aoc-entry-tag" title="Run target">
                        ▶
                      </span>
                    )}
                  </button>
                  {openTabs.length > 1 && onCloseTab && (
                    <button
                      type="button"
                      className="aoc-open-tab-close"
                      aria-label={`Close ${tabPath}`}
                      onClick={() => onCloseTab(tabPath)}
                    >
                      <X size={11} />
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
        )}
        {headerControls && (
          <div className="wb-editor-controls">{headerControls}</div>
        )}
      </div>
      <div className="editor-section">
        <div className="editor-area">{editor}</div>
        <div className="editor-status">
          <span>{saveStatus}</span>
          <span className={diagnosticErrors ? "error-text" : ""} role="status">
            <span title={diagnosticDetail || undefined}>{diagnosticStatus}</span>
            {onRetryDiagnostics && retryLabel && (
              <Button
                className="button ghost compact"
                onClick={onRetryDiagnostics}
              >
                {retryLabel}
              </Button>
            )}
          </span>
          <span>{statusMeta}</span>
        </div>
      </div>
    </Panel>
  );
}
