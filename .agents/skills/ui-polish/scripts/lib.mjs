// Shared helpers for the UI polish scripts: Playwright loading, the read-only request guard,
// the browser-bridge stub, page settling and the measurement probe.
// Nothing here knows a port, a path or an account. Callers pass the base URL and the output folder.
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The app's type scale in px (references/design-rules.md). */
export const TYPE_SCALE = [12, 13, 14, 17, 20, 24, 28, 34, 44];
/** The typefaces load from here and set every text width, so these two hosts are let through. */
export const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];
/** The port a developer's own practice server listens on by default. */
export const PRACTICE_PORT = "4318";
const TOAST_HIDE_CSS = ".toast-stack,.toast-deck{visibility:hidden!important}";

/** Minimal flag parser: `--name value`, `--name=value`, bare `--flag`, and positional arguments. */
export function parseArgs(argv = process.argv.slice(2)) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    if (eq > 0) flags[arg.slice(2, eq)] = arg.slice(eq + 1);
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) flags[arg.slice(2)] = argv[++i];
    else flags[arg.slice(2)] = true;
  }
  return { flags, positional };
}

/** The base URL of the isolated server, from `--base` or QA_BASE. There is no default on purpose. */
export function resolveBase(flags = {}) {
  const raw = flags.base || process.env.QA_BASE;
  if (!raw) fail("Pass the isolated server's URL with --base or QA_BASE, for example --base http://127.0.0.1:4319");
  const url = new URL(raw);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) && process.env.QA_ALLOW_REMOTE !== "1")
    fail(`${url.host} is not a loopback address. These scripts are for a local sandbox; set QA_ALLOW_REMOTE=1 to override.`);
  if (url.port === PRACTICE_PORT && process.env.QA_ALLOW_PRACTICE_PORT !== "1")
    fail(`Port ${PRACTICE_PORT} is the default practice server. Start a sandbox on another port (CONTRIBUTING.md) and pass that.`);
  return url.origin;
}

export function fail(message) {
  console.error(message);
  process.exit(2);
}

/** Chromium from the repository's own Playwright. QA_PLAYWRIGHT may name another install's entry file. */
export async function loadChromium() {
  const attempts = [];
  if (process.env.QA_PLAYWRIGHT) attempts.push(() => import(pathToFileURL(path.resolve(process.env.QA_PLAYWRIGHT)).href));
  attempts.push(() => import("playwright"));
  attempts.push(() => {
    const require = createRequire(path.join(process.cwd(), "package.json"));
    return import(pathToFileURL(require.resolve("playwright")).href);
  });
  for (const attempt of attempts) {
    try {
      const mod = await attempt();
      const chromium = mod.chromium ?? mod.default?.chromium;
      if (chromium) return chromium;
    } catch {}
  }
  fail("Playwright was not found. Run the contributor bootstrap (npm run setup:dev), then npx playwright install chromium.");
}

/**
 * Keep a browser context read-only and on this machine.
 * - Requests to the app: GET and HEAD pass, everything else is answered 409 so nothing is written
 *   and no agent or model call starts.
 * - Google Fonts passes. Every other outside host is aborted.
 * Returns the list the guard appends blocked writes to.
 */
export async function guardContext(context, base) {
  const appHost = new URL(base).host;
  const writes = [];
  await context.route("**/*", (route) => {
    const request = route.request();
    let url;
    try {
      url = new URL(request.url());
    } catch {
      return route.continue();
    }
    if (!/^https?:$/.test(url.protocol)) return route.continue();
    if (url.host === appHost) {
      if (["GET", "HEAD"].includes(request.method())) return route.continue();
      // The dev server's own overlay posts to /__nextjs_*; it is answered 409 like the rest but is not the page's doing.
      if (!url.pathname.startsWith("/__nextjs")) writes.push(`${request.method()} ${url.pathname}`);
      return route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "Read-only UI QA" }) });
    }
    if (FONT_HOSTS.includes(url.hostname)) return route.continue();
    return route.abort();
  });
  return writes;
}

