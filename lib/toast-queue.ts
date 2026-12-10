export type ToastVariant =
  | "error"
  | "warning"
  | "working"
  | "info"
  | "success";

export const TOAST_PRIORITY: Record<ToastVariant, number> = {
  error: 400,
  warning: 300,
  working: 200,
  info: 150,
  success: 100,
};

export type ToastQueueItem = {
  id: string;
  variant: ToastVariant;
  priority: number;
  contentKey: string;
  updatedAt: number;
  seq: number;
  dismissible: boolean;
  durationMs: number | null;
};

export function resolveToastPriority(
  variant: ToastVariant,
  override?: number,
): number {
  return typeof override === "number" && Number.isFinite(override)
    ? override
    : TOAST_PRIORITY[variant];
}

export function sortToastQueue<T extends ToastQueueItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    if (b.seq !== a.seq) return b.seq - a.seq;
    return a.id.localeCompare(b.id);
  });
}

export function stepToastIndex(
  currentIndex: number,
  delta: number,
  total: number,
): number {
  if (total <= 1) return 0;
  return Math.max(0, Math.min(total - 1, currentIndex + delta));
}

export function visibleCollapsedSlice<T>(
  sorted: readonly T[],
  activeIndex: number,
  maxDepth = 3,
): Array<{ item: T; index: number; depth: number }> {
  if (sorted.length === 0) return [];
  const clampedStart = stepToastIndex(activeIndex, 0, sorted.length);
  const depthCount = Math.max(1, maxDepth);
  const result: Array<{ item: T; index: number; depth: number }> = [];
  for (
    let depth = 0;
    depth < depthCount && clampedStart + depth < sorted.length;
    depth++
  ) {
    const index = clampedStart + depth;
    result.push({ item: sorted[index], index, depth });
  }
  return result;
}

export const INLINE_PROGRESS_BUSY_LABELS = new Set([
  "Reviewing the evidence",
  "Talking through your reasoning",
  "Stopping",
]);

export function shouldSuppressInlineBusyToast(opts: {
  inReviewOrCoaching: boolean;
  busy: string;
}): boolean {
  return opts.inReviewOrCoaching && INLINE_PROGRESS_BUSY_LABELS.has(opts.busy);
}
