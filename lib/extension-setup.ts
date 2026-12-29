import { AOC_MIN_BRIDGE_VERSION, type AocConnection } from "./aoc-bridge";
import { isDesktopFirefox } from "./browser";
import type { BridgeConnection } from "./leetcode-bridge";
import {
  LOCAL_ACP_MIN_BRIDGE_VERSION,
  type LocalAcpConnection,
} from "./local-acp-bridge";
import {
  LOCAL_OLLAMA_MIN_BRIDGE_VERSION,
  type LocalOllamaConnection,
} from "./local-ollama-bridge";
import {
  SC_MIN_BRIDGE_VERSION,
  type SystemsCheckConnection,
} from "./systemscheck-bridge";

// Extension setup reads as three stages, in the order a person does them:
// install the extension, allow it to reach a site, sign in to that site.
// Everything here is derived from the bridge probes; nothing is stored.

export type ExtensionSetupStageId = "install" | "access" | "signin";

export const EXTENSION_SETUP_STAGES: ReadonlyArray<{
  id: ExtensionSetupStageId;
  label: string;
  title: string;
  description: string;
}> = [
  {
    id: "install",
    label: "Install",
    title: "Install the browser extension",
    description:
      "Cue2Code Bridge connects this page to practice sites, Local Ollama, and local coding agents through your browser. Your logins stay in the browser.",
  },
  {
    id: "access",
    label: "Site & AI access",
    title: "Choose what to connect",
    description:
      "Most people start with LeetCode. Puzzle sites and local AI are optional, and you can add them any time.",
  },
  {
    id: "signin",
    label: "Sign in",
    title: "Sign in to your sites",
    description:
      "Sign in to use your own account on each practice site. Sign-ins are optional, and Local Ollama or local coding agents need no site sign-in.",
  },
];

export type ExtensionPresence =
  | "checking"
  | "missing"
  | "unsupported"
  | "blocked"
  | "detected";

export type ExtensionSiteCategory = "practice" | "puzzle" | "local-ai";
export type ExtensionSiteId = "leetcode" | "aoc" | "systemscheck" | "ollama" | "acp";
export type ExtensionSiteAccess = "unknown" | "needed" | "outdated" | "unsupported" | "granted";
export type ExtensionSiteSession =
  | "unknown"
  | "signed-out"
  | "signed-in"
  | "attention";

export const EXTENSION_ACCESS_GROUPS: ReadonlyArray<{
  category: ExtensionSiteCategory;
  title: string;
  /** Shown with an "Optional" tag. Groups without a hint are the main path. */
  optionalHint?: string;
}> = [
  { category: "practice", title: "Coding practice" },
  {
    category: "puzzle",
    title: "Puzzle sites",
    optionalHint: "Skip these unless you want puzzles. You can add them any time.",
  },
  {
    category: "local-ai",
    title: "Local AI & agents",
    optionalHint: "Skip these unless you use models or coding agents on this computer.",
  },
];

export type ExtensionSetupLine = {
  /** "off" is a choice nobody has made yet; it needs no attention. */
  tone: "ok" | "warn" | "pending" | "off";
  label: string;
  detail: string;
};

export type ExtensionSiteSetup = {
  id: ExtensionSiteId;
  name: string;
  category: ExtensionSiteCategory;
  requiresSignIn?: boolean;
  access: ExtensionSiteAccess;
  session: ExtensionSiteSession;
  accessLine: ExtensionSetupLine;
  sessionLine: ExtensionSetupLine;
  /** Label of the sign-in action, when the site offers one right now. */
  signInLabel?: string;
};

export type ExtensionSetup = {
  presence: ExtensionPresence;
  version?: string;
  installLine: ExtensionSetupLine;
  sites: ExtensionSiteSetup[];
  done: Record<ExtensionSetupStageId, boolean>;
  /** The first stage that still needs something, or the last one when all are done. */
  stage: ExtensionSetupStageId;
  complete: boolean;
  /** One line for a review row. */
  summary: string;
};

export const EXTENSION_INSTALL_BROWSERS = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  brave: "Brave",
  firefox: "Firefox",
  chromium: "Other Chromium browser",
} as const;

export type ExtensionInstallBrowser = keyof typeof EXTENSION_INSTALL_BROWSERS;

