import { Check, ChevronDown } from "lucide-react";
import { useRef, type ToggleEvent } from "react";
import { tip } from "./tooltip";

/** What the next message asks for. */
export type Make = "change" | "versions" | "drafts";

const LABELS: Record<Make, string> = {
  change: "One change",
  versions: "Several versions",
  drafts: "Quick drafts",
};
const MENU_ID = "pt-make-menu";
const MENU_WIDTH = 300;
const MARGIN = 8;
const GAP = 6;

/** Chooses what the agent makes. Every choice says what it does before it is picked. */
export function MakeMenu({
  value,
  disabled,
  usesCopy,
  canWrite,
  versionsProblem,
  onChange,
}: {
  value: Make;
  disabled: boolean;
  usesCopy: boolean;
  canWrite: boolean;
  /** Why several versions are not possible right now. */
  versionsProblem: string | null;
  onChange: (make: Make) => void;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  const place = (e: ToggleEvent<HTMLDivElement>) => {
    const button = buttonRef.current?.getBoundingClientRect();
    if (e.newState !== "open" || !button) return;
    const { style } = e.currentTarget;
    const left = Math.min(button.left, window.innerWidth - MENU_WIDTH - MARGIN);
    const opensUp = button.top > window.innerHeight / 2;
    const free = opensUp ? button.top : window.innerHeight - button.bottom;
    style.left = `${Math.max(MARGIN, left)}px`;
    style.top = opensUp ? "auto" : `${button.bottom + GAP}px`;
    style.bottom = opensUp ? `${window.innerHeight - button.top + GAP}px` : "auto";
    style.maxHeight = `${free - GAP - MARGIN}px`;
  };

  const where = usesCopy ? "this chat's separate copy" : "your project folder";
  const details: Record<Make, string> = {
    change: canWrite
      ? `The agent edits the code in ${where}.`
      : "The agent only answers, because it is set to Read-only.",
    versions:
      "The agent makes 2 to 8 different designs as real code in a separate copy. You compare them and apply the one you like.",
    drafts: "The agent shows rough ideas on this open page. Your code stays as it is.",
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="pt-btn is-subtle"
        popoverTarget={MENU_ID}
        disabled={disabled}
        aria-label={`What the agent makes: ${LABELS[value]}`}
        {...tip("What the agent makes", details[value])}
      >
        <span>{LABELS[value]}</span>
        <ChevronDown size={12} />
      </button>
      <div
        id={MENU_ID}
        className="pt-menu"
        popover="auto"
        role="group"
        aria-label="What the agent makes"
        style={{ width: MENU_WIDTH }}
        onBeforeToggle={place}
      >
        {(Object.keys(LABELS) as Make[]).map((make) => (
          <button
            key={make}
            type="button"
            className="pt-menu-item is-explained"
            aria-pressed={make === value}
            onClick={(e) => {
              e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
              onChange(make);
            }}
          >
            <span className="pt-menu-check">{make === value && <Check size={14} />}</span>
            <span>
              <strong>{LABELS[make]}</strong>
              <span>{details[make]}</span>
              {make === "versions" && versionsProblem && (
                <span className="pt-menu-problem">{versionsProblem}</span>
              )}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
