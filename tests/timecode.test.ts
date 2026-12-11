import assert from "node:assert/strict";
import test from "node:test";
import { formatDuration, formatTimecode } from "../lib/timecode";

test("formatTimecode writes mm:ss and h:mm:ss, rounding unless asked to floor", () => {
  assert.equal(formatTimecode(0), "00:00");
  assert.equal(formatTimecode(192_000), "03:12");
  assert.equal(formatTimecode(1_027_400), "17:07");
  assert.equal(formatTimecode(59_600), "01:00");
  assert.equal(formatTimecode(59_600, { floor: true }), "00:59");
  assert.equal(formatTimecode(3_765_000), "1:02:45");
  assert.equal(formatTimecode(-5), "00:00");
  assert.equal(formatTimecode(Number.NaN), "00:00");
});

test("formatDuration keeps units below a minute and switches to timecode from a minute up", () => {
  assert.equal(formatDuration(271), "271ms");
  assert.equal(formatDuration(999.6), "1.0s");
  assert.equal(formatDuration(24_700), "24.7s");
  assert.equal(formatDuration(59_940), "59.9s");
  // Would otherwise print "60.0s".
  assert.equal(formatDuration(59_960), "01:00");
  assert.equal(formatDuration(66_000), "01:06");
  assert.equal(formatDuration(335_000), "05:35");
});

test("formatDuration honours the millisecond cut-off", () => {
  assert.equal(formatDuration(80, { msBelow: 100 }), "80ms");
  assert.equal(formatDuration(400, { msBelow: 100 }), "0.4s");
  assert.equal(formatDuration(400, { msBelow: 0 }), "0.4s");
  assert.equal(formatDuration(0, { msBelow: 0 }), "0.0s");
});