type BrowserSignals = {
  userAgent: string;
  brave?: unknown;
  userAgentData?: { brands?: readonly { brand: string }[]; mobile?: boolean };
};

export function detectExtensionInstallBrowser({
  userAgent, brave, userAgentData,
}: BrowserSignals): ExtensionInstallBrowser | undefined {
  if (userAgentData?.mobile || /Android|Mobile|iPhone|iPad|iPod|(?:CriOS|FxiOS|EdgiOS)\//i.test(userAgent)) return;
  if (isDesktopFirefox(userAgent)) return "firefox";
  const brands = userAgentData?.brands?.map(({ brand }) => brand) ?? [];
  if (brands.includes("Microsoft Edge") || /Edg\//i.test(userAgent)) return "edge";
  if (brave || brands.includes("Brave") || /Brave\//i.test(userAgent)) return "brave";
  if (/(?:Chromium|Dia|OPR|Vivaldi|SamsungBrowser|YaBrowser)\//i.test(userAgent)) return "chromium";
  if (brands.includes("Google Chrome") || /Chrome\//i.test(userAgent)) return "chrome";
  if (brands.includes("Chromium")) return "chromium";
}

export const EXTENSION_NAME = "Cue2Code Bridge";

/** Store listing for a published extension ID. */
/** Where the packaged extension is published, for installs without a store listing. */
export const EXTENSION_RELEASES_URL =
  "https://github.com/Imminent-Latency/cue2code/releases";

export function chromeWebStoreUrl(extensionId: string): string {
  return `https://chromewebstore.google.com/detail/${encodeURIComponent(extensionId)}`;
}

/**
 * The two probes run separately, so one of them can be out of date: after the
 * extension is removed, only the site that was checked again knows. The newer
 * answer decides whether the extension is there; a probe that has not answered
 * yet decides nothing.
 */
type AnyBridgeProbe =
  | BridgeConnection
  | AocConnection
  | SystemsCheckConnection
  | {
      kind: string;
      bridgeReachable: boolean;
      version?: string;
      label?: string;
      detail: string;
      checkedAt: number;
    };

function latestAnswer(
  ...probes: Array<AnyBridgeProbe | undefined>
): AnyBridgeProbe | undefined {
  const answered = probes.filter(
    (c): c is AnyBridgeProbe => c !== undefined && c.kind !== "checking",
  );
  return answered.reduce<AnyBridgeProbe | undefined>(
    (latest, c) => (!latest || c.checkedAt > latest.checkedAt ? c : latest),
    undefined,
  );
}

function presenceOf(
  latest: AnyBridgeProbe | undefined,
): ExtensionPresence {
  if (!latest) return "checking";
  if (latest.bridgeReachable) return "detected";
  if (latest.kind === "unsupported-browser") return "unsupported";
  if (latest.kind === "untrusted-origin") return "blocked";
  return "missing";
}

function installLineOf(
  presence: ExtensionPresence,
  version: string | undefined,
  latest: AnyBridgeProbe | undefined,
): ExtensionSetupLine {
  switch (presence) {
    case "checking":
      return {
        tone: "pending",
        label: `Checking for ${EXTENSION_NAME}`,
        detail: "Looking for the extension in this browser.",
      };
    case "missing":
      return {
        tone: "pending",
        label: `${EXTENSION_NAME} not detected`,
        detail:
          "This page finds the extension by itself once it is installed and turned on.",
      };
    case "unsupported":
      return {
        tone: "warn",
        label: "This browser cannot use the extension",
        detail:
          "Open Cue2Code in a supported desktop browser such as Chrome, Edge, Brave, or Firefox.",
      };
    case "blocked":
      return {
        tone: "warn",
        label: latest?.label || `${EXTENSION_NAME} is blocked in this tab`,
        detail:
          latest?.detail ??
          "Open Cue2Code directly in a normal, non-incognito tab.",
      };
    case "detected":
      return {
        tone: "ok",
        label: `${EXTENSION_NAME} is connected`,
        detail: version
          ? `Version ${version} answered from this browser.`
          : "The extension answered from this browser.",
      };
  }
}

const WAITING_FOR_EXTENSION: ExtensionSetupLine = {
  tone: "pending",
  label: "Waiting for the extension",
  detail: "Install the extension first.",
};

function leetcodeSite(
  presence: ExtensionPresence,
  connection: BridgeConnection,
): ExtensionSiteSetup {
  const name = "LeetCode";
  const base = { id: "leetcode" as const, name, category: "practice" as const };
  if (presence !== "detected") {
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: WAITING_FOR_EXTENSION,
      sessionLine: WAITING_FOR_EXTENSION,
    };
  }
  if (!connection.bridgeReachable) {
    const checking: ExtensionSetupLine = {
      tone: "pending",
      label: "Checking LeetCode access",
      detail: "Asking the extension whether it can reach leetcode.com.",
    };
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: checking,
      sessionLine: checking,
    };
  }
  if (connection.kind === "permissions-missing") {
    return {
      ...base,
      access: "needed",
      session: "unknown",
      accessLine: {
        tone: "off",
        label: "LeetCode is not added",
        detail: "Add it to find problems, then run and submit your code.",
      },
      sessionLine: {
        tone: "pending",
        label: "Allow LeetCode access first",
        detail:
          "Allow access to LeetCode in Cue2Code Bridge options, then come back here.",
      },
    };
  }
  const accessLine: ExtensionSetupLine = {
    tone: "ok",
    label: "LeetCode access is on",
    detail: "The extension can reach leetcode.com.",
  };
  if (connection.kind === "ready") {
    return {
      ...base,
      access: "granted",
      session: "signed-in",
      accessLine,
      sessionLine: {
        tone: "ok",
        label: `Signed in to LeetCode as ${connection.username ?? "your account"}${
          connection.isPremium ? " · Premium" : ""
        }`,
        detail: "You can run and submit your solutions on LeetCode.",
      },
    };
  }
  if (connection.kind === "signed-out") {
    return {
      ...base,
      access: "granted",
      session: "signed-out",
      accessLine,
      sessionLine: {
        tone: "warn",
        label: "Not signed in to LeetCode",
        detail:
          "Sign in to run and submit your solutions on LeetCode. The problem list works without it.",
      },
      signInLabel: "Sign in to LeetCode",
    };
  }
  if (connection.kind === "verification-required") {
    return {
      ...base,
      access: "granted",
      session: "attention",
      accessLine,
      sessionLine: {
        tone: "warn",
        label: "LeetCode asks for a browser check",
        detail:
          "Open LeetCode and finish its verification page. The window closes once it clears.",
      },
      signInLabel: "Open LeetCode",
    };
  }
  return {
    ...base,
    access: "granted",
    session: "attention",
    accessLine,
    sessionLine: {
      tone: "warn",
      label:
        connection.kind === "rate-limited"
          ? "LeetCode is rate-limiting this browser"
          : "Could not check your LeetCode sign-in",
      detail: connection.detail,
    },
  };
}

function aocSite(
  presence: ExtensionPresence,
  connection: AocConnection | undefined,
): ExtensionSiteSetup {
  const name = "Advent of Code";
  const base = { id: "aoc" as const, name, category: "puzzle" as const };
  if (presence !== "detected") {
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: WAITING_FOR_EXTENSION,
      sessionLine: WAITING_FOR_EXTENSION,
    };
  }
  if (!connection || !connection.bridgeReachable) {
    const checking: ExtensionSetupLine = {
      tone: "pending",
      label: "Checking Advent of Code access",
      detail: "Asking the extension whether it can reach adventofcode.com.",
    };
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: checking,
      sessionLine: checking,
    };
  }
  if (connection.kind === "extension-outdated") {
    const outdated: ExtensionSetupLine = {
      tone: "warn",
      label: "Update the extension for Advent of Code",
      detail: `Advent of Code needs ${EXTENSION_NAME} ${AOC_MIN_BRIDGE_VERSION} or newer. Version ${
        connection.version ?? "unknown"
      } is installed.`,
    };
    return {
      ...base,
      access: "outdated",
      session: "unknown",
      accessLine: outdated,
      sessionLine: outdated,
    };
  }
  if (connection.kind === "permissions-missing") {
    return {
      ...base,
      access: "needed",
      session: "unknown",
      accessLine: {
        tone: "off",
        label: "Advent of Code is not added",
        detail: "Add it for daily puzzles, your own inputs and submitting answers.",
      },
      sessionLine: {
        tone: "pending",
        label: "Allow Advent of Code access first",
        detail:
          "Allow access to Advent of Code in Cue2Code Bridge options, then come back here.",
      },
    };
  }
  const accessLine: ExtensionSetupLine = {
    tone: "ok",
    label: "Advent of Code access is on",
    detail: "The extension can reach adventofcode.com.",
  };
  if (connection.kind === "ready") {
    const stars =
      typeof connection.stars === "number" && connection.stars > 0
        ? ` · ${connection.stars} ${connection.stars === 1 ? "star" : "stars"}`
        : "";
    return {
      ...base,
      access: "granted",
      session: "signed-in",
      accessLine,
      sessionLine: {
        tone: "ok",
        label: `Signed in to Advent of Code as ${connection.username || "Adventurer"}${stars}`,
        detail: "You get your own puzzle inputs and can submit answers.",
      },
    };
  }
  if (connection.kind === "signed-out") {
    return {
      ...base,
      access: "granted",
      session: "signed-out",
      accessLine,
      sessionLine: {
        tone: "warn",
        label: "Not signed in to Advent of Code",
        detail:
          "Sign in for your own puzzle inputs and to submit answers. Puzzle text works without it.",
      },
      signInLabel: "Sign in to Advent of Code",
    };
  }
  return {
    ...base,
    access: "granted",
    session: "attention",
    accessLine,
    sessionLine: {
      tone: "warn",
      label:
        connection.kind === "rate-limited"
          ? "Advent of Code is rate-limiting this browser"
          : "Could not check your Advent of Code sign-in",
      detail: connection.detail,
    },
  };
}

function systemsCheckSite(
  presence: ExtensionPresence,
  connection: SystemsCheckConnection,
): ExtensionSiteSetup {
  const name = "Systems Check";
  const base = {
    id: "systemscheck" as const,
    name,
    category: "puzzle" as const,
    requiresSignIn: true,
  };
  if (presence !== "detected") {
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: WAITING_FOR_EXTENSION,
      sessionLine: WAITING_FOR_EXTENSION,
    };
  }
  if (!connection.bridgeReachable) {
    const checking: ExtensionSetupLine = {
      tone: "pending",
      label: "Checking Systems Check access",
      detail: "Asking the extension whether it can reach systemscheck.dev.",
    };
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: checking,
      sessionLine: checking,
    };
  }
  if (connection.kind === "extension-outdated") {
    const outdated: ExtensionSetupLine = {
      tone: "warn",
      label: "Update the extension for Systems Check",
      detail: `Systems Check needs ${EXTENSION_NAME} ${SC_MIN_BRIDGE_VERSION} or newer. Version ${
        connection.version ?? "unknown"
      } is installed.`,
    };
    return {
      ...base,
      access: "outdated",
      session: "unknown",
      accessLine: outdated,
      sessionLine: outdated,
    };
  }
  if (connection.kind === "permissions-missing") {
    return {
      ...base,
      access: "needed",
      session: "unknown",
      accessLine: {
        tone: "off",
        label: "Systems Check is not added",
        detail: "Add it for mission briefs, your own inputs and submitting answers.",
      },
      sessionLine: {
        tone: "pending",
        label: "Allow Systems Check access first",
        detail:
          "Allow access to Systems Check in Cue2Code Bridge options, then come back here.",
      },
    };
  }
  const accessLine: ExtensionSetupLine = {
    tone: "ok",
    label: "Systems Check access is on",
    detail: "The extension can reach systemscheck.dev.",
  };
  if (connection.kind === "ready") {
    return {
      ...base,
      access: "granted",
      session: "signed-in",
      accessLine,
      sessionLine: {
        tone: "ok",
        label: `Signed in to Systems Check as ${connection.username || "Cadet"}`,
        detail: "You get your own mission inputs and can transmit answers.",
      },
    };
  }
  if (connection.kind === "signed-out") {
    return {
      ...base,
      access: "granted",
      session: "signed-out",
      accessLine,
      sessionLine: {
        tone: "warn",
        label: "Not signed in to Systems Check",
        detail:
          "Sign in for personal inputs and answer transmission. Mission briefs work without it.",
      },
      signInLabel: "Sign in to Systems Check",
    };
  }
  return {
    ...base,
    access: "granted",
    session: "attention",
    accessLine,
    sessionLine: {
      tone: "warn",
      label:
        connection.kind === "rate-limited"
          ? "Systems Check is rate-limiting this browser"
          : "Could not check your Systems Check sign-in",
      detail: connection.detail,
    },
  };
}

