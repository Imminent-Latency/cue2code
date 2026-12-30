import { Hammer } from "lucide-react";
import type { DraftResult } from "./draft-page";
import type { PageDraft } from "./drafts";
import { tip } from "./tooltip";

/** Switches between the page and the chat's quick drafts of it. */
export function DraftBar({
  drafts,
  shown,
  result,
  running,
  buildProblem,
  onShow,
  onBuild,
}: {
  drafts: readonly PageDraft[];
  shown: PageDraft | null;
  result: DraftResult;
  /** The chat's agent is working. */
  running: boolean;
  /** Why a draft cannot be turned into code right now. */
  buildProblem: string | null;
  onShow: (draft: PageDraft | null) => void;
  onBuild: (draft: PageDraft, event: Event) => void;
}) {
  const total = shown?.changes.length ?? 0;
  const notes = shown
    ? [
        result.gaveUp && "The page keeps changing these parts back, so the draft is off.",
        !result.gaveUp && total > 0 && result.missed === total && "Nothing on this page matches this draft.",
        !result.gaveUp &&
          result.missed > 0 &&
          result.missed < total &&
          `${result.missed} of ${total} changes found nothing to change on this page.`,
        shown.refused > 0 &&
          `${shown.refused} ${shown.refused === 1 ? "change was" : "changes were"} left out, because drafts cannot load files or run code.`,
      ].filter(Boolean)
    : [];
  return (
    <div className="pt-version-bar" role="region" aria-label="Quick drafts">
      <div className="pt-version-row">
        <div className="pt-work-tools pt-version-list" role="group" aria-label="Draft">
          {[null, ...drafts].map((draft) => (
            <button
              key={draft?.id ?? "page"}
              type="button"
              className={`pt-btn${draft?.id === shown?.id ? " is-active" : ""}`}
              aria-pressed={draft?.id === shown?.id}
              {...(draft
                ? tip(draft.name, draft.idea)
                : tip("Page", "Your page as it really is, without a draft."))}
              onClick={() => onShow(draft)}
            >
              {draft ? draft.number : "Page"}
            </button>
          ))}
        </div>
        {shown && (
          <div className="pt-version-actions">
            <button
              type="button"
              className="pt-btn is-primary"
              disabled={running || buildProblem !== null}
              {...tip(
                `Build draft ${shown.number}`,
                buildProblem ?? "Asks the agent to make this draft in your project's code.",
              )}
              onClick={(e) => onBuild(shown, e.nativeEvent)}
            >
              <Hammer size={13} />
              <span>Build draft {shown.number}</span>
            </button>
          </div>
        )}
      </div>
      <p className="pt-version-note">
        {shown ? (
          <>
            <strong>{shown.name}</strong> {shown.idea}
          </>
        ) : (
          <span className="pt-muted">
            Drafts only change what you see here. Your project stays as it is.
          </span>
        )}
      </p>
      {notes.map((note) => (
        <p key={String(note)} role="status" className="pt-muted pt-version-note">
          {note}
        </p>
      ))}
    </div>
  );
}
