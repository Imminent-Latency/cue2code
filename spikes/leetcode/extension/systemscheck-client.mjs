export const SYSTEMS_CHECK_ORIGIN = 'https://systemscheck.dev';
export const SYSTEMS_CHECK_LOGIN_URL = 'https://systemscheck.dev/login';
const MAX_MISSIONS_PAGES = 20;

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

/**
 * Parse signed-in cadet identity from Systems Check HTML.
 * @param {string} html
 */
export function parseSystemsCheckStatus(html) {
  const src = String(html ?? '');
  const toggleMatch = /<button\b[^>]*data-account-toggle[^>]*>([\s\S]*?)<\/button>/i.exec(src);
  const hasLogoutForm = /<form\b[^>]*action="\/logout"[^>]*>/i.test(src);
  const isSignedIn = Boolean(toggleMatch || hasLogoutForm);

  let username;
  if (toggleMatch) {
    const raw = stripTags(toggleMatch[1]).replace(/\s+/g, ' ').trim();
    const cleaned = raw.replace(/^cadet:\s*/i, '').trim();
    if (cleaned) username = cleaned;
  }

  return {
    isSignedIn,
    ...(username ? { username } : {}),
    loginUrl: SYSTEMS_CHECK_LOGIN_URL,
  };
}

/**
 * Extract candidate example blocks from Systems Check mission HTML.
 * Preserves leading whitespace on lines and trims trailing newlines.
 * @param {string} html
 * @returns {Array<{ id: string, label: string, input: string }>}
 */
export function extractSystemsCheckExamples(html) {
  if (!html) return [];
  const examples = [];
  const seen = new Set();
  const blockRe = /<pre\b[^>]*><code\b[^>]*>([\s\S]*?)<\/code><\/pre>/gi;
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
 * Parse a paginated `/missions` HTML page from systemscheck.dev.
 * @param {string} html
 */
export function parseSystemsCheckMissionsPage(html) {
  const status = parseSystemsCheckStatus(html);
  const missions = [];
  const seen = new Set();

  const listMatch = /<ul\b[^>]*class="[^"]*\bmission-list\b[^"]*"[^>]*>([\s\S]*?)<\/ul>/i.exec(html);
  const listHtml = listMatch ? listMatch[1] : html;
  const itemRe = /<li\b([^>]*)>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = itemRe.exec(listHtml)) !== null) {
    const liAttrs = match[1] || '';
    const inner = match[2] || '';
    const linkMatch = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(inner);
    if (!linkMatch) continue;

    const aAttrs = linkMatch[1] || '';
    const aInner = linkMatch[2] || '';
    const hrefMatch = /\bhref="\/missions\/(\d+)"/i.exec(aAttrs);

    const spanMatches = [...aInner.matchAll(/<span\b([^>]*)>([\s\S]*?)<\/span>/gi)];
    const titleRaw = stripTags(spanMatches[0]?.[2] ?? aInner).replace(/\s+/g, ' ').trim();
    const idPrefixMatch = /^(\d+)\s*::\s*(.+)$/.exec(titleRaw);

    const id = hrefMatch
      ? Number.parseInt(hrefMatch[1], 10)
      : idPrefixMatch
        ? Number.parseInt(idPrefixMatch[1], 10)
        : Number.NaN;
    if (!Number.isInteger(id) || id < 1 || id > 999 || seen.has(id)) continue;
    seen.add(id);

    const title = idPrefixMatch ? idPrefixMatch[2].trim() : titleRaw || `Mission ${id}`;

    let statusText = '';
    let unlockAt;
    for (const sp of spanMatches) {
      const spAttrs = sp[1] || '';
      if (/\bmission-status\b/i.test(spAttrs)) {
        statusText = stripTags(sp[2]).replace(/\s+/g, ' ').trim();
        const countdownMatch = /\bdata-countdown="([^"]+)"/i.exec(spAttrs);
        if (countdownMatch) unlockAt = decodeHtmlEntities(countdownMatch[1].trim());
        break;
      }
    }

    const scoreMatch = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/.exec(statusText);
    const score = scoreMatch ? Number.parseFloat(scoreMatch[1]) : undefined;
    const maxScore = scoreMatch ? Number.parseFloat(scoreMatch[2]) : undefined;

    const combinedAttrs = `${liAttrs} ${aAttrs}`;
    const complete =
      /\bmission-complete\b/i.test(combinedAttrs) ||
      (score !== undefined && maxScore !== undefined && maxScore > 0 && score >= maxScore);
    const solved =
      complete ||
      /\bmission-solved\b/i.test(combinedAttrs) ||
      (score !== undefined && score > 0);

    const unlocked = Boolean(hrefMatch);
    missions.push({
      id,
      title,
      unlocked,
      solved: unlocked ? solved : false,
      complete: unlocked ? complete : false,
      ...(score !== undefined ? { score } : {}),
      ...(maxScore !== undefined ? { maxScore } : {}),
      statusText,
      ...(unlockAt ? { unlockAt } : {}),
    });
  }

  let page = 1;
  let totalPages = 1;
  let nextPage;
  const navMatch = /<nav\b[^>]*class="[^"]*\bpagination\b[^"]*"[^>]*>([\s\S]*?)<\/nav>/i.exec(html);
  if (navMatch) {
    const navHtml = navMatch[1];
    const pageOfMatch = /page\s+(\d+)\s*\/\s*(\d+)/i.exec(stripTags(navHtml));
    if (pageOfMatch) {
      page = Number.parseInt(pageOfMatch[1], 10) || 1;
      totalPages = Number.parseInt(pageOfMatch[2], 10) || 1;
    }
    const nextMatch = /<a\b[^>]*href="\/missions\?page=(\d+)"[^>]*>\s*next/i.exec(navHtml);
    if (nextMatch) {
      const candidate = Number.parseInt(nextMatch[1], 10);
      if (Number.isInteger(candidate) && candidate > page) {
        nextPage = candidate;
      }
    }
  }

  return {
    ...status,
    missions,
    page,
    totalPages,
    ...(nextPage !== undefined ? { nextPage } : {}),
    fetchedAt: Date.now(),
  };
}

