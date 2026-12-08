import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ENGINE_IDLE_COOLDOWN_MS,
  ENGINE_RESUME_MAX_AGE_MS,
  ENGINE_VERIFY_AWAY_MS,
  EngineLifecycleController,
  type ManagedCodingEngine,
} from "../lib/engine-lifecycle";
import type { LanguageId } from "../lib/languages";

type FakeEngine = ManagedCodingEngine & {
  prepareCalls: number;
  verifyCalls: Array<{ force?: boolean; maxAgeMs?: number }>;
  cooldownCalls: Array<number | undefined>;
  errored: boolean;
  ready: boolean;
  state: string;
};

function makeFakeEngine(initialState = "Not loaded"): FakeEngine {
  const eng: FakeEngine = {
    ready: initialState === "ready",
    state: initialState,
    errored: false,
    prepareCalls: 0,
    verifyCalls: [],
    cooldownCalls: [],
    isError() {
      return this.errored;
    },
    isIdle() {
      return !this.ready && !this.errored;
    },
    async prepare() {
      this.prepareCalls++;
      this.ready = true;
      this.state = "ready";
    },
    async verify(opts = {}) {
      this.verifyCalls.push(opts);
      this.ready = true;
      this.state = "ready";
    },
    cooldown(minIdleMs) {
      this.cooldownCalls.push(minIdleMs);
      this.ready = false;
      this.state = "sleeping";
    },
  };
  return eng;
}

function makeHarness(opts?: {
  active?: boolean;
  autoWarm?: boolean;
  pausedAttempt?: boolean;
  language?: LanguageId;
}) {
  let now = 1_000_000;
  let active = opts?.active ?? true;
  let autoWarm = opts?.autoWarm ?? true;
  let pausedAttempt = opts?.pausedAttempt ?? false;
  let language: LanguageId = opts?.language ?? "java";

  let nextTimerId = 1;
  const timers = new Map<number, { fireAt: number; fn: () => void }>();

  const javaEng = makeFakeEngine("Not loaded");
  const cppEng = makeFakeEngine("Not loaded");

  const controller = new EngineLifecycleController({
    now: () => now,
    setTimer: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fireAt: now + ms, fn });
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id as number);
    },
    getActiveLanguage: () => language,
    shouldAutoWarm: () => autoWarm,
    isPausedAttempt: () => pausedAttempt,
    isWindowActive: () => active,
    getEngine: (lang) => (lang === "cpp" ? cppEng : javaEng),
    allEngines: () => [javaEng, cppEng],
  });

  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...timers.entries()]) {
      if (t.fireAt <= now) {
        timers.delete(id);
        t.fn();
      }
    }
  };
  const jumpClock = (ms: number) => {
    now += ms;
  };

  return {
    controller,
    javaEng,
    cppEng,
    timers,
    setActive: (v: boolean) => {
      active = v;
    },
    setAutoWarm: (v: boolean) => {
      autoWarm = v;
    },
    setPausedAttempt: (v: boolean) => {
      pausedAttempt = v;
    },
    setLanguage: (lang: LanguageId) => {
      language = lang;
    },
    advance,
    jumpClock,
  };
}

test("EngineLifecycleController warms active foreground tab once state is ready, and leaves background tabs cold until focused", () => {
  const h = makeHarness({ active: true, autoWarm: false });
  h.controller.onStateChange();
  assert.equal(h.javaEng.prepareCalls, 0);

  h.setAutoWarm(true);
  h.controller.onStateChange();
  assert.equal(h.javaEng.prepareCalls, 1);

  // Background-opened tab stays cold until focused.
  const bg = makeHarness({ active: false, autoWarm: true });
  bg.controller.onStateChange();
  assert.equal(bg.javaEng.prepareCalls, 0);
  bg.controller.onInactive();
  bg.setActive(true);
  bg.controller.onActive();
  assert.equal(bg.javaEng.prepareCalls, 1);
});

test("EngineLifecycleController cools down all running engines after 5 minutes unfocused and cancels cooldown if returned earlier", () => {
  const h = makeHarness({ active: true, autoWarm: true });
  h.controller.onStateChange();
  assert.equal(h.javaEng.prepareCalls, 1);

  // Leave window for 4m59s then return: no cooldown, no forced verify yet if <60s? Wait, test 4m59s vs <60s.
  h.setActive(false);
  h.controller.onInactive();
  h.advance(ENGINE_IDLE_COOLDOWN_MS - 1000);
  assert.equal(h.javaEng.cooldownCalls.length, 0);
  assert.equal(h.cppEng.cooldownCalls.length, 0);

  h.setActive(true);
  h.controller.onActive();
  h.advance(10_000);
  assert.equal(h.javaEng.cooldownCalls.length, 0);
  assert.equal(h.timers.size, 0);

  // Leave window for full 5 minutes: cools down all engines.
  h.setActive(false);
  h.controller.onInactive();
  h.advance(ENGINE_IDLE_COOLDOWN_MS);
  assert.deepEqual(h.javaEng.cooldownCalls, [ENGINE_IDLE_COOLDOWN_MS]);
  assert.deepEqual(h.cppEng.cooldownCalls, [ENGINE_IDLE_COOLDOWN_MS]);
  assert.equal(h.javaEng.ready, false);

  // Focusing again after cooldown warms active engine back up.
  h.setActive(true);
  h.controller.onActive();
  assert.equal(h.javaEng.prepareCalls, 2);
});

