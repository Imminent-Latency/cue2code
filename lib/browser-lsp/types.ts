"use client";

import type { ManagedCodingEngine } from "../engine-lifecycle";

export type LanguageLspEngine = ManagedCodingEngine & {
  readonly state: string;
  readonly detail: string;
  readonly ready: boolean;
  readonly lastError?: string;
  readonly listeners: Set<() => void>;
  stop: (error?: Error) => void;
  request: (method: string, data?: Record<string, unknown>) => Promise<any>;
};
