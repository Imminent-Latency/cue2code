import { useCallback, useRef, useState } from "react";
import { randomId, type InspectedRect, type ViewportSize } from "@cue2code/page-tools";
import { loadScreenshotImage } from "./sketch";

/** Picture of one region or comment. `id` changes on every retake. */
export type SelectionShot =
  | { id: string; status: "pending" }
  | { id: string; status: "ready"; dataUrl: string }
  | { id: string; status: "failed"; reason: string };

export function readyShotId(shot: SelectionShot | undefined): string | undefined {
  return shot?.status === "ready" ? shot.id : undefined;
}

/** Shots keyed by region or annotation id. A selection without an entry has no picture. */
export type SelectionShots = Readonly<Record<string, SelectionShot>>;

export type ShotTarget = {
  crop: InspectedRect;
  /** Drawn on the picture to single out an element from its surroundings. */
  outline?: InspectedRect;
};

/**
 * Captures the visible page without the dock. `onBeforeCapture` runs right before the
 * capture, which may be queued, so positions read there match the pixels.
 */
export type CaptureScreenshot = (onBeforeCapture?: () => void) => Promise<string>;

export type MeasureShot = (viewport: ViewportSize) => ShotTarget | null;

const MIN_CROP_PX = 8;
const ELEMENT_PADDING_PX = 48;
const ELEMENT_CROP_MIN: ViewportSize = { width: 320, height: 200 };
const ELEMENT_CROP_MAX: ViewportSize = { width: 900, height: 640 };
const MAX_PICTURE_SIDE_PX = 1280;
/** The native host rejects messages over 16 MiB; leave room for text and a page screenshot. */
const MAX_PICTURES_CHARS = 10 * 1024 * 1024;

export function regionCrop(
  rect: InspectedRect,
  viewport: ViewportSize,
): InspectedRect | null {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const width = Math.min(viewport.width, rect.x + rect.width) - x;
  const height = Math.min(viewport.height, rect.y + rect.height) - y;
  return width >= MIN_CROP_PX && height >= MIN_CROP_PX
    ? { x, y, width, height }
    : null;
}

function cropAxis(
  start: number,
  size: number,
  point: number,
  min: number,
  max: number,
  viewportSize: number,
): { start: number; size: number } {
  const padded = size + ELEMENT_PADDING_PX * 2;
  const length = Math.min(Math.max(min, Math.min(max, padded)), viewportSize);
  // An element too big for the crop is centered on the click instead of its middle.
  const center = size <= length ? start + size / 2 : point;
  return {
    start: Math.max(0, Math.min(viewportSize - length, center - length / 2)),
    size: length,
  };
}

/** Crop around a commented element with some surroundings, or `null` when it is off screen. */
export function elementCrop(
  rect: InspectedRect,
  point: { x: number; y: number },
  viewport: ViewportSize,
): InspectedRect | null {
  if (
    point.x < 0 ||
    point.y < 0 ||
    point.x > viewport.width ||
    point.y > viewport.height
  ) {
    return null;
  }
  const h = cropAxis(
    rect.x,
    rect.width,
    point.x,
    ELEMENT_CROP_MIN.width,
    ELEMENT_CROP_MAX.width,
    viewport.width,
  );
  const v = cropAxis(
    rect.y,
    rect.height,
    point.y,
    ELEMENT_CROP_MIN.height,
    ELEMENT_CROP_MAX.height,
    viewport.height,
  );
  return { x: h.start, y: v.start, width: h.size, height: v.size };
}

async function cropScreenshot(
  screenshot: string,
  viewport: ViewportSize,
  { crop, outline }: ShotTarget,
): Promise<string> {
  const img = await loadScreenshotImage(screenshot);
  const scaleX = img.naturalWidth / viewport.width;
  const scaleY = img.naturalHeight / viewport.height;
  const sourceWidth = crop.width * scaleX;
  const sourceHeight = crop.height * scaleY;
  const shrink = Math.min(
    1,
    MAX_PICTURE_SIDE_PX / Math.max(sourceWidth, sourceHeight),
  );

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sourceWidth * shrink));
  canvas.height = Math.max(1, Math.round(sourceHeight * shrink));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser could not crop the picture.");
  ctx.drawImage(
    img,
    crop.x * scaleX,
    crop.y * scaleY,
    sourceWidth,
    sourceHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  );

  if (outline) {
    const px = canvas.width / crop.width;
    const box = [
      (outline.x - crop.x) * px,
      (outline.y - crop.y) * px,
      outline.width * px,
      outline.height * px,
    ] as const;
    // A dark line under a light one stays visible on any background.
    ctx.strokeStyle = "#131516";
    ctx.lineWidth = 4 * px;
    ctx.strokeRect(...box);
    ctx.strokeStyle = "#b8eacb";
    ctx.lineWidth = 2 * px;
    ctx.strokeRect(...box);
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}

