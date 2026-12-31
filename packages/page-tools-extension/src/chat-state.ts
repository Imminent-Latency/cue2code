import type {
  AcpPermissionMode,
  AgentArtifact,
  AgentRunStatus,
  AgentRunTurnResult,
  AgentStreamEvent,
  AgentToolStep,
  AgentUsedTransport,
} from "@cue2code/page-tools";
import type { ProjectCopy } from "./project-copies";
import type { SentMark } from "./saved-comments";

export type ChatTurn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  thoughts: string[];
  tools: AgentToolStep[];
  artifacts: AgentArtifact[];
  notices: string[];
  status?: AgentRunStatus;
  summary?: string;
  error?: string;
  usedTransport?: AgentUsedTransport;
};

export type ChatSession = {
  sessionId?: string;
  contextId?: string;
  taskId?: string;
  /** Local agents only. The host starts a new session in another folder. */
  cwd?: string;
};

export type CommentMark = { id: string; mark: SentMark | null };

/** What an agent has once it responds. Until then a failed send can be repeated in full. */
export type TurnDelivery = {
  marks: CommentMark[];
  /** Every picture the session has after this turn. */
  shotIds: string[];
  contextSignature?: string;
  /** The page whose details the message has. */
  page?: string;
};

export type TurnStart = {
  targetId: string;
  agentName: string;
  /** Set when the message relies on what the agent's session already knows. */
  isFollowUp: boolean;
  cwd?: string;
  /** Asks for quick drafts on the open page, which never change files. */
  drafts?: true;
  /** Only read from a chat's first message. The background decides where the copy is. */
  separateCopy?: boolean;
  /** The version to continue from, null for the project itself. Only for a separate copy. */
  from?: string | null;
  /** How many different versions to make of this request. Only for a separate copy. */
  versions?: number;
  /** What was typed, to put back when the message is not sent. */
  draft: string;
  permissionMode?: AcpPermissionMode;
  userTurnId: string;
  assistantTurnId: string;
  userText: string;
  notices: string[];
  delivery: TurnDelivery;
};

export type ChatRun = {
  requestId: string;
  assistantTurnId: string;
  cwd?: string;
  delivery: TurnDelivery;
  delivered: boolean;
  stopping: boolean;
  /** Set while the agent makes several versions of one request. */
  series?: { index: number; total: number };
};

/** Plain data, so the background can store it and send it to a dock. */
export type ChatState = {
  turns: ChatTurn[];
  session?: ChatSession;
  /** Pictures the agent already has, so follow-ups send only new or retaken ones. */
  sentShotIds: string[];
  /** Selector of the picked element the agent last received. */
  contextSignature: string;
  /** The page the agent was last told about. */
  page?: string;
  run?: ChatRun;
};

/** A chat belongs to one site, project folder and agent. It is saved with its first message. */
export type SavedChat = {
  id: string;
  origin: string;
  /** The site's saved folder, empty when it has none. */
  folder: string;
  name: string;
  targetId: string;
  agentName: string;
  /** The project folder its local agent works on. */
  cwd?: string;
  /** The agent changes a copy of the project folder instead of the folder itself. */
  separateCopy?: boolean;
  /** Missing until the copy was made. */
  copy?: ProjectCopy;
  /** The turn whose changes in the copy are in no version yet, and where it started. */
  unsaved?: { start: string; turnId: string; inSeries: boolean };
  permissionMode?: AcpPermissionMode;
  createdAt: number;
  updatedAt: number;
};

export type ChatInfo = Pick<
  SavedChat,
  "id" | "name" | "targetId" | "agentName" | "separateCopy" | "copy"
>;

export type ChatSummary = Pick<SavedChat, "id" | "name" | "targetId" | "agentName"> & {
  updatedAt: number;
  running: boolean;
  hasCopy: boolean;
};

/** False for a chat whose agent worked in another folder, such as the default one. */
export function chatMayUseFolder(chat: Pick<SavedChat, "cwd">, folder: string): boolean {
  return !chat.cwd || chat.cwd === folder;
}

const CHAT_NAME_LENGTH = 80;

/** One line, short enough for a list. */
export function chatName(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > CHAT_NAME_LENGTH
    ? `${line.slice(0, CHAT_NAME_LENGTH - 1).trimEnd()}…`
    : line;
}