function parseCsrfToken(formHtml) {
  const inputMatch =
    /<input\b[^>]*name="csrf_token"[^>]*value="([^"]+)"/i.exec(formHtml) ||
    /<input\b[^>]*value="([^"]+)"[^>]*name="csrf_token"/i.exec(formHtml);
  return inputMatch ? decodeHtmlEntities(inputMatch[1]) : undefined;
}

function parseMissionSections(html, missionId, isSignedIn) {
  const parts = [];
  const csrfTokens = {};
  const sectionRe = /<section\b[^>]*id="part-(\d+)"[^>]*>([\s\S]*?)<\/section>/gi;
  let match;
  while ((match = sectionRe.exec(html)) !== null) {
    const partNum = Number.parseInt(match[1], 10);
    if (!Number.isInteger(partNum) || partNum < 1 || partNum > 20) continue;
    const body = match[2] || '';

    const statMatch = /<p\b[^>]*class="[^"]*\bmission-stat\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(body);
    const statText = statMatch ? stripTags(statMatch[1]).replace(/\s+/g, ' ').trim() : undefined;

    const lockedMatch = /<p\b[^>]*class="[^"]*\bmission-locked\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(body);
    const docMatch = /<article\b[^>]*class="[^"]*\bmission-doc\b[^"]*"[^>]*>([\s\S]*?)<\/article>/i.exec(body);

    const docHtml = docMatch ? `<article class="mission-doc">${docMatch[1]}</article>` : undefined;
    const locked = Boolean(lockedMatch && !docHtml);
    const lockedMessage = lockedMatch ? stripTags(lockedMatch[1]).replace(/\s+/g, ' ').trim() : undefined;

    const formRe = new RegExp(
      `<form\\b[^>]*id="submit-${partNum}"[^>]*action="/missions/${missionId}/parts/${partNum}/answer"[^>]*>([\\s\\S]*?)<\\/form>`,
      'i',
    );
    const altFormRe = new RegExp(
      `<form\\b[^>]*action="/missions/${missionId}/parts/${partNum}/answer"[^>]*>([\\s\\S]*?)<\\/form>`,
      'i',
    );
    const formMatch = formRe.exec(body) || altFormRe.exec(body);
    const hasSubmitForm = Boolean(formMatch);
    const csrfToken = formMatch ? parseCsrfToken(formMatch[1]) : undefined;
    if (csrfToken) csrfTokens[partNum] = csrfToken;

    let solvedAnswer;
    const ansMatch =
      /<p\b[^>]*class="[^"]*\b(?:mission-answer|answer-solved)\b[^"]*"[^>]*>[\s\S]*?<code>([\s\S]*?)<\/code>/i.exec(body) ||
      /answer(?:\s+was|\s+accepted|\s*:)[\s\S]{0,40}<code>([\s\S]*?)<\/code>/i.exec(body);
    if (ansMatch) {
      solvedAnswer = stripTags(ansMatch[1]).trim() || undefined;
    }

    const solved =
      Boolean(isSignedIn) &&
      !locked &&
      Boolean(docHtml) &&
      (!hasSubmitForm || /\bmission-solved\b/i.test(body) || Boolean(solvedAnswer));

    parts.push({
      part: partNum,
      ...(docHtml ? { html: docHtml } : {}),
      ...(statText ? { statText } : {}),
      locked,
      ...(lockedMessage ? { lockedMessage } : {}),
      solved,
      ...(solvedAnswer ? { solvedAnswer } : {}),
      hasSubmitForm,
    });
  }

  if (parts.length === 0) {
    const docMatch = /<article\b[^>]*class="[^"]*\bmission-doc\b[^"]*"[^>]*>([\s\S]*?)<\/article>/i.exec(html);
    if (docMatch) {
      parts.push({
        part: 1,
        html: `<article class="mission-doc">${docMatch[1]}</article>`,
        locked: false,
        solved: false,
        hasSubmitForm: false,
      });
    }
  }

  parts.sort((a, b) => a.part - b.part);
  return { parts, csrfTokens };
}

