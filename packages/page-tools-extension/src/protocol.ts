import type {
  A2aAgentCardSummary,
  A2aAgentTarget,
  AcpDiscoveryResult,
  AcpPermissionMode,
  AgentAuthConfig,
  AgentFeedbackAttachment,
  AgentFeedbackPayload,
  AgentStreamEvent,
  ElementSourceLocation,
} from "@cue2code/page-tools";
import type {
  ChatInfo,
  ChatState,
  ChatSummary,
  ChatView,
  CommentMark,
  RunMessage,
  TurnStart,
} from "./chat-state";
import type { UiPreferences } from "./dock-layout";
import type {
  PreviewCommands,
  PreviewInfo,
  ProjectOps,
  VersionReview,
} from "./project-copies";
import type { SavedComment } from "./saved-comments";
import type { SavedMark } from "./saved-marks";
import type { CommentSite, SaveCommentInput } from "./state-store";

// MAIN <-> ISOLATED world probe channel (DOM attributes + synchronous/async CustomEvents)
export const SYNC_PROBE_EVENT = "__page_tools_ext_probe_sync__";
export const SYNC_PROBE_RES_ATTR = "data-pt-ext-probe-sync";
export const ASYNC_PROBE_EVENT = "__page_tools_ext_probe_async__";
export const ASYNC_PROBE_REQ_ATTR = "data-pt-ext-probe-async-req";
export const ASYNC_PROBE_RES_EVENT = "__page_tools_ext_probe_async_res__";
export const ASYNC_PROBE_RES_ATTR = "data-pt-ext-probe-async-res";

export const EXT_OVERLAY_HOST_ID = "__page_tools_ext_host__";
export const EXT_OVERLAY_SELECTOR = "[data-page-tool-overlay]";
export const AGENT_STREAM_PORT = "page-tools-agent-stream-v1";
export const STORAGE_KEY_UI_PREFS = "pt_ext_ui_prefs_v1";
export const STORAGE_KEY_WORKSPACES = "pt_ext_workspaces_v1";
/** Written after comments change, so other tabs reload theirs. Holds no comment content. */
export const STORAGE_KEY_COMMENTS_CHANGED = "pt_ext_comments_changed_v1";

export type CommentsChangedSignal = {
  /** `null` when every site changed. */
  origin: string | null;
  /** The tab that made the change, which is already up to date. */
  by: string;
  nonce: string;
};

export type SyncProbeResult = {
  componentName?: string;
  componentPath: string[];
  sourceLocation?: ElementSourceLocation;
};

export type AsyncProbeResponse = {
  reqId: string;
  sourceLocation?: ElementSourceLocation;
};

export type OriginWorkspaceMap = Record<string, string>;

export type WorkspaceValidationResult = {
  ok: boolean;
  resolvedCwd?: string;
  name?: string;
  isGitRepo?: boolean;
  error?: string;
};

export type ExtensionStorageState = {
  workspaces: OriginWorkspaceMap;
  a2aTargets: A2aAgentTarget[];
  a2aAuthKinds?: Record<string, "bearer" | "header">;
  /** The asking page's own project folder, empty when it has none. */
  folder: string;
  uiPrefs: UiPreferences;
};

/** The project folder of the site that asked, or why it still has none. */
export type SiteProject = { origin: string; folder: string } & {
  problem?: string;
  /** A folder that fits, but needs the user's own choice. */
  suggestion?: string;
};

