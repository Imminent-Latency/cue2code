import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractSystemsCheckCsrfToken,
  parseSystemsCheckMission,
  parseSystemsCheckMissionsPage,
  parseSystemsCheckStatus,
  parseSystemsCheckSubmitResponse,
} from "../spikes/leetcode/systemscheck-client.mjs";

const HOME_SIGNED_IN_HTML = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
  <head><title>Systems Check - Home</title></head>
  <body>
    <header>
      <nav>
        <ul id="nav-links" class="nav-links">
          <li class="nav-account">
            <button type="button" class="cmd nav-account-toggle" data-account-toggle aria-expanded="false">cadet: liamstar@gmail.com</button>
          </li>
        </ul>
      </nav>
    </header>
  </body>
</html>`;

const HOME_SIGNED_OUT_HTML = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
  <head><title>Systems Check - Home</title></head>
  <body>
    <header><nav><a href="/login">log in</a></nav></header>
  </body>
</html>`;

const MISSION_1_HTML = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
  <head><title>Systems Check - Mission 1: critical capacity</title></head>
  <body>
    <header>
      <button type="button" data-account-toggle>cadet: liamstar@gmail.com</button>
    </header>
    <main>
      <p class="mission-published">published 2026-07-19</p>
      <section id="part-1">
        <p class="mission-stat">part 1 // 159 of 259 cadets solved (61%)</p>
        <article class="mission-doc"><h1>critical capacity</h1>
<p>The Chief has attached <code>reactor-cell-safety-shutdown-logs.log</code>:</p>
<pre><code class="language-text">t=0 #0 disabled
t=1 #1 disabled
t=3 #0 enabled
t=9 #4 enabled
</code></pre>
        </article>
        <form id="submit-1" action="/missions/1/parts/1/answer" method="post" class="answer-form">
          <input type="hidden" name="csrf_token" value="5ee8cce0-0530-45bc-9ecc-7a58b6fcfab6" />
          <input type="text" name="answer" placeholder="answer" required />
          <button type="submit" class="cmd">transmit</button>
        </form>
      </section>
      <section id="part-2">
        <p class="mission-locked">part 2 locked // solve the previous part to unlock.</p>
      </section>
      <section id="part-3">
        <p class="mission-locked">part 3 locked // solve part 2 to unlock.</p>
      </section>
      <p><a class="cmd" href="/missions/1/input" target="_blank">view your input</a></p>
    </main>
  </body>
