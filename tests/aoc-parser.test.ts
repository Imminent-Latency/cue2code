import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractAocExamples,
  parseAocCalendar,
  parseAocDay,
  parseAocSubmitResponse,
} from "../spikes/leetcode/aoc-client.mjs";
import {
  computeSubmissionGuardrails,
  defaultAocCalendar,
} from "../lib/aoc-types";
import {
  AOC_LOGIN_URL,
  AOC_MIN_BRIDGE_VERSION,
  initialAocConnection,
  probeAocBridge,
  canOpenAoc,
  watchAocLogin,
} from "../lib/aoc-bridge";

test("parseAocCalendar parses 12-day AoC 2026 calendar, stars, user header, and countdown ETA", () => {
  const html = `
    <div class="user">elfdev <span class="star-count">5*</span></div>
    <pre class="calendar">
      <a aria-label="Day 1, two stars" href="/2026/day/1" class="calendar-day1 calendar-verycomplete">1 **</a>
      <a aria-label="Day 2, one star" href="/2026/day/2" class="calendar-day2 calendar-complete">2 *</a>
      <a aria-label="Day 3" href="/2026/day/3" class="calendar-day3">3</a>
      <span class="calendar-day4">4</span>
      <span class="calendar-day12">12</span>
    </pre>
    <script>
      var server_eta = 76900;
      var key = "2026-4-"+server_eta;
    </script>
  `;
  const cal = parseAocCalendar(html, 2026);
  assert.equal(cal.year, 2026);
  assert.equal(cal.isSignedIn, true);
  assert.equal(cal.username, "elfdev");
  assert.equal(cal.totalStars, 5);
  assert.equal(cal.totalDays, 12);
  assert.equal(cal.nextUnlockDay, 4);
  assert.equal(cal.nextUnlockEtaSeconds, 76900);
  assert.equal(cal.days[0].stars, 2);
  assert.equal(cal.days[1].stars, 1);
  assert.equal(cal.days[2].unlocked, true);
  assert.equal(cal.days[2].stars, 0);
  assert.equal(cal.days[3].unlocked, false);
});

test("parseAocDay parses Day 1 HTML, entities, examples preserving leading whitespace, and Part 2 unlock", () => {
  const html = `
    <div class="user">santa <span class="star-count">2*</span></div>
    <article class="day-desc">
      <h2>--- Day 1: Dusty Shed &amp; Trains ---</h2>
      <p>Example:</p>
      <pre><code>  57
57
<em>76</em>
</code></pre>
    </article>
    <p>Your puzzle answer was <code>186276</code>.</p>
    <article class="day-desc">
      <h2 id="part2">--- Part Two ---</h2>
      <p>Second part details &lt;here&gt;.</p>
      <pre><code>  57
57
76
</code></pre>
      <pre><code>alpha
beta</code></pre>
    </article>
    <p>Your puzzle answer was <code>999999</code>.</p>
    <p>Both parts of this puzzle are complete! They provide two gold stars: **</p>
  `;
  const day = parseAocDay(html, 1, 2026);
  assert.equal(day.title, "Dusty Shed & Trains");
  assert.equal(day.stars, 2);
  assert.equal(day.solvedAnswers.part1, "186276");
  assert.equal(day.solvedAnswers.part2, "999999");
  assert.ok(day.part1Html.includes("Dusty Shed"));
  assert.ok(day.part2Html?.includes("Second part details"));
  // Duplicate block across Part 1 & Part 2 is deduplicated; leading spaces preserved.
  assert.equal(day.examples.length, 2);
  assert.equal(day.examples[0].input, "  57\n57\n76");
  assert.equal(day.examples[1].input, "alpha\nbeta");
});

test("extractAocExamples strips inner tags and skips empty blocks", () => {
  const ex = extractAocExamples(
    "<pre><code>   </code></pre><pre><code>1 &lt; 2\n3 &gt; 1</code></pre>",
  );
  assert.equal(ex.length, 1);
  assert.equal(ex[0].input, "1 < 2\n3 > 1");
});

