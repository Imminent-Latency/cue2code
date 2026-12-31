import { useCallback, useEffect, useRef, useState } from "react";
import {
  DraftScope,
  EMPTY_CHAT,
  applyRunMessage,
  requestStop,
  startTurn,
  type ChatInfo,
  type ChatState,
  type ChatSummary,
  type ChatView,
  type CommentMark,
  type TurnStart,
} from "./chat-state";
import { getChromeApi, type ChromePort } from "./chrome-types";
import type { PreviewInfo } from "./project-copies";
import {
  AGENT_STREAM_PORT,
  type AgentPortClientMessage,
  type AgentPortServerMessage,
  type TurnContent,
} from "./protocol";

const RECONNECT_DELAY_MS = 300;

/** The chat on screen and the project folder it belongs to. */
type Shown = { folder: string; info: ChatInfo; saved: boolean };

export type ChatHandle = {
  /** The chat on screen, null until the first one of this folder loads. */
  info: ChatInfo | null;
  state: ChatState;
  /** The project folder's saved chats, null until they load and in incognito windows. */
  saved: ChatSummary[] | null;
  /** False in incognito windows, whose chats are not saved. */
  keepsChats: boolean;
  /** The project's running preview, which can show another chat's version. */
  preview: PreviewInfo | null;
  /** False while a chat is loading or changing. Nothing can be sent then. */
  ready: boolean;
  /** False only while another chat is on its way, which replaces what is typed. */
  canType: boolean;
  /** Why the background cannot be reached or did not start a message. */
  notice: string;
  setNotice: (notice: string) => void;
  start: (content: TurnContent, requestId: string, turn: TurnStart) => void;
  stop: () => void;
  /** `targetId` is the agent to select, empty for the default. */
  create: (targetId: string) => void;
  open: (chatId: string) => void;
  rename: (chatId: string, name: string) => void;
  remove: (chatId: string, removeCopy: boolean) => void;
};

/**
 * Follows the chat this tab shows for a project folder. The background owns the chats, so
 * agents keep working without the dock, and a new dock starts from the background's copy.
 */
