import { Camera, ImageOff, LoaderCircle, RefreshCw, X } from "lucide-react";
import { tip } from "./tooltip";
import type { SelectionShot } from "./selection-shots";

/** Preview of the picture sent with a region or comment, with retake and remove. */
export function SelectionPicture({
  label,
  shot,
  onTake,
  onRemove,
}: {
  label: string;
  shot?: SelectionShot;
  onTake: () => void;
  onRemove: () => void;
}) {
  if (!shot) {
    return (
      <div className="pt-picture">
        <button
          type="button"
          className="pt-btn is-subtle"
          onClick={onTake}
          {...tip("Add picture", "The agent sees what this part of the page looks like now.")}
        >
          <Camera size={13} />
          <span>Add picture</span>
        </button>
      </div>
    );
  }
  if (shot.status === "pending") {
    return (
      <div className="pt-picture pt-muted" role="status">
        <LoaderCircle size={13} className="pt-spin" />
        <span>Taking picture…</span>
      </div>
    );
  }
  if (shot.status === "failed") {
    return (
      <div className="pt-picture" role="alert">
        <ImageOff size={13} />
        <span className="pt-error">No picture. {shot.reason}</span>
        <button type="button" className="pt-btn is-subtle" onClick={onTake}>
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className="pt-picture">
      <img
        className="pt-picture-img"
        src={shot.dataUrl}
        alt={`Picture sent with ${label}`}
      />
      <button
        type="button"
        className="pt-icon-btn"
        {...tip("Retake picture", "Replaces it with how the page looks now.")}
        aria-label={`Retake picture for ${label}`}
        onClick={onTake}
      >
        <RefreshCw size={13} />
      </button>
      <button
        type="button"
        className="pt-icon-btn"
        {...tip("Remove picture", "The agent then gets only the text.")}
        aria-label={`Remove picture for ${label}`}
        onClick={onRemove}
      >
        <X size={13} />
      </button>
    </div>
  );
}
