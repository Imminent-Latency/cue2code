import {
  computeHighlightPercentBox,
  createPageInspector,
  type HighlightPercentBox,
  type InspectedElement,
  type InspectedRect,
  type RedactableNode,
  type RedactionRule,
} from "@cue2code/page-tools";
import type { reviewCategories } from "./review-flag-types";

export type { HighlightPercentBox, InspectedRect };
export { computeHighlightPercentBox };

export type InspectedSemanticContext = {
  region?: string;
  label?: string;
  attemptId?: string;
  messageId?: string;
  traceId?: string;
  prescriptionId?: string;
  aocDay?: number;
  filePath?: string;
};

export type InspectedElementPayload = InspectedElement<InspectedSemanticContext>;

function hasProtectedReportFile(element: RedactableNode): boolean {
  const file = element.getAttribute?.("data-report-file") ?? "";
  return /(?:^|\/)(?:input\.txt|\.aoc-input)$/i.test(file);
}

export const CUE2CODE_OVERLAY_SELECTOR = "[data-report-overlay]";
export const CUE2CODE_REDACTED_ATTRIBUTE = "data-report-redacted";
export const CUE2CODE_REDACTION_RULES: readonly RedactionRule[] = [
  {
    selector:
      '.problem-description, [data-report-file="input.txt"], [data-report-redact="block"]',
  },
  {
    candidateSelector: "[data-report-file]",
    test: hasProtectedReportFile,
  },
];

export function extractSemanticReportContext(
  element: Element | null,
): InspectedSemanticContext | undefined {
  let cur: Element | null = element;
  const semantic: InspectedSemanticContext = {};
  let found = false;

  while (cur) {
    if (!semantic.region) {
      const region = cur.getAttribute("data-report-region");
      if (region) {
        semantic.region = region;
        found = true;
      }
    }
    if (cur instanceof HTMLElement) {
      const ds = cur.dataset;
      if (!semantic.label && ds.reportLabel) {
        semantic.label = ds.reportLabel;
        found = true;
      }
      if (!semantic.attemptId && ds.reportAttemptId) {
        semantic.attemptId = ds.reportAttemptId;
        found = true;
      }
      if (!semantic.messageId && ds.reportMessageId) {
        semantic.messageId = ds.reportMessageId;
        found = true;
      }
      if (!semantic.traceId && ds.reportTraceId) {
        semantic.traceId = ds.reportTraceId;
        found = true;
      }
      if (!semantic.prescriptionId && ds.reportPrescriptionId) {
        semantic.prescriptionId = ds.reportPrescriptionId;
        found = true;
      }
      if (semantic.aocDay === undefined && ds.reportAocDay) {
        const day = Number.parseInt(ds.reportAocDay, 10);
        if (Number.isFinite(day) && day >= 1 && day <= 25) {
          semantic.aocDay = day;
          found = true;
        }
      }
      if (!semantic.filePath && ds.reportFile) {
        semantic.filePath = ds.reportFile;
        found = true;
      }
    }
    cur = cur.parentElement;
  }

  return found ? semantic : undefined;
}

export function defaultCategoryForElement(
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

export const cue2codePageInspector = createPageInspector<InspectedSemanticContext>({
  overlaySelector: CUE2CODE_OVERLAY_SELECTOR,
  labelAttributes: ["data-report-label", "data-page-tool-label"],
  componentAttributes: ["data-page-tool-component", "data-report-region"],
  // Start at the innermost box and inherit its context rather than jumping to a marked ancestor.
  maxHighLevelAreaRatio: 0,
  ignoreClassPrefixes: ["m_"],
  redactionRules: CUE2CODE_REDACTION_RULES,
  redactedAttribute: CUE2CODE_REDACTED_ATTRIBUTE,
  extractSemantic: extractSemanticReportContext,
});

export function describeInspectedElement(element: Element): string {
  return cue2codePageInspector.describeInspectedElement(element);
}

export function buildElementSelector(element: Element): string {
  return cue2codePageInspector.buildElementSelector(element);
}

export function isProtectedReportContent(element: Element): boolean {
  return cue2codePageInspector.isProtectedElement(
    element as unknown as RedactableNode,
  );
}

/**
 * Replaces protected UI regions inside a cloned DOM tree with opaque
 * `[REDACTED REGION]` placeholders before screenshot rasterization.
 */
export function redactCaptureClone(root: unknown): void {
  cue2codePageInspector.redactCaptureClone(root);
}

export function inspectElementAtPoint(
  x: number,
  y: number,
  skipSelector = CUE2CODE_OVERLAY_SELECTOR,
): { target: Element; info: InspectedElementPayload } | null {
  return cue2codePageInspector.inspectElementAtPoint(x, y, skipSelector);
}
