import type { LanguageId } from "./languages";

export const ENGINE_IDLE_COOLDOWN_MS = 5 * 60 * 1000;
export const ENGINE_VERIFY_AWAY_MS = 60 * 1000;
export const ENGINE_RESUME_MAX_AGE_MS = 10 * 1000;

export type ManagedCodingEngine = {
  readonly ready: boolean;
  readonly state: string;
  isError: () => boolean;
  isIdle: () => boolean;
  prepare: () => Promise<void>;
  verify: (opts?: { force?: boolean; maxAgeMs?: number }) => Promise<void>;
  cooldown: (minIdleMs?: number) => void | Promise<void>;
};

export type EngineLifecycleOptions = {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
  getActiveLanguage: () => LanguageId;
  shouldAutoWarm: () => boolean;
  isPausedAttempt: () => boolean;
  isWindowActive: () => boolean;
  getEngine: (language: LanguageId) => ManagedCodingEngine;
  allEngines: () => ManagedCodingEngine[];
  cooldownMs?: number;
  verifyAwayMs?: number;
};

/**
 * Coordinates proactive coding-engine warmup while active, resource cooldown
 * after extended inactivity, and live health checks after background sleep/freeze.
 */
export class EngineLifecycleController {
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (id: unknown) => void;
  private readonly getActiveLanguage: () => LanguageId;
  private readonly shouldAutoWarm: () => boolean;
  private readonly isPausedAttempt: () => boolean;
  private readonly isWindowActive: () => boolean;
  private readonly getEngine: (language: LanguageId) => ManagedCodingEngine;
  private readonly allEngines: () => ManagedCodingEngine[];
  private readonly cooldownMs: number;
  private readonly verifyAwayMs: number;

  private awaySince: number | null = null;
  private wasAway = false;
  private wasFrozen = false;
  private cooldownTimer: unknown = null;

  constructor(options: EngineLifecycleOptions) {
    this.now = options.now ?? (() => Date.now());
    this.setTimer =
      options.setTimer ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer =
      options.clearTimer ??
      ((id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>));
    this.getActiveLanguage = options.getActiveLanguage;
    this.shouldAutoWarm = options.shouldAutoWarm;
    this.isPausedAttempt = options.isPausedAttempt;
    this.isWindowActive = options.isWindowActive;
    this.getEngine = options.getEngine;
    this.allEngines = options.allEngines;
    this.cooldownMs = options.cooldownMs ?? ENGINE_IDLE_COOLDOWN_MS;
    this.verifyAwayMs = options.verifyAwayMs ?? ENGINE_VERIFY_AWAY_MS;
  }

  onActive(): void {
    if (!this.isWindowActive()) return;
    if (this.cooldownTimer !== null) {
      this.clearTimer(this.cooldownTimer);
      this.cooldownTimer = null;
    }
    const awayMs =
      this.awaySince !== null ? Math.max(0, this.now() - this.awaySince) : 0;
    const shouldVerify =
      this.wasFrozen ||
      awayMs >= this.verifyAwayMs ||
      (this.wasAway &&
        this.isPausedAttempt() &&
        awayMs >= ENGINE_RESUME_MAX_AGE_MS);
    this.awaySince = null;
    this.wasFrozen = false;
    this.wasAway = false;

    if (!this.shouldAutoWarm()) return;

    const engine = this.getEngine(this.getActiveLanguage());
    if (engine.isError()) return;

    if (engine.ready) {
      if (shouldVerify) {
        void Promise.resolve(engine.verify({ force: true })).catch(() => {});
      }
      return;
    }

    if (engine.isIdle()) {
      void Promise.resolve(engine.prepare()).catch(() => {});
    }
  }

  onInactive(): void {
    if (this.isWindowActive()) return;
    this.wasAway = true;
    if (this.awaySince === null) {
      this.awaySince = this.now();
    }
    if (this.cooldownTimer !== null) return;
    this.cooldownTimer = this.setTimer(() => {
      this.cooldownTimer = null;
      if (this.isWindowActive()) return;
      if (
        this.awaySince !== null &&
        this.now() - this.awaySince >= this.cooldownMs
      ) {
        for (const engine of this.allEngines()) {
          void Promise.resolve(engine.cooldown(this.cooldownMs)).catch(
            () => {},
          );
        }
      }
    }, this.cooldownMs);
  }

  onFreeze(): void {
    this.wasFrozen = true;
    this.onInactive();
  }

  onStateChange(): void {
    if (this.isWindowActive()) {
      this.onActive();
    }
  }

  dispose(): void {
    if (this.cooldownTimer !== null) {
      this.clearTimer(this.cooldownTimer);
      this.cooldownTimer = null;
    }
  }
}