function localOllamaSite(
  presence: ExtensionPresence,
  connection: LocalOllamaConnection,
): ExtensionSiteSetup {
  const name = "Local Ollama";
  const base = { id: "ollama" as const, name, category: "local-ai" as const, requiresSignIn: false };
  if (presence !== "detected") {
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: WAITING_FOR_EXTENSION,
      sessionLine: WAITING_FOR_EXTENSION,
    };
  }
  if (!connection.bridgeReachable) {
    const checking: ExtensionSetupLine = {
      tone: "pending",
      label: "Checking Local Ollama access",
      detail: "Asking the extension whether it can reach 127.0.0.1 / localhost.",
    };
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: checking,
      sessionLine: checking,
    };
  }
  if (connection.kind === "extension-outdated") {
    const outdated: ExtensionSetupLine = {
      tone: "warn",
      label: "Update the extension for Local Ollama",
      detail: `Local Ollama proxying needs ${EXTENSION_NAME} ${LOCAL_OLLAMA_MIN_BRIDGE_VERSION} or newer. Version ${
        connection.version ?? "unknown"
      } is installed.`,
    };
    return {
      ...base,
      access: "outdated",
      session: "unknown",
      accessLine: outdated,
      sessionLine: outdated,
    };
  }
  if (connection.kind === "permissions-missing") {
    return {
      ...base,
      access: "needed",
      session: "unknown",
      accessLine: {
        tone: "off",
        label: "Local Ollama is not added",
        detail: "Add it to use models running on this computer.",
      },
      sessionLine: {
        tone: "pending",
        label: "Allow Local Ollama access in Extension setup",
        detail: "Required when connecting Local Ollama.",
      },
    };
  }
  const accessLine: ExtensionSetupLine = {
    tone: "ok",
    label: "Local Ollama access is on",
    detail: "The extension can proxy requests to Ollama on 127.0.0.1 or localhost.",
  };
  return {
    ...base,
    access: "granted",
    session: "signed-in",
    accessLine,
    sessionLine: {
      tone: "ok",
      label: "Local Ollama ready via Cue2Code Bridge",
      detail: "Enable Ollama (Local) in Settings → AI → Providers to use local models.",
    },
  };
}