/** Console noise the guard itself causes, and one React profiling line the dev server logs at random. */
export const isGuardNoise = (text) => /\b409\b|ERR_FAILED|ERR_BLOCKED|QA stub|cannot have a negative time stamp/.test(text);

const BRIDGE_PROBLEMS = ["Two Sum", "Add Two Numbers", "Longest Substring Without Repeating Characters", "Median of Two Sorted Arrays", "Longest Palindromic Substring", "Zigzag Conversion", "Reverse Integer", "Palindrome Number", "Container With Most Water", "Roman to Integer", "Longest Common Prefix", "3Sum"];

/**
 * A stand-in for the browser extension, which headless Chromium does not have. Without it the
 * problem list and the Advent of Code pages show their "extension not found" state, which is a
 * valid page to measure. Modes:
 *   signed     reachable and signed in        signedout  reachable, signed out
 *   checking   never answers                  listfail   signed in, the problem list request fails
 */
export function bridgeStub(mode) {
  const list = {
    totalNum: 3719,
    questions: BRIDGE_PROBLEMS.map((title, i) => ({
      titleSlug: title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      title,
      questionFrontendId: String(i + 1),
      difficulty: ["Easy", "Medium", "Medium", "Hard"][i % 4],
      isPaidOnly: i % 7 === 6,
    })),
  };
  const scMissionsTemplate = {
    missions: [
      { id: 1, title: "critical capacity", unlocked: true, solved: true, complete: true, score: 2, maxScore: 2, statusText: "2 / 2" },
      { id: 2, title: "relay drift", unlocked: true, solved: true, complete: false, score: 1, maxScore: 3, statusText: "1 / 3" },
      { id: 3, title: "core containment", unlocked: false, solved: false, complete: false, statusText: "locked" },
    ],
  };
  const scMission1Template = {
    mission: 1,
    title: "critical capacity",
    publishedDate: "2026-07-19",
    hasInputLink: true,
    parts: [
      {
        part: 1,
        html: '<article class="mission-doc"><h1>critical capacity</h1><p>Inspect the shutdown logs to find the longest offline window.</p><pre><code>t=0 #0 disabled\nt=1 #0 enabled</code></pre></article>',
        statText: "part 1 // 159 of 259 cadets solved (61%)",
        locked: false,
        solved: false,
        hasSubmitForm: true,
      },
      {
        part: 2,
        locked: true,
        lockedMessage: "part 2 locked // solve the previous part to unlock.",
        solved: false,
        hasSubmitForm: false,
      },
    ],
    examples: [{ id: "ex-1", label: "Example 1", input: "t=0 #0 disabled\nt=1 #0 enabled" }],
  };
  return `
  window.chrome = window.chrome || {};
  window.chrome.runtime = {
    lastError: undefined,
    sendMessage(id, msg, cb) {
      const op = msg && msg.op;
      const mode = ${JSON.stringify(mode)};
      if (mode === "checking") return;
      const signed = mode === "signed" || mode === "listfail";
      const scMissions = {
        ...${JSON.stringify(scMissionsTemplate)},
        isSignedIn: signed,
        username: signed ? "sam-codes" : undefined,
        fetchedAt: Date.now(),
      };
      const scMissionBase = ${JSON.stringify(scMission1Template)};
      const scMission1 = {
        ...scMissionBase,
        isSignedIn: signed,
        username: signed ? "sam-codes" : undefined,
        parts: scMissionBase.parts.map((p) => p.part === 1 ? { ...p, hasSubmitForm: signed } : p),
        fetchedAt: Date.now(),
      };
      const data = op === "ping" ? { version: "0.6.0", hasCsrfCookie: signed, leetcodePermission: true, judgeHeaderPermission: true, aocPermission: true, hasAocSessionCookie: signed, systemsCheckPermission: true, hasSystemsCheckSessionCookie: signed, localOllamaPermission: true }
        : op === "status" ? (signed ? { isSignedIn: true, username: "sam-codes", isPremium: true } : { isSignedIn: false })
        : op === "aocStatus" ? (signed ? { isSignedIn: true, username: "sam-codes", stars: 14 } : { isSignedIn: false })
        : op === "scStatus" ? (signed ? { isSignedIn: true, username: "sam-codes" } : { isSignedIn: false })
        : op === "scMissions" ? scMissions
        : op === "scMission" ? scMission1
        : op === "list" && mode !== "listfail" ? ${JSON.stringify(list)}
        : null;
      setTimeout(() => cb(data ? { ok: true, data } : { ok: false, error: op === "list" ? "The problem list request was not answered (HTTP 503). Try again in a moment." : "QA stub: " + op }), 60);
    },
  };`;
}