export type ChatView = {
  draft: string;
  minimized: boolean;
  showConversation: boolean;
  /** The comparison of all versions is open. Taking its pictures reloads the preview. */
  showOverview?: boolean;
  mode: "interact" | "comment" | "sketch";
  targetId: string;
  permissionMode: AcpPermissionMode;
  /** Where a new chat's agent will work. */
  separateCopy: boolean;
  /** The version picked to continue from. Missing means the newest one. */
  from?: string | null;
};

export type RunMessage =
  | { type: "event"; requestId: string; event: AgentStreamEvent }
  | { type: "result"; requestId: string; result: AgentRunTurnResult }
  | { type: "error"; requestId: string; message: string };

const SESSION_LOST_NOTICE =
  "The agent's earlier session had ended, so it does not remember the messages above.";

export const EMPTY_CHAT: ChatState = {
  turns: [],
  sentShotIds: [],
  contextSignature: "",
};

export const EMPTY_VIEW: ChatView = {
  draft: "",
  minimized: false,
  showConversation: false,
  mode: "interact",
  targetId: "",
  permissionMode: "workspace-write",
  separateCopy: false,
};

function emptyTurn(id: string, role: ChatTurn["role"]): ChatTurn {
  return { id, role, text: "", thoughts: [], tools: [], artifacts: [], notices: [] };
}

export function startTurn(state: ChatState, requestId: string, start: TurnStart): ChatState {
  const { userTurnId, assistantTurnId, userText, notices, delivery, versions } = start;
  const { session, ...rest } = state;
  return {
    ...rest,
    ...(session && start.isFollowUp ? { session } : {}),
    turns: [
      ...state.turns,
      { ...emptyTurn(userTurnId, "user"), text: userText, notices },
      { ...emptyTurn(assistantTurnId, "assistant"), status: "connecting" },
    ],
    run: {
      requestId,
      assistantTurnId,
      ...(start.cwd ? { cwd: start.cwd } : {}),
      delivery,
      delivered: false,
      stopping: false,
      ...(versions && versions > 1 ? { series: { index: 1, total: versions } } : {}),
    },
  };
}

/** The agent's next turn of a request for several versions, without a new message. */
export function startNextInSeries(
  state: ChatState,
  requestId: string,
  before: ChatRun,
): ChatState {
  if (!before.series) return state;
  const assistantTurnId = `${requestId}-answer`;
  return {
    ...state,
    turns: [
      ...state.turns,
      { ...emptyTurn(assistantTurnId, "assistant"), status: "connecting" },
    ],
    run: {
      ...before,
      requestId,
      assistantTurnId,
      delivery: { marks: [], shotIds: state.sentShotIds },
      delivered: false,
      series: { ...before.series, index: before.series.index + 1 },
    },
  };
}

/** Adds a note to one of the agent's answers. */
export function addNotice(state: ChatState, turnId: string, notice: string): ChatState {
  return {
    ...state,
    turns: state.turns.map((t) =>
      t.id === turnId ? { ...t, notices: [...t.notices, notice] } : t,
    ),
  };
}

export function requestStop(state: ChatState): ChatState {
  return state.run ? { ...state, run: { ...state.run, stopping: true } } : state;
}

function mergeArtifact(
  artifacts: AgentArtifact[],
  event: Extract<AgentStreamEvent, { type: "artifact" }>,
): AgentArtifact[] {
  const before = artifacts.find((a) => a.id === event.artifact.id);
  if (!before) return [...artifacts, event.artifact];
  const merged: AgentArtifact = {
    ...before,
    ...event.artifact,
    ...(event.append && before.text && event.artifact.text
      ? { text: before.text + event.artifact.text }
      : {}),
  };
  return artifacts.map((a) => (a.id === merged.id ? merged : a));
}

function applyToTurn(turn: ChatTurn, event: AgentStreamEvent): ChatTurn {
  switch (event.type) {
    case "status":
      return {
        ...turn,
        status: event.status,
        ...(event.message ? { summary: event.message } : {}),
      };
    case "notice":
      return { ...turn, notices: [...turn.notices, event.message] };
    case "thought":
      return { ...turn, thoughts: [...turn.thoughts, event.delta] };
    case "text":
      return { ...turn, text: event.replace ? event.delta : turn.text + event.delta };
    case "tool":
      return {
        ...turn,
        tools: turn.tools.some((s) => s.id === event.step.id)
          ? turn.tools.map((s) => (s.id === event.step.id ? event.step : s))
          : [...turn.tools, event.step],
      };
    case "artifact":
      return { ...turn, artifacts: mergeArtifact(turn.artifacts, event) };
    case "error":
      return { ...turn, error: event.message, status: "failed" };
    case "done":
      return { ...turn, status: event.status, text: turn.text || event.text || "" };
    default:
      return turn;
  }
}