</html>`;

test("parseSystemsCheckStatus detects signed-in cadet identity and signed-out pages", () => {
  const signedIn = parseSystemsCheckStatus(HOME_SIGNED_IN_HTML);
  assert.equal(signedIn.isSignedIn, true);
  assert.equal(signedIn.username, "liamstar@gmail.com");
  assert.equal(signedIn.loginUrl, "https://systemscheck.dev/login");

  const signedOut = parseSystemsCheckStatus(HOME_SIGNED_OUT_HTML);
  assert.equal(signedOut.isSignedIn, false);
  assert.equal(signedOut.username, undefined);
});

test("parseSystemsCheckMissionsPage parses mission statuses and pagination links", () => {
  const pageHtml = `
    <button data-account-toggle>cadet: orion@ship.dev</button>
    <ul class="mission-list">
      <li class="mission-complete">
        <a href="/missions/1">
          <span>1 :: critical capacity</span>
          <span class="mission-status">2 / 2</span>
        </a>
      </li>
      <li class="mission-solved">
        <a href="/missions/2">
          <span>2 :: telemetry drift</span>
          <span class="mission-status">1 / 3</span>
        </a>
      </li>
      <li>
        <a>
          <span>3 :: antimatter valve</span>
          <span class="mission-status" data-countdown="2026-12-25T00:00:00Z">locked</span>
        </a>
      </li>
    </ul>
    <nav class="pagination">page 1 / 2 <a href="/missions?page=2">next</a></nav>
  `;
  const parsed = parseSystemsCheckMissionsPage(pageHtml);
  assert.equal(parsed.isSignedIn, true);
  assert.equal(parsed.username, "orion@ship.dev");
  assert.equal(parsed.page, 1);
  assert.equal(parsed.totalPages, 2);
  assert.equal(parsed.nextPage, 2);
  assert.deepEqual(parsed.missions, [
    {
      id: 1,
      title: "critical capacity",
      unlocked: true,
      solved: true,
      complete: true,
      score: 2,
      maxScore: 2,
      statusText: "2 / 2",
    },
    {
      id: 2,
      title: "telemetry drift",
      unlocked: true,
      solved: true,
      complete: false,
      score: 1,
      maxScore: 3,
      statusText: "1 / 3",
    },
    {
      id: 3,
      title: "antimatter valve",
      unlocked: false,
      solved: false,
      complete: false,
      statusText: "locked",
      unlockAt: "2026-12-25T00:00:00Z",
    },
  ]);
});

test("parseSystemsCheckMission handles Starship Orion 1..N parts, extracts examples, and withholds CSRF tokens", () => {
  const mission = parseSystemsCheckMission(MISSION_1_HTML, 1);
  assert.equal(mission.mission, 1);
  assert.equal(mission.title, "critical capacity");
  assert.equal(mission.publishedDate, "2026-07-19");
  assert.equal(mission.isSignedIn, true);
  assert.equal(mission.username, "liamstar@gmail.com");
  assert.equal(mission.hasInputLink, true);
  assert.equal(mission.parts.length, 3);

  assert.equal(mission.parts[0].part, 1);
  assert.equal(mission.parts[0].locked, false);
  assert.equal(mission.parts[0].solved, false);
  assert.equal(mission.parts[0].hasSubmitForm, true);
  assert.equal(
    mission.parts[0].statText,
    "part 1 // 159 of 259 cadets solved (61%)",
  );
  assert.equal(mission.parts[1].locked, true);
  assert.match(mission.parts[1].lockedMessage ?? "", /part 2 locked/);
  assert.equal(mission.parts[2].locked, true);

  assert.deepEqual(mission.examples, [
    {
      id: "ex-1",
      label: "Example 1",
      input: "t=0 #0 disabled\nt=1 #1 disabled\nt=3 #0 enabled\nt=9 #4 enabled",
    },
  ]);

  assert.equal(
    JSON.stringify(mission).includes("5ee8cce0-0530-45bc-9ecc-7a58b6fcfab6"),
    false,
  );
  assert.equal(
    extractSystemsCheckCsrfToken(MISSION_1_HTML, 1, 1),
    "5ee8cce0-0530-45bc-9ecc-7a58b6fcfab6",
  );
});

test("parseSystemsCheckSubmitResponse classifies correct, wrong, rate-limited, already-solved, and signed-out", () => {
  const correctHtml = `
    <button data-account-toggle>cadet: liamstar@gmail.com</button>
    <div class="toast toast-success">Correct transmission! Part 2 unlocked.</div>
    <section id="part-1" class="mission-solved"><article class="mission-doc"><h1>critical capacity</h1></article></section>
    <section id="part-2"><article class="mission-doc"><p>Part 2</p></article></section>
  `;
  assert.equal(parseSystemsCheckSubmitResponse(correctHtml, 1, 1).verdict, "correct");

  const wrongHtml = `
    <button data-account-toggle>cadet: liamstar@gmail.com</button>
    <div class="toast toast-error">Answer incorrect, try again.</div>
    <section id="part-1"><article class="mission-doc"><h1>critical capacity</h1></article>
      <form id="submit-1" action="/missions/1/parts/1/answer" method="post"></form>
    </section>
  `;
  assert.equal(parseSystemsCheckSubmitResponse(wrongHtml, 1, 1).verdict, "wrong");

  const rateLimitedHtml = `
    <button data-account-toggle>cadet: liamstar@gmail.com</button>
    <div class="toast">Rate limit active: please wait 18 seconds.</div>
    <section id="part-1"><article class="mission-doc"><h1>critical capacity</h1></article></section>
  `;
  const rl = parseSystemsCheckSubmitResponse(rateLimitedHtml, 1, 1);
  assert.equal(rl.verdict, "rate-limited");
  assert.equal(rl.waitSeconds, 18);

  const alreadySolvedHtml = `
    <button data-account-toggle>cadet: liamstar@gmail.com</button>
    <div class="toast">Part 1 already solved.</div>
    <section id="part-1"><article class="mission-doc"><h1>critical capacity</h1></article></section>
  `;
  assert.equal(
    parseSystemsCheckSubmitResponse(alreadySolvedHtml, 1, 1).verdict,
    "already-solved",
  );

  const signedOutHtml = `<article class="mission-doc"><h1>critical capacity</h1></article>`;
  assert.equal(
    parseSystemsCheckSubmitResponse(signedOutHtml, 1, 1).verdict,
    "signed-out",
  );
});
