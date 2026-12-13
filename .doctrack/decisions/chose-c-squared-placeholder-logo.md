---
type: decision
status: superseded
date: 2026-12-10
related_features:
  - "[[features/workspace-shell-and-routing]]"
last_updated: 2026-12-13
tags:
  - doctrack/type/decision
  - doctrack/status/superseded
  - doctrack/audience/agent
aliases:
  - "Decision: Chose the \"c squared\" Mark as a Placeholder Logo"
summary: "The brand tile in the sidebar and in onboarding showed the lucide Code2 glyph (</>), the same glyph the app uses for \"code\" in a dozen other places, and the app had no favicon."
---

# Decision: Chose the "c squared" Mark as a Placeholder Logo

## Status
> [!caution] Superseded on 2026-12-10
> the owner removed the "c squared" placeholder logo (`components/brand-mark.tsx` and `app/icon.svg`) in favor of no logo / wordmark-only (`cue2code`) for now. Do not re-propose the c-squared mark.

## Context
The brand tile in the sidebar and in onboarding showed the lucide `Code2` glyph (`</>`), the same glyph the app uses for "code" in a dozen other places, and the app had no favicon. The owner wanted a mark that belongs to Cue2Code and chose one from six rounds of candidates drawn on a design canvas (kept outside the repository).

## Decision
- The mark is "c squared": a lowercase c with a raised 2 (candidate H1a on the canvas). The two Cs of cue and code make the square, and the 2 is the 2 of the name. The c is `--text`; the 2 is mint, the one lit part.
- `BrandMark` (`components/brand-mark.tsx`) draws it as two filled outlines in a 24×24 box. The letters are Manrope ExtraBold converted to paths, so the mark depends on no font: the app loads Manrope only up to weight 600, and a favicon cannot load a web font at all.
- It replaces `Code2` in the two brand tiles: the sidebar (`components/workspace.tsx`) and the onboarding top bar (`components/welcome-onboarding.tsx`). `.brand-mark` sets `--text` for the c and `.brand-glyph-lit` fills the 2 with `--mint` (`app/globals.css`). `Code2` stays wherever it means "code".
- `app/icon.svg` is the favicon: the same two outlines on a flat `#222526` tile, found by the App Router `icon` file convention. Its colours are literals because a favicon cannot read CSS variables.
- The wordmark beside the tile is unchanged ("cue2" at weight 600, "code" at 400 in `--text-2`).

## Alternatives considered

| Alternative | Why it was attractive | Why it was rejected |
|---|---|---|
| Keep the `Code2` glyph | No work; already in place | Generic, and identical to the app's own icon for code |
| A cue light in brackets, or one bracket and a lamp | The owner's early favourites; say "cue" and "code" in two shapes | The owner did not love them and moved on |
| A C holding a lit lamp | The owner liked the first version | Its variants read as an open ring with a dot, which is the CircleCI mark; a crescent version sits close to the Eclipse IDE logo. Both are developer tools |
| The lettermark "c2c" | Spells the name's shape directly | Illegible at favicon size. Lowercase "c2c" is also a UK rail operator's logo and "C2C" a certification mark, so the three letters are not ownable |
| The same mark as live text | No path data to keep | Needs Manrope at weight 800 loaded for one glyph pair, and cannot work in a favicon |
| A stroke-drawn c squared | Needs no font and matches the icon stroke style | The owner preferred the type-set letterforms, which match the wordmark |
| A mint favicon tile with a dark mark | Brightest in a tab strip | Loses the lit 2, which is what identifies the mark, and differs from the sidebar tile |
| A generated icon route (`app/icon.tsx`) | Could render several sizes | A static SVG scales to every size already |

## Consequences
- The two outlines exist twice, in `components/brand-mark.tsx` and `app/icon.svg`. Change them together. Nothing else refers to the shape.
- There is still no `apple-icon` and no icon in `public/manifest.webmanifest` (the `/ide` install manifest); both need PNG files and were left out of a placeholder.
- Replacing the placeholder later means replacing the two outlines in those two files, and the literal colours in the favicon if the palette changes.
- New candidates should be checked against developer-tool logos before they are shown; resemblance is what ended the lamp direction.

## Related
- [[decisions/chose-near-neutral-ramp-and-single-accent|Chose a Near-Neutral Ramp and a Single Accent]]: mint is the one accent, which is why only the 2 is lit.
- [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]] and [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]] render the mark.
