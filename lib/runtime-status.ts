import type { OfflineLanguageStatus } from "@cue2code/vfs/pwa";
import {
  CPP_ERROR_RE,
  ENGINE_ERROR_RE,
  ENGINE_READY_STATES,
  JAVA_ERROR_RE,
} from "./connection-alerts";
import type { LanguageId } from "./languages";

export type RuntimeWarmthKind =
  | "built-in"
  | "warm"
  | "warming"
  | "checking"
  | "sleeping"
  | "cold"
  | "error";

export type RuntimeWarmthInfo = {
  kind: RuntimeWarmthKind;
  label: string;
  tone: "ok" | "pending" | "warn";
  canWarm: boolean;
  description: string;
};

export type RuntimeInstallKind =
  | "installed"
  | "not-installed"
  | "checking"
  | "installing"
  | "unsupported";

export type RuntimeInstallInfo = {
  kind: RuntimeInstallKind;
  label: string;
  tone: "ok" | "pending";
  canInstall: boolean;
  canRemove: boolean;
  description: string;
};

const WARMING_STATE_RE = /^(Warming|Loading|Starting|Initializing)\b/i;

export function formatRuntimeSize(mb?: number): string {
  if (!mb || !Number.isFinite(mb) || mb <= 0) return "";
  return `~${Math.round(mb)} MB`;
}

export function classifyRuntimeWarmth(
  langId: LanguageId,
  rawState: string,
): RuntimeWarmthInfo {
  const state = rawState.trim();
  const readyState = ENGINE_READY_STATES[langId];
  if (readyState && state === readyState) {
    if (langId === "javascript") {
      return {
        kind: "built-in",
        label: "Built-in",
        tone: "ok",
        canWarm: false,
        description:
          "Always active in memory via Monaco's built-in language service",
      };
    }
    return {
      kind: "warm",
      label: "Warmed up",
      tone: "ok",
      canWarm: false,
      description:
        "Running in this tab's memory for instant completion and diagnostics",
    };
  }

  const isErr =
    (langId === "java" && JAVA_ERROR_RE.test(state)) ||
    (langId === "cpp" && CPP_ERROR_RE.test(state)) ||
    ENGINE_ERROR_RE.test(state);
  if (isErr) {
    return {
      kind: "error",
      label: state || "Unavailable",
      tone: "warn",
      canWarm: true,
      description: "Failed to start in memory — retry warming up",
    };
  }

  if (/^Checking\b/i.test(state)) {
    return {
      kind: "checking",
      label: "Checking…",
      tone: "pending",
      canWarm: false,
      description: "Verifying that the in-memory language worker is responsive",
    };
  }

  if (WARMING_STATE_RE.test(state)) {
    return {
      kind: "warming",
      label: "Warming…",
      tone: "pending",
      canWarm: false,
      description: state,
    };
  }

  if (/\bsleeping$/i.test(state)) {
    return {
      kind: "sleeping",
      label: "Sleeping",
      tone: "pending",
      canWarm: true,
      description:
        "Paused while tab was inactive to save memory · wakes automatically when you code",
    };
  }

  return {
    kind: "cold",
    label: "Cold",
    tone: "pending",
    canWarm: true,
    description:
      "Not running in memory yet · warms automatically on first use or on demand",
  };
}

export function classifyRuntimeInstall({
  status,
  installing,
  cacheSupported,
  checking = false,
  approxSizeMb,
}: {
  status?: OfflineLanguageStatus;
  installing?: { completed: number; total: number };
  cacheSupported: boolean;
  checking?: boolean;
  approxSizeMb?: number;
}): RuntimeInstallInfo {
  if (!cacheSupported) {
    return {
      kind: "unsupported",
      label: "Session only",
      tone: "pending",
      canInstall: false,
      canRemove: false,
      description:
        "Offline cache storage is unavailable in this browser; assets stay in memory for this session",
    };
  }

  if (checking && !status && !installing) {
    return {
      kind: "checking",
      label: "Checking…",
      tone: "pending",
      canInstall: false,
      canRemove: false,
      description: "Checking offline browser storage",
    };
  }

  if (installing) {
    return {
      kind: "installing",
      label: `Installing… ${installing.completed}/${installing.total}`,
      tone: "pending",
      canInstall: false,
      canRemove: false,
      description: `Downloading toolchain files for offline use (${installing.completed} of ${installing.total})`,
    };
  }

  const cachedAssets = status?.cachedAssets ?? 0;
  const totalAssets = status?.totalAssets ?? 0;
  const sizeLabel = formatRuntimeSize(approxSizeMb);

  if (status?.ready && totalAssets > 0) {
    return {
      kind: "installed",
      label: "Installed",
      tone: "ok",
      canInstall: false,
      canRemove: true,
      description: sizeLabel
        ? `All ${totalAssets} runtime files (${sizeLabel}) saved in offline browser storage`
        : `All ${totalAssets} runtime files saved in offline browser storage`,
    };
  }

  if (cachedAssets > 0 && cachedAssets < totalAssets) {
    return {
      kind: "not-installed",
      label: "Not installed",
      tone: "pending",
      canInstall: true,
      canRemove: false,
      description: sizeLabel
        ? `Not fully installed offline (${cachedAssets} of ${totalAssets} files cached from warm-up · click Install for full offline use, ${sizeLabel})`
        : `Not fully installed offline (${cachedAssets} of ${totalAssets} files cached from warm-up · click Install for full offline use)`,
    };
  }

  return {
    kind: "not-installed",
    label: "Not installed",
    tone: "pending",
    canInstall: true,
    canRemove: false,
    description: sizeLabel
      ? `Not cached for offline use yet (${sizeLabel} · downloads on first use or on Install)`
      : "Not cached for offline use yet · downloads on first use or on Install",
  };
}