export type PictureSelection = { id: string; label: string };

export type PickedPictures = {
  pictures: { label: string; dataUrl: string }[];
  /** Labels whose capture failed. */
  failed: string[];
  /** Labels left out to keep the message under the size limit. */
  oversized: string[];
  /** Shots sent or reported, to skip on the next turn of the same session. */
  handledIds: string[];
};

/** Chooses the pictures a turn still has to send, in selection order. */
export function pickPictures(
  selections: readonly PictureSelection[],
  shots: SelectionShots,
  alreadyHandledIds: readonly string[],
  maxChars = MAX_PICTURES_CHARS,
): PickedPictures {
  const picked: PickedPictures = {
    pictures: [],
    failed: [],
    oversized: [],
    handledIds: [],
  };
  let chars = 0;
  for (const { id, label } of selections) {
    const shot = shots[id];
    if (!shot || shot.status === "pending" || alreadyHandledIds.includes(shot.id)) {
      continue;
    }
    if (shot.status === "failed") {
      picked.failed.push(label);
      picked.handledIds.push(shot.id);
    } else if (chars + shot.dataUrl.length > maxChars) {
      // Not handled: a later turn with room can still send it.
      picked.oversized.push(label);
    } else {
      chars += shot.dataUrl.length;
      picked.pictures.push({ label, dataUrl: shot.dataUrl });
      picked.handledIds.push(shot.id);
    }
  }
  return picked;
}

export type SelectionShotsHandle = {
  shots: SelectionShots;
  takeShot: (selectionId: string, measure: MeasureShot) => void;
  removeShot: (selectionId: string) => void;
  /** The latest shots, including ones not rendered yet. */
  getShots: () => SelectionShots;
  /** Adds stored shots, and removes the ones given as `null`. */
  restoreShots: (shots: Readonly<Record<string, SelectionShot | null>>) => void;
  /** Waits for captures in progress, then returns the latest shots. */
  settleShots: () => Promise<SelectionShots>;
};

export function useSelectionShots(
  captureScreenshot: CaptureScreenshot,
): SelectionShotsHandle {
  const [shots, setShots] = useState<SelectionShots>({});
  const shotsRef = useRef<SelectionShots>(shots);
  const inFlightRef = useRef(new Set<Promise<void>>());

  const commit = useCallback((next: SelectionShots) => {
    shotsRef.current = next;
    setShots(next);
  }, []);

  const removeShot = useCallback(
    (selectionId: string) => {
      const { [selectionId]: removed, ...rest } = shotsRef.current;
      if (removed) commit(rest);
    },
    [commit],
  );

  const getShots = useCallback(() => shotsRef.current, []);

  const restoreShots = useCallback(
    (restored: Readonly<Record<string, SelectionShot | null>>) => {
      const next: Record<string, SelectionShot> = { ...shotsRef.current };
      for (const [id, shot] of Object.entries(restored)) {
        if (shot) next[id] = shot;
        else delete next[id];
      }
      commit(next);
    },
    [commit],
  );

  const takeShot = useCallback(
    (selectionId: string, measure: MeasureShot) => {
      const id = `shot-${randomId()}`;
      commit({ ...shotsRef.current, [selectionId]: { id, status: "pending" } });

      const capture = async (): Promise<SelectionShot> => {
        try {
          const viewport = { width: 0, height: 0 };
          let measured: ShotTarget | null = null;
          const screenshot = await captureScreenshot(() => {
            viewport.width = window.innerWidth;
            viewport.height = window.innerHeight;
            measured = measure(viewport);
          });
          const target = measured as ShotTarget | null;
          if (!target) throw new Error("It is out of view. Scroll to it and try again.");
          return {
            id,
            status: "ready",
            dataUrl: await cropScreenshot(screenshot, viewport, target),
          };
        } catch (err) {
          return {
            id,
            status: "failed",
            reason: err instanceof Error ? err.message : String(err),
          };
        }
      };

      const run = capture().then((shot) => {
        inFlightRef.current.delete(run);
        // Dropped when the picture was removed or retaken in the meantime.
        if (shotsRef.current[selectionId]?.id === id) {
          commit({ ...shotsRef.current, [selectionId]: shot });
        }
      });
      inFlightRef.current.add(run);
    },
    [captureScreenshot, commit],
  );

  const settleShots = useCallback(async () => {
    await Promise.all(inFlightRef.current);
    return shotsRef.current;
  }, []);

  return { shots, takeShot, removeShot, getShots, restoreShots, settleShots };
}
