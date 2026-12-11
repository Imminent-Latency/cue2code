/**
 * The Cue2Code logo mark, "c squared": a lowercase c with a raised 2. The two Cs of the name make the
 * square, and the 2 is the one lit part.
 *
 * The letters are Manrope ExtraBold converted to outlines, so the mark needs no font: the app only loads
 * Manrope up to weight 600, and a favicon cannot load a web font at all. `app/icon.svg` carries the same
 * two outlines; change them together.
 *
 * The c takes the text colour of whatever it sits in. The 2 is filled by `.brand-glyph-lit`
 * (`app/globals.css`).
 */
const C_OUTLINE =
  "M8.44 19.77Q6.93 19.77 5.85 19.09Q4.77 18.42 4.20 17.26Q3.62 16.10 3.62 14.64Q3.62 13.16 4.22 12.00Q4.82 10.84 5.91 10.18Q7.00 9.51 8.48 9.51Q10.20 9.51 11.36 10.38Q12.53 11.25 12.85 12.75L10.41 13.40Q10.19 12.64 9.65 12.22Q9.12 11.80 8.44 11.80Q7.67 11.80 7.18 12.17Q6.68 12.54 6.45 13.19Q6.21 13.83 6.21 14.64Q6.21 15.91 6.77 16.70Q7.34 17.48 8.44 17.48Q9.27 17.48 9.70 17.11Q10.14 16.73 10.35 16.03L12.85 16.55Q12.44 18.10 11.29 18.93Q10.14 19.77 8.44 19.77Z";
const TWO_OUTLINE =
  "M20.76 14.49L13.70 14.49L13.70 12.83L17.93 9.08Q18.40 8.66 18.60 8.29Q18.80 7.92 18.80 7.60Q18.80 7.14 18.61 6.78Q18.42 6.41 18.07 6.21Q17.73 6.00 17.27 6.00Q16.79 6.00 16.42 6.22Q16.05 6.44 15.85 6.80Q15.65 7.16 15.66 7.58L13.70 7.58Q13.70 6.55 14.15 5.79Q14.61 5.04 15.42 4.62Q16.23 4.21 17.31 4.21Q18.30 4.21 19.08 4.64Q19.86 5.07 20.31 5.84Q20.76 6.61 20.76 7.63Q20.76 8.38 20.55 8.87Q20.34 9.36 19.92 9.78Q19.51 10.20 18.91 10.72L16.65 12.69L20.76 12.69L20.76 14.49Z";

export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      className="brand-glyph"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path fill="currentColor" d={C_OUTLINE} />
      <path className="brand-glyph-lit" d={TWO_OUTLINE} />
    </svg>
  );
}