// Content script -> Background request/response messages
export type BgRequest =
  | { type: "ping" }
  | { type: "overlay_state"; active: boolean }
  | { type: "capture_screenshot" }
  | { type: "get_storage_state" }
  | { type: "set_origin_workspace"; origin: string; cwd: string }
  | { type: "delete_origin_workspace"; origin: string }
  /** `confirmedRpcUrl` names the exact cross-origin address the user accepted. */
  | { type: "add_a2a_target"; target: A2aAgentTarget; confirmedRpcUrl?: string }
  | { type: "remove_a2a_target"; id: string }
  | { type: "save_ui_prefs"; prefs: Partial<UiPreferences> }
  | { type: "discover_a2a"; url: string; auth?: AgentAuthConfig }
  | { type: "discover_acp" }
  | { type: "validate_workspace"; cwd: string }
  /**
   * Finds and saves the folder of a site without one, and follows the server when the last one
   * was found too. Answers with a `SiteProject`.
   */
  | { type: "find_project" }
  /** These answer with the `WebFolderInfo` of the asking page's site. */
  | { type: "get_web_folder"; project: string }
  /** Null finds it again. */
  | { type: "set_web_folder"; project: string; web: string | null }
  /** The user keeps the project although the site's server runs from `elsewhere`. */
  | { type: "keep_project"; project: string; elsewhere: string }
  // The background takes the site of these from Chrome, never from the message.
  | { type: "get_page_comments"; page: string }
  | { type: "get_unsent_elsewhere"; page: string }
  | {
      type: "save_comment";
      client: string;
      folder: string;
      comment: SaveCommentInput["comment"];
      picture?: SavedComment["picture"] | null;
    }
  | { type: "delete_comments"; client: string; ids: string[] }
  | {
      type: "mark_comments_sent";
      client: string;
      marks: CommentMark[];
    }
  /** Regions and drawings of the asking page. */
  | { type: "get_page_marks"; page: string }
  /** `picture` left out keeps the stored one, and null removes it. */
  | {
      type: "save_mark";
      client: string;
      folder: string;
      page: string;
      mark: SavedMark;
      picture?: SavedMark["picture"] | null;
    }
  | { type: "delete_marks"; client: string; ids: string[] }
  | { type: "save_chat_view"; folder: string; chatId: string; view: ChatView }
  // These name a version by its commit, which must be one of the chat's own.
  /**
   * Null shows the project folder as it is now. Answered with a review instead when the
   * user has to see first what runs. Sending its id confirms it.
   */
  | {
      type: "show_version";
      folder: string;
      chatId: string;
      commit: string | null;
      reviewId?: string;
    }
  /**
   * Lets a local agent read the project to find its preview commands. Answers like
   * `show_version`, with a review of what it found.
   */
  | {
      type: "find_preview_commands";
      searchId: string;
      folder: string;
      chatId: string;
      commit: string | null;
      providerId: string;
      model?: string;
    }
  | { type: "cancel_preview_search"; searchId: string }
  | { type: "apply_version"; folder: string; chatId: string; commit: string }
  /** Also drops the versions made from it. */
  | { type: "discard_version"; folder: string; chatId: string; commit: string }
  /** Shows each version in the running preview for a moment. */
  | { type: "take_version_pictures"; folder: string; chatId: string }
  /** Answers with data URLs by commit, and `current` for the project folder. */
  | { type: "get_version_pictures"; folder: string; chatId: string }
  | { type: "reset_preview"; folder: string; chatId: string }
  | { type: "stop_preview"; folder: string; chatId: string }
  // Extension Settings only.
  | { type: "get_preview_commands" }
  | { type: "save_preview_commands"; project: string; commands: PreviewCommands | null }
  | { type: "suggest_preview_commands"; project: string }
  | { type: "get_saved_sites" }
  | { type: "clear_saved"; site?: CommentSite }
  /** `preview` goes to the preview commands of the page's project. */
  | { type: "open_options"; preview?: boolean };

export type BgResponse =
  | { ok: true; data?: unknown }
  | { ok: false; error: string };

export type DiscoverA2aResponse = {
  card: A2aAgentCardSummary;
  usedTransport: "direct" | "proxy";
};

/** Empty once the version is shown. */
export type ShowVersionResponse = { review?: VersionReview };

// Background -> Content script messages
export type ContentCommand = { type: "toggle_overlay" } | { type: "open_overlay" };