/**
 * Parse a `/missions/{id}` HTML page from systemscheck.dev.
 * Never persists raw CSRF tokens in the returned mission object.
 * @param {string} html
 * @param {number} missionId
 */
export function parseSystemsCheckMission(html, missionId) {
  const status = parseSystemsCheckStatus(html);
  const { parts } = parseMissionSections(html, missionId, status.isSignedIn);

  const publishedMatch = /<p\b[^>]*class="[^"]*\bmission-published\b[^"]*"[^>]*>\s*published\s+([^<]+)<\/p>/i.exec(html);
  const publishedDate = publishedMatch ? stripTags(publishedMatch[1]).trim() : undefined;

  const part1Html = parts.find((p) => p.html)?.html ?? '';
  const h1Match = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(part1Html);
  const pageTitleMatch = /<title>\s*Systems Check\s*-\s*Mission\s+\d+\s*:\s*([\s\S]*?)<\/title>/i.exec(html);
  const title = h1Match
    ? stripTags(h1Match[1]).trim()
    : pageTitleMatch
      ? stripTags(pageTitleMatch[1]).trim()
      : `Mission ${missionId}`;

  const inputLinkRe = new RegExp(`href="/missions/${missionId}/input"`, 'i');
  const hasInputLink = inputLinkRe.test(html);

  const combinedDocHtml = parts.map((p) => p.html ?? '').join('\n');
  const examples = extractSystemsCheckExamples(combinedDocHtml);

  return {
    mission: missionId,
    title,
    ...(publishedDate ? { publishedDate } : {}),
    isSignedIn: status.isSignedIn,
    ...(status.username ? { username: status.username } : {}),
    parts,
    hasInputLink,
    examples,
    fetchedAt: Date.now(),
  };
}

