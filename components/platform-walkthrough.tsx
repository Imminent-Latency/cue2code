"use client";

import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  computeWalkthroughPopoverPosition,
  type WalkthroughRect,
  type WalkthroughStep,
} from "@/lib/platform-walkthrough";
import { Button } from "./ui";

export type PlatformWalkthroughProps = {
  open: boolean;
  steps: WalkthroughStep[];
  stepIndex: number;
  isSignedIn?: boolean;
  onStepIndexChange: (nextIndex: number) => void;
  onNavigateStep?: (step: WalkthroughStep) => void;
  onFinish: () => void;
  onDismiss: () => void;
  onOpenDemo?: () => void;
};

function readTargetRect(selector?: string): WalkthroughRect | null {
  if (!selector || typeof document === "undefined") return null;
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return {
    top: r.top,
    left: r.left,
    width: r.width,
    height: r.height,
    right: r.right,
    bottom: r.bottom,
  };
}

export function PlatformWalkthrough({
  open,
  steps,
  stepIndex,
  isSignedIn = false,
  onStepIndexChange,
  onNavigateStep,
  onFinish,
  onDismiss,
  onOpenDemo,
}: PlatformWalkthroughProps) {
  const safeIndex = Math.max(0, Math.min(stepIndex, Math.max(0, steps.length - 1)));
  const activeStep = steps[safeIndex];
  const isFirst = safeIndex === 0;
  const isLast = safeIndex >= steps.length - 1;

  const cardRef = useRef<HTMLDivElement>(null);
  const [targetRect, setTargetRect] = useState<WalkthroughRect | null>(null);
  const [cardSize, setCardSize] = useState({ width: 380, height: 320 });
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  const syncMeasurements = useCallback(
    (scrollIntoView = false) => {
      if (typeof window === "undefined") return;
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      if (cardRef.current) {
        const cr = cardRef.current.getBoundingClientRect();
        if (cr.width > 0 && cr.height > 0) {
          setCardSize({ width: cr.width, height: cr.height });
        }
      }
      const selector = activeStep?.targetSelector;
      if (scrollIntoView && selector) {
        const el = document.querySelector(selector);
        if (el instanceof HTMLElement) {
          el.scrollIntoView({
            block: "nearest",
            inline: "nearest",
            behavior: "smooth",
          });
        }
      }
      setTargetRect(readTargetRect(selector));
    },
    [activeStep?.targetSelector],
  );

  useEffect(() => {
    if (!open || !activeStep) return;
    onNavigateStep?.(activeStep);
    // Synchronously sync or clear stale target bounds so the previous step never flashes.
    setTargetRect(readTargetRect(activeStep.targetSelector));

    const raf = window.requestAnimationFrame(() => syncMeasurements(true));
    const settleTimer = window.setTimeout(() => syncMeasurements(false), 160);

    let observer: MutationObserver | null = null;
    let observerTimer: number | undefined;
    const selector = activeStep.targetSelector;
    if (selector && typeof MutationObserver !== "undefined" && !readTargetRect(selector)) {
      observer = new MutationObserver(() => {
        if (readTargetRect(selector)) {
          syncMeasurements(true);
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      observerTimer = window.setTimeout(() => {
        observer?.disconnect();
        observer = null;
      }, 650);
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
      if (observerTimer !== undefined) window.clearTimeout(observerTimer);
      observer?.disconnect();
    };
  }, [open, activeStep?.id, activeStep?.targetSelector, onNavigateStep, syncMeasurements]);

  useEffect(() => {
    if (!open) return;
    const onResizeOrScroll = () => syncMeasurements(false);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);

    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => syncMeasurements(false))
        : null;
    if (observer && cardRef.current) observer.observe(cardRef.current);
    const targetEl = activeStep?.targetSelector
      ? document.querySelector(activeStep.targetSelector)
      : null;
    if (observer && targetEl instanceof HTMLElement) observer.observe(targetEl);

    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
      observer?.disconnect();
    };
  }, [open, activeStep?.targetSelector, syncMeasurements]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onDismiss();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (isLast) onFinish();
        else onStepIndexChange(safeIndex + 1);
      } else if (e.key === "ArrowLeft" && !isFirst) {
        e.preventDefault();
        onStepIndexChange(safeIndex - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isFirst, isLast, safeIndex, onStepIndexChange, onFinish, onDismiss]);

  if (!open || !activeStep) return null;

  const popoverPos = computeWalkthroughPopoverPosition(
    targetRect,
    cardSize,
    viewport,
    activeStep.placement,
  );
  const progressPct = Math.round(((safeIndex + 1) / steps.length) * 100);
  const showSpotlight = Boolean(targetRect && activeStep.placement !== "center");

  return (
    <div
      className="platform-walkthrough-layer"
      aria-live="polite"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className={
          showSpotlight
            ? "platform-walkthrough-backdrop"
            : "platform-walkthrough-backdrop is-dimmed"
        }
        aria-hidden="true"
      />
      {showSpotlight && targetRect && (() => {
        const spotLeft = Math.max(4, targetRect.left - 6);
        const spotTop = Math.max(4, targetRect.top - 6);
        const spotWidth = Math.max(
          24,
          Math.min(targetRect.width + 12, viewport.width - spotLeft - 4),
        );
        const spotHeight = Math.max(
          24,
          Math.min(targetRect.height + 12, viewport.height - spotTop - 4),
        );
        return (
          <div
            className="platform-walkthrough-spotlight"
            aria-hidden="true"
            style={{
              top: spotTop,
              left: spotLeft,
              width: spotWidth,
              height: spotHeight,
            }}
          />
        );
      })()}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="false"
        aria-labelledby="walkthrough-step-title"
        className={
          popoverPos.centered
            ? "platform-walkthrough-card is-centered"
            : "platform-walkthrough-card"
        }
        style={{
          top: popoverPos.top,
          left: popoverPos.left,
        }}
      >
        <div className="platform-walkthrough-head">
          <span className="platform-walkthrough-meta">
            Step {safeIndex + 1} of {steps.length} · {activeStep.section}
          </span>
          <button
            type="button"
            className="platform-walkthrough-close"
            aria-label="Close platform tour"
            title="Close tour"
            onClick={onDismiss}
          >
            <X size={16} />
          </button>
        </div>

        <div className="platform-walkthrough-progress" aria-hidden="true">
          <div
            className="platform-walkthrough-progress-fill"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <h2 id="walkthrough-step-title" className="platform-walkthrough-title">
          {activeStep.title}
        </h2>
        <p className="platform-walkthrough-desc">{activeStep.description}</p>

        {activeStep.highlights.length > 0 && (
          <ul className="platform-walkthrough-list">
            {activeStep.highlights.map((item) => (
              <li key={item}>
                <Check size={14} aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="platform-walkthrough-dots" role="tablist" aria-label="Tour steps">
          {steps.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={idx === safeIndex}
              aria-label={`Step ${idx + 1}: ${s.title}`}
              className={
                idx === safeIndex
                  ? "platform-walkthrough-dot active"
                  : idx < safeIndex
                    ? "platform-walkthrough-dot done"
                    : "platform-walkthrough-dot"
              }
              onClick={() => onStepIndexChange(idx)}
            />
          ))}
        </div>

        <div className="platform-walkthrough-footer">
          <div>
            {isFirst ? (
              <Button className="text-button" onClick={onDismiss}>
                Skip tour
              </Button>
            ) : (
              <Button
                className="button secondary compact"
                onClick={() => onStepIndexChange(safeIndex - 1)}
              >
                <ArrowLeft size={14} /> Back
              </Button>
            )}
          </div>
          <div className="platform-walkthrough-actions">
            {isLast && !isSignedIn && onOpenDemo && (
              <Button
                className="button secondary compact"
                onClick={() => {
                  onFinish();
                  onOpenDemo();
                }}
              >
                Try demo exercise
              </Button>
            )}
            {isLast ? (
              <Button className="button primary compact" onClick={onFinish}>
                Finish <Check size={14} />
              </Button>
            ) : (
              <Button
                className="button primary compact"
                onClick={() => onStepIndexChange(safeIndex + 1)}
              >
                Next <ArrowRight size={14} />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
