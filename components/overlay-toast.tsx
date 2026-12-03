"use client";
import {
  useEffect,
  useRef,
  type FocusEvent,
  type ReactNode,
} from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from "lucide-react";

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
  variant?: "success" | "error" | "warning" | "info";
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
      <AlertCircle size={17} />
    ) : variant === "warning" ? (
      <AlertTriangle size={17} />
    ) : variant === "info" ? (
      <Info size={17} />
    ) : (
      <CheckCircle2 size={17} />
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
          <X size={13} />
        </button>
      )}
    </div>
  );
}