test("parseAocSubmitResponse classifies all AoC verdicts and wait times", () => {
  const mk = (body: string) =>
    parseAocSubmitResponse(`<article><p>${body}</p></article>`, {
      year: 2026,
      day: 1,
      level: 1,
      answer: "42",
    });

  assert.equal(mk("That's the right answer!").verdict, "correct");
  assert.equal(
    mk("You don't seem to be solving the right level. Did you already complete it?").verdict,
    "already-solved",
  );
  assert.equal(
    mk("That's not the right answer; your answer is too low.").verdict,
    "too-low",
  );
  assert.equal(
    mk("That's not the right answer; your answer is too high.").verdict,
    "too-high",
  );
  assert.equal(mk("That's not the right answer.").verdict, "wrong");

  const rate1 = mk(
    "You gave an answer too recently; you have to wait after submitting an answer before trying again. You have 4m 12s left to wait.",
  );
  assert.equal(rate1.verdict, "rate-limited");
  assert.equal(rate1.waitSeconds, 252);

  const rate2 = mk(
    "You gave an answer too recently; please wait one minute before trying again.",
  );
  assert.equal(rate2.verdict, "rate-limited");
  assert.equal(rate2.waitSeconds, 60);
});

test("computeSubmissionGuardrails enforces BigInt bounds, duplicates, cooldowns, and solved state", () => {
  const now = 1_000_000;
  const subs = [
    {
      id: "1",
      part: 1 as const,
      answer: "9007199254740993",
      verdict: "too-low" as const,
      message: "too low",
      submittedAt: now - 120_000,
    },
    {
      id: "2",
      part: 1 as const,
      answer: "9007199254740999",
      verdict: "too-high" as const,
      message: "too high",
      submittedAt: now - 60_000,
    },
    {
      id: "3",
      part: 1 as const,
      answer: "9007199254740995",
      verdict: "rate-limited" as const,
      message: "wait",
      waitSeconds: 30,
      submittedAt: now - 10_000,
    },
  ];

  // Cooldown active (20s remaining)
  const duringCooldown = computeSubmissionGuardrails(
    subs,
    1,
    "9007199254740996",
    undefined,
    now,
  );
  assert.equal(duringCooldown.canSubmit, false);
  assert.equal(duringCooldown.cooldownRemainingSec, 20);

  // After cooldown: valid in-bounds BigInt is allowed
  const valid = computeSubmissionGuardrails(
    subs,
    1,
    "9007199254740996",
    undefined,
    now + 35_000,
  );
  assert.equal(valid.canSubmit, true);
  assert.equal(valid.minExclusive, "9007199254740993");
  assert.equal(valid.maxExclusive, "9007199254740999");

  // Out-of-bounds BigInt (<= 9007199254740993) blocked accurately without IEEE-754 loss
  const tooLow = computeSubmissionGuardrails(
    subs,
    1,
    "9007199254740992",
    undefined,
    now + 35_000,
  );
  assert.equal(tooLow.canSubmit, false);
  assert.equal(tooLow.outOfBounds, true);

  // Exact duplicate blocked
  const dup = computeSubmissionGuardrails(
    subs,
    1,
    "9007199254740993",
    undefined,
    now + 35_000,
  );
  assert.equal(dup.canSubmit, false);
  assert.equal(dup.alreadyTried, true);

  // Solved part blocked
  const solved = computeSubmissionGuardrails(
    subs,
    1,
    "9007199254740996",
    "9007199254740996",
    now + 35_000,
  );
  assert.equal(solved.canSubmit, false);
  assert.equal(solved.alreadySolved, true);
});

test("defaultAocCalendar unlocks days up to EST midnight", () => {
  const dec4 = defaultAocCalendar(Date.parse("2026-12-04T12:00:00Z"));
  assert.equal(dec4.totalDays, 12);
  assert.equal(dec4.days.filter((d) => d.unlocked).length, 4);
  assert.equal(dec4.nextUnlockDay, 5);
});

