"use client";

import { useEffect, useMemo, useState } from "react";
import { Popover } from "@mantine/core";
import { ArrowRight, Bell } from "lucide-react";
import {
  RELEASE_NOTES,
  readLastSeenReleaseNoteId,
  unreadReleaseNotesCount,
  writeLastSeenReleaseNoteId,
  type ReleaseNote,
  type ReleaseNoteActionTarget,
} from "@/lib/release-notes";

export function WhatsNewButton({
  extraNotes = [],
  onNavigate,
}: {
  extraNotes?: readonly ReleaseNote[];
  onNavigate?: (target: ReleaseNoteActionTarget) => void;
}) {
  const notes = useMemo(
    () => (extraNotes.length ? [...extraNotes, ...RELEASE_NOTES] : RELEASE_NOTES),
    [extraNotes],
  );
  const [opened, setOpened] = useState(false);
  const [lastSeenId, setLastSeenId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setLastSeenId(readLastSeenReleaseNoteId());
    setHydrated(true);
  }, []);

  const unreadCount = hydrated ? unreadReleaseNotesCount(notes, lastSeenId) : 0;
  const newestId = notes[0]?.id;

  const markRead = () => {
    if (!newestId) return;
    setLastSeenId(newestId);
    writeLastSeenReleaseNoteId(newestId);
  };

  const toggle = () => {
    setOpened((prev) => {
      const next = !prev;
      if (next) markRead();
      return next;
    });
  };

  return (
    <Popover
      opened={opened}
      onChange={(next) => {
        setOpened(next);
        if (next) markRead();
      }}
      position="bottom-end"
      width={360}
      withinPortal={false}
    >
      <Popover.Target>
        <button
          type="button"
          className="whats-new-btn"
          aria-label={
            unreadCount > 0
              ? `What's new (${unreadCount} unread update${unreadCount > 1 ? "s" : ""})`
              : "What's new"
          }
          title="Recent feature updates"
          onClick={toggle}
        >
          <Bell size={14} />
          <span>Updates</span>
          {unreadCount > 0 && <span className="whats-new-dot" aria-hidden="true" />}
        </button>
      </Popover.Target>
      <Popover.Dropdown className="whats-new-popover" data-report-overlay="true">
        <div className="whats-new-head">
          <strong>What&apos;s new</strong>
          <span className="small text-muted">Recent updates</span>
        </div>
        <ul className="whats-new-list">
          {notes.map((note) => (
            <li key={note.id} className="whats-new-item">
              <div className="whats-new-item-meta">
                <span className={`whats-new-tag tag-${note.tag.toLowerCase()}`}>
                  {note.tag}
                </span>
                <span className="small text-muted">{note.date}</span>
              </div>
              <div className="whats-new-item-title">{note.title}</div>
              <p className="whats-new-item-summary">{note.summary}</p>
              {note.action && onNavigate && (
                <button
                  type="button"
                  className="whats-new-action"
                  onClick={() => {
                    setOpened(false);
                    onNavigate(note.action!.target);
                  }}
                >
                  <span>{note.action.label}</span>
                  <ArrowRight size={12} />
                </button>
              )}
            </li>
          ))}
        </ul>
      </Popover.Dropdown>
    </Popover>
  );
}
