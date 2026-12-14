export type PuzzleCollectionId = "aoc" | "systemscheck";

export const PUZZLE_COLLECTIONS: readonly PuzzleCollectionId[] = [
  "aoc",
  "systemscheck",
];

export type ProgressTabId =
  | "overview"
  | "skills"
  | "sessions"
  | "evidence"
  | "earlier";

export type AgentsTabId =
  | "agents"
  | "workflows"
  | "usage"
  | "feedback";

export type SettingsPageId =
  | "account"
  | "profiles"
  | "ai"
  | "ide"
  | "connections"
  | "data"
  | "reports"
  | "library";

export type EvalsTabId = "catalog" | "overview" | "matrix" | "traces" | "docs";

export type AppRoute =
  | { view: "today" }
  | { view: "puzzles"; collection: PuzzleCollectionId; item?: number }
  | { view: "history"; tab: ProgressTabId }
  | { view: "agents"; tab: AgentsTabId; traceId?: string }
  | { view: "evals"; tab: EvalsTabId; runId?: string; traceId?: string }
  | { view: "settings"; page: SettingsPageId; flagId?: string }
  | { view: "extension" }
  | { view: "attempt"; attemptId: string };

const PROGRESS_TABS = new Set<ProgressTabId>([
  "overview",
  "skills",
  "sessions",
  "evidence",
  "earlier",
]);

const SETTINGS_PAGES = new Set<SettingsPageId>([
  "profiles",
  "ai",
  "ide",
  "connections",
  "data",
  "reports",
  "library",
]);

function safeDecode(seg: string): string | null {
  try {
    return decodeURIComponent(seg);
  } catch {
    return null;
  }
}

export function formatAppRoute(route: AppRoute): string {
  switch (route.view) {
    case "today":
      return "/";
    case "puzzles":
      if (route.collection === "systemscheck") {
        return route.item !== undefined
          ? `/puzzles/systemscheck/mission/${route.item}`
          : "/puzzles/systemscheck";
      }
      return route.item !== undefined
        ? `/puzzles/aoc/day/${route.item}`
        : "/puzzles/aoc";
    case "history":
      return route.tab === "overview" ? "/progress" : `/progress/${route.tab}`;
    case "agents":
      switch (route.tab) {
        case "agents":
          return "/agents";
        case "workflows":
          return route.traceId
            ? `/agents/workflows/${encodeURIComponent(route.traceId)}`
            : "/agents/workflows";
        case "usage":
          return "/agents/usage";
        case "feedback":
          return "/agents/feedback";
      }
    case "evals":
      switch (route.tab) {
        case "catalog":
          return "/evals";
        case "docs":
          return "/evals/docs";
        case "overview":
          return route.runId
            ? `/evals/runs/${encodeURIComponent(route.runId)}`
            : "/evals";
        case "matrix":
          return route.runId
            ? `/evals/runs/${encodeURIComponent(route.runId)}/matrix`
            : "/evals";
        case "traces":
          if (!route.runId) return "/evals";
          return route.traceId
            ? `/evals/runs/${encodeURIComponent(route.runId)}/traces/${encodeURIComponent(route.traceId)}`
            : `/evals/runs/${encodeURIComponent(route.runId)}/traces`;
      }
    case "settings":
      if (route.page === "reports" && route.flagId) {
        return `/settings/reports/${encodeURIComponent(route.flagId)}`;
      }
      return `/settings/${route.page}`;
    case "extension":
      return "/extension";
    case "attempt":
      return `/attempt/${encodeURIComponent(route.attemptId)}`;
  }
}

