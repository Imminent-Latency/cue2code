import { acceptedSubmission } from "./assessment-completion";
import { solvingTime } from "./assessment-time";
import { groupAttemptChains, resolveAttemptChainRootId } from "./revisit-chain";
import type { DomainId } from "./skill-ratings";
import type { Attempt, AttemptSummary } from "./types";

export const DOMAIN_SHORT_LABELS: Record<DomainId, string> = {
  "arrays-strings": "Arrays & Strings",
  "hashing-prefix": "Hashing & Prefix",
  "two-pointers-window": "Two Pointers",
  "sorting-intervals": "Sorting & Intervals",
  "stacks-queues-linked": "Stacks & Lists",
  "binary-search": "Binary Search",
  "heaps-ordered": "Heaps & Ordered",
  "trees-recursion": "Trees & D&C",
  "graphs-search": "Graphs & Search",
  backtracking: "Backtracking",
  "dynamic-programming": "Dynamic Prog.",
  greedy: "Greedy",
  "math-bitwise": "Math & Bits",
};

export type RadarDomainPoint = {
  id: DomainId;
  label: string;
  implDisplay: number;
  implLatent: number;
  implSigma: number;
  implProvisional: boolean;
  selDisplay: number;
  selLatent: number;
  selSigma: number;
  selProvisional: boolean;
  rusty: boolean;
  implAttempts: number;
  lastDay: number | null;
};

export type RadarScaleMode = "auto" | "full";
export type RadarSeriesMode = "both" | "implementation" | "selection";

export type TridecagonScale = {
  min: number;
  max: number;
  ticks: number[];
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function computeTridecagonScale(
  domains: readonly RadarDomainPoint[],
  globalMu: number,
  scaleMode: RadarScaleMode,
  seriesMode: RadarSeriesMode = "both",
): TridecagonScale {
  const values: number[] = [globalMu];
  for (const d of domains) {
    if (seriesMode === "both" || seriesMode === "implementation") {
      values.push(d.implDisplay);
    }
    if (seriesMode === "both" || seriesMode === "selection") {
      values.push(d.selDisplay);
    }
  }
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);

  let min: number;
  let max: number;
  if (scaleMode === "full") {
    min = 600;
    max = Math.max(1800, Math.ceil((maxVal + 100) / 200) * 200);
  } else {
    const spread = Math.max(
      40,
      Math.ceil((Math.max(maxVal - globalMu, globalMu - minVal) * 1.35) / 10) * 10,
    );
    min = Math.max(500, Math.floor((globalMu - spread) / 20) * 20);
    max = Math.ceil((globalMu + spread) / 20) * 20;
    if (max - min < 80) {
      max = min + 80;
    }
  }

  const ticks = [1, 2, 3, 4].map((k) =>
    Math.round(min + ((max - min) * k) / 4),
  );
  return { min, max, ticks };
}

export type TridecagonVertexPoint = {
  id: DomainId;
  x: number;
  y: number;
  value: number;
  domain: RadarDomainPoint;
};

export type TridecagonSpoke = {
  id: DomainId;
  label: string;
  shortLabel: string;
  x2: number;
  y2: number;
  labelX: number;
  labelY: number;
  textAnchor: "start" | "middle" | "end";
  domain: RadarDomainPoint;
};

export type TridecagonGeometry = {
  scale: TridecagonScale;
  rings: Array<{
    points: string;
    value: number;
    labelX: number;
    labelY: number;
  }>;
  globalRingPoints: string;
  spokes: TridecagonSpoke[];
  implPoints: TridecagonVertexPoint[];
  implPolygon: string;
  selPoints: TridecagonVertexPoint[];
  selPolygon: string;
};

const roundCoord = (n: number) => Number(n.toFixed(2));

function radialDistance(
  value: number,
  scale: TridecagonScale,
  radius: number,
): number {
  const span = Math.max(1, scale.max - scale.min);
  const t = clamp01((value - scale.min) / span);
  return radius * (0.18 + 0.82 * t);
}

