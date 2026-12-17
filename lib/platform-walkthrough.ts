export const WALKTHROUGH_STORAGE_PREFIX = "c2c-walkthrough-v1:";

export type WalkthroughStatus = "completed" | "dismissed";

export type WalkthroughPopoverPlacement =
  | "center"
  | "right"
  | "left"
  | "bottom"
  | "top";

export type WalkthroughRect = {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
};

export type WalkthroughRouteTarget = {
  view: "today" | "history" | "puzzles" | "agents" | "settings";
  sub?: string;
};

export type WalkthroughStep = {
  id: string;
  section: string;
  title: string;
  description: string;
  highlights: string[];
  targetSelector?: string;
  placement: WalkthroughPopoverPlacement;
  route?: WalkthroughRouteTarget;
};

export type WalkthroughOptions = {
  showAiSettings?: boolean;
  showEvalSuite?: boolean;
  isSignedIn?: boolean;
};

export function getWalkthroughSteps({
  showAiSettings = true,
  showEvalSuite = false,
  isSignedIn = false,
}: WalkthroughOptions = {}): WalkthroughStep[] {
  const steps: WalkthroughStep[] = [
    {
      id: "welcome",
      section: "Overview",
      title: "Welcome to Cue2Code",
      description:
        "Timed coding assessments, timeline-linked coaching, and calibrated skill ratings in one workspace.",
      highlights: [
        "Solve timed assessments inside a recorded coding workspace",
        "Review timeline-linked feedback and practice targeted follow-ups",
        "Track calibrated domain ratings that adapt to every session",
      ],
      placement: "center",
    },
    {
      id: "today",
      section: "Today",
      title: "Today and your next challenge",
      description:
        "Each session begins here with a single recommended problem tailored to your current rating band.",
      highlights: [
        "Problems stay unspoiled — no topic hints before you start",
        "Launch the built-in Demo exercise anytime without signing in",
      ],
      targetSelector: '[data-tour="today-challenge"]',
      placement: "right",
      route: { view: "today" },
    },
    {
      id: "progress",
      section: "Progress",
      title: "Skill ratings and progress",
      description:
        "Inspect rating trends across 13 algorithmic domains alongside confidence bounds and full replays.",
      highlights: [
        "Filter domain scores and track rating uncertainty over time",
        "Reopen any past attempt with its timeline recording and notes",
      ],
      targetSelector: '[data-tour="nav-progress"]',
      placement: "right",
      route: { view: "history", sub: "overview" },
    },
    {
      id: "puzzles",
      section: "Code",
      title: "Puzzles",
      description:
        "Work through multi-file Advent of Code and Systems Check projects separately from timed ratings.",
      highlights: [
        "Create folders, set entry files, and pass custom runtime arguments",
        "Execute via browser WebAssembly or your local toolchains",
      ],
      targetSelector: '[data-tour="nav-puzzles"]',
      placement: "right",
      route: { view: "puzzles" },
    },
    {
      id: "web-ide",
      section: "Code",
      title: "Cue2Code Web IDE",
      description:
        "Open a standalone multi-file workspace at /ide with browser runtimes and zero local setup.",
      highlights: [
        "Use split editors, language workers, and custom run timeouts",
        "Install toolchains offline and chat with the Cue4Code assistant",
      ],
      targetSelector: '[data-tour="nav-web-ide"]',
      placement: "right",
    },
  ];

  if (showAiSettings) {
    steps.push({
      id: "agents",
      section: "AI",
      title: "AI agents and Cue help",
      description:
        "Cue looks up language APIs during sessions and powers evidence-checked reflection afterward.",
      highlights: [
        "Inspector traces verify coaching claims against your recording",
        "Inspect token usage, active models, and agent workflows",
        ...(showEvalSuite
          ? ["Run benchmark comparisons inside the Eval suite section"]
          : []),
      ],
      targetSelector: '[data-tour="nav-agents"]',
      placement: "right",
      route: { view: "agents", sub: "overview" },
    });
  }

  steps.push(
    {
      id: "settings",
      section: "Settings",
      title: "Settings, IDE, and connections",
      description:
        "Open the bottom-left profile menu to adjust editor styling, browser connections, AI keys, or profiles.",
      highlights: [
        "Tweak themes, fonts, and per-language IDE rules anytime",
        "Connect Cue2Code Bridge, configure your own AI providers, or replay this tour",
      ],
      targetSelector: '[data-tour="sidebar-profile"]',
      placement: "right",
      route: { view: "settings", sub: "ide" },
    },
    {
      id: "ready",
      section: "Ready",
      title: "You are ready to start",
      description: isSignedIn
        ? "Everything is set up. Start your recommended challenge on Today or explore Puzzles at your own pace."
        : "Everything is set up. Try the built-in Demo exercise on Today right away, or connect Cue2Code Bridge when ready.",
      highlights: [
        "Switch workspace themes and editor rules in Settings → IDE",
        "Revisit this walkthrough anytime from Settings → Profiles or the menu",
      ],
      targetSelector: '[data-tour="today-challenge"]',
      placement: "right",
      route: { view: "today" },
    },
  );

  return steps;
}

