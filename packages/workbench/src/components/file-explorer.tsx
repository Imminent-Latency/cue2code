"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerLeftUp,
  Edit2,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  Play,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import {
  buildFileTree,
  computeMovedPath,
  parentFolderPath,
  type FileTreeNode,
} from "@cue2code/vfs";
import { FileTypeIcon } from "./file-type-icon";

const DRAG_MIME = "application/x-cue2code-tree-node";

type DragPayload = {
  path: string;
  kind: "file" | "folder";
};

type ContextMenuTarget =
  | { kind: "file"; path: string; name: string }
  | { kind: "folder"; path: string; name: string }
  | { kind: "root" };

type ContextMenuState = {
  x: number;
  y: number;
  target: ContextMenuTarget;
};

export function FileExplorer({
  files,
  folders = [],
  activeFile,
  activeEntryPath,
  runnableSet,
  rootDir,
  rootLabel,
  title = "Project",
  ariaLabel = "Project files",
  readOnly = false,
  onSelectFile,
  onSetEntryFile,
  onCreateFile,
  onCreateFolder,
  onRenamePath,
  onDeletePath,
  onRefreshFiles,
  refreshLabel,
  footerActions,
}: {
  files: Record<string, string>;
  folders?: string[];
  activeFile?: string;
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
  refreshLabel?: string;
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
  const [dragging, setDragging] = useState<DragPayload | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const draggingRef = useRef<DragPayload | null>(null);
  const hoverExpandTimerRef = useRef<{
    folder: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  const canCreateFile = !readOnly && Boolean(onCreateFile);
  const canCreateFolder = !readOnly && Boolean(onCreateFolder);
  const canRename = !readOnly && Boolean(onRenamePath);
  const canDelete = !readOnly && Boolean(onDeletePath);

  const cancelFolderHoverExpand = () => {
    if (hoverExpandTimerRef.current) {
      clearTimeout(hoverExpandTimerRef.current.timer);
      hoverExpandTimerRef.current = null;
    }
  };

  const clearDragState = () => {
    cancelFolderHoverExpand();
    draggingRef.current = null;
    setDragging(null);
    setDropTarget(null);
  };

  useEffect(() => {
    return () => {
      cancelFolderHoverExpand();
    };
  }, []);

  // Fit the menu to the viewport using its real size: it opens at the pointer
  // and shifts left/up only as far as needed to stay 8px inside the window.
  useLayoutEffect(() => {
    const el = contextMenuRef.current;
    if (!contextMenu || !el) return;
    const rect = el.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(contextMenu.x, window.innerWidth - rect.width - 8),
    );
    const top = Math.max(
      8,
      Math.min(contextMenu.y, window.innerHeight - rect.height - 8),
    );
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const closeMenu = () => setContextMenu(null);
    const onMouseDown = (e: MouseEvent) => {
      if (
        contextMenuRef.current &&
        e.target instanceof Node &&
        contextMenuRef.current.contains(e.target)
      ) {
        return;
      }
      closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeMenu();
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("blur", closeMenu);
    return () => {
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("blur", closeMenu);
    };
  }, [contextMenu]);

  const remapExpandedPrefix = (oldPath: string, newPath: string) => {
    setExpanded((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const p of prev) {
        if (p === oldPath) {
          next.add(newPath);
          changed = true;
        } else if (p.startsWith(`${oldPath}/`)) {
          next.add(newPath + p.slice(oldPath.length));
          changed = true;
        } else {
          next.add(p);
        }
      }
      return changed ? next : prev;
    });
  };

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
        remapExpandedPrefix(renamingPath, nextPath);
        expandAncestors(nextPath, false);
        setRenamingPath(null);
        setRenameValue("");
      }
    } finally {
      setBusy(false);
    }
  };

  const movePathToFolder = async (
    sourcePath: string,
    targetFolder: string,
    sourceIsFolder: boolean,
  ): Promise<boolean> => {
    if (!canRename || !onRenamePath || busy) return false;
    const nextPath = computeMovedPath(sourcePath, targetFolder, sourceIsFolder);
    if (!nextPath) return false;
    setBusy(true);
    try {
      const ok = await onRenamePath(sourcePath, nextPath);
      if (ok) {
        if (sourceIsFolder) {
          remapExpandedPrefix(sourcePath, nextPath);
        }
        if (targetFolder) {
          expandAncestors(targetFolder, true);
        }
      }
      return ok;
    } finally {
      setBusy(false);
    }
  };

  const resolveDragPayload = (e: DragEvent): DragPayload | null => {
    if (draggingRef.current) return draggingRef.current;
    try {
      const raw = e.dataTransfer?.getData(DRAG_MIME);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as unknown;
      if (
        parsed &&
        typeof parsed === "object" &&
        "path" in parsed &&
        "kind" in parsed &&
        typeof (parsed as DragPayload).path === "string" &&
        ((parsed as DragPayload).kind === "file" ||
          (parsed as DragPayload).kind === "folder")
      ) {
        return parsed as DragPayload;
      }
    } catch {
      /* Ignore unreadable drag payload. */
    }
    return null;
  };

  const scheduleFolderHoverExpand = (folderPath: string) => {
    if (expanded.has(folderPath)) {
      cancelFolderHoverExpand();
      return;
    }
    if (hoverExpandTimerRef.current?.folder === folderPath) {
      return;
    }
    cancelFolderHoverExpand();
    const timer = setTimeout(() => {
      hoverExpandTimerRef.current = null;
      setExpanded((prev) => {
        if (prev.has(folderPath)) return prev;
        const next = new Set(prev);
        next.add(folderPath);
        return next;
      });
    }, 550);
    hoverExpandTimerRef.current = { folder: folderPath, timer };
  };

  const openContextMenu = (
    e: ReactMouseEvent,
    target: ContextMenuTarget,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    // Final placement is fitted to the menu's measured size after render.
    setContextMenu({ x: e.clientX, y: e.clientY, target });
  };

  const copyRelativePath = async (relPath: string) => {
    try {
      await navigator.clipboard?.writeText(relPath);
    } catch {
      /* Ignore clipboard errors. */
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
        {creating.kind === "file" ? (
          <FileTypeIcon
            filePath={createName || "untitled.txt"}
            size={14}
            className="aoc-tree-file-icon"
          />
        ) : (
          <Folder size={14} className="aoc-tree-folder-icon" />
        )}
        <input
          type="text"
          className="aoc-tree-input"
          autoFocus
          disabled={busy}
          placeholder={
            creating.kind === "file"
              ? "src/utils.ts or example.txt"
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
          <Check size={14} />
        </button>
        <button
          type="button"
          className="aoc-tree-icon-btn"
          aria-label="Cancel create"
          disabled={busy}
          onClick={() => setCreating(null)}
        >
          <X size={14} />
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
      const isDraggingNode = dragging?.path === node.path;
      const isDropTarget = dropTarget === node.path;
      const canDragRow = canRename && !isRenaming && !busy;

      return (
        <div key={node.path} className="aoc-tree-folder-group">
          <div
            className={
              "aoc-tree-row folder" +
              (isSourceRoot ? " is-source-root" : "") +
              (isDraggingNode ? " is-dragging" : "") +
              (isDropTarget ? " is-drop-target" : "") +
              (isConfirmingDel ? " is-confirming-delete" : "")
            }
            data-node-path={node.path}
            data-node-kind="folder"
            draggable={canDragRow || undefined}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            onDragStart={(e) => {
              if (!canDragRow) return;
              const payload: DragPayload = { path: node.path, kind: "folder" };
              draggingRef.current = payload;
              setDragging(payload);
              setContextMenu(null);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
              e.dataTransfer.setData("text/plain", node.path);
            }}
            onDragEnd={() => clearDragState()}
            onDragOver={(e) => {
              if (!canRename) return;
              e.stopPropagation();
              const payload = resolveDragPayload(e);
              if (
                payload &&
                computeMovedPath(
                  payload.path,
                  node.path,
                  payload.kind === "folder",
                )
              ) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setDropTarget(node.path);
                scheduleFolderHoverExpand(node.path);
              } else {
                cancelFolderHoverExpand();
                if (dropTarget === node.path) {
                  setDropTarget(null);
                }
              }
            }}
            onDrop={(e) => {
              if (!canRename) return;
              e.preventDefault();
              e.stopPropagation();
              const payload = resolveDragPayload(e);
              clearDragState();
              if (payload) {
                void movePathToFolder(
                  payload.path,
                  node.path,
                  payload.kind === "folder",
                );
              }
            }}
            onContextMenu={(e) =>
              openContextMenu(e, {
                kind: "folder",
                path: node.path,
                name: node.name,
              })
            }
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
                  <Check size={14} />
                </button>
                <button
                  type="button"
                  className="aoc-tree-icon-btn"
                  aria-label="Cancel rename"
                  onClick={() => setRenamingPath(null)}
                >
                  <X size={14} />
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
                    <ChevronDown size={14} className="aoc-tree-chev" />
                  ) : (
                    <ChevronRight size={14} className="aoc-tree-chev" />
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
                        <Check size={14} />
                      </button>
                      <button
                        type="button"
                        className="aoc-tree-icon-btn"
                        aria-label="Cancel delete"
                        onClick={() => setConfirmDelete(null)}
                      >
                        <X size={14} />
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
                          <FilePlus size={14} />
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
                          <FolderPlus size={14} />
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
                          <Edit2 size={14} />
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
                          <Trash2 size={14} />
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
    const isDraggingNode = dragging?.path === node.path;
    const canDragRow = canRename && !isRenaming && !busy;

    return (
      <div
        key={node.path}
        className={
          "aoc-tree-row file" +
          (isSelected ? " active" : "") +
          (isDraggingNode ? " is-dragging" : "") +
          (isConfirmingDel ? " is-confirming-delete" : "")
        }
        data-node-path={node.path}
        data-node-kind="file"
        draggable={canDragRow || undefined}
        style={{ paddingLeft: `${depth * 14 + 22}px` }}
        onDragStart={(e) => {
          if (!canDragRow) return;
          const payload: DragPayload = { path: node.path, kind: "file" };
          draggingRef.current = payload;
          setDragging(payload);
          setContextMenu(null);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
          e.dataTransfer.setData("text/plain", node.path);
        }}
        onDragEnd={() => clearDragState()}
        onDragOver={(e) => {
          if (!canRename) return;
          e.stopPropagation();
          cancelFolderHoverExpand();
          const payload = resolveDragPayload(e);
          const targetFolder = parentFolderPath(node.path);
          if (
            payload &&
            computeMovedPath(
              payload.path,
              targetFolder,
              payload.kind === "folder",
            )
          ) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget(targetFolder);
          } else {
            setDropTarget(null);
          }
        }}
        onDrop={(e) => {
          if (!canRename) return;
          e.preventDefault();
          e.stopPropagation();
          const payload = resolveDragPayload(e);
          clearDragState();
          if (payload) {
            void movePathToFolder(
              payload.path,
              parentFolderPath(node.path),
              payload.kind === "folder",
            );
          }
        }}
        onContextMenu={(e) =>
          openContextMenu(e, {
            kind: "file",
            path: node.path,
            name: node.name,
          })
        }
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
              <Check size={14} />
            </button>
            <button
              type="button"
              className="aoc-tree-icon-btn"
              aria-label="Cancel rename"
              onClick={() => setRenamingPath(null)}
            >
              <X size={14} />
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
              <FileTypeIcon filePath={node.path} size={14} className="aoc-tree-file-icon" />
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
                    <Check size={14} />
                  </button>
                  <button
                    type="button"
                    className="aoc-tree-icon-btn"
                    aria-label="Cancel delete"
                    onClick={() => setConfirmDelete(null)}
                  >
                    <X size={14} />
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
                      <Play size={14} />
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
                      <Edit2 size={14} />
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
                      <Trash2 size={14} />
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

  const handleRootDragOver = (e: DragEvent) => {
    if (!canRename) return;
    const payload = resolveDragPayload(e);
    if (payload && computeMovedPath(payload.path, "", payload.kind === "folder")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      cancelFolderHoverExpand();
      setDropTarget("");
    }
  };

  const handleRootDrop = (e: DragEvent) => {
    if (!canRename) return;
    e.preventDefault();
    const payload = resolveDragPayload(e);
    clearDragState();
    if (payload) {
      void movePathToFolder(payload.path, "", payload.kind === "folder");
    }
  };

  const renderContextMenu = () => {
    if (!contextMenu || typeof document === "undefined") return null;
    const { x, y, target } = contextMenu;
    const closeAnd = (fn: () => void) => {
      setContextMenu(null);
      fn();
    };

    const items: ReactNode[] = [];
    if (target.kind === "file") {
      const isRunnable = runnableSet?.has(target.path) ?? false;
      const isEntry =
        activeEntryPath !== undefined && target.path === activeEntryPath;
      items.push(
        <button
          key="open"
          type="button"
          role="menuitem"
          className="aoc-tree-context-item"
          onClick={() => closeAnd(() => onSelectFile(target.path))}
        >
          <FileTypeIcon filePath={target.path} size={14} />
          <span>Open</span>
        </button>,
      );
      if (isRunnable && !isEntry && onSetEntryFile) {
        items.push(
          <button
            key="entry"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() => closeAnd(() => onSetEntryFile(target.path))}
          >
            <Play size={14} />
            <span>Set as Run entry</span>
          </button>,
        );
      }
      if (canRename || target.path) {
        items.push(<div key="sep-1" className="aoc-tree-context-sep" />);
      }
      if (canRename) {
        items.push(
          <button
            key="rename"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() =>
              closeAnd(() => {
                setConfirmDelete(null);
                setCreating(null);
                setRenamingPath(target.path);
                setRenameValue(target.name);
              })
            }
          >
            <Edit2 size={14} />
            <span>Rename</span>
          </button>,
        );
        if (target.path.includes("/")) {
          items.push(
            <button
              key="move-root"
              type="button"
              role="menuitem"
              className="aoc-tree-context-item"
              onClick={() =>
                closeAnd(() => void movePathToFolder(target.path, "", false))
              }
            >
              <CornerLeftUp size={14} />
              <span>Move to project root</span>
            </button>,
          );
        }
      }
      items.push(
        <button
          key="copy-path"
          type="button"
          role="menuitem"
          className="aoc-tree-context-item"
          onClick={() => closeAnd(() => void copyRelativePath(target.path))}
        >
          <Copy size={14} />
          <span>Copy relative path</span>
        </button>,
      );
      if (canDelete) {
        items.push(
          <div key="sep-2" className="aoc-tree-context-sep" />,
          <button
            key="delete"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item danger"
            onClick={() =>
              closeAnd(() => {
                expandAncestors(target.path, false);
                setConfirmDelete(target.path);
              })
            }
          >
            <Trash2 size={14} />
            <span>Delete</span>
          </button>,
        );
      }
    } else if (target.kind === "folder") {
      const isOpen = expanded.has(target.path);
      if (canCreateFile) {
        items.push(
          <button
            key="new-file"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() => closeAnd(() => startCreate("file", target.path))}
          >
            <FilePlus size={14} />
            <span>New file…</span>
          </button>,
        );
      }
      if (canCreateFolder) {
        items.push(
          <button
            key="new-folder"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() => closeAnd(() => startCreate("folder", target.path))}
          >
            <FolderPlus size={14} />
            <span>New folder…</span>
          </button>,
        );
      }
      items.push(
        <button
          key="toggle"
          type="button"
          role="menuitem"
          className="aoc-tree-context-item"
          onClick={() => closeAnd(() => toggleFolder(target.path))}
        >
          {isOpen ? <Folder size={14} /> : <FolderOpen size={14} />}
          <span>{isOpen ? "Collapse folder" : "Expand folder"}</span>
        </button>,
        <div key="sep-1" className="aoc-tree-context-sep" />,
      );
      if (canRename) {
        items.push(
          <button
            key="rename"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() =>
              closeAnd(() => {
                setConfirmDelete(null);
                setCreating(null);
                setRenamingPath(target.path);
                setRenameValue(target.name);
              })
            }
          >
            <Edit2 size={14} />
            <span>Rename</span>
          </button>,
        );
        if (target.path.includes("/")) {
          items.push(
            <button
              key="move-root"
              type="button"
              role="menuitem"
              className="aoc-tree-context-item"
              onClick={() =>
                closeAnd(() => void movePathToFolder(target.path, "", true))
              }
            >
              <CornerLeftUp size={14} />
              <span>Move to project root</span>
            </button>,
          );
        }
      }
      items.push(
        <button
          key="copy-path"
          type="button"
          role="menuitem"
          className="aoc-tree-context-item"
          onClick={() => closeAnd(() => void copyRelativePath(target.path))}
        >
          <Copy size={14} />
          <span>Copy relative path</span>
        </button>,
      );
      if (canDelete) {
        items.push(
          <div key="sep-2" className="aoc-tree-context-sep" />,
          <button
            key="delete"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item danger"
            onClick={() =>
              closeAnd(() => {
                expandAncestors(target.path, false);
                setConfirmDelete(target.path);
              })
            }
          >
            <Trash2 size={14} />
            <span>Delete folder</span>
          </button>,
        );
      }
    } else {
      if (canCreateFile) {
        items.push(
          <button
            key="new-file"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() => closeAnd(() => startCreate("file", ""))}
          >
            <FilePlus size={14} />
            <span>New file…</span>
          </button>,
        );
      }
      if (canCreateFolder) {
        items.push(
          <button
            key="new-folder"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() => closeAnd(() => startCreate("folder", ""))}
          >
            <FolderPlus size={14} />
            <span>New folder…</span>
          </button>,
        );
      }
      if (onRefreshFiles) {
        if (items.length > 0) {
          items.push(<div key="sep-1" className="aoc-tree-context-sep" />);
        }
        items.push(
          <button
            key="refresh"
            type="button"
            role="menuitem"
            className="aoc-tree-context-item"
            onClick={() => closeAnd(() => onRefreshFiles())}
          >
            <RefreshCw size={14} />
            <span>{effectiveRefreshLabel}</span>
          </button>,
        );
      }
    }

    if (items.length === 0) return null;

    return createPortal(
      <div
        ref={contextMenuRef}
        className="aoc-tree-context-menu"
        role="menu"
        aria-label="File explorer actions"
        style={{ left: `${x}px`, top: `${y}px` }}
        onContextMenu={(e) => e.preventDefault()}
      >
        {items}
      </div>,
      document.body,
    );
  };

  const displayLabel = rootLabel ?? rootDir;
  const effectiveRefreshLabel =
    refreshLabel ?? (rootDir ? "Reload from disk" : "Reload project files");

  return (
    <aside className="aoc-file-explorer" aria-label={ariaLabel}>
      <div
        className="aoc-file-explorer-head"
        onDragOver={handleRootDragOver}
        onDrop={handleRootDrop}
        onContextMenu={(e) => openContextMenu(e, { kind: "root" })}
      >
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
              title={effectiveRefreshLabel}
              aria-label="Reload project files"
              onClick={onRefreshFiles}
            >
              <RefreshCw size={14} />
            </button>
          )}
        </div>
      </div>
      <div
        className={
          "aoc-file-tree-scroll" +
          (dropTarget === "" ? " is-root-drop-target" : "")
        }
        role="tree"
        onDragOver={handleRootDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            cancelFolderHoverExpand();
            setDropTarget(null);
          }
        }}
        onDrop={handleRootDrop}
        onContextMenu={(e) => openContextMenu(e, { kind: "root" })}
      >
        {canRename && dragging && dragging.path.includes("/") && (
          <div
            className={
              "aoc-tree-root-drop-hint" +
              (dropTarget === "" ? " is-active" : "")
            }
          >
            <CornerLeftUp size={14} />
            <span>Drop here to move to project root</span>
          </div>
        )}
        {renderInlineCreate("", 0)}
        {tree.length === 0 && !creating && (
          <p className="aoc-tree-empty">
            {canCreateFile
              ? "No files yet. Add one with New file above."
              : "No files yet."}
          </p>
        )}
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
              {copiedPath ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedPath ? "Copied path" : displayLabel}</span>
            </button>
          )}
          {footerActions}
        </div>
      )}
      {renderContextMenu()}
    </aside>
  );
}