/** A Playwright cookie from a "name=value" string, scoped to the app. */
export function cookieFrom(pair, base) {
  const [name, value] = pair.split(/=(.*)/s);
  return { name, value, url: base, httpOnly: true, sameSite: "Lax" };
}

/**
 * A guarded context at one width.
 * options: { cookie: "name=value", bridge: mode, viewportHeight }
 */
export async function newGuardedContext(browser, base, width, options = {}) {
  const context = await browser.newContext({ viewport: { width, height: options.viewportHeight ?? 900 }, serviceWorkers: "block" });
  const writes = await guardContext(context, base);
  if (options.bridge) await context.addInitScript(bridgeStub(options.bridge));
  if (options.cookie) await context.addCookies([cookieFrom(options.cookie, base)]);
  return { context, writes };
}

/**
 * Fixture a GET response in the browser: the real response is fetched, `rewrite(json)` changes it,
 * and the page receives the result. The server and its data are untouched. Add it after
 * newGuardedContext; other methods still fall through to the guard.
 */
export async function rewriteJson(context, urlPattern, rewrite) {
  await context.route(urlPattern, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    try {
      const response = await route.fetch();
      const json = await response.json();
      return route.fulfill({ response, json: rewrite(json) });
    } catch {
      return route.fallback();
    }
  });
}

/** Answer a GET with a fixed status and body, for error and empty states. */
export async function stubJson(context, urlPattern, status, body) {
  await context.route(urlPattern, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
      : route.fallback(),
  );
}

/**
 * Open a page and wait until it is worth measuring.
 * entry: { url, wait: "state" | "plain", ready: selector, busy: boolean }
 * - wait "state": the workspace renders Today with zero counts until /api/state answers, which
 *   can take several seconds on a cold dev server, so the page waits for that response.
 * - ready: a selector for a view that mounts late (the reflection workspace, a workbench).
 * Returns { status, readyOk, toasts }.
 */
