import type {
  InspectedElement,
  InspectedRect,
  PageInspector,
  ViewportSize,
} from "@cue2code/page-tools";

const MAX_CANDIDATE_ELEMENTS = 40;
const MAX_REGION_COMPONENTS = 16;

const SKIP_TAGS: Record<string, true> = {
  script: true,
  style: true,
  noscript: true,
  template: true,
  meta: true,
  link: true,
  head: true,
  title: true,
  br: true,
  wbr: true,
  path: true,
  circle: true,
  rect: true,
  line: true,
  polygon: true,
  polyline: true,
  ellipse: true,
  g: true,
  defs: true,
  clippath: true,
  mask: true,
  use: true,
  stop: true,
  lineargradient: true,
  radialgradient: true,
};

const SEMANTIC_TAGS: Record<string, true> = {
  button: true,
  a: true,
  input: true,
  select: true,
  textarea: true,
  form: true,
  nav: true,
  header: true,
  footer: true,
  main: true,
  section: true,
  article: true,
  aside: true,
  dialog: true,
  table: true,
  ul: true,
  ol: true,
  h1: true,
  h2: true,
  h3: true,
  h4: true,
  h5: true,
  h6: true,
  img: true,
  svg: true,
  video: true,
  canvas: true,
  pre: true,
  code: true,
};

export type RegionCandidateInput<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  element?: Element;
  info: InspectedElement<TSemantic, TExtra>;
  overlapArea: number;
  semanticHint?: boolean;
};

export function normalizeRectFromPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): InspectedRect {
  const x = Math.round(Math.min(x1, x2));
  const y = Math.round(Math.min(y1, y2));
  const width = Math.round(Math.abs(x2 - x1));
  const height = Math.round(Math.abs(y2 - y1));
  return { x, y, width, height };
}

export function rectOverlapArea(a: InspectedRect, b: InspectedRect): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return 0;
  return (right - left) * (bottom - top);
}

function isSameBox(a: InspectedRect, b: InspectedRect, tol = 4): boolean {
  return (
    Math.abs(a.x - b.x) <= tol &&
    Math.abs(a.y - b.y) <= tol &&
    Math.abs(a.width - b.width) <= tol &&
    Math.abs(a.height - b.height) <= tol
  );
}

function isVisibleElement(el: Element): boolean {
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") {
    return true;
  }
  try {
    const cs = window.getComputedStyle(el);
    if (
      cs.display === "none" ||
      cs.visibility === "hidden" ||
      cs.visibility === "collapse" ||
      cs.opacity === "0"
    ) {
      return false;
    }
  } catch {
    /* Ignore computed style failures in detached/fake DOM environments. */
  }
  return true;
}

/**
 * Deduplicates inspected elements inside a dragged region by React source/component
 * identity first, then semantic HTML identity, preserving outermost bounding rect per
 * component and removing redundant same-box wrappers.
 */
export function deduplicateRegionComponents<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
>(
  candidates: readonly RegionCandidateInput<TSemantic, TExtra>[],
  maxComponents = MAX_REGION_COMPONENTS,
): InspectedElement<TSemantic, TExtra>[] {
  const grouped = new Map<
    string,
    {
      info: InspectedElement<TSemantic, TExtra>;
      area: number;
      priority: number;
    }
  >();

  for (const cand of candidates) {
    const { info } = cand;
    const area = Math.max(1, info.rect.width * info.rect.height);
    const hasSource = Boolean(info.sourceLocation?.filePath);
    const hasComponent = Boolean(info.componentName);
    const isSemantic =
      Boolean(SEMANTIC_TAGS[info.tagName.toLowerCase()]) ||
      Boolean(cand.semanticHint);

    // Drop generic unlabelled div/span wrappers if we have no component/source metadata
    if (!hasSource && !hasComponent && !isSemantic) {
      continue;
    }

    const sourceKey = hasSource
      ? `${info.sourceLocation!.filePath}:${info.sourceLocation!.line ?? 0}`
      : "";
    const key = hasSource
      ? `src:${sourceKey}:${info.componentName ?? info.tagName}`
      : hasComponent
        ? `comp:${info.componentName}:${info.componentPath?.join(">") ?? ""}`
        : `dom:${info.selector}`;

    const priority =
      (hasSource ? 4 : 0) + (hasComponent ? 2 : 0) + (isSemantic ? 1 : 0);

    const existing = grouped.get(key);
    if (
      !existing ||
      priority > existing.priority ||
      (priority === existing.priority && area > existing.area)
    ) {
      grouped.set(key, { info, area, priority });
    }
  }

  const values = Array.from(grouped.values());

  // Prune redundant generic/semantic elements that share the exact same box as a higher-priority component
  const pruned: typeof values = [];
  for (const entry of values) {
    const shadowed = values.some(
      (other) =>
        other !== entry &&
        isSameBox(entry.info.rect, other.info.rect) &&
        (other.priority > entry.priority ||
          (other.priority === entry.priority &&
            other.info.selector.length < entry.info.selector.length)),
    );
    if (!shadowed) {
      pruned.push(entry);
    }
  }

  // Sort in visual reading order (top-to-bottom, then left-to-right, larger containers first on ties)
  pruned.sort((a, b) => {
    const rowDiff = Math.round(a.info.rect.y / 12) - Math.round(b.info.rect.y / 12);
    if (rowDiff !== 0) return rowDiff;
    const xDiff = a.info.rect.x - b.info.rect.x;
    if (Math.abs(xDiff) > 8) return xDiff;
    return b.area - a.area;
  });

  return pruned.slice(0, maxComponents).map((entry) => entry.info);
}