export function buildTridecagonGeometry(
  domains: readonly RadarDomainPoint[],
  globalMu: number,
  options: {
    cx: number;
    cy: number;
    radius: number;
    labelRadius: number;
    scaleMode: RadarScaleMode;
    seriesMode?: RadarSeriesMode;
  },
): TridecagonGeometry {
  const {
    cx,
    cy,
    radius,
    labelRadius,
    scaleMode,
    seriesMode = "both",
  } = options;
  const scale = computeTridecagonScale(domains, globalMu, scaleMode, seriesMode);
  const count = Math.max(1, domains.length);
  const angles = domains.map(
    (_, i) => -Math.PI / 2 + (i * 2 * Math.PI) / count,
  );

  const ringPointsAt = (r: number) =>
    angles
      .map((angle) => {
        const x = roundCoord(cx + r * Math.cos(angle));
        const y = roundCoord(cy + r * Math.sin(angle));
        return `${x},${y}`;
      })
      .join(" ");

  const rings = scale.ticks.map((value) => {
    const r = radialDistance(value, scale, radius);
    return {
      points: ringPointsAt(r),
      value,
      labelX: roundCoord(cx + 4),
      labelY: roundCoord(cy - r + 11),
    };
  });

  const globalRingPoints = ringPointsAt(
    radialDistance(globalMu, scale, radius),
  );

  const spokes: TridecagonSpoke[] = domains.map((domain, i) => {
    const angle = angles[i];
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const textAnchor: "start" | "middle" | "end" =
      Math.abs(cos) < 0.15 ? "middle" : cos >= 0.15 ? "start" : "end";
    return {
      id: domain.id,
      label: domain.label,
      shortLabel: DOMAIN_SHORT_LABELS[domain.id] ?? domain.label,
      x2: roundCoord(cx + radius * cos),
      y2: roundCoord(cy + radius * sin),
      labelX: roundCoord(cx + labelRadius * cos),
      labelY: roundCoord(cy + labelRadius * sin),
      textAnchor,
      domain,
    };
  });

  const buildSeries = (
    pick: (d: RadarDomainPoint) => number,
  ): { points: TridecagonVertexPoint[]; polygon: string } => {
    const points = domains.map((domain, i) => {
      const value = pick(domain);
      const r = radialDistance(value, scale, radius);
      const angle = angles[i];
      return {
        id: domain.id,
        x: roundCoord(cx + r * Math.cos(angle)),
        y: roundCoord(cy + r * Math.sin(angle)),
        value,
        domain,
      };
    });
    return {
      points,
      polygon: points.map((p) => `${p.x},${p.y}`).join(" "),
    };
  };

  const impl = buildSeries((d) => d.implDisplay);
  const sel = buildSeries((d) => d.selDisplay);

  return {
    scale,
    rings,
    globalRingPoints,
    spokes,
    implPoints: impl.points,
    implPolygon: impl.polygon,
    selPoints: sel.points,
    selPolygon: sel.polygon,
  };
}

export type HeatmapSessionEntry = {
  id: string;
  title: string;
  verdict: string;
  difficulty: string;
  continued?: boolean;
};

export type HeatmapCell = {
  dateKey: string;
  label: string;
  count: number;
  acceptedCount: number;
  level: 0 | 1 | 2 | 3 | 4;
  future: boolean;
  isToday: boolean;
  sessions: HeatmapSessionEntry[];
};

export type HeatmapWeek = {
  weekIndex: number;
  days: HeatmapCell[];
};

export type PracticeHeatmapData = {
  weeks: HeatmapWeek[];
  monthLabels: Array<{ weekIndex: number; label: string }>;
  totalSessionsInWindow: number;
  activeDaysInWindow: number;
  totalActiveDays: number;
  currentStreak: number;
  longestStreak: number;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

export function toLocalDateKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseLocalDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

function addLocalDays(date: Date, delta: number): Date {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + delta);
  return next;
}

function dateKeyFromDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatDayLabel(d: Date): string {
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function heatLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count === 3) return 3;
  return 4;
}

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function buildPracticeHeatmap(
  attempts: readonly AttemptSummary[],
  now = Date.now(),
  weeksCount = 53,
): PracticeHeatmapData {
  const byDay = new Map<
    string,
    { count: number; acceptedCount: number; sessions: HeatmapSessionEntry[] }
  >();
  const ensureDay = (key: string) => {
    let bucket = byDay.get(key);
    if (!bucket) {
      bucket = { count: 0, acceptedCount: 0, sessions: [] };
      byDay.set(key, bucket);
    }
    return bucket;
  };

  const chains = groupAttemptChains(attempts.filter((a) => !a.demonstration));
  for (const chain of chains) {
    const key = toLocalDateKey(chain.root.createdAt);
    const bucket = ensureDay(key);
    bucket.count += 1;
    if (chain.acceptedInChain) {
      bucket.acceptedCount += 1;
    }
    bucket.sessions.push({
      id: chain.latest.id,
      title: chain.latest.title,
      verdict: chain.displayVerdict,
      difficulty: chain.latest.difficulty,
    });
    const continuationDateKeys = new Set<string>();
    for (const cDate of chain.continuationDates) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(cDate) && cDate !== key) {
        continuationDateKeys.add(cDate);
      }
    }
    for (const round of chain.rounds.slice(1)) {
      const roundKey = toLocalDateKey(round.createdAt);
      if (roundKey !== key) {
        continuationDateKeys.add(roundKey);
      }
    }
    for (const cDate of continuationDateKeys) {
      const contBucket = ensureDay(cDate);
      contBucket.count += 1;
      contBucket.sessions.push({
        id: chain.latest.id,
        title: chain.latest.title,
        verdict: chain.displayVerdict,
        difficulty: chain.latest.difficulty,
        continued: true,
      });
    }
  }

  const todayKey = toLocalDateKey(now);
  const todayDate = parseLocalDateKey(todayKey);
  const activeDates = [...byDay.keys()].sort();
  const activeSet = new Set(activeDates);

  let currentStreak = 0;
  let streakCursor: Date | null = null;
  if (activeSet.has(todayKey)) {
    streakCursor = todayDate;
  } else {
    const yesterdayDate = addLocalDays(todayDate, -1);
    if (activeSet.has(dateKeyFromDate(yesterdayDate))) {
      streakCursor = yesterdayDate;
    }
  }
  while (streakCursor && activeSet.has(dateKeyFromDate(streakCursor))) {
    currentStreak += 1;
    streakCursor = addLocalDays(streakCursor, -1);
  }

  let longestStreak = 0;
  let runningStreak = 0;
  let prevDayMs: number | null = null;
  for (const key of activeDates) {
    const dayMs = parseLocalDateKey(key).getTime();
    if (prevDayMs !== null && Math.round((dayMs - prevDayMs) / 86_400_000) === 1) {
      runningStreak += 1;
    } else {
      runningStreak = 1;
    }
    if (runningStreak > longestStreak) longestStreak = runningStreak;
    prevDayMs = dayMs;
  }

  const endSaturday = addLocalDays(todayDate, 6 - todayDate.getDay());
  const startSunday = addLocalDays(endSaturday, -(weeksCount * 7 - 1));

  const weeks: HeatmapWeek[] = [];
  let totalSessionsInWindow = 0;
  let activeDaysInWindow = 0;

  for (let w = 0; w < weeksCount; w++) {
    const days: HeatmapCell[] = [];
    for (let d = 0; d < 7; d++) {
      const cellDate = addLocalDays(startSunday, w * 7 + d);
      const dateKey = dateKeyFromDate(cellDate);
      const future = dateKey > todayKey;
      const entry = !future ? byDay.get(dateKey) : undefined;
      const count = entry?.count ?? 0;
      const acceptedCount = entry?.acceptedCount ?? 0;
      if (!future && count > 0) {
        totalSessionsInWindow += count;
        activeDaysInWindow += 1;
      }
      days.push({
        dateKey,
        label: formatDayLabel(cellDate),
        count,
        acceptedCount,
        level: heatLevel(count),
        future,
        isToday: dateKey === todayKey,
        sessions: entry?.sessions ?? [],
      });
    }
    weeks.push({ weekIndex: w, days });
  }

  const monthLabels: Array<{ weekIndex: number; label: string }> = [];
  let prevMonth = -1;
  for (let w = 0; w < weeks.length; w++) {
    const refDay = weeks[w].days.find((c) => !c.future) ?? weeks[w].days[0];
    const monthIdx = parseLocalDateKey(refDay.dateKey).getMonth();
    if (w === 0) {
      prevMonth = monthIdx;
      // Only label column 0 if at least 2 columns stay in the same month.
      const w2 = weeks[Math.min(2, weeks.length - 1)]?.days[0];
      const w2Month = w2 ? parseLocalDateKey(w2.dateKey).getMonth() : monthIdx;
      if (w2Month === monthIdx) {
        monthLabels.push({ weekIndex: 0, label: MONTH_SHORT[monthIdx] });
      }
      continue;
    }
    if (monthIdx !== prevMonth) {
      monthLabels.push({ weekIndex: w, label: MONTH_SHORT[monthIdx] });
      prevMonth = monthIdx;
    }
  }

  return {
    weeks,
    monthLabels,
    totalSessionsInWindow,
    activeDaysInWindow,
    totalActiveDays: activeSet.size,
    currentStreak,
    longestStreak,
  };
}

