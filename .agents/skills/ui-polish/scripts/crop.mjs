// Cut a band out of a full-page screenshot, so one region can be read at full size.
// A 1440px-wide page that is 4,000px tall is unreadable when scaled to fit; a 900px band is not.
//
//   node .agents/skills/ui-polish/scripts/crop.mjs <png> <out.png> <y> <height> [--x 0] [--width <px>]
//
// Prints the source size, so a first call with any band tells you how tall the page is.
import { readFileSync } from "node:fs";
import { fail, loadChromium, parseArgs } from "./lib.mjs";

const { flags, positional } = parseArgs();
const [src, out, yArg, heightArg] = positional;
if (!src || !out || yArg === undefined || heightArg === undefined) fail("Usage: crop.mjs <png> <out.png> <y> <height> [--x 0] [--width <px>]");

const chromium = await loadChromium();
const browser = await chromium.launch();
const page = await browser.newPage();
const data = readFileSync(src).toString("base64");
await page.setContent(`<body style="margin:0;background:#000"><img id="i" style="display:block" src="data:image/png;base64,${data}"></body>`);
const size = await page.evaluate(() => {
  const image = document.getElementById("i");
  return { width: image.naturalWidth, height: image.naturalHeight };
});
const x = Math.max(0, Number(flags.x ?? 0));
const y = Math.max(0, Math.min(Number(yArg), size.height - 1));
const width = Math.min(Number(flags.width ?? size.width - x), size.width - x);
const height = Math.min(Number(heightArg), size.height - y);
await page.setViewportSize({ width: size.width, height: Math.min(size.height, 16000) });
await page.screenshot({ path: out, clip: { x, y, width, height }, fullPage: true });
await browser.close();
console.log(JSON.stringify({ source: size, crop: { x, y, width, height }, out }));
