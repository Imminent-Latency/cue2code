"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Button,
  Checkbox,
  Group,
  Menu,
  Modal,
  Select,
  Stack,
  Textarea,
} from "@mantine/core";
import {
  Camera,
  ChevronDown,
  Code2,
  Crosshair,
  Lightbulb,
  MessageSquarePlus,
  MessageSquareWarning,
  X,
} from "lucide-react";
import {
  PageToolsController,
  createCallbackTransport,
  createFeatureSuggestionMode,
  createModernScreenshotAdapter,
  createProblemReportMode,
  type InspectedElement,
} from "@cue2code/page-tools";
import { PageToolsProvider } from "@cue2code/page-tools/react";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import { reportRouteHref } from "@/lib/routes";
import {
  CUE2CODE_OVERLAY_SELECTOR,
  CUE2CODE_REDACTED_ATTRIBUTE,
  CUE2CODE_REDACTION_RULES,
  computeHighlightPercentBox,
  cue2codePageInspector,
  type InspectedElementPayload,
  type InspectedSemanticContext,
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

type MergedReportContext = {
  codeSnapshot?: ReportCodeSnapshot;
  pageContext: {
    view?: string;
    attemptId?: string;
    messageId?: string;
    traceId?: string;
    prescriptionId?: string;
    aocDay?: number;
    problemTitle?: string;
  };
};

type ReportSubmitMeta = {
  category: (typeof reviewCategories)[number];
};

type SavedReport = {
  id: string;
  kind: "problem" | "suggestion";
};

type ReportContextValue = {
  startReport: () => void;
  startSuggestion: () => void;
  registerContext: (id: string, getter: () => ReportPageContext) => () => void;
  isPicking: boolean;
  isCapturing: boolean;
};

const noopRegister = () => () => {};

const ReportProblemContext = createContext<ReportContextValue>({
  startReport: () => {},
  startSuggestion: () => {},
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

function mergeReportContexts(
  parts: readonly ReportPageContext[],
): MergedReportContext {
  let view: string | undefined;
  let attemptId: string | undefined;
  let messageId: string | undefined;
  let traceId: string | undefined;
  let prescriptionId: string | undefined;
  let aocDay: number | undefined;
  let problemTitle: string | undefined;
  let codeSnapshot: ReportCodeSnapshot | undefined;

  for (const part of parts) {
    if (part.view !== undefined) view = part.view;
    if (part.attemptId !== undefined) attemptId = part.attemptId;
    if (part.messageId !== undefined) messageId = part.messageId;
    if (part.traceId !== undefined) traceId = part.traceId;
    if (part.prescriptionId !== undefined) {
      prescriptionId = part.prescriptionId;
    }
    if (part.aocDay !== undefined) aocDay = part.aocDay;
    if (part.problemTitle !== undefined) problemTitle = part.problemTitle;
    if (
      part.codeSnapshot?.source !== undefined &&
      part.codeSnapshot.filePath !== "input.txt"
    ) {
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
  }

  return {
    ...(codeSnapshot ? { codeSnapshot } : {}),
    pageContext: {
      ...(view ? { view } : {}),
      ...(attemptId ? { attemptId } : {}),
      ...(messageId ? { messageId } : {}),
      ...(traceId ? { traceId } : {}),
      ...(prescriptionId ? { prescriptionId } : {}),
      ...(aocDay !== undefined ? { aocDay } : {}),
      ...(problemTitle ? { problemTitle } : {}),
    },
  };
}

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

function toReportElement(
  el: InspectedElement<InspectedSemanticContext, Record<string, unknown>>,
) {
  return {
    label: el.label,
    selector: el.selector,
    tagName: el.tagName,
    rect: el.rect,
    ...(el.componentName ? { componentName: el.componentName } : {}),
    ...(el.componentPath && el.componentPath.length > 0
      ? { componentPath: el.componentPath }
      : {}),
    ...(el.sourceLocation ? { sourceLocation: el.sourceLocation } : {}),
    ...(el.textSnippet !== undefined ? { textSnippet: el.textSnippet } : {}),
    ...(el.semantic !== undefined ? { semantic: el.semantic } : {}),
  };
}

export function ReportProblemProvider({ children }: { children: ReactNode }) {
  const [category, setCategory] =
    useState<(typeof reviewCategories)[number]>("UI / Layout");
  const [savedReport, setSavedReport] = useState<SavedReport | undefined>(
    undefined,
  );

  const [screenshotAdapter] = useState(() =>
    createModernScreenshotAdapter({
      backgroundColor: "#0f1112",
      ignoreClassNames: ["monaco-aria-container"],
      overlaySelector: CUE2CODE_OVERLAY_SELECTOR,
      redactionRules: CUE2CODE_REDACTION_RULES,
      redactedAttribute: CUE2CODE_REDACTED_ATTRIBUTE,
    }),
  );

  const [controller] = useState(
    () =>
      new PageToolsController<
        InspectedSemanticContext,
        Record<string, unknown>,
        ReportPageContext,
        MergedReportContext,
        ReportSubmitMeta,
        SavedReport
      >({
        inspector: cue2codePageInspector,
        screenshot: screenshotAdapter,
        modes: [createProblemReportMode(), createFeatureSuggestionMode()],
        mergeContext: mergeReportContexts,
        pickingBodyClass: "report-picking-active",
        defaultTitle: "Cue2Code",
        onElementPicked: (picked) => {
          setCategory((prev) =>
            prev === "Feature suggestion"
              ? prev
              : defaultCategoryForElement(picked),
          );
        },
        transport: createCallbackTransport(async (submission) => {
          const {
            snapshot,
            selectedElement,
            annotations,
            attachScreenshot,
            note,
            id,
            meta,
          } = submission;
          const cleanSelectedElement = selectedElement
            ? toReportElement(selectedElement)
            : undefined;
          const cleanAnnotations =
            annotations.length > 0
              ? annotations.map((ann) => ({
                  id: ann.id,
                  number: ann.number,
                  comment: ann.comment,
                  url: ann.url,
                  point: {
                    xPct: ann.point.xPct,
                    yPct: ann.point.yPct,
                    clientX: ann.point.clientX,
                    clientY: ann.point.clientY,
                  },
                  ...(ann.element
                    ? {
                        element: {
                          label: ann.element.label,
                          selector: ann.element.selector,
                          tagName: ann.element.tagName,
                          rect: ann.element.rect,
                          ...(ann.element.componentName
                            ? { componentName: ann.element.componentName }
                            : {}),
                          ...(ann.element.componentPath?.length
                            ? { componentPath: ann.element.componentPath }
                            : {}),
                          ...(ann.element.sourceLocation
                            ? { sourceLocation: ann.element.sourceLocation }
                            : {}),
                          ...(ann.element.textSnippet !== undefined
                            ? { textSnippet: ann.element.textSnippet }
                            : {}),
                        },
                      }
                    : {}),
                }))
              : undefined;
          const pageReportTarget: PageReportTarget = {
            kind: "page-report",
            url: snapshot.url,
            pageTitle: snapshot.pageTitle,
            viewport: snapshot.viewport,
            capturedAt: snapshot.capturedAt,
            ...(cleanSelectedElement
              ? { selectedElement: cleanSelectedElement }
              : {}),
            ...(cleanAnnotations ? { annotations: cleanAnnotations } : {}),
            ...(snapshot.context.codeSnapshot
              ? { codeSnapshot: snapshot.context.codeSnapshot }
              : {}),
            pageContext: {
              ...snapshot.context.pageContext,
              ...(snapshot.recentErrors.length > 0
                ? { recentErrors: [...snapshot.recentErrors] }
                : {}),
            },
            ...(attachScreenshot && snapshot.screenshotDataUrl
              ? { screenshotDataUrl: snapshot.screenshotDataUrl }
              : {}),
            ...(attachScreenshot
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
            id,
            category: meta.category,
            note: note.trim(),
            target: pageReportTarget,
          };
          const result = await api("/api/review-flags", {
            action: "create",
            flag,
          });
          if (typeof window !== "undefined") {
            window.dispatchEvent(new Event("c2c-review-flags-changed"));
          }
          return {
            id: result.id,
            kind:
              meta.category === "Feature suggestion" ? "suggestion" : "problem",
          };
        }, "cue2code-review-flags"),
      }),
  );

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getState,
    controller.getState,
  );
  const {
    phase,
    snapshot,
    selectedElement,
    hoveredElement: hovered,
    hoveredScope,
    pickNavigation,
    attachScreenshot,
    note,
    submitError,
  } = state;
  const busy = phase === "submitting";

  const registerContext = controller.registerContext;

  const startReport = useCallback(() => {
    controller.startMode("problem");
  }, [controller]);

  const startSuggestion = useCallback(() => {
    if (controller.getState().phase !== "idle") return;
    setCategory("Feature suggestion");
    controller.startMode("suggestion");
  }, [controller]);

  const pickAreaFromComposing = useCallback(() => {
    controller.pickElementFromComposing();
  }, [controller]);

  const cancelReport = useCallback(() => {
    controller.cancel();
  }, [controller]);

  const submitReport = async () => {
    const saved = await controller.submit({ category });
    if (saved) {
      setSavedReport(saved);
    }
  };

  useManagedToast(
    "report-problem-saved",
    savedReport
      ? {
          variant: "success",
          // Above standing connection errors so the confirmation of the click
          // that just happened is the card on top; it auto-dismisses.
          priority: 450,
          role: "status",
          contentKey: savedReport.id,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: true,
          dismissLabel: "Dismiss feedback confirmation",
          icon:
            savedReport.kind === "suggestion" ? (
              <Lightbulb size={16} />
            ) : (
              <MessageSquareWarning size={16} />
            ),
          onDismiss: () => setSavedReport(undefined),
          content: (
            <>
              {savedReport.kind === "suggestion"
                ? "Feature suggestion saved."
                : "Problem report saved."}{" "}
              <a
                href={reportRouteHref(savedReport.id)}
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
  const isFeatureSuggestion = category === "Feature suggestion";

  return (
    <PageToolsProvider controller={controller}>
      <ReportProblemContext.Provider
        value={{
          startReport,
          startSuggestion,
          registerContext,
          isPicking: phase === "picking",
          isCapturing: phase === "capturing",
        }}
      >
        {children}

        {phase === "picking" && (
          <>
            {hoveredScope && (
              <div
                className="report-picker-scope"
                data-report-overlay="true"
                style={{
                  left: `${hoveredScope.rect.x}px`,
                  top: `${hoveredScope.rect.y}px`,
                  width: `${hoveredScope.rect.width}px`,
                  height: `${hoveredScope.rect.height}px`,
                }}
              >
                <span
                  className={`report-picker-scope-tag${
                    hoveredScope.rect.y < 24 ? " is-below" : ""
                  }`}
                >
                  Inside: {hoveredScope.label}
                </span>
              </div>
            )}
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
                <span
                  className={`report-picker-tooltip${
                    hovered.rect.y < 32 ? " is-below" : ""
                  }`}
                >
                  {pickNavigation.scopeTrail.length > 0
                    ? `${pickNavigation.scopeTrail.join(" › ")} › `
                    : ""}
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
                Click to select{" "}
                <span className="report-picker-hint">
                  · ⌘/Ctrl+Click drill in · Shift+Click up
                </span>
              </span>
              {pickNavigation.depth > 0 && (
                <Button
                  size="compact-xs"
                  variant="light"
                  onClick={() => {
                    controller.ascendAtPoint();
                  }}
                >
                  Level up
                </Button>
              )}
              <Button
                size="compact-xs"
                variant="light"
                onClick={() => {
                  setCategory((prev) =>
                    prev === "Feature suggestion" ? prev : "UI / Layout",
                  );
                  controller.selectWholePage();
                }}
              >
                Whole page
              </Button>
              <Button
                size="compact-xs"
                variant="subtle"
                leftSection={<Lightbulb size={13} />}
                onClick={() => {
                  setCategory("Feature suggestion");
                  controller.switchMode("suggestion", {
                    clearSelection: true,
                    attachScreenshot: false,
                    phase: "composing",
                  });
                }}
              >
                Suggest a feature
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
          opened={phase === "composing" || phase === "submitting"}
          onClose={cancelReport}
          title={isFeatureSuggestion ? "Suggest a feature" : "Report a problem"}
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
                    controller.setAttachScreenshot(e.currentTarget.checked);
                    if (submitError) controller.regenerateDraftId();
                  }}
                />
              </>
            ) : (
              <div className="report-snapshot-fallback">
                {isFeatureSuggestion ? <Lightbulb size={16} /> : <Camera size={16} />}
                <span>
                  {isFeatureSuggestion
                    ? "No screenshot attached — optional for feature suggestions."
                    : (snapshot?.screenshotNote ??
                      "Page metadata and code state captured.")}
                </span>
              </div>
            )}

            <div className="report-snapshot-meta">
              <span className="report-chip">
                <Crosshair size={14} />
                {selectedElement ? selectedElement.label : "Whole page"}
              </span>
              {snapshot?.context.codeSnapshot && (
                <span className="report-chip">
                  <Code2 size={14} />
                  Code snapshot
                  {snapshot.context.codeSnapshot.filePath
                    ? `: ${snapshot.context.codeSnapshot.filePath}`
                    : ""}
                  {snapshot.context.codeSnapshot.cursorLine
                    ? ` (L${snapshot.context.codeSnapshot.cursorLine})`
                    : ""}
                </span>
              )}
              <div className="report-repick-actions">
                <Button
                  size="compact-xs"
                  variant="subtle"
                  leftSection={<Crosshair size={14} />}
                  disabled={busy}
                  onClick={pickAreaFromComposing}
                >
                  {snapshot?.screenshotDataUrl
                    ? "Re-pick area"
                    : "Attach page area"}
                </Button>
                {selectedElement && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="gray"
                    disabled={busy}
                    onClick={() => controller.clearSelectedElement()}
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
                  const next = v as (typeof reviewCategories)[number];
                  setCategory(next);
                  if (next === "Feature suggestion" && !selectedElement) {
                    controller.setAttachScreenshot(false);
                  }
                  if (submitError) controller.regenerateDraftId();
                }
              }}
            />

            <Textarea
              label={
                isFeatureSuggestion
                  ? "What would you like to see in Cue2Code?"
                  : "What went wrong or felt confusing?"
              }
              placeholder={
                isFeatureSuggestion
                  ? "Describe the feature, workflow improvement, or idea…"
                  : "Describe the issue with the AI output, layout, editor, or runner…"
              }
              value={note}
              onChange={(e) => {
                controller.setNote(e.currentTarget.value);
                if (submitError) controller.regenerateDraftId();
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
                leftSection={
                  isFeatureSuggestion ? (
                    <Lightbulb size={14} />
                  ) : (
                    <MessageSquareWarning size={14} />
                  )
                }
                loading={busy}
                onClick={() => void submitReport()}
              >
                {isFeatureSuggestion ? "Submit suggestion" : "Submit report"}
              </Button>
            </Group>
          </Stack>
        </Modal>
      </ReportProblemContext.Provider>
    </PageToolsProvider>
  );
}

export function ReportProblemButton({
  compact = false,
  className = "",
}: {
  compact?: boolean;
  className?: string;
}) {
  const { startReport, startSuggestion, isCapturing, isPicking } =
    useReportProblem();
  const busy = isCapturing || isPicking;
  return (
    <Menu position="bottom-end" withinPortal={false}>
      <Menu.Target>
        <button
          type="button"
          data-report-overlay="true"
          className={`report-problem-btn${compact ? " compact" : ""}${className ? ` ${className}` : ""}`}
          aria-label="Feedback: report a problem or suggest a feature"
          title="Report a problem or suggest a feature"
          disabled={busy}
        >
          <MessageSquarePlus size={14} />
          <span>{isCapturing ? "Capturing…" : "Feedback"}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      </Menu.Target>
      <Menu.Dropdown className="report-feedback-menu" data-report-overlay="true">
        <Menu.Item
          leftSection={<MessageSquareWarning size={14} />}
          onClick={startReport}
        >
          Report a problem
        </Menu.Item>
        <Menu.Item
          leftSection={<Lightbulb size={14} />}
          onClick={startSuggestion}
        >
          Suggest a feature
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