export async function openAndSettle(page, base, entry, options = {}) {
  const wait = entry.wait ?? "state";
  // A dev server that is still compiling reloads the page again and again. Waiting through that
  // burns minutes and measures nothing, so a reload storm ends the page with a clear error.
  let navigations = 0;
  let stormed = () => {};
  const storm = new Promise((_, reject) => (stormed = reject));
  storm.catch(() => {});
  const onNavigation = (frame) => {
    if (frame === page.mainFrame() && ++navigations > 5)
      stormed(new Error(`the page reloaded ${navigations} times while loading; the dev server is still compiling. Let it settle, then walk this page again.`));
  };
  page.on("framenavigated", onNavigation);
  const calm = (promise) => Promise.race([promise, storm]);
  try {
    const stateLoaded = wait === "state"
      ? page.waitForResponse((r) => r.url().includes("/api/state") && r.status() === 200, { timeout: 90000 }).catch(() => {})
      : null;
    const response = await page.goto(base + entry.url, { waitUntil: "domcontentloaded", timeout: 120000 });
    await calm(stateLoaded);
    await calm(page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {}));
    await calm(page.waitForTimeout(wait === "state" ? 1500 : 500));
    if (entry.ready) {
      await calm(page.waitForSelector(entry.ready, { timeout: 120000 }).catch(() => {}));
      // The editor paints unstyled text first; wait for a numbered line so it is measured mounted.
      // The first line-number element in the editor is an empty placeholder, so a plain selector
      // wait for "visible" never passes; look for one that carries a number.
      if (await page.locator(".wb-workbench, .reflection-workspace").count())
        await calm(
          page
            .waitForFunction(() => [...document.querySelectorAll(".monaco-editor .line-numbers")].some((e) => e.textContent.trim()), null, { timeout: 60000 })
            .catch(() => {}),
        );
    }
    // Slow panels show "Loading…", "Opening…" or "Checking…" first. A state that is meant to stay
    // busy (a bridge that never answers) sets busy: true and skips this wait.
    if (!entry.busy)
      await calm(
        page
          .waitForFunction(() => !/\b(Loading|Opening|Checking)\b[^.\n]{0,40}(…|\.\.\.)/.test(document.querySelector(".app-shell, body")?.innerText ?? ""), null, { timeout: 90000 })
          .catch(() => {}),
      );
    await calm(page.evaluate(() => document.fonts.ready).catch(() => {}));
    await calm(page.waitForTimeout(400));
    const toasts = await page.evaluate(() => [...document.querySelectorAll(".overlay-toast")].map((t) => t.textContent.replace(/\s+/g, " ").trim().slice(0, 80)));
    // Toasts raised by blocked writes would cover content, so they are recorded and hidden.
    if (!options.keepToasts) await page.addStyleTag({ content: TOAST_HIDE_CSS });
    const readyOk = entry.ready ? (await page.locator(entry.ready).count()) > 0 : true;
    return { status: response?.status(), readyOk, toasts };
  } finally {
    page.off("framenavigated", onNavigation);
  }
}

/**
 * The measurement probe. Definitions are in references/measurements.md; keep the two in step.
 * options: { scope: selector list measured for clipping, default the whole shell }
 */