/**
 * Extract the CSRF token for a specific mission part submit form.
 * Kept separate so tokens never ride into stored/cached mission payloads.
 * @param {string} html
 * @param {number} missionId
 * @param {number} part
 * @returns {string | undefined}
 */
export function extractSystemsCheckCsrfToken(html, missionId, part) {
  const status = parseSystemsCheckStatus(html);
  const { csrfTokens } = parseMissionSections(html, missionId, status.isSignedIn);
  return csrfTokens[part];
}

/**
 * Parse the post-redirect HTML response after POST `/missions/{id}/parts/{part}/answer`.
 * @param {string} html
 * @param {number} missionId
 * @param {number} part
 */
export function parseSystemsCheckSubmitResponse(html, missionId, part) {
  const mission = parseSystemsCheckMission(html, missionId);

  const toastMatch = /<([a-z0-9]+)\b[^>]*class="([^"]*\btoast\b[^"]*)"[^>]*>([\s\S]*?)<\/\1>/i.exec(html);
  const toastClass = toastMatch?.[2] ?? '';
  const toastText = toastMatch ? stripTags(toastMatch[3]).replace(/\s+/g, ' ').trim() : '';

  const targetPart = mission.parts.find((p) => p.part === part);
  const nextPart = mission.parts.find((p) => p.part === part + 1);

  let verdict = 'unknown';
  let waitSeconds;
  let message = toastText;

  if (!mission.isSignedIn) {
    verdict = 'signed-out';
    if (!message) message = 'Sign in to Systems Check in this browser before transmitting answers.';
  } else if (/too fast|wait|cooldown|rate limit|slow down/i.test(toastText)) {
    verdict = 'rate-limited';
    const secMatch = /(\d+)\s*s(?:econds?)?/i.exec(toastText);
    if (secMatch) waitSeconds = Number.parseInt(secMatch[1], 10);
  } else if (/already solved|already completed|already submitted/i.test(toastText)) {
    verdict = 'already-solved';
  } else if (
    !/\btoast-error\b/i.test(toastClass) &&
    !/\b(?:incorrect|wrong|not right|mismatch|invalid|try again)\b/i.test(toastText) &&
    (/\btoast-success\b/i.test(toastClass) ||
      /\b(?:correct|accepted|verified|solved|well done)\b|transmitted.*success/i.test(toastText) ||
      targetPart?.solved === true ||
      Boolean(nextPart && !nextPart.locked))
  ) {
    verdict = 'correct';
    if (!message) message = `Part ${part} answer accepted.`;
  } else if (
    /\btoast-error\b/i.test(toastClass) ||
    /\b(?:incorrect|wrong|not right|mismatch|invalid|try again)\b/i.test(toastText) ||
    (targetPart && targetPart.hasSubmitForm && !targetPart.solved)
  ) {
    verdict = 'wrong';
    if (!message) message = `Incorrect answer for part ${part}.`;
  } else if (!message) {
    message = `Submitted answer for part ${part}.`;
  }

  return {
    missionId,
    part,
    verdict,
    message,
    ...(waitSeconds !== undefined ? { waitSeconds } : {}),
    mission,
    submittedAt: Date.now(),
  };
}

function validateMissionId(mission) {
  if (!Number.isInteger(mission) || mission < 1 || mission > 999) {
    throw Object.assign(new Error('Invalid Systems Check mission number.'), { status: 400 });
  }
}

function validatePartNumber(part) {
  if (!Number.isInteger(part) || part < 1 || part > 20) {
    throw Object.assign(new Error('Invalid Systems Check part number.'), { status: 400 });
  }
}