export function useChat({
  folder,
  enabled,
  onOpen,
  onDelivered,
  onRefused,
  onFolderChanged,
}: {
  folder: string;
  /** Set once the folder is known. */
  enabled: boolean;
  /**
   * Called when another chat comes on screen, with what this tab last showed for it. What was
   * typed while no chat was there yet belongs to it when `keepsTyped` is set.
   */
  onOpen: (view: ChatView, keepsTyped: boolean) => void;
  onDelivered: (marks: CommentMark[]) => void;
  /** Called with what was typed when a message of the chat on screen was not started. */
  onRefused: (draft: string) => void;
  /** Called when the site's project folder is not the one on screen. */
  onFolderChanged: () => void;
}): ChatHandle {
  const [shown, setShown] = useState<Shown | null>(null);
  const [state, setState] = useState<ChatState>(EMPTY_CHAT);
  const [saved, setSaved] = useState<ChatSummary[] | null>(null);
  const [preview, setPreview] = useState<PreviewInfo | null>(null);
  const [settled, setSettled] = useState(false);
  const [draftScope] = useState(() => new DraftScope());
  /** Another chat was asked for and is not here yet. */
  const [changing, setChanging] = useState(false);
  const [notice, setNotice] = useState("");
  const stateRef = useRef(state);
  const shownIdRef = useRef<string | null>(null);
  const portRef = useRef<ChromePort | null>(null);
  /** The last message sent, until the agent has it or it was refused. */
  const sentRef = useRef<{ requestId: string; draft: string } | null>(null);
  const callbacksRef = useRef({ onOpen, onDelivered, onRefused, onFolderChanged });
  callbacksRef.current = { onOpen, onDelivered, onRefused, onFolderChanged };

  const commit = useCallback((next: ChatState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    draftScope.request();
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onMessage = (raw: unknown) => {
      if (disposed || !raw || typeof raw !== "object") return;
      const msg = raw as AgentPortServerMessage;
      if (msg.type === "chat") {
        if (msg.folder !== folder) return;
        commit(msg.state);
        const { isSame, keepsTyped } = draftScope.arrive(folder, msg.chat.id);
        setShown({ folder, info: msg.chat, saved: msg.saved });
        setSettled(true);
        setChanging(false);
        if (shownIdRef.current !== msg.chat.id) {
          shownIdRef.current = msg.chat.id;
          setNotice("");
          // The screen is newer than what was saved of the same chat.
          if (!isSame) callbacksRef.current.onOpen(msg.view, keepsTyped);
        }
        return;
      }
      if (msg.type === "chats") {
        if (msg.folder === folder) setSaved(msg.chats);
        return;
      }
      if (msg.type === "preview") {
        if (msg.folder === folder) setPreview(msg.preview);
        return;
      }
      if (msg.type === "folder_changed") {
        setChanging(false);
        if (msg.folder !== folder) callbacksRef.current.onFolderChanged();
        return;
      }
      if (msg.type === "notice") {
        setNotice(msg.message);
        // The chat that was asked for could not be opened, so this one stays.
        setChanging(false);
        return;
      }
      if (msg.type === "refused") {
        setNotice(msg.message);
        const sent = sentRef.current;
        sentRef.current = null;
        if (sent?.requestId === msg.requestId && msg.chatId === shownIdRef.current) {
          callbacksRef.current.onRefused(sent.draft);
        }
        return;
      }
      const { state: next, delivered } = applyRunMessage(stateRef.current, msg);
      commit(next);
      if (delivered) callbacksRef.current.onDelivered(delivered.marks);
    };

    const connect = () => {
      try {
        const port = getChromeApi().runtime.connect({ name: AGENT_STREAM_PORT });
        portRef.current = port;
        port.onMessage.addListener(onMessage);
        port.onDisconnect.addListener(() => {
          portRef.current = null;
          if (disposed) return;
          // Chrome restarted the background. Its copy says what became of a running agent.
          setSettled(false);
          timer = setTimeout(connect, RECONNECT_DELAY_MS);
        });
        port.postMessage({ type: "attach", folder } satisfies AgentPortClientMessage);
        setNotice("");
      } catch {
        setNotice("The extension was updated. Refresh this tab to use agents.");
      }
    };

    commit(EMPTY_CHAT);
    shownIdRef.current = null;
    setShown(null);
    setSaved(null);
    setPreview(null);
    setSettled(false);
    setChanging(false);
    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      portRef.current?.disconnect();
      portRef.current = null;
    };
  }, [commit, draftScope, enabled, folder]);

  const post = useCallback((msg: AgentPortClientMessage): boolean => {
    try {
      if (!portRef.current) return false;
      portRef.current.postMessage(msg);
      return true;
    } catch {
      return false;
    }
  }, []);

  const start = useCallback(
    (content: TurnContent, requestId: string, turn: TurnStart) => {
      setNotice("");
      const before = stateRef.current;
      const chatId = shownIdRef.current;
      sentRef.current = { requestId, draft: turn.draft };
      commit(startTurn(before, requestId, turn));
      if (chatId && post({ ...content, requestId, chatId, turn })) return;
      commit(before);
      sentRef.current = null;
      setNotice("The extension was not reachable, so nothing was sent. Try again.");
      callbacksRef.current.onRefused(turn.draft);
    },
    [commit, post],
  );

  const stop = useCallback(() => {
    const run = stateRef.current.run;
    if (!run || run.stopping) return;
    commit(requestStop(stateRef.current));
    post({ type: "cancel_turn", requestId: run.requestId });
  }, [commit, post]);

  /** Nothing can be sent until the other chat is here. It would end up in that one. */
  const change = useCallback(
    (msg: AgentPortClientMessage) => {
      if (post(msg)) setChanging(true);
    },
    [post],
  );
  const create = useCallback(
    (targetId: string) => change({ type: "new_chat", targetId }),
    [change],
  );
  const open = useCallback((chatId: string) => change({ type: "open_chat", chatId }), [change]);
  const rename = useCallback(
    (chatId: string, name: string) => void post({ type: "rename_chat", chatId, name }),
    [post],
  );
  const remove = useCallback(
    (chatId: string, removeCopy: boolean) =>
      void post({ type: "delete_chat", chatId, removeCopy }),
    [post],
  );

  // One render can still have the previous folder's chat.
  const current = shown?.folder === folder ? shown : null;
  return {
    info: current?.info ?? null,
    state,
    saved,
    keepsChats: current?.saved ?? true,
    preview,
    ready: settled && !changing && current !== null,
    canType: !changing && (current !== null || draftScope.passesTo(folder)),
    notice,
    setNotice,
    start,
    stop,
    create,
    open,
    rename,
    remove,
  };
}