export async function measure(page, options = {}) {
  return page.evaluate(
    ({ scale, scope }) => {
      const main = document.querySelector(".app-main");
      const root = document.querySelector(".app-shell") ?? document.body;
      const skip = ".monaco-editor, .xterm";
      const label = (el) => (String(el.className?.baseVal ?? el.className ?? "") || el.tagName).slice(0, 48);
      const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : null);
      const bump = (bag, key) => (bag[key] = (bag[key] || 0) + 1);
      const top = (bag, n) => Object.entries(bag).sort((a, b) => b[1] - a[1]).slice(0, n);
      const elements = scope ? [...document.querySelectorAll(scope)] : [...root.querySelectorAll("*")];

      // Clipped: content wider than its box, with nothing to scroll it into view.
      const clipped = [];
      // Sideways: a box that scrolls horizontally at this width (usually a wide table).
      const sideways = [];
      // Scrollers: regions that scroll vertically inside the page (a locked page hides its length here).
      const scrollers = [];
      for (const el of elements) {
        if (el.closest(skip)) continue;
        const cs = getComputedStyle(el);
        const scrollsX = ["auto", "scroll"].includes(cs.overflowX);
        if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
          if (scrollsX) sideways.push([label(el), el.clientWidth, el.scrollWidth]);
          else if (cs.display !== "inline") clipped.push(`${label(el)}${el.title ? " [title]" : ""}`);
        }
        if (["auto", "scroll"].includes(cs.overflowY) && el.scrollHeight > el.clientHeight + 40 && el.clientHeight > 80)
          scrollers.push([label(el), el.clientHeight, el.scrollHeight]);
      }

      // Text: size, weight, case and family of every visible text node. SVG text is measured at
      // its rendered size, because a scaled viewBox shrinks it on screen.
      const small = {};
      const heavy = {};
      const offScale = {};
      const families = {};
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const el = node.parentElement;
        if (!node.textContent.trim() || !el || el.closest(`${skip}, script, style, noscript`)) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === "hidden" || cs.display === "none" || !el.getClientRects().length) continue;
        let size = parseFloat(cs.fontSize);
        const svg = el.closest("svg");
        if (svg && el instanceof SVGGraphicsElement) {
          const m = el.getScreenCTM();
          if (m) size *= Math.hypot(m.a, m.b);
        }
        const rounded = Math.round(size * 10) / 10;
        const weight = parseInt(cs.fontWeight, 10);
        if (weight > 500) bump(heavy, `w${weight} ${label(el)}`);
        if (!svg && !scale.includes(rounded)) bump(offScale, `${rounded}px ${label(el)}`);
        if (cs.textTransform === "uppercase") bump(offScale, `upper ${label(el)}`);
        bump(families, cs.fontFamily.split(",")[0].replaceAll('"', "").trim());
        if (size < 12 - 0.05) bump(small, `${rounded}px ${svg ? "svg:" : ""}${label(el)}`);
      }

      // Targets: controls under 24px in either direction. Links inside a sentence are exempt.
      const tiny = {};
      for (const el of root.querySelectorAll("a[href], button, summary, select, input:not([type=hidden]), [role=button], [role=tab], [role=menuitem]")) {
        if (el.closest(skip)) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (getComputedStyle(el).display === "inline") continue;
        if (r.height < 24 || r.width < 24) bump(tiny, `${Math.round(r.width)}x${Math.round(r.height)} ${el.tagName.toLowerCase()} ${text(el)?.slice(0, 24) ?? ""}`);
      }

      return {
        title: document.title,
        h1: [...document.querySelectorAll("h1")].map(text),
        activeNav: [...document.querySelectorAll(".sidebar nav [data-active]")].map(text),
        activeTabs: [...document.querySelectorAll('[role="tab"][aria-selected="true"]')].map(
          (t) => `${t.closest('[role="tablist"]')?.getAttribute("aria-label") ?? "?"}: ${text(t)}`,
        ),
        docHeight: document.documentElement.scrollHeight,
        mainScrollHeight: main?.scrollHeight,
        pageOverflowX: document.documentElement.scrollWidth > innerWidth + 1,
        clipped: [...new Set(clipped)].slice(0, 20),
        sideways: sideways.slice(0, 6),
        scrollers: scrollers.sort((a, b) => b[2] - a[2]).slice(0, 5),
        smallText: top(small, 14),
        smallTextTotal: Object.values(small).reduce((a, b) => a + b, 0),
        heavy: top(heavy, 14),
        offScale: top(offScale, 14),
        families,
        tiny: top(tiny, 10),
      };
    },
    { scale: TYPE_SCALE, scope: options.scope ?? null },
  );
}

/** Attach console and page-error capture; returns a function giving the de-duplicated list. */
export function captureErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 240)));
  page.on("console", (m) => {
    // The browser's "Failed to load resource" line has no URL; the response listener below names it.
    if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 240));
  });
  page.on("response", (r) => {
    if (r.status() < 400 || r.request().isNavigationRequest()) return;
    const url = new URL(r.url());
    errors.push(`HTTP ${r.status()} ${r.request().method()} ${url.pathname}${url.search.slice(0, 60)}`);
  });
  return () => [...new Set(errors)].filter((e) => !isGuardNoise(e)).slice(0, 8);
}

/** A page-name filter: entries match by prefix, or exactly when written "=name". */
export function nameFilter(spec) {
  if (!spec || spec === "all" || spec === true) return () => true;
  const parts = String(spec).split(",").filter(Boolean);
  return (name) => parts.some((p) => (p.startsWith("=") ? name === p.slice(1) : name.startsWith(p)));
}

/** Load report rows from a folder of *.json reports or from report files. */
export async function loadRows(inputs) {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const rows = [];
  for (const input of inputs) {
    const files = statSync(input).isDirectory()
      ? readdirSync(input).filter((f) => f.endsWith(".json")).map((f) => path.join(input, f))
      : [input];
    for (const file of files) {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(parsed)) rows.push(...parsed);
    }
  }
  return rows;
}
