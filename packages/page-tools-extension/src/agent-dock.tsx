import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeftRight,
  ArrowUp,
  BoxSelect,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Ellipsis,
  FolderOpen,
  GitBranch,
  Globe,
  GripVertical,
  History,
  ImageOff,
  LoaderCircle,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  MousePointer2,
  Palette,
  PanelLeft,
  PanelRight,
  Pencil,
  PictureInPicture2,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Square,
  SquarePen,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import {
  a2aRpcChangesOrigin,
  formatAnnotationsForAgent,
  formatSourceLocation,
  randomId,
  shareableUrl,
  type A2aAgentTarget,
  type AcpAgentTarget,
  type AcpDiscoveryResult,
  type AcpPermissionMode,
  type AgentRunStatus,
  type AgentTarget,
  type AgentUsedTransport,
  type InspectedElement,
  type ViewportSize,
} from "@cue2code/page-tools";
import { AppearanceControls } from "./appearance";
import { sendBg } from "./bg-client";
import { ChatList } from "./chat-list";
import type { ChatSession, ChatView, CommentMark } from "./chat-state";
import { copyToClipboard } from "./clipboard";
import type { CommentSyncStatus } from "./comment-sync";
import { ConfirmButton } from "./confirm-button";
import {
  buildTurnContent,
  composeMessage,
  folderProblem,
  planSend,
  type Annotation,
  type PageScreenshot,
  type ProjectLookup,
  type SendInput,
} from "./dock-send";
import { DraftBar } from "./draft-bar";
import type { DraftResult } from "./draft-page";
import {
  MAX_DRAFTS,
  answerOf,
  buildDraftPrompt,
  draftPrompt,
  draftsOf,
  splitAnswer,
  type PageDraft,
} from "./drafts";
import { DEFAULT_EXPLORE_VERSIONS, MAX_EXPLORE_VERSIONS } from "./explore";
import { trustedListener } from "./overlay-events";
import { PrivateField, type PrivateFieldHandle } from "./private-field";
import { defaultVersion } from "./project-copies";
import { isUnsent, needsSending, type SavedComment, type SentMark } from "./saved-comments";
import type { PageRegion } from "./saved-marks";
import { tip } from "./tooltip";
import { useChat } from "./use-chat";
import {
  PreviewReviewPanel,
  VersionBar,
  VersionOverview,
  pickedVersion,
  versionTitle,
  type PendingReview,
} from "./version-bar";
import {
  SIDEBAR_DETACH_PX,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  anchorFloatingDock,
  clampSidebarWidth,
  detectEdgeSnap,
  floatingDockWidth,
  resolveFloatingDock,
  sidebarPaneWidth,
  type FloatingPosition,
  type SidebarSide,
  type UiPreferences,
} from "./dock-layout";
import { MakeMenu, type Make } from "./make-menu";
import { MarkdownLite } from "./markdown-lite";
import { SelectionPicture } from "./selection-picture";
import { readyShotId, type SelectionShots } from "./selection-shots";
import type {
  DiscoverA2aResponse,
  ExtensionStorageState,
  ShowVersionResponse,
  SiteProject,
  WorkspaceValidationResult,
} from "./protocol";
import type { WebFolderInfo } from "./web-folder";
import { WebFolderRow } from "./web-folder-row";

export type DockToolMode = "interact" | "comment" | "sketch";

type DockPanel =
  | null
  | "thread"
  | "chats"
  | "setup"
  | "add-a2a"
  | "workspace"
  | "pins"
  | "region"
  | "preview"
  | "versions"
  | "appearance";

type DockDragTarget = {
  position: FloatingPosition;
  snap: SidebarSide | null;
};

type DockDragState = {
  pointerId: number;
  startX: number;
  startY: number;
  /** Pointer position inside the composer card, kept constant while dragging. */
  grabX: number;
  grabY: number;
  target: DockDragTarget | null;
};

const ADD_A2A_OPTION = "__add_a2a__";
const VIEW_SAVE_DELAY_MS = 300;
const DRAG_START_PX = 4;
const DOCK_MENU_ID = "pt-dock-menu";
const DOCK_MENU_WIDTH = 232;
const DOCK_MENU_INSET = 10;
/** Distance from the top of the dock or sidebar to just below its More button. */
const DOCK_MENU_TOP = 42;

function transportBadge(
  target?: AgentTarget,
  used?: AgentUsedTransport,
): string {
  if (used === "local-acp" || target?.protocol === "acp") return "ACP · Local";
  if (used === "direct" || target?.protocol === "a2a") return "A2A · Direct";
  return "";
}

function statusLabel(status?: AgentRunStatus): string {
  switch (status) {
    case "connecting":
      return "Connecting";
    case "submitted":
      return "Submitted";
    case "working":
      return "Working";
    case "input-required":
      return "Input needed";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "canceled":
      return "Canceled";
    default:
      return "";
  }
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || "");
}

function shortPageLabel(url: string): string {
  try {
    // The label shows what an agent gets. The part after `#` has its own chip.
    const parsed = new URL(shareableUrl(url));
    return parsed.pathname === "/" ? parsed.host : parsed.pathname;
  } catch {
    return url || "Current page";
  }
}

function folderBaseName(cwd: string): string {
  const clean = cwd.replace(/[/\\]+$/, "");
  const parts = clean.split(/[/\\]/);
  return parts[parts.length - 1] || cwd;
}

/** The agent picked for this chat, else the default from Settings, else the first available. */
export function chooseTarget(
  targets: readonly AgentTarget[],
  pickedId: string,
  defaultAgent?: string,
): AgentTarget | undefined {
  // A missing agent is reported instead of quietly using another one.
  if (pickedId) return targets.find((t) => t.id === pickedId);
  return defaultAgent
    ? targets.find((t) => t.protocol === "acp" && t.providerId === defaultAgent)
    : targets[0];
}

/** Whether the agent still has this session, so a message can leave out what it already got. */
export function canContinueSession(
  target: AgentTarget,
  session: ChatSession | undefined,
  cwd: string,
): boolean {
  if (!session?.sessionId && !session?.contextId && !session?.taskId) return false;
  return target.protocol !== "acp" || session.cwd === cwd;
}

/** Why several versions cannot be made right now, or null. */
export function versionsProblem({
  isLocal,
  hasMessages,
  usesCopy,
  canWrite,
}: {
  isLocal: boolean;
  hasMessages: boolean;
  usesCopy: boolean;
  canWrite: boolean;
}): string | null {
  if (!isLocal) return "Only local agents can make several versions.";
  if (!usesCopy) {
    return hasMessages
      ? "Several versions need a chat that works in a separate copy. Start a new chat for them."
      : "Several versions need a project folder that is a Git repository, outside incognito windows.";
  }
  return canWrite ? null : "Several versions need Write access.";
}

function RegionChipIcon({ shot }: { shot?: SelectionShots[string] }) {
  if (shot?.status === "ready") {
    return <img className="pt-chip-thumb" src={shot.dataUrl} alt="" />;
  }
  if (shot?.status === "pending") {
    return <LoaderCircle size={12} className="pt-spin" />;
  }
  if (shot?.status === "failed") {
    return <ImageOff size={12} aria-label="Picture failed" />;
  }
  return <BoxSelect size={12} />;
}

function DockMenuItem({
  icon,
  label,
  hint,
  detail,
  keepOpen,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  /** What it does, for the tooltip. */
  detail?: string;
  keepOpen?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="pt-menu-item"
      disabled={disabled}
      {...(detail ? tip(label, detail) : {})}
      onClick={(e) => {
        // Close first: an action can unmount its own item, or the whole menu.
        if (!keepOpen) {
          e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
        }
        onClick();
      }}
    >
      {icon}
      <span>{label}</span>
      {hint && <kbd>{hint}</kbd>}
    </button>
  );
}