export type RatingTrajectoryPoint = {
  index: number;
  attemptId: string | null;
  label: string;
  title: string;
  difficulty: string | null;
  verdict: string | null;
  domain: DomainId | null;
  domainLabel: string | null;
  createdAt: number | null;
  globalMu: number;
  globalSigma: number;
  deltaMu: number;
};

export type TrajectoryMappedPoint = {
  point: RatingTrajectoryPoint;
  x: number;
  y: number;
  yUpper: number;
  yLower: number;
};

export type TrajectoryGeometry = {
  yMin: number;
  yMax: number;
  ticks: number[];
  points: TrajectoryMappedPoint[];
  linePath: string;
  bandPath: string;
  baselineY: number;
};

export function buildTrajectoryChartGeometry(
  points: readonly RatingTrajectoryPoint[],
  options: {
    width: number;
    height: number;
    padLeft: number;
    padRight: number;
    padTop: number;
    padBottom: number;
  },
): TrajectoryGeometry {
  const { width, height, padLeft, padRight, padTop, padBottom } = options;
  const plotW = Math.max(1, width - padLeft - padRight);
  const plotH = Math.max(1, height - padTop - padBottom);

  if (!points.length) {
    const yMin = 800;
    const yMax = 1200;
    const baselineY = roundCoord(padTop + ((yMax - 1000) / (yMax - yMin)) * plotH);
    return {
      yMin,
      yMax,
      ticks: [800, 1000, 1200],
      points: [],
      linePath: "",
      bandPath: "",
      baselineY,
    };
  }

  let rawMin = 1000;
  let rawMax = 1000;
  for (const p of points) {
    rawMin = Math.min(rawMin, p.globalMu - p.globalSigma);
    rawMax = Math.max(rawMax, p.globalMu + p.globalSigma);
  }
  let yMin = Math.max(400, Math.floor(rawMin / 50) * 50);
  let yMax = Math.ceil(rawMax / 50) * 50;
  if (yMax - yMin < 100) {
    yMin = Math.max(400, yMin - 50);
    yMax = yMin + 100;
  }

  const ticks = [yMin, Math.round((yMin + yMax) / 2), yMax];
  const mapY = (v: number) =>
    roundCoord(padTop + ((yMax - v) / Math.max(1, yMax - yMin)) * plotH);

  const mapped: TrajectoryMappedPoint[] = points.map((point, i) => {
    const x =
      points.length === 1
        ? roundCoord(padLeft + plotW / 2)
        : roundCoord(padLeft + (i / (points.length - 1)) * plotW);
    return {
      point,
      x,
      y: mapY(point.globalMu),
      yUpper: mapY(point.globalMu + point.globalSigma),
      yLower: mapY(point.globalMu - point.globalSigma),
    };
  });

  const linePath = mapped
    .map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x},${pt.y}`)
    .join(" ");
  const bandPath =
    mapped.length >= 2
      ? [
          ...mapped.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x},${pt.yUpper}`),
          ...[...mapped].reverse().map((pt) => `L${pt.x},${pt.yLower}`),
          "Z",
        ].join(" ")
      : "";

  return {
    yMin,
    yMax,
    ticks,
    points: mapped,
    linePath,
    bandPath,
    baselineY: mapY(1000),
  };
}

export type RecallConceptInput = {
  order: number;
  slug: string;
  label: string;
  domain: DomainId;
  domainLabel: string;
  state: "unseen" | "probed" | "coached" | "applied";
  stabilityDays: number;
  retrievability: number | null;
  reps: number;
  lapses: number;
  probeCount: number;
};

export type RecallAttentionItem = RecallConceptInput & {
  rank: number;
  urgencyLabel: string;
  tone: "warn" | "ok";
};

export type RecallQueueSummary = {
  counts: {
    applied: number;
    coached: number;
    probed: number;
    unseen: number;
  };
  attentionItems: RecallAttentionItem[];
  rustyDomains: RadarDomainPoint[];
  needsAttentionCount: number;
};

