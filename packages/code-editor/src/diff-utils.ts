export function minimalTextChange(
  prev: string,
  next: string,
): { startOffset: number; endOffset: number; text: string } | null {
  if (prev === next) return null;
  let start = 0;
  const maxPrefix = Math.min(prev.length, next.length);
  while (start < maxPrefix && prev.charCodeAt(start) === next.charCodeAt(start)) {
    start++;
  }
  let prevEnd = prev.length;
  let nextEnd = next.length;
  while (
    prevEnd > start &&
    nextEnd > start &&
    prev.charCodeAt(prevEnd - 1) === next.charCodeAt(nextEnd - 1)
  ) {
    prevEnd--;
    nextEnd--;
  }
  return {
    startOffset: start,
    endOffset: prevEnd,
    text: next.slice(start, nextEnd),
  };
}
