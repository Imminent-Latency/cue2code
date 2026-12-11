// One way to write a length of time across the app.
//
// A duration of a minute or more reads as timecode, the same form the session clock and the
// recording timeline already use: 01:06, 17:07, 1:02:45. Shorter measured durations keep their
// unit (271ms, 24.7s), because a timecode cannot carry the sub-second precision that makes a
// latency worth reading.
//
// Not covered on purpose: timebox settings chosen in whole minutes ("20 min"), which would read
// as a time of day in timecode, and latency columns compared against a threshold in seconds
// (the Eval suite), which stay in seconds so a column holds one unit.

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Timecode for a length of time: `mm:ss`, or `h:mm:ss` from an hour up.
 * Rounds to the nearest second by default; pass `floor` for a running clock, which must not
 * show a second before it has elapsed.
 */
export function formatTimecode(
  ms: number,
  options: { floor?: boolean } = {},
): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSec = options.floor
    ? Math.floor(safeMs / 1000)
    : Math.round(safeMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return hours > 0
    ? `${hours}:${pad(mins)}:${pad(secs)}`
    : `${pad(mins)}:${pad(secs)}`;
}

/**
 * A measured duration: milliseconds below `msBelow` (default one second), seconds with one
 * decimal below a minute, timecode from a minute up.
 */
export function formatDuration(
  ms: number,
  options: { msBelow?: number } = {},
): string {
  const safeMs = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  // 59,950ms and up would print as "60.0s"; hand those to the timecode branch instead.
  if (safeMs >= 59_950) return formatTimecode(safeMs);
  const rounded = Math.round(safeMs);
  if (rounded < (options.msBelow ?? 1000)) return `${rounded}ms`;
  return `${(safeMs / 1000).toFixed(1)}s`;
}