export function parseAppRoute(pathname: string, options?: { accountSettings?: boolean }): AppRoute | null {
  const pathOnly = pathname.split(/[?#]/, 1)[0] ?? "";
  const rawSegments = pathOnly.split("/").filter(Boolean);
  const segments: string[] = [];
  for (const raw of rawSegments) {
    const decoded = safeDecode(raw);
    if (decoded === null || !decoded) return null;
    segments.push(decoded);
  }

  if (segments.length === 0) {
    return { view: "today" };
  }

  const [head, s1, s2, s3, s4] = segments;

  if (head === "today" && segments.length === 1) {
    return { view: "today" };
  }

  if (head === "catalog" && segments.length === 1) {
    return { view: "settings", page: "library" };
  }

  if (head === "aoc") {
    if (segments.length === 1) return { view: "puzzles", collection: "aoc" };
    if (segments.length === 3 && s1 === "day" && /^\d+$/.test(s2)) {
      const day = Number(s2);
      if (day >= 1 && day <= 25) {
        return { view: "puzzles", collection: "aoc", item: day };
      }
    }
    return null;
  }

  if (head === "puzzles") {
    if (segments.length === 1) return { view: "puzzles", collection: "aoc" };
    if (s1 === "aoc") {
      if (segments.length === 2) return { view: "puzzles", collection: "aoc" };
      if (segments.length === 4 && s2 === "day" && /^\d+$/.test(s3)) {
        const day = Number(s3);
        if (day >= 1 && day <= 25) {
          return { view: "puzzles", collection: "aoc", item: day };
        }
      }
      return null;
    }
    if (s1 === "systemscheck") {
      if (segments.length === 2) {
        return { view: "puzzles", collection: "systemscheck" };
      }
      if (segments.length === 4 && s2 === "mission" && /^\d+$/.test(s3)) {
        const mission = Number(s3);
        if (mission >= 1 && mission <= 999) {
          return { view: "puzzles", collection: "systemscheck", item: mission };
        }
      }
      return null;
    }
    return null;
  }

  if (head === "progress") {
    if (segments.length === 1) return { view: "history", tab: "overview" };
    if (
      segments.length === 2 &&
      PROGRESS_TABS.has(s1 as ProgressTabId)
    ) {
      return { view: "history", tab: s1 as ProgressTabId };
    }
    return null;
  }

  if (head === "agents") {
    if (segments.length === 1) return { view: "agents", tab: "agents" };
    if (s1 === "workflows") {
      if (segments.length === 2) return { view: "agents", tab: "workflows" };
      if (segments.length === 3) {
        return { view: "agents", tab: "workflows", traceId: s2 };
      }
      return null;
    }
    if (s1 === "usage" && segments.length === 2) {
      return { view: "agents", tab: "usage" };
    }
    if (s1 === "reports" || s1 === "flags") {
      if (segments.length === 2) return { view: "settings", page: "reports" };
      if (segments.length === 3) {
        return { view: "settings", page: "reports", flagId: s2 };
      }
      return null;
    }
    if (s1 === "feedback" && segments.length === 2) {
      return { view: "agents", tab: "feedback" };
    }
    return null;
  }

  if (head === "evals") {
    if (segments.length === 1) return { view: "evals", tab: "catalog" };
    if (segments.length === 2 && s1 === "catalog") {
      return { view: "evals", tab: "catalog" };
    }
    if (segments.length === 2 && s1 === "docs") {
      return { view: "evals", tab: "docs" };
    }
    if (s1 === "runs" && s2) {
      if (segments.length === 3) {
        return { view: "evals", tab: "overview", runId: s2 };
      }
      if (segments.length === 4 && s3 === "matrix") {
        return { view: "evals", tab: "matrix", runId: s2 };
      }
      if (segments.length === 4 && s3 === "traces") {
        return { view: "evals", tab: "traces", runId: s2 };
      }
      if (segments.length === 5 && s3 === "traces" && s4) {
        return { view: "evals", tab: "traces", runId: s2, traceId: s4 };
      }
    }
    return null;
  }

  if (head === "settings") {
    if (s1 === "account" && segments.length === 2 && options?.accountSettings) {
      return { view: "settings", page: "account" };
    }
    if (s1 === "reports" && segments.length === 3) {
      return { view: "settings", page: "reports", flagId: s2 };
    }
    if (segments.length === 1 || (segments.length === 2 && s1 === "general")) return { view: "settings", page: "profiles" };
    if (
      segments.length === 2 &&
      SETTINGS_PAGES.has(s1 as SettingsPageId)
    ) {
      return { view: "settings", page: s1 as SettingsPageId };
    }
    return null;
  }

  if (head === "extension" && segments.length === 1) {
    return { view: "extension" };
  }

  if (head === "attempt" && segments.length === 2 && s1) {
    return { view: "attempt", attemptId: s1 };
  }

  return null;
}

export function parseLegacyQueryRoute(search: string): AppRoute | null {
  if (!search || search === "?") return null;
  const params = new URLSearchParams(search);
  const viewParam = params.get("view");
  const attemptParam = params.get("attempt");
  const runParam = params.get("run");
  const traceId = params.get("trace");
  const flagId = params.get("flag");

  if (viewParam === "evals") {
    if (runParam && traceId) {
      return { view: "evals", tab: "traces", runId: runParam, traceId };
    }
    if (runParam) {
      return { view: "evals", tab: "overview", runId: runParam };
    }
    return { view: "evals", tab: "catalog" };
  }
  if (attemptParam) {
    return { view: "attempt", attemptId: attemptParam };
  }
  if (flagId) {
    return { view: "settings", page: "reports", flagId };
  }
  if (traceId) {
    return { view: "agents", tab: "workflows", traceId };
  }
  return null;
}

export function traceRouteHref(traceId: string): string {
  return formatAppRoute({ view: "agents", tab: "workflows", traceId });
}

export function reportRouteHref(flagId: string): string {
  return formatAppRoute({ view: "settings", page: "reports", flagId });
}

export function attemptRouteHref(attemptId: string): string {
  return formatAppRoute({ view: "attempt", attemptId });
}