test("EngineLifecycleController verifies ready engine after >=60s away, on freeze/resume, or when frozen past 5 minutes", () => {
  const h = makeHarness({ active: true, autoWarm: true });
  h.controller.onStateChange();
  assert.equal(h.javaEng.prepareCalls, 1);

  // Away 10s (<60s, not paused): no forced verify.
  h.setActive(false);
  h.controller.onInactive();
  h.advance(10_000);
  h.setActive(true);
  h.controller.onActive();
  assert.equal(h.javaEng.verifyCalls.length, 0);

  // Away >=60s while ready (e.g. before cooldown): verifies live health.
  h.setActive(false);
  h.controller.onInactive();
  h.advance(ENGINE_VERIFY_AWAY_MS);
  h.setActive(true);
  h.controller.onActive();
  assert.deepEqual(h.javaEng.verifyCalls, [{ force: true }]);

  // Freeze -> resume triggers forced verify even after a short duration.
  h.setActive(false);
  h.controller.onFreeze();
  h.advance(1_000);
  h.setActive(true);
  h.controller.onActive();
  assert.equal(h.javaEng.verifyCalls.length, 2);

  // Simulated browser tab suspension past 5m where timer didn't fire before wakeup:
  // onActive cancels the overdue timer, skips cooldown, and forces live verification.
  const frozenHarness = makeHarness({ active: true, autoWarm: true });
  frozenHarness.controller.onStateChange();
  frozenHarness.setActive(false);
  frozenHarness.controller.onInactive();
  frozenHarness.jumpClock(ENGINE_IDLE_COOLDOWN_MS + 60_000);
  frozenHarness.setActive(true);
  frozenHarness.controller.onActive();
  assert.equal(frozenHarness.timers.size, 0);
  assert.equal(frozenHarness.javaEng.cooldownCalls.length, 0);
  assert.deepEqual(frozenHarness.javaEng.verifyCalls, [{ force: true }]);
});

test("EngineLifecycleController checks paused attempt after >=10s away, ignores errored engines, and warms on language switch", () => {
  const h = makeHarness({ active: true, autoWarm: true, pausedAttempt: true });
  h.controller.onStateChange();
  assert.equal(h.javaEng.prepareCalls, 1);

  h.setActive(false);
  h.controller.onInactive();
  h.advance(ENGINE_RESUME_MAX_AGE_MS);
  h.setActive(true);
  h.controller.onActive();
  assert.deepEqual(h.javaEng.verifyCalls, [{ force: true }]);

  // Errored engine must not auto-retry on focus events.
  h.javaEng.ready = false;
  h.javaEng.errored = true;
  h.javaEng.state = "Java unavailable";
  const prevPrepares = h.javaEng.prepareCalls;
  h.setActive(false);
  h.controller.onInactive();
  h.advance(ENGINE_VERIFY_AWAY_MS);
  h.setActive(true);
  h.controller.onActive();
  assert.equal(h.javaEng.prepareCalls, prevPrepares);

  // Switching activeLanguage while focused warms the new active engine.
  h.setLanguage("cpp");
  h.controller.onStateChange();
  assert.equal(h.cppEng.prepareCalls, 1);

  // Visible-but-unfocused onActive() must not cancel cooldown timer or wipe awaySince.
  h.setLanguage("java");
  h.javaEng.errored = false;
  h.javaEng.ready = true;
  h.javaEng.state = "ready";
  h.setPausedAttempt(false);
  h.setActive(false);
  h.controller.onInactive();
  h.advance(2 * 60_000);
  // Tab becomes visible while window is still unfocused: should remain inactive.
  h.controller.onActive();
  assert.equal(h.timers.size, 1);
  assert.equal(h.javaEng.verifyCalls.length, 1);
  // Once window actually gains focus, timer clears and live verification runs.
  h.setActive(true);
  h.controller.onActive();
  assert.equal(h.timers.size, 0);
  assert.equal(h.javaEng.verifyCalls.length, 2);

  h.controller.dispose();
});
