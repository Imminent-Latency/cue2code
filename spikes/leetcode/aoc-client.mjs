export const AOC_YEAR = 2026;
export const AOC_ORIGIN = 'https://adventofcode.com';
export const AOC_LOGIN_URL = 'https://adventofcode.com/2026/auth/login';
export const AOC_DEFAULT_DAYS = 12;

const NAMED_ENTITIES = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/**
 * Decode common HTML entities without relying on DOM APIs (safe in MV3 workers & Node).
 * @param {string} str
 * @returns {string}
 */
export function decodeHtmlEntities(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos|nbsp);/g, (full, entity) => {
    const lower = entity.toLowerCase();
    if (lower in NAMED_ENTITIES) return NAMED_ENTITIES[lower];
    if (lower.startsWith('#x')) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (lower.startsWith('#')) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return full;
  });
}

function stripTags(html) {
  return decodeHtmlEntities(String(html ?? '').replace(/<[^>]+>/g, ''));
}

function parseUserHeader(html) {
  const match = /<div class="user">([\s\S]*?)<\/div>/i.exec(html);
  if (!match) return { isSignedIn: false, username: undefined, totalStars: undefined };
  const inner = match[1];
  const starMatch = /<span class="star-count">\s*(\d+)\*\s*<\/span>/i.exec(inner);
  const nameRaw = inner.replace(/<span class="star-count">[\s\S]*?<\/span>/i, '').trim();
  const username = stripTags(nameRaw).trim() || undefined;
  const totalStars = starMatch ? Number.parseInt(starMatch[1], 10) : 0;
  return { isSignedIn: true, username, totalStars };
}

/**
 * Parse the Advent of Code calendar page HTML for a given year.
 * @param {string} html
 * @param {number} [year=2026]
 */
export function parseAocCalendar(html, year = AOC_YEAR) {
  const user = parseUserHeader(html);
  const dayMap = new Map();
  let maxFoundDay = 0;

  const dayLinkRe = new RegExp(
    `<a\\b([^>]*href="/${year}/day/(\\d+)"[^>]*)>([\\s\\S]*?)<\\/a>`,
    'gi',
  );
  let match;
  while ((match = dayLinkRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    const dayNum = Number.parseInt(match[2], 10);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 25) continue;
    maxFoundDay = Math.max(maxFoundDay, dayNum);

    // Advent of Code renders hidden calendar-mark-* spans on every unlocked day link;
    // actual completion is indicated only by classes/aria-label on the <a> element itself.
    let stars = 0;
    if (
      /\bcalendar-verycomplete\b/i.test(attrs) ||
      /\btwo stars\b/i.test(attrs)
    ) {
      stars = 2;
    } else if (
      /\bcalendar-complete\b/i.test(attrs) ||
      /\bone star\b/i.test(attrs)
    ) {
      stars = 1;
    }
    const existing = dayMap.get(dayNum);
    dayMap.set(dayNum, Math.max(existing ?? 0, stars));
  }

  // Also detect any locked day markers (e.g. calendar-day12) to capture total day count.
  const lockedDayRe = /class="[^"]*\bcalendar-day(\d+)\b[^"]*"/gi;
  while ((match = lockedDayRe.exec(html)) !== null) {
    const d = Number.parseInt(match[1], 10);
    if (Number.isInteger(d) && d >= 1 && d <= 25) {
      maxFoundDay = Math.max(maxFoundDay, d);
    }
  }

  const totalDays = Math.min(25, Math.max(AOC_DEFAULT_DAYS, maxFoundDay));
  const days = [];
  for (let d = 1; d <= totalDays; d++) {
    const unlocked = dayMap.has(d);
    days.push({
      day: d,
      unlocked,
      stars: unlocked ? dayMap.get(d) : 0,
    });
  }

  const etaMatch = /var\s+server_eta\s*=\s*(\d+)\s*;/.exec(html);
  const keyMatch = new RegExp(`var\\s+key\\s*=\\s*"${year}-(\\d+)-`).exec(html);
  const nextUnlockEtaSeconds = etaMatch ? Number.parseInt(etaMatch[1], 10) : undefined;
  const nextUnlockDay = keyMatch ? Number.parseInt(keyMatch[1], 10) : undefined;

  const computedStars = days.reduce((sum, d) => sum + d.stars, 0);
  const totalStars = user.isSignedIn ? (user.totalStars ?? computedStars) : 0;

  return {
    year,
    isSignedIn: user.isSignedIn,
    username: user.username,
    totalStars,
    totalDays,
    days,
    ...(nextUnlockDay !== undefined ? { nextUnlockDay } : {}),
    ...(nextUnlockEtaSeconds !== undefined ? { nextUnlockEtaSeconds } : {}),
    fetchedAt: Date.now(),
  };
}

