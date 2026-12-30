import type {
  InspectedRect,
  PageAnnotation,
  PageRegionSelection,
  ViewportSize,
} from "@cue2code/page-tools";

export type SketchPrimitive =
  | "pen"
  | "highlighter"
  | "rect"
  | "ellipse"
  | "diamond"
  | "line"
  | "arrow"
  | "text";

export type SketchColor = "#b8eacb" | "#ff9fa2" | "#f7d07a" | "#8ecbff";

export const HIGHLIGHTER_OPACITY = 0.36;

export type SketchPoint = {
  x: number;
  y: number;
};

export type SketchShapeKind = "rect" | "ellipse" | "diamond" | "line" | "arrow";

export type SketchStroke =
  | {
      id: string;
      kind: "pen";
      color: SketchColor;
      width: number;
      points: SketchPoint[];
    }
  | {
      id: string;
      kind: "highlighter";
      color: SketchColor;
      width: number;
      points: SketchPoint[];
    }
  | {
      id: string;
      kind: SketchShapeKind;
      color: SketchColor;
      width: number;
      start: SketchPoint;
      end: SketchPoint;
    }
  | {
      id: string;
      kind: "text";
      color: SketchColor;
      x: number;
      y: number;
      text: string;
    };

export function translateStroke(
  stroke: SketchStroke,
  offset: SketchPoint,
): SketchStroke {
  const move = (p: SketchPoint) => ({ x: p.x + offset.x, y: p.y + offset.y });
  if (stroke.kind === "text") return { ...stroke, ...move(stroke) };
  if (stroke.kind === "pen" || stroke.kind === "highlighter") {
    return { ...stroke, points: stroke.points.map(move) };
  }
  return { ...stroke, start: move(stroke.start), end: move(stroke.end) };
}

const TEXT_LABEL_HEIGHT = 26;
const TEXT_LABEL_CHAR_WIDTH = 8;

/** The area a mark covers, roughly for text. */
export function strokeBounds(stroke: SketchStroke): InspectedRect {
  if (stroke.kind === "text") {
    const width = stroke.text.length * TEXT_LABEL_CHAR_WIDTH;
    return { x: stroke.x, y: stroke.y, width, height: TEXT_LABEL_HEIGHT };
  }
  const points = "points" in stroke ? stroke.points : [stroke.start, stroke.end];
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const half = stroke.width / 2;
  const x = Math.min(...xs) - half;
  const y = Math.min(...ys) - half;
  return {
    x,
    y,
    width: Math.max(...xs) + half - x,
    height: Math.max(...ys) + half - y,
  };
}

export const SKETCH_COLORS: readonly { id: SketchColor; label: string }[] = [
  { id: "#b8eacb", label: "Mint" },
  { id: "#ff9fa2", label: "Coral" },
  { id: "#f7d07a", label: "Amber" },
  { id: "#8ecbff", label: "Sky" },
];

export function simplifyStrokePoints(
  points: readonly SketchPoint[],
  minDistPx = 2.5,
): SketchPoint[] {
  if (points.length <= 2) return [...points];
  const minSq = minDistPx * minDistPx;
  const out: SketchPoint[] = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = out[out.length - 1]!;
    const cur = points[i]!;
    const dx = cur.x - prev.x;
    const dy = cur.y - prev.y;
    if (dx * dx + dy * dy >= minSq) {
      out.push(cur);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

export function buildPenSvgPath(points: readonly SketchPoint[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) {
    const p = points[0]!;
    return `M ${p.x} ${p.y} L ${p.x + 0.1} ${p.y + 0.1}`;
  }
  let d = `M ${points[0]!.x.toFixed(1)} ${points[0]!.y.toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i]!.x.toFixed(1)} ${points[i]!.y.toFixed(1)}`;
  }
  return d;
}

export function arrowHeadPoints(
  start: SketchPoint,
  end: SketchPoint,
  headLength = 13,
): [SketchPoint, SketchPoint] {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const spread = Math.PI / 6.5;
  return [
    {
      x: end.x - headLength * Math.cos(angle - spread),
      y: end.y - headLength * Math.sin(angle - spread),
    },
    {
      x: end.x - headLength * Math.cos(angle + spread),
      y: end.y - headLength * Math.sin(angle + spread),
    },
  ];
}

export function strokeToRect(start: SketchPoint, end: SketchPoint): InspectedRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export function strokeToEllipse(
  start: SketchPoint,
  end: SketchPoint,
): { cx: number; cy: number; rx: number; ry: number } {
  const r = strokeToRect(start, end);
  return {
    cx: r.x + r.width / 2,
    cy: r.y + r.height / 2,
    rx: r.width / 2,
    ry: r.height / 2,
  };
}

export function diamondVertices(
  start: SketchPoint,
  end: SketchPoint,
): [SketchPoint, SketchPoint, SketchPoint, SketchPoint] {
  const r = strokeToRect(start, end);
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  return [
    { x: cx, y: r.y },
    { x: r.x + r.width, y: cy },
    { x: cx, y: r.y + r.height },
    { x: r.x, y: cy },
  ];
}

export function constrainShapeEnd(
  kind: SketchShapeKind,
  start: SketchPoint,
  end: SketchPoint,
): SketchPoint {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (kind === "line" || kind === "arrow") {
    const dist = Math.hypot(dx, dy);
    if (dist === 0) return end;
    const snapped = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    return {
      x: start.x + Math.cos(snapped) * dist,
      y: start.y + Math.sin(snapped) * dist,
    };
  }
  const size = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: start.x + (dx < 0 ? -size : size),
    y: start.y + (dy < 0 ? -size : size),
  };
}