export function buildRecallQueue(
  concepts: readonly RecallConceptInput[],
  domains: readonly RadarDomainPoint[],
): RecallQueueSummary {
  const counts = { applied: 0, coached: 0, probed: 0, unseen: 0 };
  const active: RecallAttentionItem[] = [];

  for (const c of concepts) {
    counts[c.state] += 1;
    if (c.state === "unseen") continue;
    let rank = 4;
    let urgencyLabel = "Fresh";

    if (c.lapses > 0) {
      rank = 0;
      urgencyLabel = "Lapsed";
    } else if (c.state === "probed") {
      rank = 1;
      urgencyLabel = "Needs coaching";
    } else if (c.state === "coached") {
      rank = 2;
      urgencyLabel = "Ready to apply";
    } else if (c.retrievability !== null && c.retrievability < 0.85) {
      rank = 3;
      urgencyLabel = "Fading recall";
    }
    active.push({ ...c, rank, urgencyLabel, tone: rank < 4 ? "warn" : "ok" });
  }

  active.sort(
    (a, b) =>
      a.rank - b.rank ||
      (a.retrievability ?? 2) - (b.retrievability ?? 2) ||
      a.stabilityDays - b.stabilityDays ||
      a.order - b.order,
  );

  const rustyDomains = domains.filter((d) => d.rusty);
  const attentionConceptCount = active.filter(
    (item) => item.tone === "warn",
  ).length;

  return {
    counts,
    attentionItems: active.slice(0, Math.max(6, attentionConceptCount)),
    rustyDomains,
    needsAttentionCount: attentionConceptCount + rustyDomains.length,
  };
}

export type DifficultyPacingStat = {
  difficulty: "Easy" | "Medium" | "Hard";
  total: number;
  accepted: number;
  timedOut: number;
  avgToAcceptedMs: number;
  avgActiveMs: number;
  avgTargetMs: number;
};

export type CheckCoverageStat = {
  explained: number;
  inferred: number;
  needsPractice: number;
  open: number;
  covered: number;
};

export type PracticeInsightsDto = {
  pacing: {
    finishedCount: number;
    solvedCount: number;
    avgToAcceptedMs: number;
    medianToAcceptedMs: number;
    avgActiveMs: number;
    solvedInTargetCount: number;
    solvedInOvertimeCount: number;
    timedOutCount: number;
    stoppedEarlyCount: number;
    timedOutAttemptIds: string[];
    byDifficulty: DifficultyPacingStat[];
    redos: {
      count: number;
      solvedCount: number;
    };
  };
  independence: {
    totalAttempts: number;
    referenceFreeCount: number;
    totalLookups: number;
    avgLookups: number;
    cleanCompileCount: number;
    submittedCount: number;
    firstSubmitAcceptedCount: number;
    avgRunsPerAttempt: number;
  };
  reflectionAlignment: {
    reflectedCount: number;
    allCoveredCount: number;
    checks: {
      approach: CheckCoverageStat;
      timeComplexity: CheckCoverageStat;
      spaceComplexity: CheckCoverageStat;
    };
    buckets: {
      solid: number;
      codeAheadOfConcept: number;
      conceptClarifiedAfterStruggle: number;
      stillBuilding: number;
    };
  };
};

function latestSubmitVerdict(a: Attempt): string {
  return (
    a.jobs.filter((j) => j.kind === "submit").at(-1)?.summary?.verdict ??
    "Not submitted"
  );
}

function isCodeAccepted(a: Attempt): boolean {
  return latestSubmitVerdict(a) === "Accepted";
}

function emptyCheckCoverage(): CheckCoverageStat {
  return {
    explained: 0,
    inferred: 0,
    needsPractice: 0,
    open: 0,
    covered: 0,
  };
}

function groupAttemptsByChain(items: readonly Attempt[]): Attempt[][] {
  const byId = new Map(items.map((a) => [a.id, a]));
  const buckets = new Map<string, Attempt[]>();
  for (const item of items) {
    const rootId = resolveAttemptChainRootId(item, byId);
    let bucket = buckets.get(rootId);
    if (!bucket) {
      bucket = [];
      buckets.set(rootId, bucket);
    }
    bucket.push(item);
  }
  return [...buckets.values()].map((rounds) =>
    [...rounds].sort((x, y) => x.createdAt - y.createdAt),
  );
}