/**
 * Collects and deduplicates meaningful React components and semantic elements
 * intersecting a viewport bounding rectangle, resolving async source paths.
 */
export async function collectComponentsInRect<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
>(
  rect: InspectedRect,
  inspector: PageInspector<TSemantic, TExtra>,
  doc: Document,
  viewport: ViewportSize,
): Promise<InspectedElement<TSemantic, TExtra>[]> {
  const rectArea = rect.width * rect.height;
  if (rectArea <= 0 || !doc.body) return [];

  const vw = Math.max(1, viewport.width);
  const vh = Math.max(1, viewport.height);
  const viewportArea = vw * vh;
  const overlaySelector = inspector.config.overlaySelector;
  const componentAttrs = inspector.config.componentAttributes ?? [];

  type RawHit = {
    el: Element;
    info: InspectedElement<TSemantic, TExtra>;
    overlapArea: number;
    score: number;
    semanticHint: boolean;
  };
  const rawHits: RawHit[] = [];

  const allNodes = Array.from(doc.body.querySelectorAll("*"));
  for (const el of allNodes) {
    const tag = el.tagName?.toLowerCase() ?? "";
    if (!tag || SKIP_TAGS[tag]) continue;
    if (overlaySelector && typeof el.closest === "function" && el.closest(overlaySelector)) {
      continue;
    }

    let r: DOMRect;
    try {
      r = el.getBoundingClientRect();
    } catch {
      continue;
    }
    if (r.width < 2 || r.height < 2) continue;

    const elRect: InspectedRect = {
      x: Math.round(r.left),
      y: Math.round(r.top),
      width: Math.round(r.width),
      height: Math.round(r.height),
    };
    const overlapArea = rectOverlapArea(rect, elRect);
    if (overlapArea <= 0) continue;

    const elArea = Math.max(1, elRect.width * elRect.height);
    const hasExplicitCompAttr = componentAttrs.some((attr) =>
      Boolean(el.getAttribute?.(attr)),
    );
    const isFullViewport = elRect.width >= vw * 0.92 && elRect.height >= vh * 0.92;
    const viewportRatio = elArea / viewportArea;
    if (isFullViewport || (viewportRatio >= 0.72 && !hasExplicitCompAttr)) {
      continue;
    }

    const elemCoverage = overlapArea / elArea;
    const rectCoverage = overlapArea / rectArea;
    const wellContained = elemCoverage >= 0.35;
    const wrapsSelection =
      rectCoverage >= 0.5 &&
      viewportRatio < 0.55 &&
      (elArea <= rectArea * 4 || hasExplicitCompAttr);

    if (!wellContained && !wrapsSelection) continue;
    if (!isVisibleElement(el)) continue;

    const info = inspector.inspectElement(el);
    const hasComponent = Boolean(info.componentName || hasExplicitCompAttr);
    const hasSemanticAttr = Boolean(
      el.getAttribute?.("role") ||
        el.getAttribute?.("data-testid") ||
        el.getAttribute?.("aria-label"),
    );
    const isSemantic = Boolean(SEMANTIC_TAGS[tag]) || hasSemanticAttr;

    if (!hasComponent && !isSemantic) continue;
    // If element only barely wraps the selection without being a component, skip
    if (!wellContained && !hasComponent) continue;

    const score =
      (hasComponent ? 4 : 1) +
      elemCoverage * 2 +
      (info.sourceLocation?.filePath ? 3 : 0);

    rawHits.push({ el, info, overlapArea, score, semanticHint: hasSemanticAttr });
  }

  // Fallback: sample center point if dragged region landed on blank background
  if (rawHits.length === 0) {
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const fallback = inspector.inspectElementAtPoint(cx, cy);
    if (fallback) {
      const source = await inspector
        .resolveSourceLocation(fallback.target)
        .catch(() => undefined);
      return [
        source
          ? { ...fallback.info, sourceLocation: source }
          : fallback.info,
      ];
    }
    return [];
  }

  rawHits.sort((a, b) => b.score - a.score);
  const topHits = rawHits.slice(0, MAX_CANDIDATE_ELEMENTS);

  const enriched = await Promise.all(
    topHits.map(async (hit) => {
      if (hit.info.sourceLocation?.filePath) {
        return {
          element: hit.el,
          info: hit.info,
          overlapArea: hit.overlapArea,
          semanticHint: hit.semanticHint,
        };
      }
      const source = await inspector
        .resolveSourceLocation(hit.el)
        .catch(() => undefined);
      return {
        element: hit.el,
        info: source ? { ...hit.info, sourceLocation: source } : hit.info,
        overlapArea: hit.overlapArea,
        semanticHint: hit.semanticHint,
      };
    }),
  );

  return deduplicateRegionComponents(enriched, MAX_REGION_COMPONENTS);
}

/**
 * Hit-tests saved region boxes at viewport coordinates `(x, y)`.
 * When multiple regions overlap, returns the smallest-area region
 * (breaking ties by highest region number).
 */
export function findRegionAtPoint<
  T extends { id: string; number: number; rect: InspectedRect },
>(regions: readonly T[], x: number, y: number, padPx = 0): T | null {
  let best: T | null = null;
  let bestArea = Infinity;
  for (const region of regions) {
    const r = region.rect;
    if (
      x >= r.x - padPx &&
      x <= r.x + r.width + padPx &&
      y >= r.y - padPx &&
      y <= r.y + r.height + padPx
    ) {
      const area = r.width * r.height;
      if (
        !best ||
        area < bestArea ||
        (area === bestArea && region.number > best.number)
      ) {
        best = region;
        bestArea = area;
      }
    }
  }
  return best;
}