function updateSession(
  state: ChatState,
  run: ChatRun,
  ids: Pick<ChatSession, "sessionId" | "contextId" | "taskId">,
): ChatSession {
  const before = state.session;
  return {
    sessionId: ids.sessionId ?? before?.sessionId,
    contextId: ids.contextId ?? before?.contextId,
    taskId: ids.taskId ?? before?.taskId,
    cwd: run.cwd ?? before?.cwd,
  };
}

function showsResponse(message: RunMessage): boolean {
  if (message.type === "result") {
    return message.result.status === "completed" || message.result.status === "input-required";
  }
  return (
    message.type === "event" &&
    (message.event.type === "text" ||
      message.event.type === "thought" ||
      message.event.type === "tool" ||
      message.event.type === "artifact")
  );
}

/**
 * Applies one message from a running agent. The background and the dock both use this, so a
 * dock that connects halfway continues from the background's copy. `delivered` is set once
 * per turn, when the agent first responds.
 */
export function applyRunMessage(
  state: ChatState,
  message: RunMessage,
): { state: ChatState; delivered?: TurnDelivery } {
  const run = state.run;
  if (!run || run.requestId !== message.requestId) return { state };

  let next = state;
  const patchTurn = (patch: (turn: ChatTurn) => ChatTurn) => {
    next = {
      ...next,
      turns: next.turns.map((t) => (t.id === run.assistantTurnId ? patch(t) : t)),
    };
  };

  const delivered = !run.delivered && showsResponse(message) ? run.delivery : undefined;
  if (delivered) {
    next = {
      ...next,
      sentShotIds: delivered.shotIds,
      contextSignature: delivered.contextSignature ?? next.contextSignature,
      ...(delivered.page ? { page: delivered.page } : {}),
      run: { ...run, delivered: true },
    };
  }

  if (message.type === "event") {
    const { event } = message;
    if (event.type === "session") {
      const before = next.session?.sessionId;
      if (before && event.sessionId && before !== event.sessionId) {
        patchTurn((turn) => ({ ...turn, notices: [...turn.notices, SESSION_LOST_NOTICE] }));
      }
      next = { ...next, session: updateSession(next, run, event) };
    } else {
      patchTurn((turn) => applyToTurn(turn, event));
    }
  } else if (message.type === "result") {
    const { result } = message;
    patchTurn((turn) => ({
      ...turn,
      status: result.status,
      text: turn.text || result.text,
      usedTransport: result.usedTransport,
      ...(result.error ? { error: result.error } : {}),
    }));
    next = {
      ...next,
      // A finished task cannot be continued, so a result without a task id ends it.
      session: { ...updateSession(next, run, result), taskId: result.taskId },
      run: undefined,
    };
  } else {
    patchTurn((turn) =>
      run.stopping
        ? { ...turn, status: "canceled" }
        : { ...turn, status: "failed", error: message.message },
    );
    next = { ...next, run: undefined };
  }
  return { state: next, ...(delivered ? { delivered } : {}) };
}

/**
 * Knows which chat the text in the message box belongs to. That changes when a chat arrives,
 * not when one is asked for: until then the box still shows the text of the last one.
 */
export class DraftScope {
  private owner: { folder: string; chatId: string } | null = null;
  private isWaiting = false;

  /**
   * Whether the text stays when this folder's chat comes. A site's first folder takes over
   * what was typed without one. Text of one project never goes to another.
   */
  passesTo(folder: string): boolean {
    return !this.owner || this.owner.folder === "" || this.owner.folder === folder;
  }

  /** A folder's chat was asked for. Later ones on the same connection replace the text. */
  request(): void {
    this.isWaiting = true;
  }

  arrive(folder: string, chatId: string): { isSame: boolean; keepsTyped: boolean } {
    const keepsTyped = this.isWaiting && this.passesTo(folder);
    const isSame = keepsTyped && this.owner?.chatId === chatId;
    this.owner = { folder, chatId };
    this.isWaiting = false;
    return { isSame, keepsTyped };
  }
}
