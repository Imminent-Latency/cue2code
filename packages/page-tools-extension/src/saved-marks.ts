import type { PageRegionSelection, SavedAnnotationAnchor } from "@cue2code/page-tools";
import type { SentMark } from "./saved-comments";
import type { SketchStroke } from "./sketch";

export type PageRegion = PageRegionSelection<Record<string, unknown>, Record<string, unknown>>;

/**
 * How to find a mark's place again after a reload. The mark keeps its distance from the top
 * left corner of the element it was made on.
 */
export type SavedMarkAnchor = {
  /** Missing for a mark on the page's background. */
  element?: SavedAnnotationAnchor;
  selector?: string;
  /** Where that corner was, in the coordinates the mark was saved with. */
  origin: { x: number; y: number };
};

type SavedMarkBase = {
  id: string;
  anchor: SavedMarkAnchor;
  createdAt: number;
  sent?: SentMark;
};

/** A region or a drawing on one page. */
export type SavedMark =
  | (SavedMarkBase & {
      kind: "region";
      data: PageRegion;
      picture?: { shotId: string; dataUrl: string };
    })
  | (SavedMarkBase & { kind: "stroke"; data: SketchStroke; picture?: undefined });

export type PageMarksResult = {
  /** False in incognito windows, where nothing is stored. */
  persistent: boolean;
  folder: string;
  marks: SavedMark[];
};
