const ruleId = 1;
const aocRuleId = 2;
const scRuleId = 3;
const localLlmRuleIds = [4, 5, 6];
const ruleUpdateTimeoutMs = 5_000;
const extensionHost = /^(?:[a-p]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/;

export function judgeHeaderRule(endpoint, extensionId) {
  const match = /^\/problems\/([a-z0-9-]+)\/(interpret_solution|submit)\/$/.exec(endpoint);
  if (!match || !extensionHost.test(extensionId)) throw new Error('Unsupported judge header scope');
  return {
    id: ruleId,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'Origin', operation: 'set', value: 'https://leetcode.com' },
        { header: 'Referer', operation: 'set', value: `https://leetcode.com/problems/${match[1]}/` },
      ],
    },
    condition: {
      urlFilter: `|https://leetcode.com${endpoint}|`,
      initiatorDomains: [extensionId],
      requestMethods: ['post'],
      resourceTypes: ['xmlhttprequest'],
    },
  };
}

export function aocHeaderRule(endpoint, extensionId) {
  const match = /^\/2026\/day\/([1-9]|1\d|2[0-5])\/answer$/.exec(endpoint);
  if (!match || !extensionHost.test(extensionId)) throw new Error('Unsupported AoC header scope');
  return {
    id: aocRuleId,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'Origin', operation: 'set', value: 'https://adventofcode.com' },
        { header: 'Referer', operation: 'set', value: `https://adventofcode.com/2026/day/${match[1]}` },
      ],
    },
    condition: {
      urlFilter: `|https://adventofcode.com${endpoint}|`,
      initiatorDomains: [extensionId],
      requestMethods: ['post'],
      resourceTypes: ['xmlhttprequest'],
    },
  };
}

export function systemsCheckHeaderRule(endpoint, extensionId) {
  const match = /^\/missions\/([1-9]\d{0,3})\/parts\/([1-9]\d?)\/answer$/.exec(endpoint);
  if (!match || !extensionHost.test(extensionId)) throw new Error('Unsupported Systems Check header scope');
  return {
    id: scRuleId,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'Origin', operation: 'set', value: 'https://systemscheck.dev' },
        { header: 'Referer', operation: 'set', value: `https://systemscheck.dev/missions/${match[1]}` },
      ],
    },
    condition: {
      urlFilter: `|https://systemscheck.dev${endpoint}|`,
      initiatorDomains: [extensionId],
      requestMethods: ['post'],
      resourceTypes: ['xmlhttprequest'],
    },
  };
}

export function localLlmHeaderRules(extensionId) {
  if (!extensionHost.test(extensionId)) throw new Error('Unsupported local LLM header scope');
  const prefixes = ['|http://127.0.0.1^', '|http://localhost^', '|http://[::1]^'];
  return prefixes.map((urlFilter, idx) => ({
    id: localLlmRuleIds[idx],
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [{ header: 'Origin', operation: 'remove' }],
    },
    condition: {
      urlFilter,
      initiatorDomains: [extensionId],
      requestMethods: ['get', 'post'],
      resourceTypes: ['xmlhttprequest'],
    },
  }));
}

// One short-lived rule at a time, limited to our worker's exact judge URL.
// Requests from normal tabs and other extensions never match this initiator.
export class JudgeHeaders {
  constructor({ netRequest, extensionId, timeoutMs = ruleUpdateTimeoutMs }) {
    this.netRequest = netRequest;
    this.extensionId = extensionId;
    this.timeoutMs = timeoutMs;
    this.queue = Promise.resolve();
    this.localLlmRuleQueue = Promise.resolve();
    this.localLlmCount = 0;
    this.cleanupFailed = false;
  }

  // Chromium never settles this call when the extension loaded without the
  // request-rule permission. A stall must fail, not block every later request.
  async _updateRules(details) {
    let timer;
    const stalled = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(Object.assign(
          new Error("Your browser didn't respond while preparing the request. Turn Cue2Code Bridge off and on in your browser's extension settings, then try again."),
          { code: 'HEADER_RULES_STALLED' },
        )),
        this.timeoutMs,
      );
    });
    try {
      await Promise.race([this.netRequest.updateSessionRules(details), stalled]);
    } finally {
      clearTimeout(timer);
    }
  }

  _runScoped(targetRuleId, buildRule, send) {
    const execute = async () => {
      const rule = buildRule();
      // Replacing the fixed ID also clears a rule left by worker termination.
      await this._updateRules({ removeRuleIds: [targetRuleId], addRules: [rule] });
      try {
        return await send();
      } finally {
        // A cleanup failure must never hide an already received remote response.
        try {
          await this._updateRules({ removeRuleIds: [targetRuleId] });
          this.cleanupFailed = false;
        } catch {
          this.cleanupFailed = true;
        }
      }
    };
    const result = this.queue.then(execute, execute);
    this.queue = result.catch(() => {});
    return result;
  }

  run(endpoint, method, send) {
    if (method !== 'POST' || !/^\/problems\/[a-z0-9-]+\/(interpret_solution|submit)\/$/.test(endpoint)) {
      return send();
    }
    return this._runScoped(ruleId, () => judgeHeaderRule(endpoint, this.extensionId), send);
  }

  runAoc(endpoint, method, send) {
    if (method !== 'POST' || !/^\/2026\/day\/([1-9]|1\d|2[0-5])\/answer$/.test(endpoint)) {
      return send();
    }
    return this._runScoped(aocRuleId, () => aocHeaderRule(endpoint, this.extensionId), send);
  }

  runSystemsCheck(endpoint, method, send) {
    if (method !== 'POST' || !/^\/missions\/([1-9]\d{0,3})\/parts\/([1-9]\d?)\/answer$/.test(endpoint)) {
      return send();
    }
    return this._runScoped(scRuleId, () => systemsCheckHeaderRule(endpoint, this.extensionId), send);
  }

  async runLocalLlm(send) {
    const acquire = async () => {
      this.localLlmCount++;
      if (this.localLlmCount === 1) {
        const rules = localLlmHeaderRules(this.extensionId);
        try {
          await this._updateRules({ removeRuleIds: localLlmRuleIds, addRules: rules });
        } catch (err) {
          this.localLlmCount--;
          throw err;
        }
      }
    };
    const nextAcquire = this.localLlmRuleQueue.then(acquire, acquire);
    this.localLlmRuleQueue = nextAcquire.catch(() => {});
    await nextAcquire;

    try {
      return await send();
    } finally {
      const release = async () => {
        this.localLlmCount = Math.max(0, this.localLlmCount - 1);
        if (this.localLlmCount === 0) {
          try {
            await this._updateRules({ removeRuleIds: localLlmRuleIds });
            this.cleanupFailed = false;
          } catch {
            this.cleanupFailed = true;
          }
        }
      };
      const nextRelease = this.localLlmRuleQueue.then(release, release);
      this.localLlmRuleQueue = nextRelease.catch(() => {});
      await nextRelease;
    }
  }
}
