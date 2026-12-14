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

const protectedReportContent =
  '.problem-description, [data-report-file="input.txt"], [data-report-redact="block"]';

function hasProtectedReportFile(element: {
  getAttribute?: (name: string) => string | null;
}): boolean {
  const file = element.getAttribute?.("data-report-file") ?? "";
  return /(?:^|\/)(?:input\.txt|\.aoc-input)$/i.test(file);
}

export function isProtectedReportContent(element: Element): boolean {
  return Boolean(element.closest(protectedReportContent)) || hasProtectedReportFile(element);
}

/**
 * Replaces protected UI regions inside a cloned DOM tree with opaque
 * `[REDACTED REGION]` placeholders before screenshot rasterization.
 */
export function redactCaptureClone(root: unknown): void {
  if (!root || typeof root !== "object") return;
  const seen = new Set<any>();
  const targets: any[] = [];
  const collect = (node: any) => {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    const isProtected =
      (typeof node.closest === "function" &&
        Boolean(node.closest(protectedReportContent))) ||
      hasProtectedReportFile(node) ||
      (typeof node.tagName === "string" &&
        node.tagName.toUpperCase() === "INPUT" &&
        String(node.getAttribute?.("type") ?? "").toLowerCase() === "password");
    if (isProtected) {
      seen.add(node);
      targets.push(node);
      return;
    }
    if (typeof node.querySelectorAll === "function") {
      for (const match of node.querySelectorAll(protectedReportContent)) {
        if (!seen.has(match)) {
          seen.add(match);
          targets.push(match);
        }
      }
      for (const match of node.querySelectorAll("[data-report-file]")) {
        if (!seen.has(match) && hasProtectedReportFile(match)) {
          seen.add(match);
          targets.push(match);
        }
      }
    }
    const children = Array.isArray(node.children)
      ? node.children
      : node.children
        ? Array.from(node.children)
        : [];
    for (const child of children) {
      collect(child);
    }
  };

  collect(root);

  for (const el of targets) {
    if (typeof el.tagName === "string" && el.tagName.toUpperCase() === "INPUT") {
      if ("value" in el) el.value = "";
      el.setAttribute?.("value", "");
    }
    el.textContent = "[REDACTED REGION]";
    el.setAttribute?.("data-report-redacted", "true");
    if (el.style && typeof el.style === "object") {
      el.style.background = "#141618";
      el.style.backgroundColor = "#141618";
      el.style.color = "#9aa0a6";
      el.style.borderRadius = "6px";
      el.style.padding = "8px";
    }
  }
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
    let protectedText =
      isProtectedReportContent(el) ||
      Boolean(el.querySelector(protectedReportContent));
    if (!protectedText) {
      for (const f of Array.from(el.querySelectorAll("[data-report-file]"))) {
        if (hasProtectedReportFile(f)) {
          protectedText = true;
          break;
        }
      }
    }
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