/**
 * Extract candidate example code blocks from AoC description HTML.
 * Preserves leading whitespace on lines and trims only trailing blank lines/newlines.
 * @param {string} html
 * @returns {Array<{ id: string, label: string, input: string }>}
 */
export function extractAocExamples(html) {
  if (!html) return [];
  const examples = [];
  const seen = new Set();
  const blockRe = /<pre><code>([\s\S]*?)<\/code><\/pre>/gi;
  let match;
  while ((match = blockRe.exec(html)) !== null) {
    const rawText = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ''));
    const normalized = rawText.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    if (!normalized.trim()) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    examples.push({
      id: `ex-${examples.length + 1}`,
      label: `Example ${examples.length + 1}`,
      input: normalized,
    });
    if (examples.length >= 10) break;
  }
  return examples;
}

/**
 * Parse an Advent of Code day page HTML.
 * @param {string} html
 * @param {number} day
 * @param {number} [year=2026]
 */
export function parseAocDay(html, day, year = AOC_YEAR) {
  const user = parseUserHeader(html);
  const articles = [];
  const articleRe = /<article\b[^>]*class="[^"]*\bday-desc\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
  let match;
  while ((match = articleRe.exec(html)) !== null) {
    articles.push(match[1]);
  }

  const part1Raw = articles[0] ?? '';
  const part2Raw = articles[1] ?? undefined;

  const titleMatch = /<h2[^>]*>\s*---\s*Day\s+\d+:\s*([\s\S]*?)\s*---\s*<\/h2>/i.exec(part1Raw);
  const title = titleMatch ? stripTags(titleMatch[1]).trim() : `Day ${day}`;

  const part1Html = part1Raw ? `<article class="day-desc">${part1Raw}</article>` : '';
  const part2Html = part2Raw ? `<article class="day-desc">${part2Raw}</article>` : undefined;

  const answerMatches = [];
  const ansRe = /<p>Your puzzle answer was <code>([\s\S]*?)<\/code>\.<\/p>/gi;
  while ((match = ansRe.exec(html)) !== null) {
    answerMatches.push(stripTags(match[1]).trim());
  }

  const solvedAnswers = {};
  if (answerMatches[0] !== undefined) solvedAnswers.part1 = answerMatches[0];
  if (answerMatches[1] !== undefined) solvedAnswers.part2 = answerMatches[1];

  let stars = 0;
  if (solvedAnswers.part2 !== undefined || /Both parts of this puzzle are complete/i.test(html)) {
    stars = 2;
  } else if (
    solvedAnswers.part1 !== undefined ||
    part2Html !== undefined ||
    /The first half of this puzzle is complete/i.test(html)
  ) {
    stars = 1;
  }

  const examples = extractAocExamples(part1Html + '\n' + (part2Html ?? ''));

  return {
    year,
    day,
    title,
    part1Html,
    ...(part2Html ? { part2Html } : {}),
    stars,
    solvedAnswers,
    examples,
    isSignedIn: user.isSignedIn,
    username: user.username,
    fetchedAt: Date.now(),
  };
}

/**
 * Parse an Advent of Code answer submission response HTML.
 * @param {string} html
 * @param {{ year: number, day: number, level: 1 | 2, answer: string }} meta
 */