function localAcpSite(
  presence: ExtensionPresence,
  connection: LocalAcpConnection,
): ExtensionSiteSetup {
  const name = "Local coding agents (ACP)";
  const base = { id: "acp" as const, name, category: "local-ai" as const, requiresSignIn: false };
  if (presence !== "detected") {
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: WAITING_FOR_EXTENSION,
      sessionLine: WAITING_FOR_EXTENSION,
    };
  }
  if (!connection.bridgeReachable) {
    const checking: ExtensionSetupLine = {
      tone: "pending",
      label: "Checking local agent relay",
      detail: "Asking the extension whether Native Messaging is available.",
    };
    return {
      ...base,
      access: "unknown",
      session: "unknown",
      accessLine: checking,
      sessionLine: checking,
    };
  }
  if (connection.kind === "unsupported-browser") {
    const unsupported: ExtensionSetupLine = {
      tone: "pending",
      label: "Local coding agents require Chromium",
      detail:
        "ACP Native Messaging works in Chrome, Edge, or Brave. Local Ollama works in Firefox.",
    };
    return {
      ...base,
      access: "unsupported",
      session: "unknown",
      accessLine: unsupported,
      sessionLine: unsupported,
    };
  }
  if (connection.kind === "extension-outdated") {
    const outdated: ExtensionSetupLine = {
      tone: "warn",
      label: "Update the extension for local agents",
      detail: `Local coding agents (ACP) need ${EXTENSION_NAME} ${LOCAL_ACP_MIN_BRIDGE_VERSION} or newer. Version ${
        connection.version ?? "unknown"
      } is installed.`,
    };
    return {
      ...base,
      access: "outdated",
      session: "unknown",
      accessLine: outdated,
      sessionLine: outdated,
    };
  }
  if (connection.kind === "permissions-missing") {
    return {
      ...base,
      access: "needed",
      session: "unknown",
      accessLine: {
        tone: "off",
        label: "Local coding agents (ACP) are not added",
        detail: "Add them to use agents such as Codex or Claude Code on this computer.",
      },
      sessionLine: {
        tone: "pending",
        label: "Allow Native Messaging in Extension setup",
        detail: "Required before connecting the local com.cue2code.acp companion.",
      },
    };
  }
  const accessLine: ExtensionSetupLine = {
    tone: "ok",
    label: "Native messaging permission is on",
    detail: "The extension can relay ACP messages to the local com.cue2code.acp companion.",
  };
  return {
    ...base,
    access: "granted",
    session: "signed-in",
    accessLine,
    sessionLine: {
      tone: "ok",
      label: "Local agent relay allowed",
      detail: "Configure or test the com.cue2code.acp companion in Settings → Connections → Local AI & agents.",
    },
  };
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function summaryOf(
  presence: ExtensionPresence,
  sites: ExtensionSiteSetup[],
): string {
  if (presence === "checking") return "Checking";
  if (presence !== "detected") return "Not set up";
  const granted = sites.filter((s) => s.access === "granted");
  if (granted.length === 0) return "Installed · site access needed";
  const signedIn = granted.filter(
    (s) => s.requiresSignIn !== false && s.session === "signed-in",
  );
  if (signedIn.length > 0) {
    return `Signed in to ${joinNames(signedIn.map((s) => s.name))}`;
  }
  const hasOllama = granted.some((s) => s.id === "ollama");
  const hasAcp = granted.some((s) => s.id === "acp");
  if (hasOllama && hasAcp) {
    return "Installed · Local AI connected";
  }
  if (hasOllama) {
    return "Installed · Local Ollama connected";
  }
  if (hasAcp) {
    return "Installed · Local coding agents allowed";
  }
  return "Installed · not signed in";
}

