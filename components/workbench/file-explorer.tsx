"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Edit2,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Play,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { buildFileTree, type FileTreeNode } from "@/lib/file-tree";

const CODE_FILE_EXT_RE = /\.(java|cpp|cc|cxx|hpp|hh|hxx|h|ts|tsx|js|jsx|py)$/i;

export function FileExplorer({
  files,
  folders = [],
  activeFile,
  activeEntryPath,
  runnableSet,
  rootDir,
  rootLabel,
  title = "PROJECT",
  ariaLabel = "Project Files",
  readOnly = false,
  onSelectFile,
  onSetEntryFile,
  onCreateFile,
  onCreateFolder,
  onRenamePath,
  onDeletePath,
  onRefreshFiles,
  footerActions,
}: {
  files: Record<string, string>;
  folders?: string[];
  activeFile: string;
  activeEntryPath?: string;
  runnableSet?: Set<string>;
  rootDir?: string;
  rootLabel?: string;
  title?: string;
  ariaLabel?: string;
  readOnly?: boolean;
  onSelectFile: (filePath: string) => void;
  onSetEntryFile?: (filePath: string) => void;
  onCreateFile?: (filePath: string) => Promise<boolean>;
  onCreateFolder?: (folderPath: string) => Promise<boolean>;
  onRenamePath?: (oldPath: string, newPath: string) => Promise<boolean>;
  onDeletePath?: (targetPath: string) => Promise<boolean>;
  onRefreshFiles?: () => void;
  footerActions?: ReactNode;
}) {
  const tree = useMemo(
    () => buildFileTree(files, folders),
    [files, folders],
  );

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(["src"]));
  const [creating, setCreating] = useState<{
    kind: "file" | "folder";
    parent: string;
  } | null>(null);
  const [createName, setCreateName] = useState("");
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);

  const canCreateFile = !readOnly && Boolean(onCreateFile);
  const canCreateFolder = !readOnly && Boolean(onCreateFolder);
  const canRename = !readOnly && Boolean(onRenamePath);
  const canDelete = !readOnly && Boolean(onDeletePath);

  const expandAncestors = (targetPath: string, includeSelf: boolean) => {
    const parts = targetPath.split("/").filter(Boolean);
    const limit = includeSelf ? parts.length : Math.max(0, parts.length - 1);
    if (limit === 0) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      let changed = false;
      let acc = "";
      for (let i = 0; i < limit; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        if (!next.has(acc)) {
          next.add(acc);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  useEffect(() => {
    if (activeFile) {
      expandAncestors(activeFile, false);
    }
  }, [activeFile]);

  const toggleFolder = (folderPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const startCreate = (kind: "file" | "folder", parent = "") => {
    setRenamingPath(null);
    setConfirmDelete(null);
    setCreating({ kind, parent });
    setCreateName("");
    if (parent) {
      expandAncestors(parent, true);
    }
  };

  const submitCreate = async () => {
    if (!creating || busy) return;
    const raw = createName.trim().replace(/^\/+|\/+$/g, "");
    if (!raw) {
      setCreating(null);
      return;
    }
    const targetPath = creating.parent ? `${creating.parent}/${raw}` : raw;
    setBusy(true);
    try {
      const ok =
        creating.kind === "file"
          ? ((await onCreateFile?.(targetPath)) ?? false)
          : ((await onCreateFolder?.(targetPath)) ?? false);
      if (ok) {
        expandAncestors(targetPath, creating.kind === "folder");
        setCreating(null);
        setCreateName("");
      }
    } finally {
      setBusy(false);
    }
  };

  const submitRename = async () => {
    if (!renamingPath || busy || !onRenamePath) return;
    const raw = renameValue.trim().replace(/^\/+|\/+$/g, "");
    if (!raw) {
      setRenamingPath(null);
      return;
    }
    const slashIdx = renamingPath.lastIndexOf("/");
    const parent = slashIdx >= 0 ? renamingPath.slice(0, slashIdx) : "";
    const nextPath = raw.includes("/")
      ? raw
      : parent
        ? `${parent}/${raw}`
        : raw;
    if (nextPath === renamingPath) {
      setRenamingPath(null);
      return;
    }
    setBusy(true);
    try {
      const ok = await onRenamePath(renamingPath, nextPath);
      if (ok) {
        expandAncestors(nextPath, false);
        setRenamingPath(null);
        setRenameValue("");
      }
    } finally {
      setBusy(false);
    }
  };

  const copyRootPath = async () => {
    const target = rootDir ?? rootLabel;
    if (!target) return;
    try {
      await navigator.clipboard.writeText(target);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1500);
    } catch {
      /* Ignore clipboard errors. */
    }
  };

  const renderInlineCreate = (parent: string, depth: number) => {
    if (!creating || creating.parent !== parent) return null;
    return (
      <div
        className="aoc-tree-inline-form"
        style={{ paddingLeft: `${depth * 14 + 10}px` }}
      >
        <input
          type="text"
          className="aoc-tree-input"
          autoFocus
          disabled={busy}
          placeholder={
            creating.kind === "file"
              ? "Grid.java or example.txt"
              : "subfolder or a/b"
          }
          aria-label={
            creating.kind === "file" ? "New file name" : "New folder name"
          }
          value={createName}
          onChange={(e) => setCreateName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submitCreate();
            } else if (e.key === "Escape") {
              setCreating(null);
            }
          }}
        />
        <button
          type="button"
          className="aoc-tree-icon-btn"
          aria-label="Confirm create"
          disabled={busy}
          onClick={() => void submitCreate()}
        >
          <Check size={12} />
        </button>
        <button
          type="button"
          className="aoc-tree-icon-btn"
          aria-label="Cancel create"
          disabled={busy}
          onClick={() => setCreating(null)}
        >
          <X size={12} />
        </button>
      </div>
    );
  };

  const renderNode = (node: FileTreeNode, depth: number) => {
    if (node.kind === "folder") {
      const isOpen = expanded.has(node.path);
      const isSourceRoot = node.path === "src";
      const isRenaming = renamingPath === node.path;
      const isConfirmingDel = confirmDelete === node.path;

      return (
        <div key={node.path} className="aoc-tree-folder-group">
          <div
            className={
              "aoc-tree-row folder" + (isSourceRoot ? " is-source-root" : "")
            }
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
          >
            {isRenaming ? (
              <div className="aoc-tree-inline-rename">
                <input
                  type="text"
                  className="aoc-tree-input"
                  autoFocus
                  disabled={busy}
                  aria-label={`Rename ${node.name}`}
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void submitRename();
                    } else if (e.key === "Escape") {
                      setRenamingPath(null);
                    }
                  }}
                />
                <button
                  type="button"
                  className="aoc-tree-icon-btn"
                  aria-label="Save rename"
                  onClick={() => void submitRename()}
                >
                  <Check size={12} />
                </button>
                <button
                  type="button"
                  className="aoc-tree-icon-btn"
                  aria-label="Cancel rename"
                  onClick={() => setRenamingPath(null)}
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="aoc-tree-select"
                  onClick={() => toggleFolder(node.path)}
                  aria-expanded={isOpen}
                >
                  {isOpen ? (
                    <ChevronDown size={13} className="aoc-tree-chev" />
                  ) : (
                    <ChevronRight size={13} className="aoc-tree-chev" />
                  )}
                  {isOpen ? (
                    <FolderOpen size={14} className="aoc-tree-folder-icon" />
                  ) : (
                    <Folder size={14} className="aoc-tree-folder-icon" />
                  )}
                  <span className="aoc-tree-name">{node.name}</span>
                </button>
                <div className="aoc-tree-row-actions">
                  {isConfirmingDel && onDeletePath ? (
                    <>
                      <button
                        type="button"
                        className="aoc-tree-icon-btn danger"
                        title={`Confirm delete ${node.path}`}
                        aria-label={`Confirm delete ${node.path}`}
                        onClick={() => {
                          setBusy(true);
                          void onDeletePath(node.path).finally(() => {
                            setBusy(false);
                            setConfirmDelete(null);
                          });
                        }}
                      >
                        <Check size={12} />
                      </button>
                      <button
                        type="button"
                        className="aoc-tree-icon-btn"
                        aria-label="Cancel delete"
                        onClick={() => setConfirmDelete(null)}
                      >
                        <X size={12} />
                      </button>
                    </>
                  ) : (
                    <>
                      {canCreateFile && (
                        <button
                          type="button"
                          className="aoc-tree-icon-btn"
                          title={`New file in ${node.path}`}
                          aria-label={`New file in ${node.path}`}
                          onClick={() => startCreate("file", node.path)}
                        >
                          <FilePlus size={12} />
                        </button>
                      )}
                      {canCreateFolder && (
                        <button
                          type="button"
                          className="aoc-tree-icon-btn"
                          title={`New subfolder in ${node.path}`}
                          aria-label={`New subfolder in ${node.path}`}
                          onClick={() => startCreate("folder", node.path)}
                        >
                          <FolderPlus size={12} />
                        </button>
                      )}
                      {canRename && (
                        <button
                          type="button"
                          className="aoc-tree-icon-btn"
                          title={`Rename ${node.name}`}
                          aria-label={`Rename ${node.name}`}
                          onClick={() => {
                            setConfirmDelete(null);
                            setCreating(null);
                            setRenamingPath(node.path);
                            setRenameValue(node.name);
                          }}
                        >
                          <Edit2 size={12} />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          className="aoc-tree-icon-btn danger"
                          title={`Delete ${node.path}`}
                          aria-label={`Delete ${node.path}`}
                          onClick={() => setConfirmDelete(node.path)}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </>
            )}
          </div>
          {isOpen && (
            <div className="aoc-tree-children">
              {renderInlineCreate(node.path, depth + 1)}
              {node.children.map((child) => renderNode(child, depth + 1))}
            </div>
          )}
        </div>
      );
    }

    const isSelected = node.path === activeFile;
    const isEntry =
      activeEntryPath !== undefined && node.path === activeEntryPath;
    const isRunnable = runnableSet?.has(node.path) ?? false;
    const isRenaming = renamingPath === node.path;
    const isConfirmingDel = confirmDelete === node.path;
    const isCode = CODE_FILE_EXT_RE.test(node.name);

    return (
      <div
        key={node.path}
        className={"aoc-tree-row file" + (isSelected ? " active" : "")}
        style={{ paddingLeft: `${depth * 14 + 22}px` }}
      >
        {isRenaming ? (
          <div className="aoc-tree-inline-rename">
            <input
              type="text"
              className="aoc-tree-input"
              autoFocus
              disabled={busy}
              aria-label={`Rename ${node.name}`}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submitRename();
                } else if (e.key === "Escape") {
                  setRenamingPath(null);
                }
              }}
            />
            <button
              type="button"
              className="aoc-tree-icon-btn"
              aria-label="Save rename"
              onClick={() => void submitRename()}
            >
              <Check size={12} />
            </button>
            <button
              type="button"
              className="aoc-tree-icon-btn"
              aria-label="Cancel rename"
              onClick={() => setRenamingPath(null)}
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="aoc-tree-select"
              onClick={() => onSelectFile(node.path)}
              title={isEntry ? `${node.path} (active Run entry)` : node.path}
            >
              {isCode ? (
                <Code2 size={13} className="aoc-tree-file-icon" />
              ) : (
                <FileText size={13} className="aoc-tree-file-icon" />
              )}
              <span className="aoc-tree-name">{node.name}</span>
            </button>
            <div className="aoc-tree-row-actions">
              {isConfirmingDel && onDeletePath ? (
                <>
                  <button
                    type="button"
                    className="aoc-tree-icon-btn danger"
                    aria-label={`Confirm delete ${node.path}`}
                    onClick={() => {
                      setBusy(true);
                      void onDeletePath(node.path).finally(() => {
                        setBusy(false);
                        setConfirmDelete(null);
                      });
                    }}
                  >
                    <Check size={12} />
                  </button>
                  <button
                    type="button"
                    className="aoc-tree-icon-btn"
                    aria-label="Cancel delete"
                    onClick={() => setConfirmDelete(null)}
                  >
                    <X size={12} />
                  </button>
                </>
              ) : (
                <>
                  {isRunnable && !isEntry && onSetEntryFile && (
                    <button
                      type="button"
                      className="aoc-tree-icon-btn"
                      title={`Set ${node.path} as Run entry`}
                      aria-label={`Set ${node.path} as Run entry`}
                      onClick={() => onSetEntryFile(node.path)}
                    >
                      <Play size={11} />
                    </button>
                  )}
                  {canRename && (
                    <button
                      type="button"
                      className="aoc-tree-icon-btn"
                      title={`Rename ${node.name}`}
                      aria-label={`Rename ${node.name}`}
                      onClick={() => {
                        setConfirmDelete(null);
                        setCreating(null);
                        setRenamingPath(node.path);
                        setRenameValue(node.name);
                      }}
                    >
                      <Edit2 size={12} />
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      className="aoc-tree-icon-btn danger"
                      title={`Delete ${node.path}`}
                      aria-label={`Delete ${node.path}`}
                      onClick={() => setConfirmDelete(node.path)}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  const displayLabel = rootLabel ?? rootDir;

  return (
    <aside className="aoc-file-explorer" aria-label={ariaLabel}>
      <div className="aoc-file-explorer-head">
        <span title={rootDir}>{title}</span>
        <div className="aoc-tree-head-actions">
          {canCreateFile && (
            <button
              type="button"
              className="aoc-tree-icon-btn"
              title="New file at project root"
              aria-label="New file"
              onClick={() => startCreate("file", "")}
            >
              <FilePlus size={14} />
            </button>
          )}
          {canCreateFolder && (
            <button
              type="button"
              className="aoc-tree-icon-btn"
              title="New folder at project root"
              aria-label="New folder"
              onClick={() => startCreate("folder", "")}
            >
              <FolderPlus size={14} />
            </button>
          )}
          {onRefreshFiles && (
            <button
              type="button"
              className="aoc-tree-icon-btn"
              title="Reload project files from disk"
              aria-label="Reload project files"
              onClick={onRefreshFiles}
            >
              <RefreshCw size={13} />
            </button>
          )}
        </div>
      </div>
      <div className="aoc-file-tree-scroll" role="tree">
        {renderInlineCreate("", 0)}
        {tree.map((node) => renderNode(node, 0))}
      </div>
      {(displayLabel || footerActions) && (
        <div className="aoc-tree-footer">
          {displayLabel && (
            <button
              type="button"
              className="aoc-tree-path-btn"
              title={`${rootDir ?? displayLabel} (click to copy path)`}
              onClick={() => void copyRootPath()}
            >
              {copiedPath ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedPath ? "Copied path" : displayLabel}</span>
            </button>
          )}
          {footerActions}
        </div>
      )}
    </aside>
  );
}