test("parseAocCalendar ignores hidden calendar-mark-* spans inside unsolved day links", () => {
  const mkDay = (day: number, cls: string, aria: string) =>
    `<a aria-label="${aria}" href="/2026/day/${day}" class="${cls}">art <span class="calendar-day"> ${day}</span> <span class="calendar-mark-complete">*</span><span class="calendar-mark-verycomplete">*</span></a>`;

  // Signed-out page: all unlocked days contain hidden mark spans, totalStars must be 0.
  const signedOutHtml = `
    <pre class="calendar">
      ${mkDay(1, "calendar-day1", "Day 1")}
      ${mkDay(2, "calendar-day2", "Day 2")}
      ${mkDay(3, "calendar-day3", "Day 3")}
      ${mkDay(4, "calendar-day4", "Day 4")}
      <span aria-hidden="true" class="calendar-day5">5</span>
    </pre>
  `;
  const signedOutCal = parseAocCalendar(signedOutHtml, 2026);
  assert.equal(signedOutCal.isSignedIn, false);
  assert.equal(signedOutCal.totalStars, 0);
  for (const d of signedOutCal.days) {
    assert.equal(d.stars, 0);
  }

  // Signed-in 0* page + one-star / two-star days: only anchor class/aria marks completion.
  const signedInHtml = `
    <div class="user">liamstar97 <span class="star-count">3*</span></div>
    <pre class="calendar">
      ${mkDay(1, "calendar-day1 calendar-verycomplete", "Day 1, two stars")}
      ${mkDay(2, "calendar-day2 calendar-complete", "Day 2, one star")}
      ${mkDay(3, "calendar-day3", "Day 3")}
      ${mkDay(4, "calendar-day4", "Day 4")}
    </pre>
  `;
  const signedInCal = parseAocCalendar(signedInHtml, 2026);
  assert.equal(signedInCal.isSignedIn, true);
  assert.equal(signedInCal.totalStars, 3);
  assert.equal(signedInCal.days[0].stars, 2);
  assert.equal(signedInCal.days[1].stars, 1);
  assert.equal(signedInCal.days[2].stars, 0);
  assert.equal(signedInCal.days[3].stars, 0);
});

test("initialAocConnection starts in checking state", () => {
  const c = initialAocConnection(1000);
  assert.equal(c.kind, "checking");
  assert.equal(c.isSignedIn, false);
  assert.equal(c.checkedAt, 1000);
});

test("probeAocBridge detects outdated v0.1.9 extension, permissions missing, signed-out, and ready states", async () => {
  const outdated = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.9", aocPermission: true };
    throw new Error("Should not call " + op);
  }, 100);
  assert.equal(outdated.kind, "extension-outdated");
  assert.match(outdated.label, /v0\.1\.9/);
  assert.match(outdated.detail, new RegExp(AOC_MIN_BRIDGE_VERSION));

  const noPerm = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.10", aocPermission: false };
    throw new Error("Should not call " + op);
  }, 200);
  assert.equal(noPerm.kind, "permissions-missing");

  const signedOut = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.10", aocPermission: true };
    if (op === "aocStatus") return { isSignedIn: false, loginUrl: AOC_LOGIN_URL };
    throw new Error("Unexpected " + op);
  }, 300);
  assert.equal(signedOut.kind, "signed-out");
  assert.equal(signedOut.externalUrl, AOC_LOGIN_URL);
  assert.equal(signedOut.actionLabel, "Sign in to AoC");

  const ready = await probeAocBridge(async (op) => {
    if (op === "ping") return { version: "0.1.10", aocPermission: true, hasAocSessionCookie: true };
    if (op === "aocStatus") return { isSignedIn: true, username: "elf", stars: 6 };
    throw new Error("Unexpected " + op);
  }, 400);
  assert.equal(ready.kind, "ready");
  assert.equal(ready.isSignedIn, true);
  assert.equal(ready.username, "elf");
  assert.equal(ready.stars, 6);
  assert.match(ready.label, /6 stars/);
  assert.equal(canOpenAoc(outdated), false);
  assert.equal(canOpenAoc(noPerm), false);
  assert.equal(canOpenAoc(signedOut), true);
  assert.equal(canOpenAoc(ready), true);

});

test("watchAocLogin closes popup once AoC connection becomes ready", async () => {
  let closed = false;
  let calls = 0;
  await new Promise<void>((resolve) => {
    watchAocLogin({
      popup: { closed: false, close: () => { closed = true; resolve(); } },
      firstDelayMs: 5,
      intervalMs: 5,
      check: async () => {
        calls++;
        if (calls >= 2) {
          return {
            kind: "ready",
            bridgeReachable: true,
            isSignedIn: true,
            label: "Ready",
            detail: "ok",
            actionLabel: "Check",
            checkedAt: Date.now(),
          };
        }
        return initialAocConnection();
      },
    });
  });
  assert.equal(closed, true);
  assert.ok(calls >= 2);
});
