"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
  type WheelEvent,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  LoaderCircle,
  X,
} from "lucide-react";
import {
  resolveToastPriority,
  sortToastQueue,
  stepToastIndex,
  visibleCollapsedSlice,
  type ToastQueueItem,
  type ToastVariant,
} from "@/lib/toast-queue";

export type { ToastVariant } from "@/lib/toast-queue";

export const DEFAULT_TOAST_DURATION_MS = 15_000;
export const TOAST_RING_RADIUS = 11.5;
export const TOAST_RING_CIRCUMFERENCE = Number(
  (2 * Math.PI * TOAST_RING_RADIUS).toFixed(4),
);

export function toastRingDashOffset(
  remainingRatio: number,
  circumference = TOAST_RING_CIRCUMFERENCE,
): number {
  const clamped = Math.max(0, Math.min(1, remainingRatio));
  return Number((circumference * (1 - clamped)).toFixed(2));
}

export function ToastStack({ children }: { children: ReactNode }) {
  return <div className="toast-stack">{children}</div>;
}

export function OverlayToast({
  variant = "success",
  role,
  icon,
  durationMs = DEFAULT_TOAST_DURATION_MS,
  resetKey,
  dismissLabel = "Dismiss notification",
  onDismiss,
  children,
}: {
  variant?: ToastVariant;
  role?: "status" | "alert";
  icon?: ReactNode;
  durationMs?: number | null;
  resetKey?: string | number;
  dismissLabel?: string;
  onDismiss?: () => void;
  children: ReactNode;
}) {
  const autoDismiss =
    typeof durationMs === "number" && durationMs > 0 && Boolean(onDismiss);
  const resolvedRole =
    role ?? (variant === "error" || variant === "warning" ? "alert" : "status");
  const ringRef = useRef<SVGCircleElement>(null);
  const remainingRef = useRef(typeof durationMs === "number" ? durationMs : 0);
  const pausedRef = useRef(false);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!autoDismiss || typeof durationMs !== "number") return;
    remainingRef.current = durationMs;
    if (ringRef.current) {
      ringRef.current.style.strokeDashoffset = "0";
    }

    let lastTs: number | null = null;
    let rafId = 0;

    const tick = (ts: number) => {
      if (!pausedRef.current) {
        if (lastTs !== null) {
          remainingRef.current = Math.max(
            0,
            remainingRef.current - (ts - lastTs),
          );
        }
        lastTs = ts;
      } else {
        lastTs = null;
      }

      if (ringRef.current) {
        ringRef.current.style.strokeDashoffset = String(
          toastRingDashOffset(remainingRef.current / durationMs),
        );
      }

      if (remainingRef.current <= 0) {
        onDismissRef.current?.();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [autoDismiss, durationMs, resetKey]);

  const handleBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      pausedRef.current = false;
    }
  };

  const renderedIcon =
    icon ??
    (variant === "error" ? (
      <AlertCircle size={16} />
    ) : variant === "warning" ? (
      <AlertTriangle size={16} />
    ) : variant === "working" ? (
      <LoaderCircle className="spin" size={16} />
    ) : variant === "info" ? (
      <Info size={16} />
    ) : (
      <CheckCircle2 size={16} />
    ));

  return (
    <div
      className={`overlay-toast is-${variant}${onDismiss ? "" : " is-undismissible"}`}
      role={resolvedRole}
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
      onFocus={() => {
        pausedRef.current = true;
      }}
      onBlur={handleBlur}
    >
      <span className="overlay-toast-icon" aria-hidden="true">
        {renderedIcon}
      </span>
      <div className="overlay-toast-body">{children}</div>
      {onDismiss && (
        <button
          type="button"
          className={
            autoDismiss
              ? "overlay-toast-dismiss"
              : "overlay-toast-dismiss is-static"
          }
          aria-label={dismissLabel}
          onClick={onDismiss}
        >
          {autoDismiss && (
            <svg
              className="overlay-toast-ring"
              width="28"
              height="28"
              viewBox="0 0 28 28"
              aria-hidden="true"
            >
              <circle
                className="overlay-toast-ring-track"
                cx="14"
                cy="14"
                r={TOAST_RING_RADIUS}
              />
              <circle
                ref={ringRef}
                className="overlay-toast-ring-progress"
                cx="14"
                cy="14"
                r={TOAST_RING_RADIUS}
                strokeDasharray={TOAST_RING_CIRCUMFERENCE}
                strokeDashoffset={0}
                transform="rotate(-90 14 14)"
              />
            </svg>
          )}
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export type ManagedToastConfig = {
  variant: ToastVariant;
  priority?: number;
  contentKey: string;
  renderKey?: string;
  role?: "status" | "alert";
  icon?: ReactNode;
  durationMs?: number | null;
  dismissible?: boolean;
  dismissLabel?: string;
  onDismiss?: () => void;
  content: ReactNode;
};

export type ToastDeckItem = ToastQueueItem & {
  renderKey?: string;
  role?: "status" | "alert";
  icon?: ReactNode;
  dismissLabel?: string;
  onDismiss?: () => void;
  content: ReactNode;
};

export function ToastDeck({
  items,
  expanded,
  activeIndex,
  onExpandedChange,
  onActiveIndexChange,
  onDismissItem,
  onDismissAll,
}: {
  items: readonly ToastDeckItem[];
  expanded: boolean;
  activeIndex: number;
  onExpandedChange: (expanded: boolean) => void;
  onActiveIndexChange: (index: number) => void;
  onDismissItem: (item: ToastDeckItem) => void;
  onDismissAll?: () => void;
}) {
  const wheelAccumRef = useRef(0);
  const sorted = useMemo(() => sortToastQueue(items), [items]);
  const total = sorted.length;
  const clampedActive = stepToastIndex(activeIndex, 0, total);
  const dismissibleCount = sorted.filter((i) => i.dismissible).length;

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (total <= 1 || expanded) return;
    const rawDelta =
      Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!rawDelta) return;
    e.preventDefault();
    wheelAccumRef.current += rawDelta;
    if (Math.abs(wheelAccumRef.current) < 32) return;
    const step = wheelAccumRef.current > 0 ? 1 : -1;
    wheelAccumRef.current = 0;
    onActiveIndexChange(stepToastIndex(clampedActive, step, total));
  };

  if (total === 0) return null;

  if (total === 1) {
    const item = sorted[0];
    return (
      <div className="toast-stack">
        <OverlayToast
          key={item.id}
          variant={item.variant}
          role={item.role}
          icon={item.icon}
          durationMs={item.durationMs}
          resetKey={item.contentKey}
          dismissLabel={item.dismissLabel}
          onDismiss={
            item.dismissible ? () => onDismissItem(item) : undefined
          }
        >
          {item.content}
        </OverlayToast>
      </div>
    );
  }

  if (expanded) {
    return (
      <div
        className="toast-stack toast-deck is-expanded"
        onKeyDown={(e) => {
          if (e.key === "Escape") onExpandedChange(false);
        }}
      >
        <div className="toast-deck-bar">
          <span className="toast-deck-count">{total} notifications</span>
          <div className="toast-deck-actions">
            {dismissibleCount >= 2 && onDismissAll && (
              <button
                type="button"
                className="toast-deck-btn"
                onClick={onDismissAll}
              >
                Dismiss all
              </button>
            )}
            <button
              type="button"
              className="toast-deck-btn"
              aria-expanded={true}
              onClick={() => onExpandedChange(false)}
            >
              Collapse
            </button>
          </div>
        </div>
        <div
          className="toast-expanded-list"
          role="region"
          aria-label="Expanded notifications"
        >
          {sorted.map((item) => (
            <OverlayToast
              key={item.id}
              variant={item.variant}
              role={item.role}
              icon={item.icon}
              durationMs={item.durationMs}
              resetKey={item.contentKey}
              dismissLabel={item.dismissLabel}
              onDismiss={
                item.dismissible ? () => onDismissItem(item) : undefined
              }
            >
              {item.content}
            </OverlayToast>
          ))}
        </div>
      </div>
    );
  }

  const slices = visibleCollapsedSlice(sorted, clampedActive, 3);

  return (
    <div className="toast-stack toast-deck is-collapsed">
      <div className="toast-deck-stage" onWheel={handleWheel}>
        {slices.map(({ item, index, depth }) =>
          depth === 0 ? (
            <div key={item.id} className="toast-deck-card" data-depth={0}>
              <OverlayToast
                variant={item.variant}
                role={item.role}
                icon={item.icon}
                durationMs={item.durationMs}
                resetKey={item.contentKey}
                dismissLabel={item.dismissLabel}
                onDismiss={
                  item.dismissible ? () => onDismissItem(item) : undefined
                }
              >
                {item.content}
              </OverlayToast>
            </div>
          ) : (
            <div
              key={item.id}
              className="toast-deck-card is-peek"
              data-depth={depth}
              aria-hidden="true"
              onClick={() => onActiveIndexChange(index)}
            >
              <OverlayToast
                variant={item.variant}
                role={item.role}
                icon={item.icon}
                durationMs={null}
                resetKey={item.contentKey}
              >
                {item.content}
              </OverlayToast>
            </div>
          ),
        )}
      </div>
      <div className="toast-deck-bar">
        <div className="toast-deck-nav">
          <button
            type="button"
            className="toast-deck-btn icon-only"
            aria-label="Previous notification"
            disabled={clampedActive === 0}
            onClick={() =>
              onActiveIndexChange(stepToastIndex(clampedActive, -1, total))
            }
          >
            <ChevronUp size={14} />
          </button>
          <span className="toast-deck-count">
            {clampedActive + 1} / {total}
          </span>
          <button
            type="button"
            className="toast-deck-btn icon-only"
            aria-label="Next notification"
            disabled={clampedActive >= total - 1}
            onClick={() =>
              onActiveIndexChange(stepToastIndex(clampedActive, 1, total))
            }
          >
            <ChevronDown size={14} />
          </button>
        </div>
        <div className="toast-deck-actions">
          <button
            type="button"
            className="toast-deck-btn"
            aria-expanded={false}
            onClick={() => onExpandedChange(true)}
          >
            Expand all ({total})
          </button>
        </div>
      </div>
    </div>
  );
}

type ToastContextValue = {
  upsert: (id: string, config: ManagedToastConfig) => void;
  remove: (id: string) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const seqRef = useRef(0);
  const [entries, setEntries] = useState<Map<string, ToastDeckItem>>(
    () => new Map(),
  );
  const [dismissedByKey, setDismissedByKey] = useState<Map<string, string>>(
    () => new Map(),
  );
  const [expanded, setExpanded] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const upsert = useCallback((id: string, config: ManagedToastConfig) => {
    const priority = resolveToastPriority(config.variant, config.priority);
    const dismissible = config.dismissible ?? config.variant !== "working";
    const durationMs =
      config.durationMs === undefined
        ? config.variant === "success"
          ? DEFAULT_TOAST_DURATION_MS
          : null
        : config.durationMs;

    setEntries((prev) => {
      const existing = prev.get(id);
      const contentChanged = !existing || existing.contentKey !== config.contentKey;
      const metaChanged =
        contentChanged ||
        existing.variant !== config.variant ||
        existing.priority !== priority ||
        existing.renderKey !== config.renderKey ||
        existing.role !== config.role ||
        existing.dismissible !== dismissible ||
        existing.durationMs !== durationMs ||
        existing.dismissLabel !== config.dismissLabel;

      if (!metaChanged && existing) {
        // Keep latest callbacks/JSX ref without churning sequence or timestamps.
        if (
          existing.content === config.content &&
          existing.onDismiss === config.onDismiss &&
          existing.icon === config.icon
        ) {
          return prev;
        }
      }

      const next = new Map(prev);
      const updatedAt = contentChanged ? Date.now() : existing.updatedAt;
      const seq = contentChanged ? ++seqRef.current : existing.seq;
      next.set(id, {
        id,
        variant: config.variant,
        priority,
        contentKey: config.contentKey,
        renderKey: config.renderKey,
        updatedAt,
        seq,
        dismissible,
        durationMs,
        role: config.role,
        icon: config.icon,
        dismissLabel: config.dismissLabel,
        onDismiss: config.onDismiss,
        content: config.content,
      });
      return next;
    });

    setDismissedByKey((prev) => {
      const dismissedKey = prev.get(id);
      if (dismissedKey === undefined || dismissedKey === config.contentKey) {
        return prev;
      }
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const remove = useCallback((id: string) => {
    setEntries((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
    setDismissedByKey((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const visibleItems = useMemo(() => {
    const arr: ToastDeckItem[] = [];
    for (const item of entries.values()) {
      if (dismissedByKey.get(item.id) === item.contentKey) continue;
      arr.push(item);
    }
    return sortToastQueue(arr);
  }, [entries, dismissedByKey]);

  const topSignature = visibleItems[0]
    ? `${visibleItems[0].id}:${visibleItems[0].seq}`
    : "";
  const prevTopSignatureRef = useRef("");

  useEffect(() => {
    if (topSignature && topSignature !== prevTopSignatureRef.current) {
      setActiveIndex(0);
    }
    prevTopSignatureRef.current = topSignature;
  }, [topSignature]);

  useEffect(() => {
    if (visibleItems.length <= 1) {
      setExpanded(false);
      setActiveIndex(0);
    } else if (activeIndex >= visibleItems.length) {
      setActiveIndex(visibleItems.length - 1);
    }
  }, [visibleItems.length, activeIndex]);

  const handleDismissItem = useCallback((item: ToastDeckItem) => {
    setDismissedByKey((prev) => {
      const next = new Map(prev);
      next.set(item.id, item.contentKey);
      return next;
    });
    item.onDismiss?.();
  }, []);

  const handleDismissAll = useCallback(() => {
    setDismissedByKey((prev) => {
      const next = new Map(prev);
      for (const item of visibleItems) {
        if (!item.dismissible) continue;
        next.set(item.id, item.contentKey);
        item.onDismiss?.();
      }
      return next;
    });
  }, [visibleItems]);

  const ctxValue = useMemo<ToastContextValue>(
    () => ({ upsert, remove }),
    [upsert, remove],
  );

  return (
    <ToastContext.Provider value={ctxValue}>
      {children}
      <ToastDeck
        items={visibleItems}
        expanded={expanded}
        activeIndex={activeIndex}
        onExpandedChange={setExpanded}
        onActiveIndexChange={setActiveIndex}
        onDismissItem={handleDismissItem}
        onDismissAll={handleDismissAll}
      />
    </ToastContext.Provider>
  );
}

export function useManagedToast(
  id: string,
  config: ManagedToastConfig | null,
): void {
  const ctx = useContext(ToastContext);
  const configRef = useRef(config);
  configRef.current = config;

  const active = Boolean(config);
  const variant = config?.variant;
  const priority = config?.priority;
  const contentKey = config?.contentKey;
  const renderKey = config?.renderKey;
  const role = config?.role;
  const durationMs = config?.durationMs;
  const dismissible = config?.dismissible;
  const dismissLabel = config?.dismissLabel;

  useEffect(() => {
    if (!ctx) return;
    if (!active || !configRef.current) {
      ctx.remove(id);
      return;
    }
    ctx.upsert(id, configRef.current);
  }, [
    ctx,
    id,
    active,
    variant,
    priority,
    contentKey,
    renderKey,
    role,
    durationMs,
    dismissible,
    dismissLabel,
  ]);

  useEffect(() => {
    return () => {
      ctx?.remove(id);
    };
  }, [ctx, id]);
}
