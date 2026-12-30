import { LoaderCircle, Pencil, SquarePen, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { ChatSummary } from "./chat-state";
import { ConfirmButton } from "./confirm-button";
import { tip } from "./tooltip";

/** The time for today, the date for anything older. */
function formatWhen(timestamp: number): string {
  const when = new Date(timestamp);
  const now = new Date();
  if (when.toDateString() === now.toDateString()) {
    return when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return when.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(when.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function RenameField({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const [value, setValue] = useState(name);
  return (
    <input
      className="pt-input"
      aria-label="Chat name"
      maxLength={80}
      autoFocus
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.currentTarget.value)}
      onBlur={() => onSave(value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        onSave(value);
      }}
    />
  );
}

/** The project folder's saved chats, with new, open, rename and delete. */
export function ChatList({
  chats,
  currentId,
  busy,
  renamingId,
  onRenaming,
  onNew,
  onOpen,
  onRename,
  onDelete,
  onClose,
}: {
  chats: readonly ChatSummary[];
  currentId: string | undefined;
  /** Set while a message is being prepared, which must stay in its own chat. */
  busy: boolean;
  /** Kept by the dock, whose Escape key cancels renaming. */
  renamingId: string | null;
  onRenaming: (id: string | null) => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string, removeCopy: boolean) => void;
  onClose: () => void;
}) {
  /** A chat with its own project copy, whose copy can stay when the chat goes. */
  const [deletingId, setDeletingId] = useState<string | null>(null);
  return (
    <div className="pt-dock-panel" role="region" aria-label="Chats">
      <div className="pt-dock-panel-head">
        <span className="pt-dock-panel-title">Chats</span>
        <div className="pt-dock-panel-actions">
          <button
            type="button"
            className="pt-btn is-subtle"
            disabled={busy}
            onClick={onNew}
            {...tip("New chat", "Starts empty, and you can choose another agent.")}
          >
            <SquarePen size={13} />
            <span>New chat</span>
          </button>
          <button
            type="button"
            className="pt-icon-btn"
            aria-label="Close chats"
            {...tip("Close", undefined, "Esc")}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      {chats.length === 0 ? (
        <div className="pt-dock-panel-body">
          <p className="pt-muted" style={{ margin: 0 }}>
            No saved chats for this project yet. A chat is saved with its first message.
          </p>
        </div>
      ) : (
        <ul className="pt-chat-list">
          {chats.map((chat) => (
            <li
              key={chat.id}
              className={`pt-chat-item${chat.id === currentId ? " is-current" : ""}`}
              onMouseLeave={() => setDeletingId(null)}
            >
              {renamingId === chat.id ? (
                <RenameField
                  name={chat.name}
                  onSave={(name) => {
                    onRenaming(null);
                    if (name.trim() && name.trim() !== chat.name) onRename(chat.id, name);
                  }}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="pt-chat-open"
                    {...tip(chat.name, chat.hasCopy ? "Its agent works in a separate copy of the project." : undefined)}
                    aria-current={chat.id === currentId ? "true" : undefined}
                    disabled={busy}
                    onClick={() => onOpen(chat.id)}
                  >
                    <span className="pt-chat-name">{chat.name}</span>
                    <span className="pt-chat-meta">
                      {chat.running && <LoaderCircle size={12} className="pt-spin" />}
                      {chat.agentName} · {chat.running ? "Working…" : formatWhen(chat.updatedAt)}
                      {chat.hasCopy && " · copy"}
                    </span>
                  </button>
                  {deletingId !== chat.id && (
                    <button
                      type="button"
                      className="pt-icon-btn"
                      {...tip("Rename")}
                      aria-label={`Rename ${chat.name}`}
                      onClick={() => onRenaming(chat.id)}
                    >
                      <Pencil size={14} />
                    </button>
                  )}
                  {!chat.hasCopy ? (
                    <ConfirmButton
                      label={`Delete ${chat.name}`}
                      detail="Removes the conversation for good. Files the agent changed stay as they are."
                      icon={<Trash2 size={14} />}
                      confirmLabel={chat.running ? "Stop and delete?" : "Delete chat?"}
                      onConfirm={() => onDelete(chat.id, false)}
                    />
                  ) : deletingId === chat.id ? (
                    <>
                      <button
                        type="button"
                        className="pt-btn is-subtle is-danger"
                        {...tip("Delete, keep copy", "The copy of the project stays on your disk.")}
                        onClick={() => onDelete(chat.id, false)}
                      >
                        Delete, keep copy
                      </button>
                      <button
                        type="button"
                        className="pt-btn is-subtle is-danger"
                        {...tip("Delete both", "Also removes the copy of the project. Its Git branch stays.")}
                        onClick={() => onDelete(chat.id, true)}
                      >
                        Delete both
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="pt-icon-btn is-danger-ghost"
                      {...tip(`Delete ${chat.name}`, "Asks first what happens to its copy of the project.")}
                      aria-label={`Delete ${chat.name}`}
                      onClick={() => setDeletingId(chat.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
