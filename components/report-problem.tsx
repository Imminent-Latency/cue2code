"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Button,
  Checkbox,
  Group,
  Modal,
  Select,
  Stack,
  Textarea,
} from "@mantine/core";
import {
  Camera,
  Code2,
  Crosshair,
  MessageSquareWarning,
  X,
} from "lucide-react";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import { reportRouteHref } from "@/lib/routes";
import {
  computeHighlightPercentBox,
  inspectElementAtPoint,
  redactCaptureClone,
  type InspectedElementPayload,
} from "@/lib/page-inspector";
import {
  reviewCategories,
  type PageReportTarget,
  type ReviewFlagInput,
} from "@/lib/review-flag-types";

export type ReportCodeSnapshot = {
  source: string;
  language?: string;
  filePath?: string;
  cursorLine?: number;
  cursorColumn?: number;
  selectionText?: string;
};

export type ReportPageContext = {
  view?: string;
  attemptId?: string;
  messageId?: string;
  traceId?: string;
  prescriptionId?: string;
  aocDay?: number;
  problemTitle?: string;
  codeSnapshot?: ReportCodeSnapshot;
};

type RegisteredContextMap = Map<string, () => ReportPageContext>;

type ReportContextValue = {
  startReport: () => void;
  registerContext: (id: string, getter: () => ReportPageContext) => () => void;
  isPicking: boolean;
  isCapturing: boolean;
};

const noopRegister = () => () => {};

const ReportProblemContext = createContext<ReportContextValue>({
  startReport: () => {},
  registerContext: noopRegister,
  isPicking: false,
  isCapturing: false,
});

export function useReportProblem() {
  return useContext(ReportProblemContext);
}

/**
 * Allows an active view or editor to expose live code and page state
 * whenever the user triggers "Report a problem".
 */
export function useRegisterReportContext(
  id: string,
  getter: () => ReportPageContext,
) {
  const { registerContext } = useReportProblem();
  const getterRef = useRef(getter);
  getterRef.current = getter;

  useEffect(() => {
    return registerContext(id, () => getterRef.current());
  }, [id, registerContext]);
}

type CapturedSnapshot = {
  url: string;
  pageTitle: string;
  viewport: { width: number; height: number };
  capturedAt: number;
  codeSnapshot?: ReportCodeSnapshot;
  pageContext: {
    view?: string;
    attemptId?: string;
    messageId?: string;
    traceId?: string;
    prescriptionId?: string;
    aocDay?: number;
    problemTitle?: string;
    recentErrors?: string[];
  };
  screenshotDataUrl?: string;
  screenshotNote?: string;
};

function defaultCategoryForElement(
  selected?: InspectedElementPayload,
): (typeof reviewCategories)[number] {
  const region = selected?.semantic?.region ?? "";
  if (
    region === "coaching-message" ||
    region === "reflection-message" ||
    region === "evaluation" ||
    region === "reference-help" ||
    region === "aoc-reference-help" ||
    region === "systemscheck-reference-help"
  ) {
    return "AI / Coach response";
  }
  if (region === "prescription") return "Poor recommendation";
  if (region === "editor") return "Editor issue";
  return "UI / Layout";
}

