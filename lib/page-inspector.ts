export type InspectedRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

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

export type InspectedElementPayload = {
  label: string;
  selector: string;
  tagName: string;
  rect: InspectedRect;
  textSnippet?: string;
  semantic?: InspectedSemanticContext;
};

export type HighlightPercentBox = {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
};

export function computeHighlightPercentBox(
  rect: InspectedRect,
  viewport: { width: number; height: number },
): HighlightPercentBox {
  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const rawLeft = Math.max(0, Math.min(vw, rect.x));
  const rawTop = Math.max(0, Math.min(vh, rect.y));
  const rawRight = Math.max(rawLeft, Math.min(vw, rect.x + Math.max(0, rect.width)));
  const rawBottom = Math.max(rawTop, Math.min(vh, rect.y + Math.max(0, rect.height)));

  return {
    leftPct: Number(((rawLeft / vw) * 100).toFixed(2)),
    topPct: Number(((rawTop / vh) * 100).toFixed(2)),
    widthPct: Number((((rawRight - rawLeft) / vw) * 100).toFixed(2)),
    heightPct: Number((((rawBottom - rawTop) / vh) * 100).toFixed(2)),
  };
}

export function extractSemanticReportContext(
  element: Element | null,
): InspectedSemanticContext | undefined {
  let cur: Element | null = element;
  const semantic: InspectedSemanticContext = {};
  let found = false;

  while (cur) {
    if (cur instanceof HTMLElement) {
      const ds = cur.dataset;
      if (!semantic.region && ds.reportRegion) {
        semantic.region = ds.reportRegion;
        found = true;
      }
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

export function describeInspectedElement(element: Element): string {
  if (element instanceof HTMLElement) {
    const semanticLabel = element.dataset.reportLabel?.trim();
    if (semanticLabel) return semanticLabel.slice(0, 120);
  }
  const aria = element.getAttribute("aria-label")?.trim();
  if (aria) return aria.slice(0, 120);

  const heading = element.querySelector("h1, h2, h3, strong")?.textContent?.trim();
  const tag = element.tagName.toLowerCase();
  if (heading && heading.length <= 64) {
    return `${tag} · ${heading}`;
  }

  const classes =
    typeof element.className === "string"
      ? element.className
          .trim()
          .split(/\s+/)
          .filter((c) => c && !c.startsWith("m_"))
          .slice(0, 2)
      : [];
  if (classes.length > 0) {
    return `${tag}.${classes.join(".")}`.slice(0, 120);
  }

  const text = element.textContent?.replace(/\s+/g, " ").trim();
  if (text) return `${tag} · "${text.slice(0, 48)}${text.length > 48 ? "…" : ""}"`;
  return tag;
}

function escapeCssIdent(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, (ch) => `\\${ch}`);
}

export function buildElementSelector(element: Element): string {
  const parts: string[] = [];
  let cur: Element | null = element;
  let depth = 0;

  while (cur && depth < 5 && cur.tagName.toLowerCase() !== "html") {
    const tag = cur.tagName.toLowerCase();
    if (cur.id) {
      parts.unshift(`#${escapeCssIdent(cur.id)}`);
      break;
    }
    const classList =
      typeof cur.className === "string"
        ? cur.className
            .trim()
            .split(/\s+/)
            .filter((c) => c && !c.startsWith("m_"))
            .slice(0, 2)
            .map((c) => `.${escapeCssIdent(c)}`)
            .join("")
        : "";
    let segment = `${tag}${classList}`;
    if (cur.parentElement) {
      const sameTagSiblings = Array.from(cur.parentElement.children).filter(
        (child) => child.tagName === cur!.tagName,
      );
      if (sameTagSiblings.length > 1) {
        const index = sameTagSiblings.indexOf(cur) + 1;
        segment += `:nth-of-type(${index})`;
      }
    }
    parts.unshift(segment);
    cur = cur.parentElement;
    depth++;
  }

  return parts.join(" > ").slice(0, 300);
}

const protectedReportContent = '.problem-description, [data-report-file="input.txt"]';

export function isProtectedReportContent(element: Element): boolean {
  return Boolean(element.closest(protectedReportContent));
}

export function inspectElementAtPoint(
  x: number,
  y: number,
  skipSelector = "[data-report-overlay]",
): { target: Element; info: InspectedElementPayload } | null {
  if (typeof document === "undefined") return null;
  const elements = document.elementsFromPoint(x, y);
  for (const el of elements) {
    if (
      el.closest(skipSelector) ||
      el === document.documentElement ||
      el === document.body
    ) {
      continue;
    }
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const protectedText = isProtectedReportContent(el) || Boolean(el.querySelector(protectedReportContent));
    const rawText = protectedText
      ? ""
      : el instanceof HTMLElement ? el.innerText : (el.textContent ?? "");
    const cleanText = rawText.replace(/\s+/g, " ").trim().slice(0, 280);
    return {
      target: el,
      info: {
        label: protectedText ? el.tagName.toLowerCase() : describeInspectedElement(el),
        selector: buildElementSelector(el),
        tagName: el.tagName.toLowerCase(),
        rect: {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        },
        ...(cleanText ? { textSnippet: cleanText } : {}),
        semantic: extractSemanticReportContext(el),
      },
    };
  }
  return null;
}