function validateAnswer(answer) {
  if (typeof answer !== 'string') {
    throw Object.assign(new Error('Enter an answer to transmit.'), { status: 400 });
  }
  const trimmed = answer.trim();
  if (!trimmed || trimmed.length > 500 || /[\r\n]/.test(trimmed)) {
    throw Object.assign(new Error('Answer must be a single line between 1 and 500 characters.'), {
      status: 400,
    });
  }
  return trimmed;
}

export class SystemsCheckClient {
  constructor(session) {
    this.session = session;
  }

  async status() {
    const html = await this.session.requestText('/');
    const parsed = parseSystemsCheckStatus(html);
    return {
      ...parsed,
      state: parsed.isSignedIn ? 'ready' : 'signed-out',
    };
  }

  async missions() {
    const byId = new Map();
    let firstMeta;
    let nextPath = '/missions';
    for (let i = 0; i < MAX_MISSIONS_PAGES && nextPath; i++) {
      const html = await this.session.requestText(nextPath);
      const parsed = parseSystemsCheckMissionsPage(html);
      if (!firstMeta) firstMeta = parsed;
      for (const m of parsed.missions) {
        if (!byId.has(m.id)) byId.set(m.id, m);
      }
      if (parsed.nextPage && parsed.nextPage > parsed.page && parsed.nextPage <= MAX_MISSIONS_PAGES) {
        nextPath = `/missions?page=${parsed.nextPage}`;
      } else {
        nextPath = null;
      }
    }
    const missions = [...byId.values()].sort((a, b) => a.id - b.id);
    return {
      isSignedIn: Boolean(firstMeta?.isSignedIn),
      ...(firstMeta?.username ? { username: firstMeta.username } : {}),
      loginUrl: SYSTEMS_CHECK_LOGIN_URL,
      missions,
      fetchedAt: Date.now(),
    };
  }

  async mission(missionId) {
    validateMissionId(missionId);
    const html = await this.session.requestText(`/missions/${missionId}`);
    return parseSystemsCheckMission(html, missionId);
  }

  async input(missionId) {
    validateMissionId(missionId);
    return this.session.requestText(`/missions/${missionId}/input`, { authenticated: true });
  }

  async submit(missionId, part, answer) {
    validateMissionId(missionId);
    validatePartNumber(part);
    const trimmed = validateAnswer(answer);

    const pageHtml = await this.session.requestText(`/missions/${missionId}`, { authenticated: true });
    const current = parseSystemsCheckMission(pageHtml, missionId);
    if (!current.isSignedIn) {
      const err = new Error('Sign in to Systems Check in this browser first.');
      err.code = 'SIGNED_OUT';
      throw err;
    }

    const csrfToken = extractSystemsCheckCsrfToken(pageHtml, missionId, part);
    const targetPart = current.parts.find((p) => p.part === part);
    if (!csrfToken) {
      if (targetPart?.solved) {
        return {
          missionId,
          part,
          answer: trimmed,
          verdict: 'already-solved',
          message: `Part ${part} is already solved.`,
          mission: current,
          submittedAt: Date.now(),
        };
      }
      if (targetPart?.locked || !targetPart) {
        throw Object.assign(new Error(`Part ${part} is locked until the previous part is solved.`), {
          status: 400,
        });
      }
      throw Object.assign(new Error('Could not find submission token on Systems Check mission page.'), {
        status: 400,
      });
    }

    const formBody = new URLSearchParams({
      csrf_token: csrfToken,
      answer: trimmed,
    }).toString();

    const responseHtml = await this.session.requestText(`/missions/${missionId}/parts/${part}/answer`, {
      method: 'POST',
      formBody,
      authenticated: true,
    });

    return {
      answer: trimmed,
      ...parseSystemsCheckSubmitResponse(responseHtml, missionId, part),
    };
  }
}