export function ExtensionAgentDock({
  prefs,
  onSavePrefs,
  dockMode,
  onSelectMode,
  regionArmed,
  onToggleRegionArm,
  url,
  origin,
  pageTitle,
  viewport,
  onPaneChange,
  selectedElement,
  annotations,
  onFocusAnnotation,
  onRemoveAnnotation,
  commentStatus,
  onFolderSaved,
  onFlushComments,
  marksLoading,
  onMarkSent,
  loadUnsentElsewhere,
  regions,
  onRemoveRegion,
  onHoverRegion,
  strokes,
  sentMarks,
  onClearSketch,
  shownDraft,
  draftResult,
  onShowDraft,
  describePage,
  shots,
  onTakeShot,
  onRemoveShot,
  settleShots,
  captureScreenshot,
  onCloseOverlay,
  topStatusSlot,
  composerFocusSeq,
  panelEscapeRef,
}: {
  prefs: UiPreferences;
  onSavePrefs: (patch: Partial<UiPreferences>) => void;
  dockMode: DockToolMode;
  onSelectMode: (mode: DockToolMode) => void;
  regionArmed: boolean;
  onToggleRegionArm: () => void;
  url: string;
  origin: string;
  pageTitle?: string;
  viewport: ViewportSize;
  /** The page gives up this width on this side for the sidebar. */
  onPaneChange: (side: SidebarSide, width: number) => void;
  selectedElement?: InspectedElement<Record<string, unknown>, Record<string, unknown>>;
  annotations: readonly Annotation[];
  onFocusAnnotation: (id: string) => void;
  onRemoveAnnotation: (id: string) => void;
  commentStatus: CommentSyncStatus;
  /** The site's folder was saved, and storage events do not cover incognito windows. */
  onFolderSaved: () => void;
  /** Saves comments that are still waiting, so their sent marks cannot overtake them. */
  onFlushComments: () => void;
  /** Regions and drawings of this page are still on their way. */
  marksLoading: boolean;
  /** Records which comments, regions and drawings an agent has, and stores it on request. */
  onMarkSent: (marks: CommentMark[], store: boolean) => void;
  loadUnsentElsewhere: () => Promise<SavedComment[]>;
  regions: readonly PageRegion[];
  onRemoveRegion: (id: string) => void;
  onHoverRegion: (id: string | null) => void;
  strokes: readonly { id: string; createdAt: number }[];
  /** What agents have of the regions and drawings, by id. */
  sentMarks: Readonly<Record<string, SentMark>>;
  onClearSketch: () => void;
  shownDraft: PageDraft | null;
  draftResult: DraftResult;
  onShowDraft: (draft: PageDraft | null) => void;
  /** The page's structure for drafts, without the draft on it. */
  describePage: () => string;
  shots: SelectionShots;
  onTakeShot: (selectionId: string) => void;
  onRemoveShot: (selectionId: string) => void;
  settleShots: () => Promise<SelectionShots>;
  captureScreenshot: () => Promise<PageScreenshot>;
  onCloseOverlay: () => void;
  topStatusSlot?: ReactNode;
  composerFocusSeq: number;
  panelEscapeRef: { current: () => boolean };
}) {
  const sketchStrokeCount = strokes.length;
  const unsentStrokes = strokes.filter((s) => isUnsent(s.createdAt, sentMarks[s.id], undefined));
  const [minimized, setMinimized] = useState(false);
  const [activePanel, setActivePanel] = useState<DockPanel>(null);
  const [inspectedRegionId, setInspectedRegionId] = useState<string | null>(null);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DockDragState | null>(null);
  const [dockHeight, setDockHeight] = useState(124);
  /** Of the version and draft bars, which take room from the panels. */
  const [barsEl, setBarsEl] = useState<HTMLDivElement | null>(null);
  const [barsHeight, setBarsHeight] = useState(0);
  const [dragTarget, setDragTarget] = useState<DockDragTarget | null>(null);
  const [resizingWidth, setResizingWidth] = useState<number | null>(null);

  // A sidebar pulled off its edge floats under the pointer until it is released.
  const isSidebar = prefs.layout === "sidebar" && !dragTarget;
  const sidebarWidth = clampSidebarWidth(
    resizingWidth ?? prefs.sidebarWidth,
    viewport.width,
  );
  const paneWidth =
    isSidebar && !minimized ? sidebarPaneWidth(sidebarWidth, viewport.width) : 0;
  useLayoutEffect(
    () => onPaneChange(prefs.sidebarSide, paneWidth),
    [onPaneChange, prefs.sidebarSide, paneWidth],
  );
  const dockSize = {
    width: floatingDockWidth(viewport.width),
    height: dockHeight,
  };
  const floating = resolveFloatingDock(
    dragTarget ? dragTarget.position : prefs.floatingPos,
    dockSize,
    viewport,
    Boolean(topStatusSlot),
    barsHeight,
  );
  // The sidebar body is never empty: the conversation is its resting view.
  const panel: DockPanel = isSidebar ? (activePanel ?? "thread") : activePanel;

  const [a2aTargets, setA2aTargets] = useState<A2aAgentTarget[]>([]);
  const [a2aAuthKinds, setA2aAuthKinds] = useState<
    Record<string, "bearer" | "header">
  >({});
  const [acpTargets, setAcpTargets] = useState<AcpAgentTarget[]>([]);
  const [acpAvailable, setAcpAvailable] = useState<boolean>(false);
  const [acpStatusNote, setAcpStatusNote] = useState<string>("");
  /** Set once the installed agents are known, so a missing default is not reported early. */
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  /** The agent picked in this chat. Until then the default from Settings applies. */
  const [selectedTargetId, setSelectedTargetId] = useState<string>("");

  const [workspaceInput, setWorkspaceInput] = useState<string>("");
  const savedWorkspace = commentStatus.folder;
  const [workspaceStatus, setWorkspaceStatus] =
    useState<WorkspaceValidationResult | null>(null);
  const [checkingWorkspace, setCheckingWorkspace] = useState(false);
  /** Belongs to one project folder, and says nothing about the one chosen after it. */
  const [webLookup, setWebLookup] = useState<{
    origin: string;
    project: string;
    info: WebFolderInfo | null;
    error?: string;
  } | null>(null);
  const currentLookup =
    webLookup?.origin === origin && webLookup.project === savedWorkspace ? webLookup : null;
  /** Null until it is known where the site runs from. */
  const webFolder = currentLookup?.info ?? null;
  const webRequestRef = useRef(0);
  const [projectLookup, setProjectLookup] = useState<ProjectLookup | null>(null);
  const needsProject = !commentStatus.loading && !savedWorkspace;
  const missingProject =
    needsProject && projectLookup?.origin === origin ? projectLookup : null;
  const projectRequestRef = useRef(0);
  /** The site whose project was looked up since the tools opened. */
  const searchedSiteRef = useRef("");
  /** Counts returns to this window. The user may have started the server meanwhile. */
  const [returns, setReturns] = useState(0);

  const [permissionMode, setPermissionMode] =
    useState<AcpPermissionMode>("workspace-write");
  /** Where a new chat's agent will work. */
  const [separateCopy, setSeparateCopy] = useState(false);
  const [pendingReview, setPendingReview] = useState<PendingReview | null>(null);
  const [includePageContext, setIncludePageContext] = useState(true);
  /** The one hash the user agreed to send. Another page's hash needs another click. */
  const [agreedHash, setAgreedHash] = useState("");
  const urlHash = URL.canParse(url) ? new URL(url).hash : "";
  const sharedHash = urlHash && urlHash === agreedHash ? urlHash : undefined;
  const [includeScreenshot, setIncludeScreenshot] = useState(false);
  const [includeOtherPages, setIncludeOtherPages] = useState(false);
  const [draft, setDraft] = useState("");
  /** Set from pressing Send until the background has the turn. */
  const [preparing, setPreparing] = useState<{ canceled: boolean } | null>(null);
  const [make, setMake] = useState<Make>("change");
  const [count, setCount] = useState(DEFAULT_EXPLORE_VERSIONS);
  /** The version picked last. Undefined means the newest one. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [folderKnown, setFolderKnown] = useState(false);
  useEffect(() => {
    if (!commentStatus.loading) setFolderKnown(true);
  }, [commentStatus.loading]);

  const chat = useChat({
    folder: commentStatus.folder,
    enabled: folderKnown,
    onOpen: (view, keepsTyped) => {
      setDraft((typed) =>
        [view.draft, keepsTyped && typed].filter(Boolean).join("\n"),
      );
      setMinimized(view.minimized);
      setActivePanel((prev) => {
        if (view.showOverview) return "versions";
        if (view.showConversation) return "thread";
        // Deleting the chat on screen leaves the list open.
        return prev === "chats" ? prev : null;
      });
      setSelectedTargetId(view.targetId);
      setPermissionMode(view.permissionMode);
      setSeparateCopy(view.separateCopy);
      setPicked(view.from);
      setPendingReview(null);
      setMake("change");
      setIncludeOtherPages(false);
      setIncludeScreenshot(false);
      onShowDraft(null);
      onSelectMode(view.mode);
    },
    onDelivered: (marks) => {
      onMarkSent(marks, false);
      setIncludeOtherPages(false);
    },
    onRefused: (text) => setDraft((typed) => typed || text),
    onFolderChanged: onFolderSaved,
  });
  const chatId = chat.info?.id ?? null;
  const { turns, session: activeSession, run } = chat.state;
  const running = Boolean(run) || preparing !== null;
  const stopping = run?.stopping ?? preparing?.canceled ?? false;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);

  // Add A2A form (unauthenticated quick-add; secrets belong in extension-owned options.html)
  const [addUrl, setAddUrl] = useState("");
  const [addName, setAddName] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState("");
  const [addReview, setAddReview] = useState<{
    target: A2aAgentTarget & { rpcUrl: string };
    enteredName: string;
  } | null>(null);
  const addConfirmation =
    addReview?.target.url === addUrl.trim() && addReview.enteredName === addName.trim()
      ? addReview.target
      : null;

  const workspaceCheckRef = useRef(0);
  /** The check whose folder gets saved. */
  const saveRequestRef = useRef(0);
  /** The Send being prepared. Stop clears it, so the message is never started. */
  const preparingRef = useRef<object | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<PrivateFieldHandle | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** With these keys a click comments on an element, and a drag selects a region. */
  const markKeys = useMemo(() => (isMacPlatform() ? "⌘⇧" : "Ctrl+Shift"), []);

  useEffect(() => {
    panelEscapeRef.current = () => {
      const menu = shellRef.current?.querySelector<HTMLElement>(".pt-menu:popover-open");
      if (menu) {
        menu.hidePopover();
        return true;
      }
      if (renamingChatId) {
        setRenamingChatId(null);
        return true;
      }
      if (activePanel === null || (isSidebar && activePanel === "thread")) {
        return false;
      }
      setActivePanel(null);
      return true;
    };
  }, [activePanel, isSidebar, panelEscapeRef, renamingChatId]);

  useLayoutEffect(() => {
    const el = dockRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setDockHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, [minimized]);

  useLayoutEffect(() => {
    if (!barsEl) {
      setBarsHeight(0);
      return;
    }
    const observer = new ResizeObserver(() => setBarsHeight(barsEl.offsetHeight));
    observer.observe(barsEl);
    return () => observer.disconnect();
  }, [barsEl]);

  // Cmd/Ctrl+Shift+. switches layout. The text boxes report it themselves.
  useEffect(() => {
    const onKeyDown = trustedListener((e: KeyboardEvent) => {
      if (
        e.code !== "Period" ||
        !e.shiftKey ||
        e.altKey ||
        !(e.metaKey || e.ctrlKey)
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setMinimized(false);
      onSavePrefs({
        layout: prefs.layout === "sidebar" ? "floating" : "sidebar",
      });
    });
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onSavePrefs, prefs.layout]);

  useEffect(() => {
    if (composerFocusSeq > 0) {
      setMinimized(false);
      requestAnimationFrame(() => composerRef.current?.focus());
    }
  }, [composerFocusSeq]);

  const copyText = useCallback(async (key: string, text: string) => {
    if (!(await copyToClipboard(text))) return;
    setCopiedKey(key);
    clearTimeout(copyTimerRef.current ?? undefined);
    copyTimerRef.current = setTimeout(() => setCopiedKey(null), 1600);
  }, []);

  useEffect(() => {
    return () => clearTimeout(copyTimerRef.current ?? undefined);
  }, []);

  // Remember the unsent message and view for this tab and chat.
  const viewSaveRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (chatId === null || !chat.canType) return;
    const view: ChatView = {
      draft,
      minimized,
      showConversation: activePanel === "thread",
      ...(activePanel === "versions" ? { showOverview: true } : {}),
      mode: dockMode,
      targetId: selectedTargetId,
      permissionMode,
      separateCopy,
      ...(picked !== undefined ? { from: picked } : {}),
    };
    const save = () => {
      viewSaveRef.current = null;
      const folder = commentStatus.folder;
      sendBg({ type: "save_chat_view", folder, chatId, view }).catch(() => {
        // The extension was updated; the dock already says so.
      });
    };
    viewSaveRef.current = save;
    const timer = setTimeout(save, VIEW_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [
    chatId,
    chat.canType,
    commentStatus.folder,
    draft,
    minimized,
    activePanel,
    dockMode,
    selectedTargetId,
    permissionMode,
    separateCopy,
    picked,
  ]);
  // A refresh or another chat must not lose the last keystrokes.
  useEffect(() => () => viewSaveRef.current?.(), [chatId, commentStatus.folder]);

  const validateAndPersistWorkspace = useCallback(
    async (rawCwd: string, persist: boolean) => {
      const trimmed = rawCwd.trim();
      if (!trimmed) {
        setWorkspaceStatus({ ok: false, error: "Set project folder" });
        return null;
      }
      setCheckingWorkspace(true);
      const check = ++workspaceCheckRef.current;
      if (persist) saveRequestRef.current = check;
      try {
        const res = await sendBg<WorkspaceValidationResult>({
          type: "validate_workspace",
          cwd: trimmed,
        });
        // The folder may have changed while this one was checked.
        if (check === workspaceCheckRef.current) setWorkspaceStatus(res);
        // Only the folder that the user chose last is saved.
        if (res.ok && res.resolvedCwd && persist && saveRequestRef.current === check) {
          await sendBg({
            type: "set_origin_workspace",
            origin,
            cwd: res.resolvedCwd,
          });
          setWorkspaceInput(res.resolvedCwd);
          onFolderSaved();
        }
        return res;
      } catch (err) {
        const failed: WorkspaceValidationResult = {
          ok: false,
          error: err instanceof Error ? err.message : "Validation failed",
        };
        if (check === workspaceCheckRef.current) setWorkspaceStatus(failed);
        return failed;
      } finally {
        if (check === workspaceCheckRef.current) setCheckingWorkspace(false);
      }
    },
    [origin, onFolderSaved],
  );

  const loadDiscovery = useCallback(async () => {
    try {
      const [storage, acpResult] = await Promise.all([
        sendBg<ExtensionStorageState>({ type: "get_storage_state" }),
        sendBg<AcpDiscoveryResult>({ type: "discover_acp" }),
      ]);

      setA2aTargets(storage.a2aTargets);
      setA2aAuthKinds(storage.a2aAuthKinds ?? {});
      setAcpAvailable(acpResult.available);
      const installed = acpResult.providers
        .filter((p) => p.installed)
        .map<AcpAgentTarget>((p) => ({
          id: `acp:${p.id}`,
          protocol: "acp",
          name: p.label,
          providerId: p.id,
          description: p.detail,
        }));
      setAcpTargets(installed);

      if (!acpResult.available) {
        setAcpStatusNote(acpResult.reason ?? "Native ACP host unavailable.");
      } else if (installed.length === 0) {
        setAcpStatusNote("No local ACP agents detected on this machine.");
      } else {
        setAcpStatusNote("");
      }

      setAgentsLoaded(true);
    } catch (err) {
      setAcpStatusNote(
        err instanceof Error ? err.message : "Could not reach extension worker.",
      );
    }
  }, []);

  // The folder can also change in Settings or another tab.
  useEffect(() => {
    setWorkspaceInput(savedWorkspace);
    setWorkspaceStatus(null);
    // A check that is still under way was about another folder.
    workspaceCheckRef.current += 1;
    if (savedWorkspace && acpAvailable) {
      void validateAndPersistWorkspace(savedWorkspace, false);
    }
  }, [savedWorkspace, acpAvailable, validateAndPersistWorkspace]);

  // The server may have started since, so opening the panel looks again.
  const folderPanelOpen = activePanel === "workspace";
  useEffect(() => {
    // Also makes a late answer useless once the user chose a folder.
    const request = ++projectRequestRef.current;
    if (!needsProject || !agentsLoaded) return;
    searchedSiteRef.current = origin;
    setProjectLookup((prev) => (prev?.origin === origin ? prev : { origin }));
    sendBg<SiteProject>({ type: "find_project" }).then(
      (found) => {
        if (request !== projectRequestRef.current || found.origin !== origin) return;
        if (found.folder) onFolderSaved();
        else setProjectLookup(found);
      },
      (err: unknown) => {
        if (request !== projectRequestRef.current) return;
        setProjectLookup({ origin, problem: err instanceof Error ? err.message : String(err) });
      },
    );
  }, [needsProject, agentsLoaded, origin, onFolderSaved, folderPanelOpen, returns]);

  // Another project's server can have the port since the folder was found. Only when the tools
  // open, because a page that is already here still shows the old project.
  useEffect(() => {
    if (!savedWorkspace || !agentsLoaded || searchedSiteRef.current === origin) return;
    searchedSiteRef.current = origin;
    sendBg<SiteProject>({ type: "find_project" }).then(
      (found) => {
        if (found.origin === origin && found.folder !== savedWorkspace) onFolderSaved();
      },
      () => {
        // The saved folder stays, and Send checks it again.
      },
    );
  }, [savedWorkspace, agentsLoaded, origin, onFolderSaved]);

  useEffect(() => {
    if (!savedWorkspace || !acpAvailable) return;
    const project = savedWorkspace;
    const request = ++webRequestRef.current;
    // A newer request, such as the user's own choice, knows better.
    const finish = (info: WebFolderInfo | null) => {
      if (request === webRequestRef.current) setWebLookup({ origin, project, info });
    };
    sendBg<WebFolderInfo>({ type: "get_web_folder", project }).then(finish, () => {
      // The folder's own check says what is wrong with it.
      finish(null);
    });
  }, [origin, savedWorkspace, acpAvailable, folderPanelOpen]);

  const changeWebFolder = async (
    change: { type: "set_web_folder"; web: string | null } | { type: "keep_project"; elsewhere: string },
  ) => {
    const project = savedWorkspace;
    const request = ++webRequestRef.current;
    try {
      const info = await sendBg<WebFolderInfo>({ ...change, project });
      if (request === webRequestRef.current) setWebLookup({ origin, project, info });
    } catch (err) {
      if (request !== webRequestRef.current) return;
      const error = err instanceof Error ? err.message : String(err);
      setWebLookup({ origin, project, info: webFolder, error });
    }
  };

  useEffect(() => {
    void loadDiscovery();
    const onFocus = () => {
      setReturns((count) => count + 1);
      void loadDiscovery();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadDiscovery]);

  useEffect(() => {
    if (panel === "thread") {
      transcriptEndRef.current?.scrollIntoView?.({ block: "end" });
    }
  }, [turns.length, running, panel]);

  const allTargets: AgentTarget[] = useMemo(
    () => [...acpTargets, ...a2aTargets],
    [acpTargets, a2aTargets],
  );
  /** A chat keeps its agent from the first message on. */
  const chatAgent = turns.length > 0 && chat.info?.targetId ? chat.info : null;
  const pickedTargetId = chatAgent?.targetId ?? selectedTargetId;
  const selectedTarget = useMemo(
    () => chooseTarget(allTargets, pickedTargetId, prefs.defaultAgent),
    [allTargets, pickedTargetId, prefs.defaultAgent],
  );
  /** Incognito chats are not saved, so nothing would remember their copy. */
  const canUseCopy =
    selectedTarget?.protocol === "acp" &&
    chat.keepsChats &&
    workspaceStatus?.isGitRepo !== false;
  const usesCopy =
    turns.length > 0
      ? Boolean(chat.info?.separateCopy)
      : (separateCopy || make === "versions") && canUseCopy;
  const copy = chat.info?.copy;
  const ownPreview = chat.preview?.chatId === chatId ? chat.preview : null;
  const isPreviewShowing = ownPreview !== null && ownPreview.status !== "failed";
  /**
   * What the next message continues from: the version on screen, else the one picked last.
   * Undefined is the newest one, which can still be on its way right after an answer.
   */
  const wantedVersion = isPreviewShowing
    ? (ownPreview.picturing ? ownPreview.picturing.back : ownPreview.shown)
    : pickedVersion(copy, picked);
  const fromVersion =
    wantedVersion === undefined
      ? (defaultVersion(copy?.versions ?? [])?.commit ?? null)
      : wantedVersion;
  const severalProblem = versionsProblem({
    isLocal: selectedTarget?.protocol === "acp",
    hasMessages: turns.length > 0,
    // Choosing several versions in a new chat also chooses a separate copy.
    usesCopy: turns.length > 0 ? usesCopy : canUseCopy,
    canWrite: permissionMode === "workspace-write",
  });
  const makeProblem = make === "versions" ? severalProblem : null;

  const drafts = useMemo(() => draftsOf(turns), [turns]);
  /** The chat and page drafts were asked for on. Other tabs and pages only list them. */
  const awaitedRef = useRef<{ chatId: string | null; url: string; count: number } | null>(null);
  useEffect(() => {
    const awaited = awaitedRef.current;
    if (!awaited) return;
    if (awaited.chatId !== chatId || awaited.url !== url) {
      awaitedRef.current = null;
      return;
    }
    // The first of the new ones, right when the agent has written them.
    const newest = drafts[awaited.count];
    if (!newest) return;
    awaitedRef.current = null;
    onShowDraft(newest);
  }, [chatId, drafts, onShowDraft, url]);

  let agentNotice = chat.notice || (selectedTarget ? (makeProblem ?? "") : "");
  if (!agentNotice && agentsLoaded && !selectedTarget) {
    if (chatAgent) {
      agentNotice = `${chatAgent.agentName} is not available. Start a new chat to use another agent.`;
    } else if (selectedTargetId) {
      agentNotice = "The agent you picked is not available. Choose another one.";
    } else if (prefs.defaultAgent) {
      agentNotice =
        "Your default agent is not available. Choose another one here, or change the default in Settings.";
    }
  }
  const nonEmptyPins = useMemo(
    () => annotations.filter((a) => a.comment.trim()),
    [annotations],
  );
  const otherPages = commentStatus.otherPages;
  const sendInput: SendInput = {
    instruction: draft.trim(),
    // An agent in another folder starts over, so it needs the full context.
    isFollowUp:
      selectedTarget !== undefined &&
      canContinueSession(selectedTarget, activeSession, savedWorkspace),
    includePage: includePageContext,
    url,
    sharedHash,
    pageTitle,
    viewport,
    ...(paneWidth ? { pageWidth: viewport.width - paneWidth } : {}),
    annotations,
    sent: { ...commentStatus.sent, ...sentMarks },
    includesOtherPages: includeOtherPages && otherPages > 0,
    regions,
    strokes,
    selectedElement,
    includeScreenshot,
    shots,
    chat: chat.state,
  };
  const plan = planSend(sendInput);
  const pinsToSend = plan.comments;
  const effectiveIncludeScreenshot = plan.sendsScreenshot;
  /** What is on screen now, for the steps of Send that had to wait for something. */
  const latestRef = useRef({ folder: "", chatId, isReady: false, sendInput });
  latestRef.current = {
    folder: commentStatus.folder,
    chatId,
    isReady: chat.ready && !commentStatus.loading && !marksLoading,
    sendInput,
  };
  const inspectedRegion = inspectedRegionId
    ? regions.find((r) => r.id === inspectedRegionId)
    : undefined;

  useEffect(() => {
    if (activePanel === "region" && !inspectedRegion) {
      setActivePanel(null);
    }
    if (activePanel === "workspace" && selectedTarget?.protocol !== "acp") {
      setActivePanel(null);
    }
    if (activePanel === "pins" && annotations.length === 0) {
      setActivePanel(null);
    }
    if (activePanel === "preview" && !pendingReview) {
      setActivePanel(null);
    }
    if (activePanel === "versions" && !copy) {
      setActivePanel(null);
    }
  }, [activePanel, inspectedRegion, annotations.length, selectedTarget, pendingReview, copy]);

  useEffect(() => {
    if (addReview && (!addConfirmation || activePanel !== "add-a2a")) {
      setAddReview(null);
    }
  }, [addReview, addConfirmation, activePanel]);

  const persistAndSelectA2a = async (target: A2aAgentTarget, confirmedRpcUrl?: string) => {
    setA2aTargets(await sendBg<A2aAgentTarget[]>({
      type: "add_a2a_target",
      target,
      ...(confirmedRpcUrl ? { confirmedRpcUrl } : {}),
    }));
    setSelectedTargetId(target.id);
    setActivePanel(null);
    setAddUrl("");
    setAddName("");
    setAddError("");
    setAddReview(null);
  };

  const handleDiscoverAndAdd = async () => {
    const trimmed = addUrl.trim();
    if (!trimmed) {
      setAddError("Enter an A2A agent URL.");
      return;
    }
    setAddBusy(true);
    setAddError("");
    try {
      if (addConfirmation) {
        await persistAndSelectA2a(addConfirmation, addConfirmation.rpcUrl);
        return;
      }
      const enteredName = addName.trim();
      const { card } = await sendBg<DiscoverA2aResponse>({
        type: "discover_a2a",
        url: trimmed,
      });
      const target = {
        id: `a2a:${randomId()}`,
        protocol: "a2a",
        name: enteredName || card.name,
        url: trimmed,
        rpcUrl: card.rpcUrl,
        ...(card.protocolVersion ? { protocolVersion: card.protocolVersion } : {}),
        transportMode: "direct",
        ...(card.description ? { description: card.description } : {}),
        streaming: card.streaming,
        ...(card.skills.length > 0 ? { skills: card.skills } : {}),
      } satisfies A2aAgentTarget;
      if (a2aRpcChangesOrigin(target.url, target.rpcUrl)) {
        setAddReview({ target, enteredName });
        return;
      }
      await persistAndSelectA2a(target);
    } catch (err) {
      setAddError(
        err instanceof Error ? err.message : "Could not add this agent.",
      );
    } finally {
      setAddBusy(false);
    }
  };

  const handleAddWithoutCard = async () => {
    const trimmed = addUrl.trim();
    if (!trimmed) {
      setAddError("Enter an A2A agent URL.");
      return;
    }
    let fallbackName = addName.trim();
    if (!fallbackName) {
      try {
        fallbackName = new URL(trimmed).host;
      } catch {
        fallbackName = "A2A Agent";
      }
    }
    try {
      await persistAndSelectA2a({
        id: `a2a:${randomId()}`,
        protocol: "a2a",
        name: fallbackName,
        url: trimmed,
        rpcUrl: trimmed,
        transportMode: "direct",
        streaming: true,
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "Could not add this agent.");
    }
  };

  const handleRemoveSelectedA2a = async () => {
    if (!selectedTarget || selectedTarget.protocol !== "a2a") return;
    const { id } = selectedTarget;
    try {
      setA2aTargets(await sendBg<A2aAgentTarget[]>({ type: "remove_a2a_target", id }));
      setSelectedTargetId("");
    } catch (err) {
      chat.setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  /** Shows a version in the preview, or first what it is about to run. */
  const showVersion = async (commit: string | null, reviewId?: string) => {
    if (!chatId) return;
    setPicked(commit);
    const { review } = await sendBg<ShowVersionResponse>({
      type: "show_version",
      folder: commentStatus.folder,
      chatId,
      commit,
      ...(reviewId ? { reviewId } : {}),
    });
    if (!review || latestRef.current.chatId !== chatId) return;
    setPendingReview({ commit, review });
    setActivePanel("preview");
  };

  const handleNewChat = () => {
    chat.create(prefs.defaultAgent ? "" : (selectedTarget?.id ?? ""));
    setActivePanel(null);
  };

  const handleStop = () => {
    if (preparing) {
      preparingRef.current = null;
      setPreparing({ canceled: true });
      return;
    }
    chat.stop();
  };

  /** Also shown for a preview whose versions were all discarded, so it can be stopped. */
  const barCopy = copy && (copy.versions.length > 0 || ownPreview !== null) ? copy : null;
  const isIdle = !running && latestRef.current.isReady;
  const noFolder = folderProblem(selectedTarget, savedWorkspace, missingProject);
  const canSend =
    Boolean(selectedTarget) && isIdle && !noFolder && !makeProblem && plan.canSend;

  /**
   * `building` asks for the real change behind a draft instead of what is selected.
   * Page scripts can click the buttons of the dock, so the trigger has to be the user's.
   */
  const handleSend = async (
    trigger: Event | "private-field",
    building?: PageDraft,
  ) => {
    if (trigger !== "private-field" && !trigger.isTrusted) return;
    if (!isIdle || preparingRef.current) return;
    if (!selectedTarget) {
      if (allTargets.length === 0) setActivePanel("setup");
      return;
    }
    if (noFolder) {
      setActivePanel("workspace");
      return;
    }
    if (!building && !canSend) return;

    const target = selectedTarget;
    // Everything below can take a while, and the dock can show another chat by then.
    const startedIn = { folder: commentStatus.folder, chatId };
    const wanted: Make = building ? "change" : make;
    const typed = draft;
    // Taken before the first wait, so a second Enter or an edit cannot get in between.
    const attempt = {};
    preparingRef.current = attempt;
    setPreparing({ canceled: false });
    let web = webFolder?.web;

    try {
      if (target.protocol === "acp") {
        // The comments on screen belong to the saved folder, so sending never changes it.
        if (workspaceInput.trim() !== savedWorkspace) {
          setWorkspaceStatus({
            ok: false,
            error: `Save this folder first, or change it back to ${savedWorkspace}.`,
          });
          setActivePanel("workspace");
          return;
        }
        if (!workspaceStatus?.ok) {
          const check = await validateAndPersistWorkspace(savedWorkspace, false);
          if (!check?.ok || !check.resolvedCwd) {
            setActivePanel("workspace");
            return;
          }
        }
        // Asked again now, because the port can have another server since the tools opened.
        const project = savedWorkspace;
        const request = ++webRequestRef.current;
        const info = await sendBg<WebFolderInfo>({ type: "get_web_folder", project }).catch(
          // A folder that cannot be checked is refused with its reason when the turn starts.
          () => null,
        );
        if (info) {
          web = info.web;
          if (request === webRequestRef.current) setWebLookup({ origin, project, info });
          if (info.elsewhere && !info.kept) {
            setActivePanel("workspace");
            return;
          }
        }
      }

      // The chat keeps the agent it started with when the default changes later.
      setSelectedTargetId(target.id);
      setActivePanel("thread");

      const notices: string[] = [];
      onFlushComments();
      const page = wanted === "drafts" ? describePage() : "";
      let screenshot: PageScreenshot | undefined;
      if (plan.sendsScreenshot && !building) {
        try {
          screenshot = await captureScreenshot();
        } catch (err) {
          notices.push(
            `Sent without the page screenshot. ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      const settledShots = await settleShots();
      let others: SavedComment[] = [];
      if (sendInput.includesOtherPages && !building) {
        try {
          others = await loadUnsentElsewhere();
        } catch (err) {
          notices.push(
            `Sent without comments from other pages. ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      if (preparingRef.current !== attempt) return;
      const latest = latestRef.current;
      // The dock moved to another chat or page meanwhile. This message must not follow it.
      const moved =
        latest.chatId !== startedIn.chatId ||
        latest.folder !== startedIn.folder ||
        latest.sendInput.url !== url;
      if (moved || !latest.isReady) {
        chat.setNotice("The page or chat changed before this was sent. Send it again.");
        return;
      }

      // Comments can have been edited, and pictures finished, since Send was pressed.
      const all = { ...latest.sendInput, instruction: typed.trim(), shots: settledShots };
      // Building a draft is a message of its own. What is typed or marked waits for Send.
      const input = building
        ? {
            ...all,
            instruction: "",
            annotations: [],
            regions: [],
            strokes: [],
            selectedElement: undefined,
          }
        : all;
      const { isFollowUp } = input;
      const message = composeMessage(input, {
        others,
        screenshot,
        agentName: target.name,
        pageLabel: shortPageLabel(url),
        now: Date.now(),
      });
      if (!building && !input.instruction && !message.feedback) {
        chat.setNotice(["Nothing was sent.", ...notices, ...message.notices].join(" "));
        return;
      }
      const preface = building
        ? buildDraftPrompt(building)
        : wanted === "drafts"
          ? draftPrompt({
              count,
              page,
              ...(shownDraft && !draftResult.gaveUp ? { shown: shownDraft } : {}),
            })
          : undefined;
      const isLocal = target.protocol === "acp";
      // Drafts never touch the project, so the agent does not need to either.
      const mode = wanted === "drafts" ? "read-only" : permissionMode;
      if (building) {
        // Its changes would be on top of the real ones.
        onShowDraft(null);
      } else {
        setDraft("");
        setMake((prev) => (prev === "versions" ? "change" : prev));
      }
      if (wanted === "drafts") {
        setCount(1);
        awaitedRef.current = { chatId, url, count: drafts.length };
      }
      chat.start(
        buildTurnContent({
          target,
          preface,
          instruction: input.instruction,
          isFollowUp,
          feedback: message.feedback,
          cwd: savedWorkspace,
          ...(web ? { webFolder: web } : {}),
          permissionMode: mode,
        }),
        randomId(),
        {
          targetId: target.id,
          agentName: target.name,
          isFollowUp,
          draft: building ? "" : typed,
          ...(isLocal
            ? { cwd: savedWorkspace, permissionMode: mode, separateCopy: usesCopy }
            : {}),
          ...(wanted === "drafts" ? { drafts: true } : {}),
          ...(usesCopy && wantedVersion !== undefined ? { from: wantedVersion } : {}),
          ...(wanted === "versions" ? { versions: count } : {}),
          userTurnId: randomId(),
          assistantTurnId: randomId(),
          userText: [
            building && `Build draft ${building.number}: ${building.name}`,
            wanted === "versions" && count > 1 && `${count} versions`,
            wanted === "drafts" && `${count} quick ${count === 1 ? "draft" : "drafts"}`,
            message.userText,
          ]
            .filter(Boolean)
            .join(" · "),
          notices: [...notices, ...message.notices],
          delivery: message.delivery,
        },
      );
      setPicked(undefined);
    } finally {
      preparingRef.current = null;
      setPreparing(null);
    }
  };

  const handleGripPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = dockRef.current?.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      // A detaching sidebar has no composer grip yet; land the pointer on it.
      grabX: isSidebar || !rect ? 24 : e.clientX - rect.left,
      grabY: isSidebar || !rect ? 24 : e.clientY - rect.top,
      target: null,
    };
  };

  const handleShellPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!drag.target) {
      const dx = e.clientX - drag.startX;
      if (isSidebar) {
        const pulledAway = prefs.sidebarSide === "right" ? -dx : dx;
        if (pulledAway < SIDEBAR_DETACH_PX) return;
        // The sidebar's grip unmounts on detach, so the shell takes over the pointer.
        shellRef.current?.setPointerCapture(e.pointerId);
      } else if (Math.hypot(dx, e.clientY - drag.startY) < DRAG_START_PX) {
        return;
      }
    }
    drag.target = {
      position: anchorFloatingDock(
        { left: e.clientX - drag.grabX, top: e.clientY - drag.grabY },
        dockSize,
        viewport,
      ),
      snap: detectEdgeSnap(e.clientX, viewport.width),
    };
    setDragTarget(drag.target);
  };

  const handleShellPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragTarget(null);
    if (!drag.target) return;
    onSavePrefs(
      drag.target.snap
        ? { layout: "sidebar", sidebarSide: drag.target.snap }
        : { layout: "floating", floatingPos: drag.target.position },
    );
  };

  const handleShellPointerCancel = () => {
    dragRef.current = null;
    setDragTarget(null);
  };

  const handleGripKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (isSidebar) return;
    if (e.key === "Home") {
      e.preventDefault();
      onSavePrefs({ floatingPos: null });
      return;
    }
    const step = e.shiftKey ? 64 : 16;
    const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
    const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
    const rect = dockRef.current?.getBoundingClientRect();
    if ((!dx && !dy) || !rect) return;
    e.preventDefault();
    onSavePrefs({
      floatingPos: anchorFloatingDock(
        { left: rect.left + dx, top: rect.top + dy },
        dockSize,
        viewport,
      ),
    });
  };

  const widthFromPointer = (clientX: number) =>
    clampSidebarWidth(
      prefs.sidebarSide === "right" ? viewport.width - clientX : clientX,
      viewport.width,
    );

  if (minimized) {
    const contextCount =
      pinsToSend.length + plan.regions.length + (unsentStrokes.length > 0 ? 1 : 0);
    return (
      <div
        className={`pt-dock-minimized${
          prefs.layout === "sidebar" && prefs.sidebarSide === "left"
            ? " is-left"
            : ""
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="pt-btn is-dock-pill"
          aria-label="Expand Interactive Agentic UX Tools dock"
          onClick={() => setMinimized(false)}
          {...tip("Open the tools", running ? "An agent is working." : undefined)}
        >
          {running ? (
            <LoaderCircle size={14} className="pt-spin" />
          ) : (
            <ChevronUp size={14} />
          )}
          <span>Agent tools</span>
          {contextCount > 0 && (
            <span className="pt-pill-count">{contextCount}</span>
          )}
        </button>
        <button
          type="button"
          className="pt-icon-btn"
          aria-label="Close Interactive Agentic UX Tools"
          {...tip("Close the tools", "A running agent keeps working. Click the toolbar icon to open them again.", "Esc")}
          onClick={onCloseOverlay}
        >
          <X size={14} />
        </button>
      </div>
    );
  }

  const copyPayload = () => {
    const text = formatAnnotationsForAgent({
      url,
      sharedHash,
      pageTitle,
      viewport,
      summaryNote: draft.trim() || undefined,
      selectedElement,
      annotations: nonEmptyPins,
      regions,
      sketchStrokeCount: sketchStrokeCount > 0 ? sketchStrokeCount : undefined,
    });
    void copyText("agent", text);
  };

  const canCopy =
    nonEmptyPins.length > 0 ||
    regions.length > 0 ||
    sketchStrokeCount > 0 ||
    Boolean(draft.trim());

  const modeButtons: Array<{
    id: DockToolMode;
    label: string;
    shortcut: string;
    detail: string;
    icon: ReactNode;
  }> = [
    {
      id: "interact",
      label: "Interact",
      shortcut: "1",
      detail: "Use the page as normal. Your clicks go to the page.",
      icon: <MousePointer2 size={14} />,
    },
    {
      id: "comment",
      label: "Comment",
      shortcut: "2",
      detail: `Click a part of the page and write what should change. The agent gets the component and its source file. In Interact, ${markKeys}+Click does it right away.`,
      icon: <MessageSquarePlus size={14} />,
    },
    {
      id: "sketch",
      label: "Sketch",
      shortcut: "3",
      detail: "Draw on the page. The agent gets a screenshot with your drawing.",
      icon: <Pencil size={14} />,
    },
  ];

  const layoutShortcut = isMacPlatform() ? "⌘⇧." : "Ctrl+Shift+.";
  const oppositeSide: SidebarSide =
    prefs.sidebarSide === "right" ? "left" : "right";
  // The menu is in the top layer, so it is placed against the viewport. On a floating
  // dock it opens toward the free side, like the panels.
  const floatingMenuBottom = floating.offset + dockSize.height + 4;
  const menuPosition: CSSProperties = isSidebar
    ? {
        top: DOCK_MENU_TOP,
        left:
          (prefs.sidebarSide === "right" ? viewport.width : sidebarWidth) -
          DOCK_MENU_WIDTH -
          DOCK_MENU_INSET,
      }
    : {
        left:
          floating.left + dockSize.width - DOCK_MENU_WIDTH - DOCK_MENU_INSET,
        ...(floating.edge === "top"
          ? { top: floating.offset + DOCK_MENU_TOP }
          : {
              bottom: floatingMenuBottom,
              maxHeight: viewport.height - floatingMenuBottom - 8,
            }),
      };
  const toggleChats = () =>
    setActivePanel((prev) => (prev === "chats" ? null : "chats"));
  const newChatTip = tip(
    "New chat",
    chat.keepsChats
      ? "Starts empty. This chat stays under Chats."
      : "Starts empty. Incognito windows do not keep the old one.",
  );
  /** Why Send is off, for its tooltip. */
  const sendProblem = canSend
    ? undefined
    : !selectedTarget
      ? "Choose an agent first."
      : !isIdle
        ? "This chat is still loading."
        : (noFolder ?? makeProblem ?? "Type a message, or mark something on the page first.");
  const chatsButton = chat.saved !== null && (
    <button
      type="button"
      className={`pt-icon-btn${activePanel === "chats" ? " is-active" : ""}`}
      {...tip("Chats", "Open, rename or delete the chats of this project.")}
      aria-label="Chats"
      aria-expanded={activePanel === "chats"}
      onClick={toggleChats}
    >
      <History size={14} />
    </button>
  );
  const windowControls = (
    <>
      <div className="pt-window-controls">
        {isSidebar && turns.length > 0 && activePanel !== "chats" && (
          <button
            type="button"
            className="pt-icon-btn"
            {...newChatTip}
            aria-label="New chat"
            disabled={preparing !== null}
            onClick={handleNewChat}
          >
            <SquarePen size={14} />
          </button>
        )}
        {isSidebar && chatsButton}
        <button
          type="button"
          className="pt-icon-btn"
          {...tip("More", "Copy for another agent, layout, themes and settings.")}
          aria-label="More"
          popoverTarget={DOCK_MENU_ID}
        >
          <Ellipsis size={14} />
        </button>
        <button
          type="button"
          className="pt-icon-btn"
          {...tip("Close the tools", "A running agent keeps working. Click the toolbar icon to open them again.", "Esc")}
          aria-label="Close Interactive Agentic UX Tools"
          onClick={onCloseOverlay}
        >
          <X size={14} />
        </button>
      </div>
      <div
        id={DOCK_MENU_ID}
        className="pt-menu"
        popover="auto"
        role="group"
        aria-label="More"
        style={{ width: DOCK_MENU_WIDTH, ...menuPosition }}
      >
        <DockMenuItem
          icon={copiedKey === "agent" ? <Check size={14} /> : <Copy size={14} />}
          label={copiedKey === "agent" ? "Copied" : "Copy markdown for agent"}
          detail="Copies your comments, regions and text, to paste into any other agent."
          keepOpen
          disabled={!canCopy}
          onClick={copyPayload}
        />
        <DockMenuItem
          icon={<Globe size={14} />}
          label="Connect an agent"
          detail="Set up a local agent, or add one by its address."
          onClick={() => setActivePanel("setup")}
        />
        {selectedTarget?.protocol === "a2a" && (
          <DockMenuItem
            icon={<Trash2 size={14} />}
            label="Remove saved A2A agent"
            detail="Forgets its address and credentials. Its chats stay."
            onClick={() => void handleRemoveSelectedA2a()}
          />
        )}
        <hr />
        {isSidebar ? (
          <>
            <DockMenuItem
              icon={<PictureInPicture2 size={14} />}
              label="Float dock"
              detail="A small box you can move over the page."
              hint={layoutShortcut}
              onClick={() => onSavePrefs({ layout: "floating" })}
            />
            <DockMenuItem
              icon={<ArrowLeftRight size={14} />}
              label={`Move to the ${oppositeSide}`}
              onClick={() => onSavePrefs({ sidebarSide: oppositeSide })}
            />
          </>
        ) : (
          <DockMenuItem
            icon={
              prefs.sidebarSide === "left" ? (
                <PanelLeft size={14} />
              ) : (
                <PanelRight size={14} />
              )
            }
            label="Dock as sidebar"
            detail="Keeps the conversation open along one side of the window."
            hint={layoutShortcut}
            onClick={() => onSavePrefs({ layout: "sidebar" })}
          />
        )}
        <DockMenuItem
          icon={<Minus size={14} />}
          label="Minimize"
          detail="Leaves only a small button. Comments and drawings stay on the page."
          onClick={() => setMinimized(true)}
        />
        <hr />
        <DockMenuItem
          icon={<Palette size={14} />}
          label="Theme and layout"
          detail="Colors, position, and when pictures are taken."
          onClick={() => setActivePanel("appearance")}
        />
        <DockMenuItem
          icon={<Settings size={14} />}
          label="Extension settings"
          detail="Project folders, preview commands, agents and saved data."
          onClick={() => void sendBg({ type: "open_options" }).catch(() => {})}
        />
      </div>
    </>
  );

  const grip = (
    <button
      type="button"
      className="pt-grip"
      {...tip(
        "Move",
        isSidebar
          ? "Drag away from the edge to float."
          : "Drag to a side edge to dock it there. Double-click to put it back.",
      )}
      aria-label={
        isSidebar
          ? "Drag to float dock"
          : "Move dock. Arrow keys move it, Home resets it."
      }
      onPointerDown={handleGripPointerDown}
      // Dragging must not take focus from the message box or leave a focus ring here.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={handleGripKeyDown}
      onDoubleClick={() => {
        if (!isSidebar) onSavePrefs({ floatingPos: null });
      }}
    >
      <GripVertical size={14} />
    </button>
  );

  const agentSelect = chatAgent ? (
    <span
      className="pt-agent-name"
      {...tip(chatAgent.agentName, "A chat keeps its agent. Start a new chat to use another one.")}
    >
      {chatAgent.agentName}
    </span>
  ) : (
    <select
      className="pt-select pt-agent-select"
      aria-label="Select agent target"
      {...tip(
        "Agent",
        !selectedTarget
          ? "Who gets your messages. Choose one that is installed on this computer, or add one by its address."
          : selectedTarget.protocol === "a2a"
            ? "Gets your messages over the network. A chat keeps its agent from the first message on."
            : "Gets your messages and runs on this computer. A chat keeps its agent from the first message on.",
      )}
      value={selectedTarget?.id ?? ""}
      disabled={running}
      onChange={(e) => {
        const val = e.currentTarget.value;
        if (val === ADD_A2A_OPTION) {
          setAddError("");
          setActivePanel("add-a2a");
          return;
        }
        setSelectedTargetId(val);
      }}
    >
      {!selectedTarget && (
        <option value="">
          {allTargets.length === 0 ? "No agent connected" : "Choose an agent"}
        </option>
      )}
      {acpTargets.length > 0 && (
        <optgroup label="Local ACP">
          {acpTargets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </optgroup>
      )}
      {a2aTargets.length > 0 && (
        <optgroup label="A2A">
          {a2aTargets.map((t) => (
            <option key={t.id} value={t.id}>
              {`${t.name}${a2aAuthKinds[t.id] ? " · Auth" : ""}${
                t.rpcUrl && a2aRpcChangesOrigin(t.url, t.rpcUrl) ? ` · Sends to ${t.rpcUrl}` : ""
              }`}
            </option>
          ))}
        </optgroup>
      )}
      <option value={ADD_A2A_OPTION}>+ Add A2A agent…</option>
    </select>
  );

  const agentAccessControls = !selectedTarget ? (
    <button
      type="button"
      className={`pt-btn is-subtle${activePanel === "setup" ? " is-active" : ""}`}
      onClick={() =>
        setActivePanel((prev) => (prev === "setup" ? null : "setup"))
      }
      {...tip("Setup", "Shows how to connect an agent that is installed on this computer.")}
    >
      <span>Setup</span>
    </button>
  ) : selectedTarget.protocol === "acp" ? (
    <>
      <button
        type="button"
        className={`pt-btn is-subtle${
          (workspaceStatus && !workspaceStatus.ok) || webFolder?.elsewhere || missingProject?.problem
            ? " is-danger"
            : ""
        }${activePanel === "workspace" ? " is-active" : ""}`}
        {...tip(
          workspaceStatus?.resolvedCwd || savedWorkspace || "Project folder",
          noFolder ??
            (webFolder?.elsewhere
              ? `This site's server runs from another project, ${webFolder.elsewhere}. Click to check the folder.`
              : usesCopy
                ? "The agent works in a separate copy of this folder. Click to see where."
                : "The project folder of this site, where the agent works. Click to change it."),
        )}
        onClick={() =>
          setActivePanel((prev) => (prev === "workspace" ? null : "workspace"))
        }
      >
        <FolderOpen size={13} />
        <span className="pt-dock-cwd-label">
          {savedWorkspace
            ? folderBaseName(savedWorkspace)
            : missingProject?.problem
              ? "Set folder"
              : "Finding project…"}
        </span>
        {usesCopy && <span>· copy</span>}
      </button>
      <button
        type="button"
        className={`pt-btn is-subtle${
          permissionMode === "workspace-write" ? " is-active" : ""
        }`}
        disabled={running}
        {...(permissionMode === "workspace-write"
          ? tip("Write", "The agent can change files and run commands. Click to only let it read.")
          : tip("Read-only", "The agent can read files and answer. Click to let it make changes."))}
        onClick={(e) => {
          if (!e.nativeEvent.isTrusted) return;
          setPermissionMode((m) =>
            m === "workspace-write" ? "read-only" : "workspace-write",
          );
        }}
      >
        <Terminal size={13} />
        <span>
          {permissionMode === "workspace-write" ? "Write" : "Read-only"}
        </span>
      </button>
    </>
  ) : null;

  const shellStyle: CSSProperties & { "--pt-panel-max"?: string } = isSidebar
    ? { width: sidebarWidth }
    : {
        left: floating.left,
        width: dockSize.width,
        [floating.edge]: floating.offset,
        "--pt-panel-max": `${floating.panelMaxHeight}px`,
      };

  return (
    <div
      ref={shellRef}
      className={`pt-dock-shell${
        isSidebar
          ? ` is-sidebar is-${prefs.sidebarSide}${paneWidth ? " is-pane" : ""}`
          : floating.edge === "top"
            ? " is-flipped"
            : ""
      }${dragTarget ? " is-dragging" : ""}`}
      style={shellStyle}
      onClick={(e) => e.stopPropagation()}
      onPointerMove={handleShellPointerMove}
      onPointerUp={handleShellPointerUp}
      onPointerCancel={handleShellPointerCancel}
    >
      {dragTarget?.snap && (
        <div
          className="pt-edge-snap-hint"
          style={{
            [dragTarget.snap]: 8,
            width: clampSidebarWidth(prefs.sidebarWidth, viewport.width) - 16,
          }}
        />
      )}

      {isSidebar && (
        <div
          className={`pt-sidebar-resize${resizingWidth !== null ? " is-active" : ""}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuenow={sidebarWidth}
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setResizingWidth(sidebarWidth);
          }}
          onPointerMove={(e) => {
            if (resizingWidth !== null) {
              setResizingWidth(widthFromPointer(e.clientX));
            }
          }}
          onPointerUp={(e) => {
            if (resizingWidth === null) return;
            onSavePrefs({ sidebarWidth: widthFromPointer(e.clientX) });
            setResizingWidth(null);
          }}
          onPointerCancel={() => setResizingWidth(null)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const grows =
              (e.key === "ArrowLeft") === (prefs.sidebarSide === "right");
            onSavePrefs({
              sidebarWidth: clampSidebarWidth(
                sidebarWidth + (grows ? 16 : -16),
                viewport.width,
              ),
            });
          }}
        />
      )}

      {isSidebar && (
        <div className="pt-sidebar-head">
          {grip}
          {agentSelect}
          {windowControls}
        </div>
      )}

      {panel === "appearance" && (
        <div className="pt-dock-panel" role="region" aria-label="Theme and layout">
          <div className="pt-dock-panel-head">
            <span className="pt-dock-panel-title">Theme and layout</span>
            <div className="pt-dock-panel-actions">
              {!isSidebar && prefs.floatingPos && (
                <button
                  type="button"
                  className="pt-btn is-subtle"
                  onClick={() => onSavePrefs({ floatingPos: null })}
                >
                  <RotateCcw size={13} />
                  <span>Reset position</span>
                </button>
              )}
              <button
                type="button"
                className="pt-icon-btn"
                aria-label="Close theme and layout"
                {...tip("Close", undefined, "Esc")}
                onClick={() => setActivePanel(null)}
              >
                <X size={14} />
              </button>
            </div>
          </div>
          <div className="pt-dock-panel-body">
            <AppearanceControls prefs={prefs} onChange={onSavePrefs} />
          </div>
        </div>
      )}

      {panel === "preview" && pendingReview && copy && chatId && (
        <PreviewReviewPanel
          // Another version is another question. What was found for this one is not.
          key={pendingReview.commit ?? "current"}
          pending={pendingReview}
          chatId={chatId}
          chatFolder={commentStatus.folder}
          agent={selectedTarget?.protocol === "acp" ? selectedTarget : null}
          onFound={(review) => setPendingReview({ ...pendingReview, review })}
          copy={copy}
          isRunning={chat.preview?.chatId === chatId && chat.preview.status === "ready"}
          onShow={(commit, reviewId) => {
            setActivePanel(null);
            showVersion(commit, reviewId).catch((err: unknown) =>
              chat.setNotice(err instanceof Error ? err.message : String(err)),
            );
          }}
          onOpenSettings={() => {
            setActivePanel(null);
            void sendBg({ type: "open_options", preview: true }).catch(() => {});
          }}
          onClose={() => setActivePanel(null)}
        />
      )}

      {panel === "versions" && copy && chatId && (
        <VersionOverview
          chatId={chatId}
          copy={copy}
          folder={commentStatus.folder}
          preview={ownPreview}
          selected={fromVersion}
          onPick={(commit) => {
            if (ownPreview?.status !== "ready") {
              setPicked(commit);
              return;
            }
            showVersion(commit).catch((err: unknown) =>
              chat.setNotice(err instanceof Error ? err.message : String(err)),
            );
          }}
          onClose={() => setActivePanel(null)}
        />
      )}

      {panel === "chats" && chat.saved && (
        <ChatList
          chats={chat.saved}
          currentId={chat.info?.id}
          busy={preparing !== null}
          renamingId={renamingChatId}
          onRenaming={setRenamingChatId}
          onNew={handleNewChat}
          onOpen={(id) => {
            if (id === chatId) setActivePanel("thread");
            else chat.open(id);
          }}
          onRename={chat.rename}
          onDelete={chat.remove}
          onClose={() => setActivePanel(null)}
        />
      )}

      {/* Conversation, between the composer and the open side of the viewport */}
      {panel === "thread" && (
        <div
          className="pt-dock-panel"
          role="region"
          aria-label="Agent conversation"
        >
          {/* The sidebar header already names the agent and holds New chat. */}
          {!isSidebar && (
            <div className="pt-dock-panel-head">
              <span className="pt-dock-panel-title">
                <span className="pt-chat-title" {...tip(chat.info?.name || "New chat")}>
                  {chat.info?.name || "New chat"}
                </span>
              </span>
              <div className="pt-dock-panel-actions">
                {turns.length > 0 && (
                  <button
                    type="button"
                    className="pt-btn is-subtle"
                    disabled={preparing !== null}
                    onClick={handleNewChat}
                    {...newChatTip}
                  >
                    <SquarePen size={13} />
                    <span>New chat</span>
                  </button>
                )}
                {chatsButton}
                <button
                  type="button"
                  className="pt-icon-btn"
                  aria-label="Collapse conversation"
                  {...tip("Collapse", "The chat stays, and the button with the message count opens it again.")}
                  onClick={() => setActivePanel(null)}
                >
                  <ChevronDown size={14} />
                </button>
              </div>
            </div>
          )}

          <div className="pt-agent-transcript">
            {turns.length === 0 ? (
              <div className="pt-agent-empty">
                <p>
                  {selectedTarget
                    ? isSidebar
                      ? `Ask about this page. ${markKeys}+Click comments on an element, and ${markKeys}+Drag selects an area.`
                      : `Ready to send context to ${selectedTarget.name}.`
                    : acpStatusNote || "Select or configure an agent to begin."}
                </p>
              </div>
            ) : (
              turns.map((turn) => {
                const answer = turn.role === "assistant" ? answerOf(turn) : null;
                const summary = splitAnswer(turn.summary ?? "").text;
                return (
                  <div key={turn.id} className={`pt-agent-turn ${turn.role}`}>
                    {turn.role === "user" ? (
                      <>
                        <p className="pt-agent-user-text">{turn.text}</p>
                        {turn.notices.map((notice, idx) => (
                          <p key={`${idx}:${notice}`} className="pt-notice">
                            {notice}
                          </p>
                        ))}
                      </>
                    ) : (
                      <>
                        <div className="pt-agent-turn-meta">
                          {turn.status && (
                            <span className={`pt-agent-status is-${turn.status}`}>
                              {(turn.status === "connecting" ||
                                turn.status === "working" ||
                                turn.status === "submitted") && (
                                <LoaderCircle size={12} className="pt-spin" />
                              )}
                              {turn.status === "completed" && <Check size={12} />}
                              {statusLabel(turn.status)}
                            </span>
                          )}
                          {turn.usedTransport && (
                            <span className="pt-agent-transport">
                              {transportBadge(selectedTarget, turn.usedTransport)}
                            </span>
                          )}
                          {summary && summary !== answer?.text.trim() && <span>{summary}</span>}
                        </div>

                        {turn.notices.map((notice, idx) => (
                          <p key={`${idx}:${notice}`} className="pt-notice">
                            {notice}
                          </p>
                        ))}

                        {turn.thoughts.length > 0 && (
                          <details className="pt-agent-thoughts">
                            <summary>Thinking</summary>
                            <pre>{turn.thoughts.join("")}</pre>
                          </details>
                        )}

                        {turn.tools.length > 0 && (
                          <ul className="pt-agent-tools">
                            {turn.tools.map((step) => (
                              <li
                                key={step.id}
                                className={`pt-agent-tool-row is-${step.status}`}
                              >
                                <Wrench size={12} />
                                <span className="pt-agent-tool-title">
                                  {step.title}
                                </span>
                                <small>{step.status}</small>
                              </li>
                            ))}
                          </ul>
                        )}

                        {answer?.text && <MarkdownLite text={answer.text} />}
                        {answer?.isWriting && (
                          <p className="pt-muted" style={{ margin: 0 }}>
                            {turn.id === run?.assistantTurnId
                              ? "Writing the drafts…"
                              : "The answer ended in the middle of a draft. Ask for it again."}
                          </p>
                        )}
                        {answer?.isBroken && (
                          <p className="pt-error">
                            A draft could not be read. Ask the agent to write it again.
                          </p>
                        )}
                        {answer && answer.drafts.length > 0 && (
                          <ul className="pt-draft-list">
                            {drafts
                              .filter(({ id }) => id.startsWith(`${turn.id}:`))
                              .map((item) => (
                                <li key={item.id}>
                                  <button
                                    type="button"
                                    className={`pt-btn${shownDraft?.id === item.id ? " is-active" : ""}`}
                                    aria-pressed={shownDraft?.id === item.id}
                                    onClick={() =>
                                      onShowDraft(shownDraft?.id === item.id ? null : item)
                                    }
                                  >
                                    {item.number} · {item.name}
                                  </button>
                                  <span className="pt-muted">{item.idea}</span>
                                </li>
                              ))}
                          </ul>
                        )}

                        {turn.artifacts.length > 0 && (
                          <div className="pt-agent-artifacts">
                            {turn.artifacts.map((art) => (
                              <div key={art.id} className="pt-agent-artifact">
                                <strong>{art.name ?? art.id}</strong>
                                {art.text && <pre>{art.text}</pre>}
                                {art.data !== undefined && (
                                  <pre>{JSON.stringify(art.data, null, 2)}</pre>
                                )}
                                {art.uri && /^https?:\/\//i.test(art.uri) && (
                                  <a
                                    href={art.uri}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    {art.uri}
                                  </a>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {turn.error && (
                          <p role="alert" className="pt-error">
                            {turn.error}
                          </p>
                        )}
                      </>
                    )}
                  </div>
                );
              })
            )}
            <div ref={transcriptEndRef} />
          </div>
        </div>
      )}

      {panel === "setup" && (
        <div
          className="pt-dock-panel"
          role="region"
          aria-label="Configure an AI agent"
        >
          <div className="pt-dock-panel-head">
            <span className="pt-dock-panel-title">Connect an agent</span>
            <button
              type="button"
              className="pt-icon-btn"
              aria-label="Close setup"
              {...tip("Close", undefined, "Esc")}
              onClick={() => setActivePanel(null)}
            >
              <X size={14} />
            </button>
          </div>
          <div className="pt-dock-panel-body">
            <p className="pt-muted" style={{ margin: 0 }}>
              {acpStatusNote ||
                "Register the local Native Messaging ACP host or add an A2A endpoint."}
            </p>
            {!acpAvailable && (
              <div className="pt-setup-box">
                <span>Register the Native Messaging ACP host once for Chrome:</span>
                <div className="pt-setup-cmd">
                  <code>npm run page-tools:host:install</code>
                  <button
                    type="button"
                    className="pt-icon-btn"
                    aria-label="Copy install command"
                    {...tip("Copy command", "Run it once in a terminal, in this project.")}
                    onClick={() =>
                      void copyText("install", "npm run page-tools:host:install")
                    }
                  >
                    {copiedKey === "install" ? (
                      <Check size={13} />
                    ) : (
                      <Copy size={13} />
                    )}
                  </button>
                </div>
              </div>
            )}
            <div className="pt-agent-add-actions">
              <button
                type="button"
                className="pt-btn is-subtle"
                onClick={() => void loadDiscovery()}
              >
                <RefreshCw size={13} />
                <span>Retry connection</span>
              </button>
              <button
                type="button"
                className="pt-btn"
                onClick={() => {
                  setAddError("");
                  setActivePanel("add-a2a");
                }}
              >
                <Globe size={13} />
                <span>Add A2A URL</span>
              </button>
              <button
                type="button"
                className="pt-btn is-subtle"
                onClick={() =>
                  void sendBg({ type: "open_options" }).catch(() => {})
                }
              >
                <Settings size={13} />
                <span>Settings</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {panel === "add-a2a" && (
        <div
          className="pt-dock-panel"
          role="region"
          aria-label="Add A2A agent"
        >
          <div className="pt-dock-panel-head">
            <span className="pt-dock-panel-title">Add A2A agent</span>
            <button
              type="button"
              className="pt-icon-btn"
              aria-label="Close Add A2A form"
              {...tip("Close", undefined, "Esc")}
              onClick={() => setActivePanel(null)}
            >
              <X size={14} />
            </button>
          </div>
          <div className="pt-agent-add-form">
            <label className="pt-field">
              <span className="pt-label">A2A agent URL</span>
              <PrivateField
                className="pt-input"
                label="A2A agent URL"
                placeholder="http://127.0.0.1:41241 or https://agent.example.com"
                value={addUrl}
                onChange={setAddUrl}
              />
            </label>
            <label className="pt-field">
              <span className="pt-label">Display name (optional)</span>
              <PrivateField
                className="pt-input"
                label="Display name (optional)"
                placeholder="Auto from Agent Card"
                value={addName}
                onChange={setAddName}
              />
            </label>
            <p className="pt-muted" style={{ margin: 0 }}>
              Need a bearer token or auth header? Add authenticated A2A agents in
              Extension Settings.
            </p>
            {addConfirmation && (
              <p role="alert" style={{ margin: 0, overflowWrap: "anywhere" }}>
                This agent card lists a different destination. Messages, comments,
                and pictures will go to <code>{addConfirmation.rpcUrl}</code>.
              </p>
            )}
            {addError && (
              <p role="alert" className="pt-error">
                {addError}
              </p>
            )}
            <div className="pt-agent-add-actions">
              <button
                type="button"
                className="pt-btn is-subtle"
                onClick={() =>
                  void sendBg({ type: "open_options" }).catch(() => {})
                }
              >
                <Settings size={13} />
                <span>Add with auth in Settings</span>
              </button>
              <button
                type="button"
                className="pt-btn"
                disabled={addBusy}
                onClick={(e) => {
                  if (!e.nativeEvent.isTrusted) return;
                  if (addConfirmation) {
                    setAddReview(null);
                    setAddError("");
                  } else {
                    void handleAddWithoutCard();
                  }
                }}
              >
                {addConfirmation ? "Cancel" : "Add without card"}
              </button>
              <button
                key={addConfirmation ? "confirm-a2a" : "discover-a2a"}
                type="button"
                className="pt-btn is-primary"
                disabled={addBusy}
                onClick={(e) => {
                  if (!e.nativeEvent.isTrusted) return;
                  void handleDiscoverAndAdd();
                }}
              >
                <Globe size={13} />
                <span>
                  {addConfirmation
                    ? (addBusy ? "Saving…" : "Confirm & Add")
                    : (addBusy ? "Discovering…" : "Discover & Add")}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {panel === "workspace" && selectedTarget?.protocol === "acp" && (
        <div
          className="pt-dock-panel"
          role="region"
          aria-label="Local workspace folder"
        >
          <div className="pt-dock-panel-head">
            <span className="pt-dock-panel-title">
              Workspace folder for {origin}
            </span>
            <button
              type="button"
              className="pt-icon-btn"
              aria-label="Close workspace settings"
              {...tip("Close", undefined, "Esc")}
              onClick={() => setActivePanel(null)}
            >
              <X size={14} />
            </button>
          </div>
          <div className="pt-agent-workspace-bar">
            <FolderOpen size={14} style={{ flexShrink: 0, color: "var(--pt-muted)" }} />
            <PrivateField
              className="pt-input pt-agent-workspace-input"
              label={`Local workspace folder for ${origin}`}
              placeholder={`/path/to/repo for ${origin}`}
              value={workspaceInput}
              disabled={running}
              onChange={(folder) => {
                setWorkspaceInput(folder);
                setWorkspaceStatus(null);
              }}
              onSubmit={() => void validateAndPersistWorkspace(workspaceInput, true)}
            />
            <button
              type="button"
              className="pt-btn is-primary"
              disabled={running || checkingWorkspace || !workspaceInput.trim()}
              onClick={() => void validateAndPersistWorkspace(workspaceInput, true)}
            >
              {checkingWorkspace ? "Checking…" : "Save"}
            </button>
          </div>
          {workspaceStatus && (
            <div className="pt-dock-panel-foot">
              <span
                className={`pt-agent-workspace-status${
                  workspaceStatus.ok ? " is-ok" : " is-err"
                }`}
              >
                {workspaceStatus.ok
                  ? workspaceStatus.isGitRepo
                    ? `${workspaceStatus.resolvedCwd} · git repo`
                    : `${workspaceStatus.resolvedCwd}`
                  : (workspaceStatus.error ?? "Invalid folder")}
              </span>
            </div>
          )}
          {needsProject && (
            <div className="pt-web-folder">
              <span
                className={`pt-agent-workspace-status${missingProject?.problem ? " is-err" : ""}`}
                role="status"
              >
                {missingProject?.problem
                  ? `${missingProject.problem} Enter this site's project folder above and click Save. Agents on this computer cannot start before that.`
                  : "Looking for the project that this site's server runs from…"}
              </span>
              {missingProject?.suggestion && (
                <button
                  type="button"
                  className="pt-btn"
                  onClick={() => {
                    const folder = missingProject.suggestion ?? "";
                    setWorkspaceInput(folder);
                    void validateAndPersistWorkspace(folder, true);
                  }}
                >
                  Use that folder
                </button>
              )}
            </div>
          )}
          {webFolder && (
            <WebFolderRow
              info={webFolder}
              error={currentLookup?.error ?? ""}
              disabled={running}
              projectName={folderBaseName(savedWorkspace)}
              onChoose={(web) => void changeWebFolder({ type: "set_web_folder", web })}
              onKeepProject={(elsewhere) =>
                void changeWebFolder({ type: "keep_project", elsewhere })
              }
              onUseProject={(folder) => {
                setWorkspaceInput(folder);
                void validateAndPersistWorkspace(folder, true);
              }}
            />
          )}
          <fieldset className="pt-copy-choice" disabled={turns.length > 0 || !canUseCopy}>
            <legend className="pt-label">
              {turns.length > 0 ? "This chat's agent works in" : "New chat's agent works in"}
            </legend>
            {[
              {
                value: false,
                label: "The project folder",
                detail: "Changes show up in your project right away.",
              },
              {
                value: true,
                label: "A separate copy",
                detail:
                  copy?.path ??
                  "Changes stay out of your project until you apply them. Other chats can work at the same time.",
              },
            ].map((option) => (
              <label key={option.label} className="pt-copy-option">
                <input
                  type="radio"
                  name="pt-separate-copy"
                  checked={usesCopy === option.value}
                  onChange={() => setSeparateCopy(option.value)}
                />
                <span>
                  {option.label}
                  <span className="pt-muted">{option.detail}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      )}

      {panel === "pins" && (
        <div
          className="pt-dock-panel"
          role="region"
          aria-label="Pinned comments"
        >
          <div className="pt-dock-panel-head">
            <span className="pt-dock-panel-title">
              Pinned comments ({annotations.length})
            </span>
            <div className="pt-dock-panel-actions">
              <ConfirmButton
                label="Delete all"
                confirmLabel={`Delete ${annotations.length} on this page?`}
                onConfirm={() => {
                  for (const { id } of annotations) onRemoveAnnotation(id);
                }}
              />
              <button
                type="button"
                className="pt-icon-btn"
                aria-label="Close pinned comments"
                {...tip("Close", undefined, "Esc")}
                onClick={() => setActivePanel(null)}
              >
                <X size={14} />
              </button>
            </div>
          </div>
          {commentStatus.notice && (
            <div className="pt-dock-panel-foot pt-muted" role="status">
              {commentStatus.notice}
            </div>
          )}
          <ul className="pt-pin-drawer-list">
            {annotations.map((ann) => {
              const src = formatSourceLocation(ann.element?.sourceLocation);
              const sent = commentStatus.sent[ann.id];
              const changed =
                sent && needsSending(ann, sent, readyShotId(shots[ann.id]));
              return (
                <li key={ann.id} className="pt-pin-drawer-item">
                  <button
                    type="button"
                    className="pt-pin-drawer-select"
                    onClick={() => {
                      onFocusAnnotation(ann.id);
                      if (!isSidebar) setActivePanel(null);
                    }}
                  >
                    <span className="pt-pin-badge">#{ann.number}</span>
                    <span className="pt-pin-drawer-copy">
                      <strong>{ann.element?.label ?? "Page note"}</strong>
                      {src && <code>{src}</code>}
                      <span className="pt-pin-drawer-note">
                        {ann.comment.trim() || "(empty draft)"}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="pt-icon-btn is-danger-ghost"
                    aria-label={`Delete comment #${ann.number}`}
                    {...tip("Delete comment")}
                    onClick={() => onRemoveAnnotation(ann.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                  {sent && (
                    <div className="pt-pin-sent">
                      <span className="pt-muted">
                        {changed ? `Changed since sent to ${sent.to}` : `Sent to ${sent.to}`}
                      </span>
                      {!changed && (
                        <button
                          type="button"
                          className="pt-btn is-subtle"
                          onClick={() => onMarkSent([{ id: ann.id, mark: null }], true)}
                        >
                          Send again
                        </button>
                      )}
                    </div>
                  )}
                  <SelectionPicture
                    label={`Comment #${ann.number}`}
                    shot={shots[ann.id]}
                    onTake={() => onTakeShot(ann.id)}
                    onRemove={() => onRemoveShot(ann.id)}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {panel === "region" && inspectedRegion && (
        <div
          className="pt-dock-panel"
          role="region"
          aria-label={`Region #${inspectedRegion.number} components`}
        >
          <div className="pt-dock-panel-head">
            <span className="pt-dock-panel-title">
              Region #{inspectedRegion.number}
              <span className="pt-dock-panel-sub">
                {inspectedRegion.rect.width}×{inspectedRegion.rect.height} ·{" "}
                {inspectedRegion.components.length}{" "}
                {inspectedRegion.components.length === 1
                  ? "component"
                  : "components"}
              </span>
            </span>
            <div className="pt-dock-panel-actions">
              {!plan.regions.some(({ id }) => id === inspectedRegion.id) && (
                <button
                  type="button"
                  className="pt-btn is-subtle"
                  {...tip(
                    "Send again",
                    `${sentMarks[inspectedRegion.id]?.to ?? "An agent"} already has this region. Adds it to your next message too.`,
                  )}
                  onClick={() => onMarkSent([{ id: inspectedRegion.id, mark: null }], true)}
                >
                  Send again
                </button>
              )}
              <button
                type="button"
                className="pt-btn is-danger is-subtle"
                onClick={() => {
                  onRemoveRegion(inspectedRegion.id);
                  setActivePanel(null);
                }}
              >
                <Trash2 size={13} />
                <span>Remove</span>
              </button>
              <button
                type="button"
                className="pt-icon-btn"
                aria-label="Close region details"
                {...tip("Close", undefined, "Esc")}
                onClick={() => setActivePanel(null)}
              >
                <X size={14} />
              </button>
            </div>
          </div>
          <ul className="pt-pin-drawer-list">
            <li className="pt-pin-drawer-item">
              <SelectionPicture
                label={`Region #${inspectedRegion.number}`}
                shot={shots[inspectedRegion.id]}
                onTake={() => onTakeShot(inspectedRegion.id)}
                onRemove={() => onRemoveShot(inspectedRegion.id)}
              />
            </li>
            {inspectedRegion.components.length === 0 ? (
              <li className="pt-pin-drawer-item">
                <span className="pt-muted">
                  No components detected inside this box.
                </span>
              </li>
            ) : (
              inspectedRegion.components.map((comp, idx) => {
                const src = formatSourceLocation(comp.sourceLocation);
                return (
                  <li
                    key={`${comp.selector}-${idx}`}
                    className="pt-pin-drawer-item"
                  >
                    <div className="pt-pin-drawer-copy">
                      <strong>{comp.label}</strong>
                      {src && <code>{src}</code>}
                      {comp.componentPath && comp.componentPath.length > 0 && (
                        <span className="pt-muted">
                          {comp.componentPath.join(" › ")}
                        </span>
                      )}
                      <span className="pt-pin-drawer-selector">
                        {comp.selector}
                      </span>
                    </div>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}

      {(barCopy || drafts.length > 0) && (
        <div ref={setBarsEl} className="pt-dock-bars">
          {barCopy && chatId && (
            <VersionBar
              key={chatId}
              chatId={chatId}
              copy={barCopy}
              folder={commentStatus.folder}
              preview={ownPreview}
              isPreviewPage={ownPreview?.origin === origin}
              running={running}
              selected={fromVersion}
              onPick={setPicked}
              onShow={showVersion}
              overviewOpen={panel === "versions"}
              onToggleOverview={() =>
                setActivePanel((prev) => (prev === "versions" ? null : "versions"))
              }
            />
          )}
          {drafts.length > 0 && (
            <DraftBar
              drafts={drafts}
              shown={shownDraft}
              result={draftResult}
              running={!isIdle}
              buildProblem={
                selectedTarget?.protocol === "acp" && permissionMode === "read-only"
                  ? "Allow the agent to write first."
                  : null
              }
              onShow={onShowDraft}
              onBuild={(item, event) => void handleSend(event, item)}
            />
          )}
        </div>
      )}

      {/* Optional contextual sub-bar (Sketch tools, Comment climb hint, or Region armed banner) */}
      {isSidebar && topStatusSlot ? (
        <div
          className="pt-sub-bar-stage"
          style={{
            left: prefs.sidebarSide === "left" ? sidebarWidth : 0,
            right: prefs.sidebarSide === "right" ? sidebarWidth : 0,
          }}
        >
          {topStatusSlot}
        </div>
      ) : (
        topStatusSlot
      )}

      {/* Unified Modern Composer Card */}
      <div
        ref={dockRef}
        className="pt-dock"
        role="region"
        aria-label="Interactive Agentic UX Tools composer"
      >
        {!isSidebar && grip}
        {/* Context attachment chips */}
        <div className="pt-dock-chips">
          <button
            type="button"
            className={`pt-chip${includePageContext ? " is-attached" : ""}`}
            {...tip(
              "Page address",
              includePageContext
                ? "The agent is told which page this is. Click to leave it out."
                : "The agent is not told which page this is. Click to add it.",
            )}
            onClick={() => setIncludePageContext((v) => !v)}
          >
            <span className="pt-chip-label">Page: {shortPageLabel(url)}</span>
          </button>
          {includePageContext && urlHash && (
            <button
              type="button"
              className={`pt-chip${sharedHash ? " is-attached" : ""}`}
              aria-pressed={Boolean(sharedHash)}
              {...tip(
                "Address after #",
                sharedHash
                  ? `The agent is told ${urlHash}. Click to leave it out.`
                  : `Not sent, because it can hold a sign-in token. Click to send ${urlHash}`,
              )}
              onClick={() => setAgreedHash(sharedHash ? "" : urlHash)}
            >
              <span className="pt-chip-label">
                {sharedHash ? urlHash : `Add ${urlHash}`}
              </span>
            </button>
          )}

          {regions.map((region) => (
            <span
              key={region.id}
              className={`pt-chip is-accent${
                plan.regions.some(({ id }) => id === region.id) ? "" : " is-sent"
              }`}
              onMouseEnter={() => onHoverRegion(region.id)}
              onMouseLeave={() => onHoverRegion(null)}
            >
              <button
                type="button"
                className="pt-chip-main"
                {...tip(
                  `Region #${region.number}`,
                  plan.regions.some(({ id }) => id === region.id)
                    ? "Goes with your next message. Click to see its components and picture."
                    : "The agent already has it. Click to see it or send it again.",
                )}
                onClick={() => {
                  setInspectedRegionId(region.id);
                  setActivePanel((prev) =>
                    prev === "region" && inspectedRegionId === region.id
                      ? null
                      : "region",
                  );
                }}
              >
                <RegionChipIcon shot={shots[region.id]} />
                <span>
                  Region #{region.number} ·{" "}
                  {plan.regions.some(({ id }) => id === region.id)
                    ? `${region.components.length} ${
                        region.components.length === 1 ? "component" : "components"
                      }`
                    : "sent"}
                </span>
              </button>
              <button
                type="button"
                className="pt-chip-remove"
                aria-label={`Remove Region #${region.number}`}
                {...tip("Remove region")}
                onClick={() => {
                  onHoverRegion(null);
                  onRemoveRegion(region.id);
                }}
              >
                <X size={12} />
              </button>
            </span>
          ))}

          {annotations.length > 0 && (
            <button
              type="button"
              className={`pt-chip is-accent${activePanel === "pins" ? " is-open" : ""}`}
              {...tip(
                "Comments on this page",
                pinsToSend.length > 0
                  ? "New and changed ones go with your next message. Click to see them all."
                  : "The agent has them all. Click to see them or send one again.",
              )}
              onClick={() =>
                setActivePanel((prev) => (prev === "pins" ? null : "pins"))
              }
            >
              <MessageSquare size={12} />
              <span>
                {annotations.length}{" "}
                {annotations.length === 1 ? "comment" : "comments"}
                {pinsToSend.length < nonEmptyPins.length &&
                  (pinsToSend.length > 0 ? ` · ${pinsToSend.length} to send` : " · sent")}
              </span>
            </button>
          )}

          {otherPages > 0 && (
            <button
              type="button"
              className={`pt-chip${includeOtherPages ? " is-attached" : ""}`}
              aria-pressed={includeOtherPages}
              {...tip(
                "Comments on other pages",
                includeOtherPages
                  ? "Unsent comments from this site's other pages go with your next message. Click to leave them out."
                  : "This site's other pages have unsent comments. Click to send them too.",
              )}
              onClick={() => setIncludeOtherPages((v) => !v)}
            >
              {includeOtherPages ? <Check size={12} /> : <Plus size={12} />}
              <span>{otherPages} on other pages</span>
            </button>
          )}

          {sketchStrokeCount > 0 && (
            <span
              className={`pt-chip is-accent${unsentStrokes.length === 0 ? " is-sent" : ""}`}
            >
              <Pencil size={12} />
              <span>
                Sketch · {sketchStrokeCount}{" "}
                {sketchStrokeCount === 1 ? "mark" : "marks"}
                {unsentStrokes.length < sketchStrokeCount &&
                  (unsentStrokes.length > 0 ? ` · ${unsentStrokes.length} to send` : " · sent")}
              </span>
              {unsentStrokes.length === 0 && (
                <button
                  type="button"
                  className="pt-chip-remove"
                  {...tip("Send again", "The agent already has this sketch. Adds it to your next message too.")}
                  aria-label="Send the sketch again"
                  onClick={() =>
                    onMarkSent(
                      strokes.map(({ id }) => ({ id, mark: null })),
                      true,
                    )
                  }
                >
                  <RotateCcw size={12} />
                </button>
              )}
              <button
                type="button"
                className="pt-chip-remove"
                aria-label="Clear sketch markup"
                {...tip("Remove sketch", "Removes every mark on this page.")}
                onClick={onClearSketch}
              >
                <X size={12} />
              </button>
            </span>
          )}

          {copy && copy.versions.length > 0 && !running && (
            <span
              className="pt-chip is-attached"
              {...tip("Starting version", "Your next message builds on this one. Pick another one above.")}
            >
              <GitBranch size={12} />
              <span className="pt-chip-label">
                From {versionTitle(copy, fromVersion)}
              </span>
            </span>
          )}

          {includeScreenshot && unsentStrokes.length === 0 && (
            <span className="pt-chip is-attached">
              <Camera size={12} />
              <span>Screenshot</span>
              <button
                type="button"
                className="pt-chip-remove"
                aria-label="Remove screenshot attachment"
                {...tip("Remove screenshot")}
                onClick={() => setIncludeScreenshot(false)}
              >
                <X size={12} />
              </button>
            </span>
          )}

          {turns.length === 0 && !isSidebar && chat.saved && chat.saved.length > 0 && (
            <button
              type="button"
              className={`pt-chip pt-chip-thread${activePanel === "chats" ? " is-open" : ""}`}
              {...tip("Chats", "Open, rename or delete the chats of this project.")}
              onClick={toggleChats}
            >
              <History size={12} />
              <span>
                {chat.saved.length} {chat.saved.length === 1 ? "chat" : "chats"}
              </span>
            </button>
          )}

          {turns.length > 0 && !isSidebar && (
            <button
              type="button"
              className={`pt-chip pt-chip-thread${activePanel === "thread" ? " is-open" : ""}`}
              {...tip("Conversation", "Shows or hides the messages of this chat.")}
              onClick={() =>
                setActivePanel((prev) => (prev === "thread" ? null : "thread"))
              }
            >
              {running ? (
                <LoaderCircle size={12} className="pt-spin" />
              ) : (
                <span className="pt-status-dot" aria-hidden="true" />
              )}
              <span>
                {running
                  ? run?.series
                    ? `Version ${run.series.index} of ${run.series.total}…`
                    : "Working…"
                  : `${turns.length} ${turns.length === 1 ? "message" : "messages"}`}
              </span>
              {activePanel === "thread" ? (
                <ChevronDown size={12} />
              ) : (
                <ChevronUp size={12} />
              )}
            </button>
          )}
        </div>

        {!isSidebar && windowControls}

        <PrivateField
          ref={composerRef}
          multiline
          heights={[24, 140]}
          className="pt-dock-textarea"
          label="Message the AI agent about this page"
          placeholder={
            selectedTarget
              ? turns.length > 0
                ? `Follow up with ${selectedTarget.name}…${isSidebar ? "" : " (Enter to send)"}`
                : isSidebar
                  ? `Ask ${selectedTarget.name} about this page…`
                  : `Ask ${selectedTarget.name} about this page… (${markKeys}+Click to comment, drag to select)`
              : allTargets.length > 0
                ? "Choose an agent to start…"
                : isSidebar
                  ? "Connect an agent to start…"
                  : "Connect a local ACP agent or add an A2A URL below to message directly…"
          }
          value={draft}
          disabled={running}
          readOnly={!chat.canType}
          onChange={setDraft}
          // The box only passes on keys that the user pressed.
          onSubmit={() => void handleSend("private-field")}
        />

        {agentNotice && (
          <p className="pt-notice" role="status">
            {agentNotice}
          </p>
        )}

        {/* Uniform controls row below the text input */}
        <div className="pt-dock-controls">
          <div className="pt-dock-controls-left">
            <div className="pt-work-tools" role="group" aria-label="Tools">
              {modeButtons.map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  className={`pt-btn${dockMode === tool.id && !regionArmed ? " is-active" : ""}`}
                  {...tip(tool.label, tool.detail, tool.shortcut)}
                  aria-label={tool.label}
                  aria-pressed={dockMode === tool.id && !regionArmed}
                  onClick={() => onSelectMode(tool.id)}
                >
                  {tool.icon}
                  {!isSidebar && <span>{tool.label}</span>}
                </button>
              ))}
              <button
                type="button"
                className={`pt-btn${regionArmed ? " is-active" : ""}`}
                {...tip(
                  "Region",
                  `Drag a box around part of the page. The agent gets a picture of it and the components inside. In Interact, ${markKeys}+Drag does it right away.`,
                  "R",
                )}
                aria-label="Select page region"
                aria-pressed={regionArmed}
                onClick={onToggleRegionArm}
              >
                <BoxSelect size={14} />
              </button>
            </div>

            {!isSidebar && (
              <div className="pt-agent-access">
                {agentSelect}
                {agentAccessControls}
              </div>
            )}
            <span className="pt-make">
              <MakeMenu
                value={make}
                disabled={running}
                usesCopy={usesCopy}
                canWrite={permissionMode === "workspace-write"}
                versionsProblem={selectedTarget ? severalProblem : null}
                onChange={(next) => {
                  setMake(next);
                  setCount(next === "drafts" && drafts.length > 0 ? 1 : DEFAULT_EXPLORE_VERSIONS);
                }}
              />
              {make !== "change" && (
                <select
                  className="pt-select pt-agent-select"
                  aria-label="How many"
                  {...tip(
                    "How many",
                    make === "drafts"
                      ? "Different drafts for this one message."
                      : "Different versions for this one message. Each is a full agent run, so more take longer.",
                  )}
                  value={count}
                  disabled={running}
                  onChange={(e) => setCount(Number(e.currentTarget.value))}
                >
                  {Array.from(
                    { length: make === "drafts" ? MAX_DRAFTS : MAX_EXPLORE_VERSIONS },
                    (_, index) => index + 1,
                  )
                    .filter((n) => make === "drafts" || n > 1)
                    .map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                </select>
              )}
            </span>
          </div>

          <div className="pt-dock-controls-right">
            <button
              type="button"
              className={`pt-icon-btn${effectiveIncludeScreenshot ? " is-active" : ""}`}
              {...tip(
                "Screenshot",
                unsentStrokes.length > 0
                  ? "Goes along by itself, because it shows your drawing."
                  : includeScreenshot
                    ? "Your next message has a picture of the visible page. Click to leave it out."
                    : "Adds a picture of the visible page to your next message.",
              )}
              aria-label="Toggle screenshot attachment"
              aria-pressed={effectiveIncludeScreenshot}
              disabled={running || unsentStrokes.length > 0}
              onClick={() => setIncludeScreenshot((v) => !v)}
            >
              <Camera size={14} />
            </button>

            {running ? (
              <button
                type="button"
                className="pt-dock-send is-stop"
                aria-label={stopping ? "Stopping agent" : "Stop agent"}
                {...tip(stopping ? "Stopping…" : "Stop", "Files the agent already changed stay changed.")}
                disabled={stopping}
                onClick={handleStop}
              >
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="pt-dock-send"
                aria-label="Send to agent"
                {...tip("Send", sendProblem, "Enter")}
                disabled={!canSend}
                onClick={(e) => {
                  if (!e.nativeEvent.isTrusted) return;
                  void handleSend(e.nativeEvent);
                }}
              >
                <ArrowUp size={15} />
              </button>
            )}
          </div>
        </div>
      </div>

      {isSidebar && agentAccessControls && (
        <div className="pt-agent-access">{agentAccessControls}</div>
      )}
    </div>
  );
}
