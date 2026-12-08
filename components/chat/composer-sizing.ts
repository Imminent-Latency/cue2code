export type ComposerSizingInput = {
  scrollHeight: number;
  borderY: number;
  minHeight: number;
  containerHeight: number;
  chromeHeight: number;
  maxTextareaFraction?: number;
  minMessagesFraction?: number;
  minMessagesPx?: number;
};

export type ComposerSizingResult = {
  height: number;
  maxHeight: number;
  overflowY: "hidden" | "auto";
};

export function computeComposerHeight({
  scrollHeight,
  borderY,
  minHeight,
  containerHeight,
  chromeHeight,
  maxTextareaFraction = 0.5,
  minMessagesFraction = 0.35,
  minMessagesPx = 120,
}: ComposerSizingInput): ComposerSizingResult {
  const safeMin = Math.max(0, Math.ceil(minHeight));
  const safeContainer = Math.max(0, containerHeight);
  const safeChrome = Math.max(0, chromeHeight);
  const needed = Math.max(safeMin, Math.ceil(scrollHeight + borderY));

  let maxHeight: number;
  if (safeContainer > 0) {
    const byRatio = Math.floor(safeContainer * maxTextareaFraction);
    const reservedMessages = Math.max(
      minMessagesPx,
      Math.floor(safeContainer * minMessagesFraction),
    );
    const byMessages = Math.floor(
      safeContainer - safeChrome - reservedMessages,
    );
    maxHeight = Math.max(safeMin, Math.min(byRatio, byMessages));
  } else {
    maxHeight = Math.max(safeMin, 320);
  }

  const height = Math.min(needed, maxHeight);
  const overflowY = needed > maxHeight ? "auto" : "hidden";
  return { height, maxHeight, overflowY };
}