// Content script <-> Background streaming Port messages. Folders and chat ids say what the
// dock shows. The background compares them with what it knows and refuses anything else.
export type AgentPortClientMessage =
  /** Shows the tab's chat for a project folder. Answered with `chat` and `chats`. */
  | { type: "attach"; folder: string }
  /** Shows an empty chat. `targetId` is the agent to select, empty for the default. */
  | { type: "new_chat"; targetId: string }
  | { type: "open_chat"; chatId: string }
  | { type: "rename_chat"; chatId: string; name: string }
  | { type: "delete_chat"; chatId: string; removeCopy?: boolean }
  | ({ requestId: string; chatId: string; turn: TurnStart } & TurnContent)
  | { type: "cancel_turn"; requestId: string };

/** What the agent gets. Its session and address come from the background. */
export type TurnContent =
  | {
      type: "start_a2a_turn";
      feedback?: AgentFeedbackPayload;
      followUpText?: string;
    }
  | {
      type: "start_acp_turn";
      providerId: string;
      cwd: string;
      model?: string;
      permissionMode: AcpPermissionMode;
      prompt: string;
      attachments?: AgentFeedbackAttachment[];
    };

export type StartTurnMessage = Extract<
  AgentPortClientMessage,
  { type: "start_a2a_turn" | "start_acp_turn" }
>;

export type AgentPortServerMessage =
  | RunMessage
  | {
      type: "chat";
      requestId?: undefined;
      folder: string;
      chat: ChatInfo;
      state: ChatState;
      view: ChatView;
      /** False in incognito windows, whose chats cannot have a separate copy either. */
      saved: boolean;
    }
  /** The folder's saved chats, latest first. Null in incognito windows, which save none. */
  | { type: "chats"; requestId?: undefined; folder: string; chats: ChatSummary[] | null }
  /** The project's running preview, or null. */
  | { type: "preview"; requestId?: undefined; folder: string; preview: PreviewInfo | null }
  | { type: "notice"; requestId?: undefined; message: string }
  /** The site has another project folder than the dock shows. */
  | { type: "folder_changed"; requestId?: undefined; folder: string }
  /** The turn was not started, and the chat is unchanged. */
  | { type: "refused"; requestId: string; chatId: string; message: string };

// Background <-> Native Messaging Host protocol
export type NativeHostRequest =
  | { reqId: string; action: "discover" }
  | {
      [Op in keyof ProjectOps]: {
        reqId: string;
        action: "project";
        op: Op;
        /** The host does nothing after the deadline, because nobody waits for it anymore. */
        input: ProjectOps[Op][0] & { deadline: number };
      };
    }[keyof ProjectOps]
  | { reqId: string; action: "validate_cwd"; cwd: string }
  | {
      reqId: string;
      action: "prompt";
      providerId: string;
      cwd: string;
      model?: string;
      permissionMode: AcpPermissionMode;
      sessionId?: string;
      prompt: string;
      attachments?: AgentFeedbackAttachment[];
    }
  | {
      reqId: string;
      action: "cancel";
      targetReqId?: string;
      sessionId?: string;
    }
  | { reqId: string; action: "close_session"; sessionId: string };

export type NativeHostMessage =
  | { reqId: string; type: "project_result"; data: unknown }
  /** Not an answer: a preview server ended by itself. */
  | { reqId?: undefined; type: "preview_exit"; folder: string; message: string }
  | {
      reqId: string;
      type: "discover_result";
      result: AcpDiscoveryResult;
    }
  | {
      reqId: string;
      type: "validate_cwd_result";
      result: WorkspaceValidationResult;
    }
  | {
      reqId: string;
      type: "event";
      event: AgentStreamEvent;
    }
  | {
      reqId: string;
      type: "ack";
      ok: boolean;
    }
  | {
      reqId: string;
      type: "error";
      message: string;
    };