export function buildPracticeInsights(
  attempts: readonly Attempt[],
): PracticeInsightsDto {
  const real = attempts.filter((a) => !a.demonstration);
  const chains = groupAttemptsByChain(real);
  const finishedChains = chains
    .map((rounds) => ({
      root: rounds[0]!,
      finished: rounds.filter((r) => r.endedAt !== undefined),
    }))
    .filter((entry) => entry.finished.length > 0);

  const acceptedTimes: number[] = [];
  let pacingFinishedCount = 0;
  let sumToAcceptedMs = 0;
  let sumActiveMs = 0;
  let solvedInTargetCount = 0;
  let solvedInOvertimeCount = 0;
  let stoppedEarlyCount = 0;
  const timedOutAttemptIds: string[] = [];

  const diffBuckets = new Map<
    "Easy" | "Medium" | "Hard",
    {
      total: number;
      accepted: number;
      timedOut: number;
      toAcceptedSum: number;
      activeSum: number;
      targetSum: number;
    }
  >(
    (["Easy", "Medium", "Hard"] as const).map((diff) => [
      diff,
      {
        total: 0,
        accepted: 0,
        timedOut: 0,
        toAcceptedSum: 0,
        activeSum: 0,
        targetSum: 0,
      },
    ]),
  );

  for (const chain of chains) {
    const root = chain[0]!;
    if (root.endedAt === undefined) continue;

    // Practice history is loaded without events, so the accepted time comes from the judge job.
    const accepted = acceptedSubmission(root.jobs);
    const toAcceptedMs = accepted ? solvingTime(root, accepted.createdAt) : null;
    const activeMs = solvingTime(root, root.endedAt);
    const solved = toAcceptedMs !== null;
    const timedOut = !solved && root.endedAt >= root.deadline;

    pacingFinishedCount += 1;
    sumActiveMs += activeMs;
    if (toAcceptedMs !== null) {
      acceptedTimes.push(toAcceptedMs);
      sumToAcceptedMs += toAcceptedMs;
      if (toAcceptedMs <= root.budgetMs) solvedInTargetCount += 1;
      else solvedInOvertimeCount += 1;
    } else if (timedOut) {
      timedOutAttemptIds.push(root.id);
    } else {
      stoppedEarlyCount += 1;
    }

    const diffKey =
      root.problem.difficulty === "Easy" ||
      root.problem.difficulty === "Medium" ||
      root.problem.difficulty === "Hard"
        ? root.problem.difficulty
        : null;
    if (diffKey) {
      const bucket = diffBuckets.get(diffKey)!;
      bucket.total += 1;
      bucket.activeSum += activeMs;
      bucket.targetSum += root.budgetMs;
      if (toAcceptedMs !== null) {
        bucket.accepted += 1;
        bucket.toAcceptedSum += toAcceptedMs;
      }
      if (timedOut) bucket.timedOut += 1;
    }
  }

  let redoCount = 0;
  let redoSolvedCount = 0;
  for (const attempt of real) {
    if (attempt.endedAt === undefined) continue;
    if (attempt.revisitOf?.startFrom !== "starter") continue;
    redoCount += 1;
    if (acceptedSubmission(attempt.jobs)) redoSolvedCount += 1;
  }

  acceptedTimes.sort((a, b) => a - b);
  const solvedCount = acceptedTimes.length;
  const medianToAcceptedMs =
    solvedCount === 0
      ? 0
      : solvedCount % 2 === 1
        ? acceptedTimes[(solvedCount - 1) / 2]
        : Math.round(
            (acceptedTimes[solvedCount / 2 - 1] +
              acceptedTimes[solvedCount / 2]) /
              2,
          );

  const byDifficulty: DifficultyPacingStat[] = (
    ["Easy", "Medium", "Hard"] as const
  ).map((difficulty) => {
    const b = diffBuckets.get(difficulty)!;
    return {
      difficulty,
      total: b.total,
      accepted: b.accepted,
      timedOut: b.timedOut,
      avgToAcceptedMs: b.accepted ? Math.round(b.toAcceptedSum / b.accepted) : 0,
      avgActiveMs: b.total ? Math.round(b.activeSum / b.total) : 0,
      avgTargetMs: b.total ? Math.round(b.targetSum / b.total) : 0,
    };
  });

  let referenceFreeCount = 0;
  let totalLookups = 0;
  let cleanCompileCount = 0;
  let submittedCount = 0;
  let firstSubmitAcceptedCount = 0;
  let totalRuns = 0;

  for (const { finished: chainFinished } of finishedChains) {
    const helpCount = chainFinished.reduce(
      (sum, r) => sum + (r.javaHelp?.length ?? 0),
      0,
    );
    totalLookups += helpCount;
    if (helpCount === 0) referenceFreeCount += 1;

    const hasCompileOrRuntimeErr = chainFinished.some((r) =>
      r.jobs.some(
        (j) =>
          /compile error|runtime error/i.test(j.summary?.verdict ?? "") ||
          Boolean(j.result?.compile_error || j.result?.runtime_error),
      ),
    );
    if (!hasCompileOrRuntimeErr) cleanCompileCount += 1;

    totalRuns += chainFinished.reduce(
      (sum, r) => sum + r.jobs.filter((j) => j.kind === "run").length,
      0,
    );
    const submits = chainFinished.flatMap((r) =>
      r.jobs.filter((j) => j.kind === "submit"),
    );
    if (submits.length > 0) {
      submittedCount += 1;
      if (submits[0].summary?.verdict === "Accepted") {
        firstSubmitAcceptedCount += 1;
      }
    }
  }

  const nFinished = finishedChains.length;

  const checks = {
    approach: emptyCheckCoverage(),
    timeComplexity: emptyCheckCoverage(),
    spaceComplexity: emptyCheckCoverage(),
  };
  const buckets = {
    solid: 0,
    codeAheadOfConcept: 0,
    conceptClarifiedAfterStruggle: 0,
    stillBuilding: 0,
  };
  let reflectedCount = 0;
  let allCoveredCount = 0;

  for (const chain of chains) {
    let latestWithChecks:
      | NonNullable<
          NonNullable<Attempt["reflection"]>["messages"][number]["checks"]
        >
      | undefined;
    for (let i = chain.length - 1; i >= 0 && !latestWithChecks; i--) {
      latestWithChecks = [...(chain[i]!.reflection?.messages ?? [])]
        .reverse()
        .find((m) => m.role === "assistant" && m.checks)?.checks;
    }
    if (!latestWithChecks) continue;

    reflectedCount += 1;
    let allCovered = true;
    for (const key of ["approach", "timeComplexity", "spaceComplexity"] as const) {
      const status = latestWithChecks[key]?.status ?? "open";
      const target = checks[key];
      if (status === "explained") {
        target.explained += 1;
        target.covered += 1;
      } else if (status === "inferred") {
        target.inferred += 1;
        target.covered += 1;
      } else if (status === "needs-practice") {
        target.needsPractice += 1;
        allCovered = false;
      } else {
        target.open += 1;
        allCovered = false;
      }
    }
    if (allCovered) allCoveredCount += 1;
    const accepted = chain.some((r) => isCodeAccepted(r));
    if (accepted && allCovered) buckets.solid += 1;
    else if (accepted && !allCovered) buckets.codeAheadOfConcept += 1;
    else if (!accepted && allCovered) buckets.conceptClarifiedAfterStruggle += 1;
    else buckets.stillBuilding += 1;
  }

  return {
    pacing: {
      finishedCount: pacingFinishedCount,
      solvedCount,
      avgToAcceptedMs: solvedCount
        ? Math.round(sumToAcceptedMs / solvedCount)
        : 0,
      medianToAcceptedMs,
      avgActiveMs: pacingFinishedCount
        ? Math.round(sumActiveMs / pacingFinishedCount)
        : 0,
      solvedInTargetCount,
      solvedInOvertimeCount,
      timedOutCount: timedOutAttemptIds.length,
      stoppedEarlyCount,
      timedOutAttemptIds,
      byDifficulty,
      redos: {
        count: redoCount,
        solvedCount: redoSolvedCount,
      },
    },
    independence: {
      totalAttempts: nFinished,
      referenceFreeCount,
      totalLookups,
      avgLookups: nFinished
        ? Number((totalLookups / nFinished).toFixed(2))
        : 0,
      cleanCompileCount,
      submittedCount,
      firstSubmitAcceptedCount,
      avgRunsPerAttempt: nFinished
        ? Number((totalRuns / nFinished).toFixed(1))
        : 0,
    },
    reflectionAlignment: {
      reflectedCount,
      allCoveredCount,
      checks,
      buckets,
    },
  };
}