export type Canvas2DLike = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "beginPath"
  | "closePath"
  | "moveTo"
  | "lineTo"
  | "stroke"
  | "fill"
  | "strokeRect"
  | "fillRect"
  | "arc"
  | "ellipse"
  | "fillText"
  | "setLineDash"
  | "strokeStyle"
  | "fillStyle"
  | "lineWidth"
  | "lineCap"
  | "lineJoin"
  | "font"
  | "textAlign"
  | "textBaseline"
  | "globalAlpha"
> & {
  readonly canvas: ViewportSize;
  measureText?: (text: string) => { width: number };
};

export function renderMarkupToCanvas(
  ctx: Canvas2DLike,
  opts: {
    strokes: readonly SketchStroke[];
    regions?: readonly PageRegionSelection<unknown, unknown>[];
    pins?: readonly { number: number; x: number; y: number }[];
    scaleX: number;
    scaleY: number;
  },
): void {
  const { strokes, regions = [], pins = [], scaleX, scaleY } = opts;
  const avgScale = (scaleX + scaleY) / 2;

  // 1. Draw selected region bounding boxes
  for (const region of regions) {
    const rx = region.rect.x * scaleX;
    const ry = region.rect.y * scaleY;
    const rw = region.rect.width * scaleX;
    const rh = region.rect.height * scaleY;
    // An offscreen region's badge can still reach into the picture.
    if (rx + rw <= 0 || ry + rh <= 0 || rx >= ctx.canvas.width || ry >= ctx.canvas.height) {
      continue;
    }

    ctx.save();
    ctx.fillStyle = "rgba(184, 234, 203, 0.08)";
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = "#b8eacb";
    ctx.lineWidth = Math.max(2, 2 * avgScale);
    ctx.setLineDash([6 * avgScale, 4 * avgScale]);
    ctx.strokeRect(rx, ry, rw, rh);

    const badgeH = 20 * avgScale;
    const badgeW = 74 * avgScale;
    const badgeY = Math.max(0, ry - badgeH - 2 * avgScale);
    ctx.setLineDash([]);
    ctx.fillStyle = "#131516";
    ctx.fillRect(rx, badgeY, badgeW, badgeH);
    ctx.strokeStyle = "#b8eacb";
    ctx.lineWidth = Math.max(1, avgScale);
    ctx.strokeRect(rx, badgeY, badgeW, badgeH);
    ctx.fillStyle = "#e6e8e9";
    ctx.font = `500 ${Math.round(12 * avgScale)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(`Region #${region.number}`, rx + 6 * avgScale, badgeY + badgeH / 2);
    ctx.restore();
  }

  // 2. Draw sketch strokes
  for (const stroke of strokes) {
    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([]);

    if (stroke.kind === "text") {
      const label = stroke.text.trim();
      if (label) {
        const fontSize = Math.round(13 * avgScale);
        const padX = 8 * avgScale;
        const padY = 5 * avgScale;
        ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
        const measured = ctx.measureText?.(label)?.width ?? label.length * fontSize * 0.62;
        const bx = stroke.x * scaleX;
        const by = stroke.y * scaleY;
        const bw = measured + padX * 2;
        const bh = fontSize + padY * 2;
        ctx.fillStyle = "rgba(15, 17, 18, 0.9)";
        ctx.fillRect(bx, by, bw, bh);
        ctx.lineWidth = Math.max(1, 1.25 * avgScale);
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = stroke.color;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(label, bx + padX, by + bh / 2);
      }
      ctx.restore();
      continue;
    }

    ctx.lineWidth = Math.max(2, stroke.width * avgScale);

    if (
      (stroke.kind === "pen" || stroke.kind === "highlighter") &&
      stroke.points.length > 0
    ) {
      if (stroke.kind === "highlighter") {
        ctx.globalAlpha = HIGHLIGHTER_OPACITY;
      }
      ctx.beginPath();
      ctx.moveTo(stroke.points[0]!.x * scaleX, stroke.points[0]!.y * scaleY);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i]!.x * scaleX, stroke.points[i]!.y * scaleY);
      }
      ctx.stroke();
    } else if (stroke.kind === "rect") {
      const r = strokeToRect(stroke.start, stroke.end);
      ctx.strokeRect(r.x * scaleX, r.y * scaleY, r.width * scaleX, r.height * scaleY);
    } else if (stroke.kind === "ellipse") {
      const el = strokeToEllipse(stroke.start, stroke.end);
      ctx.beginPath();
      ctx.ellipse(
        el.cx * scaleX,
        el.cy * scaleY,
        Math.max(0.5, el.rx * scaleX),
        Math.max(0.5, el.ry * scaleY),
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    } else if (stroke.kind === "diamond") {
      const [top, right, bottom, left] = diamondVertices(stroke.start, stroke.end);
      ctx.beginPath();
      ctx.moveTo(top.x * scaleX, top.y * scaleY);
      ctx.lineTo(right.x * scaleX, right.y * scaleY);
      ctx.lineTo(bottom.x * scaleX, bottom.y * scaleY);
      ctx.lineTo(left.x * scaleX, left.y * scaleY);
      ctx.closePath();
      ctx.stroke();
    } else if (stroke.kind === "line") {
      ctx.beginPath();
      ctx.moveTo(stroke.start.x * scaleX, stroke.start.y * scaleY);
      ctx.lineTo(stroke.end.x * scaleX, stroke.end.y * scaleY);
      ctx.stroke();
    } else if (stroke.kind === "arrow") {
      const sx = stroke.start.x * scaleX;
      const sy = stroke.start.y * scaleY;
      const ex = stroke.end.x * scaleX;
      const ey = stroke.end.y * scaleY;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      const [h1, h2] = arrowHeadPoints({ x: sx, y: sy }, { x: ex, y: ey }, 14 * avgScale);
      ctx.moveTo(ex, ey);
      ctx.lineTo(h1.x, h1.y);
      ctx.moveTo(ex, ey);
      ctx.lineTo(h2.x, h2.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Draw numbered comment pins if present alongside sketch/regions
  for (const pin of pins) {
    const px = pin.x * scaleX;
    const py = pin.y * scaleY;
    const radius = 12 * avgScale;
    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#b8eacb";
    ctx.fill();
    ctx.strokeStyle = "#131516";
    ctx.lineWidth = Math.max(1.5, 2 * avgScale);
    ctx.stroke();
    ctx.fillStyle = "#0f1112";
    ctx.font = `600 ${Math.round(12 * avgScale)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(pin.number), px, py + 0.5 * avgScale);
    ctx.restore();
  }
}

export function loadScreenshotImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("The captured page image could not be read."));
    el.src = dataUrl;
  });
}

/**
 * Composites sketch strokes, dragged region bounds, and pin markers onto a
 * captured viewport screenshot JPEG without mutating the inspected page DOM.
 */
export async function compositeAnnotatedScreenshot(
  baseDataUrl: string,
  viewport: ViewportSize,
  opts: {
    strokes: readonly SketchStroke[];
    regions?: readonly PageRegionSelection<unknown, unknown>[];
    pins?: readonly { number: number; x: number; y: number }[];
    /** The part of the viewport to keep. The rest is empty behind the docked sidebar. */
    area?: { x: number; width: number } | null;
  },
): Promise<string> {
  const hasOverlay =
    opts.strokes.length > 0 ||
    (opts.regions?.length ?? 0) > 0 ||
    (opts.pins?.length ?? 0) > 0;
  if (
    (!hasOverlay && !opts.area) ||
    typeof document === "undefined" ||
    typeof Image === "undefined"
  ) {
    return baseDataUrl;
  }

  const img = await loadScreenshotImage(baseDataUrl);

  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) {
    return baseDataUrl;
  }

  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const scaleX = canvas.width / Math.max(1, viewport.width);
  const scaleY = canvas.height / Math.max(1, viewport.height);

  renderMarkupToCanvas(ctx, {
    strokes: opts.strokes,
    regions: opts.regions,
    pins: opts.pins,
    scaleX,
    scaleY,
  });

  if (opts.area) {
    const x = Math.round(opts.area.x * scaleX);
    const width = Math.round(opts.area.width * scaleX);
    const kept = ctx.getImageData(x, 0, width, canvas.height);
    canvas.width = width;
    ctx.putImageData(kept, 0, 0);
  }

  try {
    return canvas.toDataURL("image/jpeg", 0.88);
  } catch {
    return baseDataUrl;
  }
}

export type ActiveAnnotationPinCoords = {
  annotation: PageAnnotation<unknown, unknown>;
  x: number;
  y: number;
};