export function parseAocSubmitResponse(html, { year, day, level, answer }) {
  const articleMatch = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  const mainMatch = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html);
  const rawSegment = articleMatch?.[1] ?? mainMatch?.[1] ?? html;

  const cleanedHtml = rawSegment.replace(
    /<a\b[^>]*href="[^"]*"[^>]*>\s*\[Return to Day \d+\]\s*<\/a>/gi,
    '',
  );
  const message = stripTags(cleanedHtml).replace(/\s+/g, ' ').trim();

  let verdict = 'unknown';
  let waitSeconds;

  if (/That's the right answer!/i.test(message)) {
    verdict = 'correct';
  } else if (/You don't seem to be solving the right level|Did you already complete it/i.test(message)) {
    verdict = 'already-solved';
  } else if (/your answer is too low/i.test(message)) {
    verdict = 'too-low';
  } else if (/your answer is too high/i.test(message)) {
    verdict = 'too-high';
  } else if (/That's not the right answer/i.test(message)) {
    verdict = 'wrong';
  } else if (/You gave an answer too recently/i.test(message)) {
    verdict = 'rate-limited';
    const msMatch = /(\d+)\s*m\s*(\d+)\s*s/i.exec(message);
    const minOnlyMatch = /(\d+)\s*minutes?/i.exec(message);
    const secOnlyMatch = /(\d+)\s*s(?:econds?)?/i.exec(message);
    if (msMatch) {
      waitSeconds = Number.parseInt(msMatch[1], 10) * 60 + Number.parseInt(msMatch[2], 10);
    } else if (minOnlyMatch) {
      waitSeconds = Number.parseInt(minOnlyMatch[1], 10) * 60;
    } else if (secOnlyMatch) {
      waitSeconds = Number.parseInt(secOnlyMatch[1], 10);
    } else if (/one minute/i.test(message)) {
      waitSeconds = 60;
    }
  }

  return {
    year,
    day,
    level,
    answer,
    verdict,
    message,
    ...(waitSeconds !== undefined ? { waitSeconds } : {}),
    submittedAt: Date.now(),
  };
}

function validateYear(year) {
  if (year !== AOC_YEAR) {
    throw Object.assign(new Error('Only Advent of Code 2026 is supported.'), { status: 400 });
  }
}

function validateDay(day) {
  if (!Number.isInteger(day) || day < 1 || day > 25) {
    throw Object.assign(new Error('Invalid Advent of Code day.'), { status: 400 });
  }
}

function validateLevel(level) {
  if (level !== 1 && level !== 2) {
    throw Object.assign(new Error('Puzzle part must be 1 or 2.'), { status: 400 });
  }
}

function validateAnswer(answer) {
  if (typeof answer !== 'string') {
    throw Object.assign(new Error('Enter an answer to submit.'), { status: 400 });
  }
  const trimmed = answer.trim();
  if (!trimmed || trimmed.length > 500 || /[\r\n]/.test(trimmed)) {
    throw Object.assign(new Error('Answer must be a single line between 1 and 500 characters.'), {
      status: 400,
    });
  }
  return trimmed;
}

export class AocClient {
  constructor(session) {
    this.session = session;
  }

  async status() {
    const html = await this.session.requestText(`/${AOC_YEAR}`);
    const parsed = parseAocCalendar(html, AOC_YEAR);
    return {
      isSignedIn: parsed.isSignedIn,
      username: parsed.username,
      stars: parsed.totalStars,
      state: parsed.isSignedIn ? 'ready' : 'signed-out',
      loginUrl: AOC_LOGIN_URL,
    };
  }

  async calendar(year = AOC_YEAR) {
    validateYear(year);
    const html = await this.session.requestText(`/${year}`);
    return parseAocCalendar(html, year);
  }

  async day(year = AOC_YEAR, day) {
    validateYear(year);
    validateDay(day);
    const html = await this.session.requestText(`/${year}/day/${day}`);
    return parseAocDay(html, day, year);
  }

  async input(year = AOC_YEAR, day) {
    validateYear(year);
    validateDay(day);
    return this.session.requestText(`/${year}/day/${day}/input`, { authenticated: true });
  }

  async submit(year = AOC_YEAR, day, level, answer) {
    validateYear(year);
    validateDay(day);
    validateLevel(level);
    const trimmed = validateAnswer(answer);
    const formBody = new URLSearchParams({ level: String(level), answer: trimmed }).toString();
    const html = await this.session.requestText(`/${year}/day/${day}/answer`, {
      method: 'POST',
      formBody,
      authenticated: true,
    });
    return parseAocSubmitResponse(html, { year, day, level, answer: trimmed });
  }
}