export function ReportProblemProvider({ children }: { children: ReactNode }) {
  const providersRef = useRef<RegisteredContextMap>(new Map());
  const errorsRef = useRef<string[]>([]);

  const [phase, setPhase] = useState<"idle" | "capturing" | "picking" | "composing">(
    "idle",
  );
  const [snapshot, setSnapshot] = useState<CapturedSnapshot | null>(null);
  const [selectedElement, setSelectedElement] = useState<
    InspectedElementPayload | undefined
  >(undefined);
  const [hovered, setHovered] = useState<InspectedElementPayload | null>(null);
  const [category, setCategory] =
    useState<(typeof reviewCategories)[number]>("UI / Layout");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [savedId, setSavedId] = useState<string | undefined>(undefined);
  const [draftFlagId, setDraftFlagId] = useState<string | undefined>(undefined);
  const [attachScreenshot, setAttachScreenshot] = useState(true);

  useEffect(() => {
    const pushError = (msg: string) => {
      const clean = msg.replace(/\s+/g, " ").trim().slice(0, 300);
      if (!clean) return;
      errorsRef.current = [...errorsRef.current.slice(-7), clean];
    };
    const onError = (e: ErrorEvent) => {
      if (e.message) pushError(`error: ${e.message}`);
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason =
        e.reason instanceof Error ? e.reason.message : String(e.reason ?? "");
      if (reason) pushError(`unhandledrejection: ${reason}`);
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  const registerContext = useCallback(
    (id: string, getter: () => ReportPageContext) => {
      providersRef.current.set(id, getter);
      return () => {
        providersRef.current.delete(id);
      };
    },
    [],
  );

  const collectSnapshotContext = useCallback((): CapturedSnapshot => {
    let view: string | undefined;
    let attemptId: string | undefined;
    let messageId: string | undefined;
    let traceId: string | undefined;
    let prescriptionId: string | undefined;
    let aocDay: number | undefined;
    let problemTitle: string | undefined;
    let codeSnapshot: ReportCodeSnapshot | undefined;

    for (const getter of providersRef.current.values()) {
      try {
        const part = getter();
        if (part.view !== undefined) view = part.view;
        if (part.attemptId !== undefined) attemptId = part.attemptId;
        if (part.messageId !== undefined) messageId = part.messageId;
        if (part.traceId !== undefined) traceId = part.traceId;
        if (part.prescriptionId !== undefined) {
          prescriptionId = part.prescriptionId;
        }
        if (part.aocDay !== undefined) aocDay = part.aocDay;
        if (part.problemTitle !== undefined) problemTitle = part.problemTitle;
        if (part.codeSnapshot?.source !== undefined && part.codeSnapshot.filePath !== "input.txt") {
          if (
            !codeSnapshot ||
            part.codeSnapshot.cursorLine !== undefined ||
            codeSnapshot.cursorLine === undefined
          ) {
            codeSnapshot = {
              ...(codeSnapshot?.cursorLine !== undefined &&
              part.codeSnapshot.cursorLine === undefined &&
              codeSnapshot.source === part.codeSnapshot.source
                ? codeSnapshot
                : {}),
              ...part.codeSnapshot,
            };
          }
        }
      } catch {
        /* Ignore transient getter errors during capture. */
      }
    }

    return {
      url: typeof window !== "undefined" ? window.location.href : "",
      pageTitle: typeof document !== "undefined" ? document.title : "Cue2Code",
      viewport: {
        width: typeof window !== "undefined" ? window.innerWidth : 1280,
        height: typeof window !== "undefined" ? window.innerHeight : 800,
      },
      capturedAt: Date.now(),
      ...(codeSnapshot ? { codeSnapshot } : {}),
      pageContext: {
        ...(view ? { view } : {}),
        ...(attemptId ? { attemptId } : {}),
        ...(messageId ? { messageId } : {}),
        ...(traceId ? { traceId } : {}),
        ...(prescriptionId ? { prescriptionId } : {}),
        ...(aocDay !== undefined ? { aocDay } : {}),
        ...(problemTitle ? { problemTitle } : {}),
        ...(errorsRef.current.length > 0
          ? { recentErrors: [...errorsRef.current] }
          : {}),
      },
    };
  }, []);

  const captureScreenshot = async (viewport: {
    width: number;
    height: number;
  }): Promise<{ dataUrl?: string; note?: string }> => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return { note: "Screenshot unavailable outside browser." };
    }
    try {
      const { domToJpeg } = await import("modern-screenshot");
      const scrollX = window.scrollX || window.pageXOffset || 0;
      const scrollY = window.scrollY || window.pageYOffset || 0;
      const targetNode = document.body ?? document.documentElement;
      const capturePromise = domToJpeg(targetNode, {
        width: viewport.width,
        height: viewport.height,
        scale: 1,
        quality: 0.78,
        backgroundColor: "#0f1112",
        timeout: 3000,
        features: {
          copyScrollbar: false,
        },
        font: false,
        fetch: {
          requestInit: { credentials: "same-origin" },
        },
        style:
          scrollX || scrollY
            ? {
                transform: `translate(${-scrollX}px, ${-scrollY}px)`,
                transformOrigin: "top left",
              }
            : undefined,
        onCloneNode: (cloned) => {
          redactCaptureClone(cloned);
        },
        filter: (node) => {
          if (!(node instanceof Element)) return true;
          const tag = node.tagName;
          if (tag === "SCRIPT" || tag === "NOSCRIPT") return false;
          if (node.closest("[data-report-overlay]")) return false;
          if (node.classList.contains("monaco-aria-container")) return false;
          if (
            node instanceof HTMLElement &&
            (node.hidden ||
              node.style.display === "none" ||
              node.style.visibility === "hidden")
          ) {
            return false;
          }
          return true;
        },
      });

      const dataUrl = await Promise.race<string>([
        capturePromise,
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error("Screenshot timed out.")), 7000),
        ),
      ]);
      if (!dataUrl || dataUrl.length > 5_500_000) {
        return { note: "Screenshot skipped (capture exceeded size budget)." };
      }
      return { dataUrl };
    } catch (e) {
      return {
        note: `Screenshot unavailable (${e instanceof Error ? e.message : "capture error"}).`,
      };
    }
  };

  const startReport = useCallback(() => {
    if (phase !== "idle") return;
    setSubmitError("");
    setNote("");
    setSelectedElement(undefined);
    setHovered(null);
    setDraftFlagId(crypto.randomUUID());
    setAttachScreenshot(true);
    const baseSnapshot = collectSnapshotContext();
    setPhase("capturing");

    void captureScreenshot(baseSnapshot.viewport).then((shot) => {
      setSnapshot({
        ...baseSnapshot,
        ...(shot.dataUrl ? { screenshotDataUrl: shot.dataUrl } : {}),
        ...(shot.note ? { screenshotNote: shot.note } : {}),
      });
      setPhase("picking");
    });
  }, [phase, collectSnapshotContext]);

  const cancelReport = useCallback(() => {
    if (busy) return;
    setPhase("idle");
    setHovered(null);
    setSelectedElement(undefined);
    setSnapshot(null);
    setSubmitError("");
    setDraftFlagId(undefined);
  }, [busy]);

  // Global inspect-element pointer & keyboard interceptor while picking.
  useEffect(() => {
    if (phase !== "picking") return;

    const onPointerMove = (e: PointerEvent) => {
      const hit = inspectElementAtPoint(e.clientX, e.clientY);
      setHovered(hit ? hit.info : null);
    };

    const onMouseOver = (e: MouseEvent) => {
      const hit = inspectElementAtPoint(e.clientX, e.clientY);
      setHovered(hit ? hit.info : null);
    };

    const onClick = (e: MouseEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest("[data-report-overlay]")) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      const hit = inspectElementAtPoint(e.clientX, e.clientY);
      const picked = hit?.info;
      setSelectedElement(picked);
      setCategory(defaultCategoryForElement(picked));
      setHovered(null);
      setPhase("composing");
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelReport();
      }
    };

    document.body.classList.add("report-picking-active");
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("mouseover", onMouseOver, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.body.classList.remove("report-picking-active");
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("mouseover", onMouseOver, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [phase, cancelReport]);

  const submitReport = async () => {
    if (!snapshot || busy) return;
    setBusy(true);
    setSubmitError("");
    const idForSubmission = draftFlagId ?? crypto.randomUUID();
    if (!draftFlagId) setDraftFlagId(idForSubmission);
    try {
      const includeScreenshot =
        attachScreenshot && Boolean(snapshot.screenshotDataUrl);
      const pageReportTarget: PageReportTarget = {
        kind: "page-report",
        url: snapshot.url,
        pageTitle: snapshot.pageTitle,
        viewport: snapshot.viewport,
        capturedAt: snapshot.capturedAt,
        ...(selectedElement ? { selectedElement } : {}),
        ...(snapshot.codeSnapshot ? { codeSnapshot: snapshot.codeSnapshot } : {}),
        pageContext: snapshot.pageContext,
        ...(includeScreenshot && snapshot.screenshotDataUrl
          ? { screenshotDataUrl: snapshot.screenshotDataUrl }
          : {}),
        ...(includeScreenshot
          ? snapshot.screenshotNote
            ? { screenshotNote: snapshot.screenshotNote }
            : {}
          : snapshot.screenshotDataUrl
            ? { screenshotNote: "Screenshot omitted by user." }
            : snapshot.screenshotNote
              ? { screenshotNote: snapshot.screenshotNote }
              : {}),
      };
      const flag: ReviewFlagInput = {
        id: idForSubmission,
        category,
        note: note.trim(),
        target: pageReportTarget,
      };
      const result = await api("/api/review-flags", {
        action: "create",
        flag,
      });
      setSavedId(result.id);
      setPhase("idle");
      setSnapshot(null);
      setSelectedElement(undefined);
      setNote("");
      setDraftFlagId(undefined);
      window.dispatchEvent(new Event("c2c-review-flags-changed"));
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useManagedToast(
    "report-problem-saved",
    savedId
      ? {
          variant: "success",
          // Above standing connection errors so the confirmation of the click
          // that just happened is the card on top; it auto-dismisses.
          priority: 450,
          role: "status",
          contentKey: savedId,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: true,
          dismissLabel: "Dismiss problem report confirmation",
          icon: <MessageSquareWarning size={16} />,
          onDismiss: () => setSavedId(undefined),
          content: (
            <>
              Problem report saved.{" "}
              <a
                href={reportRouteHref(savedId)}
                target="_blank"
                rel="noopener noreferrer"
              >
                View reports
              </a>
            </>
          ),
        }
      : null,
  );

  const highlightBox =
    selectedElement && snapshot
      ? computeHighlightPercentBox(selectedElement.rect, snapshot.viewport)
      : null;

  return (
    <ReportProblemContext.Provider
      value={{
        startReport,
        registerContext,
        isPicking: phase === "picking",
        isCapturing: phase === "capturing",
      }}
    >
      {children}

      {phase === "picking" && (
        <>
          {hovered && (
            <div
              className="report-picker-highlight"
              data-report-overlay="true"
              style={{
                left: `${hovered.rect.x}px`,
                top: `${hovered.rect.y}px`,
                width: `${hovered.rect.width}px`,
                height: `${hovered.rect.height}px`,
              }}
            >
              <span className="report-picker-tooltip">
                {hovered.label} · {hovered.rect.width}×{hovered.rect.height}
              </span>
            </div>
          )}
          <div
            className="report-picker-bar"
            data-report-overlay="true"
            role="dialog"
            aria-label="Pick part of the page to report"
          >
            <Crosshair size={16} />
            <span>
              Click any part of the page to highlight what needs attention
            </span>
            <Button
              size="compact-xs"
              variant="light"
              onClick={() => {
                setSelectedElement(undefined);
                setHovered(null);
                setCategory("UI / Layout");
                setPhase("composing");
              }}
            >
              Whole page
            </Button>
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              leftSection={<X size={14} />}
              onClick={cancelReport}
            >
              Cancel (Esc)
            </Button>
          </div>
        </>
      )}

      <Modal
        opened={phase === "composing"}
        onClose={cancelReport}
        title="Report a problem"
        centered
        size="lg"
        returnFocus
        data-report-overlay="true"
      >
        <Stack gap="sm">
          {snapshot?.screenshotDataUrl ? (
            <>
              <div className="report-screenshot-frame">
                <img
                  src={snapshot.screenshotDataUrl}
                  alt="Captured page snapshot (protected regions masked)"
                  className="report-screenshot-img"
                />
                {highlightBox && (
                  <div
                    className="report-screenshot-box"
                    style={{
                      left: `${highlightBox.leftPct}%`,
                      top: `${highlightBox.topPct}%`,
                      width: `${highlightBox.widthPct}%`,
                      height: `${highlightBox.heightPct}%`,
                    }}
                  />
                )}
              </div>
              <Checkbox
                size="xs"
                label="Attach this redacted screenshot preview to help diagnose the issue (expires after resolution or 90 days)"
                checked={attachScreenshot}
                disabled={busy}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setAttachScreenshot(checked);
                  if (submitError) setDraftFlagId(crypto.randomUUID());
                }}
              />
            </>
          ) : (
            <div className="report-snapshot-fallback">
              <Camera size={16} />
              <span>
                {snapshot?.screenshotNote ??
                  "Page metadata and code state captured."}
              </span>
            </div>
          )}

          <div className="report-snapshot-meta">
            <span className="report-chip">
              <Crosshair size={14} />
              {selectedElement ? selectedElement.label : "Whole page"}
            </span>
            {snapshot?.codeSnapshot && (
              <span className="report-chip">
                <Code2 size={14} />
                Code snapshot
                {snapshot.codeSnapshot.filePath
                  ? `: ${snapshot.codeSnapshot.filePath}`
                  : ""}
                {snapshot.codeSnapshot.cursorLine
                  ? ` (L${snapshot.codeSnapshot.cursorLine})`
                  : ""}
              </span>
            )}
            <div className="report-repick-actions">
              <Button
                size="compact-xs"
                variant="subtle"
                leftSection={<Crosshair size={14} />}
                disabled={busy}
                onClick={() => {
                  setHovered(null);
                  setPhase("picking");
                }}
              >
                Re-pick area
              </Button>
              {selectedElement && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  disabled={busy}
                  onClick={() => setSelectedElement(undefined)}
                >
                  Use whole page
                </Button>
              )}
            </div>
          </div>

          <Select
            label="Category"
            data={[...reviewCategories]}
            value={category}
            allowDeselect={false}
            onChange={(v) => {
              if (v) {
                setCategory(v as (typeof reviewCategories)[number]);
                if (submitError) setDraftFlagId(crypto.randomUUID());
              }
            }}
          />

          <Textarea
            label="What went wrong or felt confusing?"
            placeholder="Describe the issue with the AI output, layout, editor, or runner…"
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (submitError) setDraftFlagId(crypto.randomUUID());
            }}
            autosize
            minRows={3}
            maxRows={7}
            maxLength={4000}
            data-autofocus
          />

          {submitError && (
            <p role="alert" className="error-text">
              {submitError}
            </p>
          )}

          <Group justify="end">
            <Button variant="default" disabled={busy} onClick={cancelReport}>
              Cancel
            </Button>
            <Button
              leftSection={<MessageSquareWarning size={14} />}
              loading={busy}
              onClick={() => void submitReport()}
            >
              Submit report
            </Button>
          </Group>
        </Stack>
      </Modal>
    </ReportProblemContext.Provider>
  );
}

export function ReportProblemButton({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const { startReport, isCapturing, isPicking } = useReportProblem();
  return (
    <button
      type="button"
      data-report-overlay="true"
      className={`report-problem-btn${compact ? " compact" : ""}${className ? ` ${className}` : ""}`}
      title="Snapshot this page and pick an area to report a problem"
      disabled={isCapturing || isPicking}
      onClick={startReport}
    >
      <MessageSquareWarning size={14} />
      <span>{isCapturing ? "Capturing…" : "Report a problem"}</span>
    </button>
  );
}