export type WalkthroughPopoverPosition = {
  top: number;
  left: number;
  centered: boolean;
};

export function computeWalkthroughPopoverPosition(
  targetRect: WalkthroughRect | null,
  cardSize: { width: number; height: number },
  viewport: { width: number; height: number },
  preferredPlacement: WalkthroughPopoverPlacement,
): WalkthroughPopoverPosition {
  const margin = 16;
  const gap = 14;
  const safeW = Math.max(240, Math.min(cardSize.width, viewport.width - margin * 2));
  const safeH = Math.max(180, Math.min(cardSize.height, viewport.height - margin * 2));

  const clampX = (x: number) =>
    Math.max(margin, Math.min(x, viewport.width - safeW - margin));
  const clampY = (y: number) =>
    Math.max(margin, Math.min(y, viewport.height - safeH - margin));

  if (!targetRect || preferredPlacement === "center" || viewport.width < 760) {
    return {
      top: clampY(Math.round((viewport.height - safeH) / 2)),
      left: clampX(Math.round((viewport.width - safeW) / 2)),
      centered: true,
    };
  }

  const fitsRight = targetRect.right + gap + safeW <= viewport.width - margin;
  const fitsLeft = targetRect.left - gap - safeW >= margin;
  const fitsBottom = targetRect.bottom + gap + safeH <= viewport.height - margin;
  const fitsTop = targetRect.top - gap - safeH >= margin;

  const order: Array<"right" | "left" | "bottom" | "top"> =
    preferredPlacement === "left"
      ? ["left", "right", "bottom", "top"]
      : preferredPlacement === "bottom"
        ? ["bottom", "top", "right", "left"]
        : preferredPlacement === "top"
          ? ["top", "bottom", "right", "left"]
          : ["right", "bottom", "left", "top"];

  const chosen =
    order.find((side) => {
      if (side === "right") return fitsRight;
      if (side === "left") return fitsLeft;
      if (side === "bottom") return fitsBottom;
      return fitsTop;
    }) ?? order[0];

  if (chosen === "right") {
    return {
      top: clampY(Math.round(targetRect.top)),
      left: clampX(Math.round(targetRect.right + gap)),
      centered: false,
    };
  }
  if (chosen === "left") {
    return {
      top: clampY(Math.round(targetRect.top)),
      left: clampX(Math.round(targetRect.left - safeW - gap)),
      centered: false,
    };
  }
  if (chosen === "bottom") {
    return {
      top: clampY(Math.round(targetRect.bottom + gap)),
      left: clampX(Math.round(targetRect.left)),
      centered: false,
    };
  }
  return {
    top: clampY(Math.round(targetRect.top - safeH - gap)),
    left: clampX(Math.round(targetRect.left)),
    centered: false,
  };
}

export function walkthroughStorageKey(profileId = "default"): string {
  return `${WALKTHROUGH_STORAGE_PREFIX}${profileId}`;
}

export function readWalkthroughState(
  profileId = "default",
): WalkthroughStatus | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(walkthroughStorageKey(profileId));
    return val === "completed" || val === "dismissed" ? val : null;
  } catch {
    return null;
  }
}

export function writeWalkthroughState(
  profileId: string,
  status: WalkthroughStatus,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(walkthroughStorageKey(profileId), status);
  } catch {
    /* Ignore storage access errors in private contexts. */
  }
}

export function clearWalkthroughState(profileId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(walkthroughStorageKey(profileId));
  } catch {
    /* Ignore storage access errors in private contexts. */
  }
}
