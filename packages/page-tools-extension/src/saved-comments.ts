import type { PageAnnotation, SavedAnnotationAnchor } from "@cue2code/page-tools";

export type SavedAnnotation = PageAnnotation<
  Record<string, unknown>,
  Record<string, unknown>
>;

/** What an agent received, so later edits and retaken pictures count as unsent. */
export type SentMark = { at: number; to: string; updatedAt: number; shotId?: string };

export type SavedComment = {
  annotation: SavedAnnotation;
  /** Page within the site, from `pageKey`. */
  page: string;
  anchor?: SavedAnnotationAnchor;
  sent?: SentMark;
  picture?: { shotId: string; dataUrl: string };
};

export type PageCommentsResult = {
  /** False in incognito windows, where nothing is stored. */
  persistent: boolean;
  folder: string;
  comments: SavedComment[];
  /** Unsent comments on the site's other pages. */
  otherPages: number;
};

/**
 * A URL's site: its HTTP origin, or the directory URL of a local file. A root directory still
 * has a trailing slash, so it cannot pick up data from the old global `file://` site.
 */
export function siteOrigin(url: string | undefined): string | null {
  try {
    const { protocol, origin, host, pathname } = new URL(url ?? "");
    if (protocol !== "file:") return origin;
    const directory = pathname.slice(0, pathname.lastIndexOf("/") + 1);
    // Decode unreserved characters only. Encoded path separators must not change the scope.
    const normalized = directory.replace(/%[0-9a-f]{2}/gi, (escape) => {
      const char = String.fromCharCode(Number.parseInt(escape.slice(1), 16));
      return /^[a-z\d._~-]$/i.test(char) ? char : escape.toUpperCase();
    });
    return `file://${host}${normalized}`;
  } catch {
    return null;
  }
}

/** Whether a comment, region or drawing has something its last send did not include. */
export function isUnsent(
  updatedAt: number,
  sent: SentMark | undefined,
  shotId: string | undefined,
): boolean {
  return (
    !sent ||
    updatedAt !== sent.updatedAt ||
    (shotId !== undefined && shotId !== sent.shotId)
  );
}

/** A comment without text is never sent. */
export function needsSending(
  annotation: Pick<SavedAnnotation, "comment" | "updatedAt">,
  sent: SentMark | undefined,
  shotId: string | undefined,
): boolean {
  return Boolean(annotation.comment.trim()) && isUnsent(annotation.updatedAt, sent, shotId);
}
