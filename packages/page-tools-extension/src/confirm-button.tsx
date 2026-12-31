import { useState, type ReactNode } from "react";
import { tip } from "./tooltip";

/** Asks for a second click before deleting. Moving on cancels it. */
export function ConfirmButton({
  label,
  icon,
  detail,
  confirmLabel,
  onConfirm,
}: {
  label: string;
  /** Shown instead of the label until the first click. */
  icon?: ReactNode;
  /** What happens, for the tooltip. */
  detail?: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const idleClass = icon ? "pt-icon-btn is-danger-ghost" : "pt-btn is-subtle";
  return (
    <button
      type="button"
      className={asking ? "pt-btn is-subtle is-danger" : idleClass}
      aria-label={icon && !asking ? label : undefined}
      {...(!asking && (icon || detail) ? tip(label, detail) : {})}
      onClick={(e) => {
        // The second half of a double-click is not an answer to the question.
        if (e.detail > 1) return;
        if (asking) onConfirm();
        setAsking(!asking);
      }}
      onBlur={() => setAsking(false)}
      onMouseLeave={() => setAsking(false)}
    >
      {asking ? confirmLabel : (icon ?? label)}
    </button>
  );
}