export function deriveExtensionSetup(
  leetcode: BridgeConnection,
  aoc?: AocConnection,
  systemsCheck?: SystemsCheckConnection,
  localOllama?: LocalOllamaConnection,
  localAcp?: LocalAcpConnection,
): ExtensionSetup {
  const latest = latestAnswer(leetcode, aoc, systemsCheck, localOllama, localAcp);
  const presence = presenceOf(latest);
  const version =
    presence === "detected"
      ? (latest?.version ??
        leetcode.version ??
        aoc?.version ??
        systemsCheck?.version ??
        localOllama?.version ??
        localAcp?.version)
      : undefined;
  const sites: ExtensionSiteSetup[] = [
    leetcodeSite(presence, leetcode),
    aocSite(presence, aoc),
  ];
  if (systemsCheck) sites.push(systemsCheckSite(presence, systemsCheck));
  if (localOllama) sites.push(localOllamaSite(presence, localOllama));
  if (localAcp) sites.push(localAcpSite(presence, localAcp));

  const granted = sites.filter((s) => s.access === "granted");
  const install = presence === "detected";
  const access = install && granted.length > 0;
  const grantedSignInSites = granted.filter((s) => s.requiresSignIn !== false);
  const signin =
    access &&
    grantedSignInSites.length > 0 &&
    grantedSignInSites.every((s) => s.session === "signed-in");
  return {
    presence,
    version,
    installLine: installLineOf(presence, version, latest),
    sites,
    done: { install, access, signin },
    stage: !install ? "install" : !access ? "access" : "signin",
    complete: install && access && signin,
    summary: summaryOf(presence, sites),
  };
}

/** Index of the furthest stage a person can open: later stages wait for earlier ones. */
export function furthestOpenStage(setup: ExtensionSetup): number {
  if (!setup.done.install) return 0;
  if (!setup.done.access) return 1;
  return 2;
}

/**
 * Sites worth re-probing in the background while a setup screen is open.
 * A probe stops at the permission check until access is granted, so polling
 * these never sends a request to the site itself.
 */
export function sitesAwaitingAccess(setup: ExtensionSetup): ExtensionSiteId[] {
  if (setup.presence === "unsupported") return [];
  return setup.sites
    .filter((s) => s.access !== "granted" && s.access !== "unsupported")
    .map((s) => s.id);
}
