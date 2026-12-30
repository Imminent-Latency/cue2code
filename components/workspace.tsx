"use client";
import { Button, LoadingRows, PageHeader, Panel, TextInput, Textarea } from "./ui";
import { BrandIcon } from "./brand-icon";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import {
  Checkbox,
  Menu,
  Modal,
  NavLink,
  NumberInput,
  SegmentedControl,
  Tabs,
} from "@mantine/core";
import {
  EditorSurface,
  WorkbenchShell,
  WorkbenchToolbar,
  resolveWorkbenchFeatures,
  useWorkbenchLayout,
  type WorkbenchWindowDef,
} from "./workbench";
import { FileTypeIcon } from "@cue2code/workbench";
import { useEditorPreferences } from "@cue2code/workbench/ext/settings";
import {
  resolveEditorPreferencesForLanguage,
  resolveEditorTheme,
  resolveEffectiveUiTheme,
  resolveWorkbenchThemeTokens,
  workbenchThemeStyle,
} from "@cue2code/code-editor";
import { TestCases, JudgeResults } from "./test-workbench";
import AssessmentMenu from "./assessment-menu";
import ReflectionWorkspace from "./reflection-workspace";
import ProfileSettings from "./profile-settings";
import IdeSettings from "./ide-settings";
import {
  AiConnections,
  AiSettingsSections,
  type AiSettingsSection,
} from "./ai-connections";
import AgentSettings from "./agent-settings";
import ReviewFlags from "./review-flags";
import AgentsHub, {
  AGENTS_TAB_LABELS,
  type AgentsTab,
} from "./agents-hub";
import type { EvalsTab } from "./evals-view";
const EvalsView = dynamic(() => import("./evals-view"), { ssr: false });
import DataManagement from "./data-management";
import { useProblemPrescription } from "./problem-prescription";
import TodayView from "./today-view";
import ProblemCatalog from "./problem-catalog";
import PuzzlesView, { PUZZLE_COLLECTION_LABELS } from "./puzzles-view";
import ProgressView, {
  PROGRESS_TAB_LABELS,
  type ProgressTab,
} from "./progress-view";
import { SESSION_PHASE_LABELS } from "./practice-library";
import ConnectionsView from "./connections-view";
import ExtensionSetupWizard from "./extension-setup";
import type { ExtensionSetupStageId } from "@/lib/extension-setup";
import SettingsView, {
  SETTINGS_PAGE_LABELS,
  type SettingsPage,
} from "./settings-view";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { AiFeedbackPrompt, useAiFeedbackLookup } from "./feedback";
import {
  ReportProblemButton,
  useRegisterReportContext,
} from "./report-problem";
import { WhatsNewButton } from "./whats-new";
import {
  countAnsweredReflectionChains,
  groupAttemptChains,
} from "@/lib/revisit-chain";
import ResearchSources from "./research-sources";
import CoachText from "./coach-text";
import JavaHelpChat, { type RecordHelp } from "./java-help";
import { useEditorChat } from "./use-editor-chat";
import FocusedLearning, { type CoachRequest } from "./focused-learning";
import { acceptedSubmission } from "@/lib/assessment-completion";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  BookMarked,
  BookOpen,
  BookText,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Code2,
  Compass,
  FlaskConical,
  History,
  LoaderCircle,
  Map as MapIcon,
  PanelsTopLeft,
  Pause,
  Play,
  Puzzle,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Target,
  Timer,
  TrendingUp,
} from "lucide-react";
import { api, bridge, mergeJob, Recorder } from "@/lib/browser";
import {
  clearProfileBrowserData,
  migrateLegacyDuoStorage,
} from "@/lib/browser-data";
import {
  CPP_ERROR_RE,
  CPP_IDLE_STATES,
  ENGINE_ERROR_RE,
  ENGINE_IDLE_STATES,
  getResumeAttemptBlocker,
  getStartProblemBlocker,
  JAVA_ERROR_RE,
  JAVA_IDLE_STATES,
  readCachedAgentStatus,
  readCachedBridgeConnection,
  writeCachedAgentStatus,
  writeCachedBridgeConnection,
} from "@/lib/connection-alerts";
import {
  ENGINE_RESUME_MAX_AGE_MS,
  EngineLifecycleController,
  type ManagedCodingEngine,
} from "@/lib/engine-lifecycle";
import {
  CPP_MIN_BRIDGE_VERSION,
  initialBridgeState,
  isBridgeVersionAtLeast,
  popupWindowBounds,
  popupWindowFeatures,
  probeLeetCodeBridge,
  watchLeetCodeLogin,
  type BridgeConnection,
  type PopupHandle,
} from "@/lib/leetcode-bridge";
import {
  initialAocConnection,
  canOpenAoc,
  probeAocBridge,
  watchAocLogin,
  type AocConnection,
} from "@/lib/aoc-bridge";
import {
  initialSystemsCheckConnection,
  canOpenSystemsCheck,
  probeSystemsCheckBridge,
  watchSystemsCheckLogin,
  type SystemsCheckConnection,
} from "@/lib/systemscheck-bridge";
import {
  initialLocalOllamaConnection,
  probeLocalOllamaBridge,
  type LocalOllamaConnection,
} from "@/lib/local-ollama-bridge";
import {
  initialLocalAcpConnection,
  probeLocalAcpBridge,
  type LocalAcpConnection,
} from "@/lib/local-acp-bridge";
import { useLocalLlmBridge } from "./use-local-llm-bridge";
import {
  deriveExtensionSetup,
  type ExtensionSiteId,
} from "@/lib/extension-setup";
import { DEFAULT_JAVA_DETAIL, java } from "@/lib/java";
import { cpp } from "@/lib/cpp";
import { getLanguageEngine } from "@/lib/browser-lsp";
import {
  ALL_LANGUAGE_IDS,
  attemptLanguage,
  languageConfig,
  normalizeLanguage,
  starterForLanguage,
  type LanguageId,
} from "@/lib/languages";
import ProfileSwitcher, { type ProfilesPayloadDto } from "./profile-switcher";
import { AiAllowanceMeter, AllowanceMeterSkeleton, useAiAllowance } from "./ai-allowance";
import WelcomeOnboarding from "./welcome-onboarding";
import { PlatformWalkthrough } from "./platform-walkthrough";
import {
  getWalkthroughSteps,
  writeWalkthroughState,
} from "@/lib/platform-walkthrough";
import { useAgentSymbols } from "./use-agent-symbols";
import { splitTestCases, testParameters } from "@/lib/test-cases";
import { clockRemaining } from "@/lib/recording";
import { calibrationOvertimeMs, visibleClock } from "@/lib/assessment-time";
import { judgeDemo } from "@/lib/demo-judge";
import { runInBrowser } from "@/lib/browser-runtimes/runner";
import { demoProblem } from "@/lib/demo";
import {
  cacheLeetCodeProblem,
  hydrateProblemFromCache,
  preserveHydratedProblem,
} from "@/lib/client-problem-cache";
import type { Prescription } from "@/lib/prescription-types";
import { isManualTimeboxRated } from "@/lib/skill-ratings";
import {
  isOngoingAttempt,
  isOngoingAttemptSummary,
  resolveSidebarSession,
} from "@/lib/sidebar-session";
import { shouldAutoRetryReflectError } from "@/lib/agent-retry";
import { shouldSuppressInlineBusyToast } from "@/lib/toast-queue";
import {
  formatAppRoute,
  parseAppRoute,
  parseLegacyQueryRoute,
  type AppRoute,
  type PuzzleCollectionId,
} from "@/lib/routes";
import {
  readStoredTodayMode,
  writeStoredTodayMode,
  type TodayViewMode,
} from "@/lib/today-chat-types";
import type {
  Attempt,
  AttemptSummary,
  Edit,
  JudgeJob,
  Problem,
} from "@/lib/types";
const ProblemDescription = dynamic(() => import("./problem-description"), {
  ssr: false,
});
const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false });
// Top-level sections. Settings, Agents, and Progress have nested sub-pages kept in
// separate state (settingsPage / agentsTab / progressTab) so the last one is remembered.
type View = "today" | "puzzles" | "history" | "agents" | "evals" | "settings" | "extension" | "attempt";
type Section = Exclude<View, "attempt">;
const SECTION_LABELS: Record<Section, string> = {
  today: "Cue",
  puzzles: "Puzzles",
  history: "Progress",
  agents: "Agents",
  evals: "Eval suite",
  settings: "Settings",
  extension: "Extension setup",
};
// Breadcrumb leaf for the Eval Suite; mirrors the PageTabs labels in evals-view.tsx.
const EVALS_TAB_LABELS: Record<EvalsTab, string> = {
  catalog: "Catalog & leaderboards",
  overview: "Overview",
  matrix: "Results matrix",
  traces: "Trace inspector",
  docs: "Docs & architecture",
};
const PRIMARY_NAV = [
  { id: "today", label: "Cue", icon: Compass },
  { id: "puzzles", label: "Puzzles", icon: Puzzle },
  { id: "history", label: "Progress", icon: TrendingUp },
  { id: "agents", label: "Agents", icon: Bot },
  { id: "evals", label: "Eval suite", icon: BarChart3 },
] as const;

type PrimaryNavId = (typeof PRIMARY_NAV)[number]["id"];
type SidebarNavItem =
  | { kind: "view"; id: PrimaryNavId; label: string; icon: typeof Compass }
  | { kind: "href"; id: string; label: string; title: string; href: string; icon: typeof Compass };

const SIDEBAR_NAV_BY_ID = Object.fromEntries(
  PRIMARY_NAV.map((item) => [item.id, item]),
) as Record<PrimaryNavId, (typeof PRIMARY_NAV)[number]>;

const TOP_LEVEL_NAV_IDS = ["today", "history"] as const;

const SIDEBAR_SECTIONS: ReadonlyArray<{
  id: string;
  label: string;
  items: readonly SidebarNavItem[];
}> = [
  {
    id: "code",
    label: "Code",
    items: [
      { kind: "view", ...SIDEBAR_NAV_BY_ID.puzzles },
      {
        kind: "href",
        id: "web-ide",
        label: "Web IDE",
        title: "Cue2Code Web IDE",
        href: "/ide",
        icon: PanelsTopLeft,
      },
    ],
  },
  {
    id: "ai",
    label: "AI",
    items: [
      { kind: "view", ...SIDEBAR_NAV_BY_ID.agents },
      { kind: "view", ...SIDEBAR_NAV_BY_ID.evals },
    ],
  },
];
const duration = (ms: number) =>
  `${Math.floor(Math.max(0, ms) / 60000)
    .toString()
    .padStart(2, "0")}:${Math.floor((Math.max(0, ms) % 60000) / 1000)
    .toString()
    .padStart(2, "0")}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const openAttemptKey = (mode: "practice" | "test", profileId = "default") =>
  profileId === "default"
    ? mode === "test"
      ? "c2c-test-open-attempt"
      : "c2c-open-attempt"
    : `c2c-${mode}-open-attempt-${profileId}`;

export default function Workspace({
  initialPath = "/",
  evalSuiteEnabled = false,
  initialSandboxMode = false,
  initialLocalSnapshots,
  accountSettings,
  accountMenu,
}: {
  initialPath?: string;
  evalSuiteEnabled?: boolean;
  /** Avoid reserving a rating card in test sessions before state arrives. */
  initialSandboxMode?: boolean;
  /** Avoid Settings tab-strip pop-in while state is still loading. */
  initialLocalSnapshots?: boolean;
  accountSettings?: ReactNode;
  /** Menu entries a host adds to the end of the profile menu, such as its account page and sign-out. */
  accountMenu?: ReactNode;
} = {}) {
  const hasAccountSettings = accountSettings != null;
  const initialRoute = useMemo<AppRoute>(() => {
    const parsed = parseAppRoute(initialPath, { accountSettings: hasAccountSettings });
    if (!parsed || (parsed.view === "evals" && !evalSuiteEnabled)) {
      return { view: "today" };
    }
    return parsed;
  }, [initialPath, evalSuiteEnabled, hasAccountSettings]);
  const [view, setView] = useState<View>(initialRoute.view);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>(
    initialRoute.view === "settings" ? initialRoute.page : "profiles",
  );
  // Settings › AI view (level 3, local state): model choices or their providers.
  const [aiSettingsSection, setAiSettingsSection] =
    useState<AiSettingsSection>("models");
  const viewRef = useRef<View>(view);
  viewRef.current = view;
  // Where "Close" on the extension setup screen goes back to.
  const extensionReturnRef = useRef<View>("today");
  const extensionStageRef = useRef<ExtensionSetupStageId | undefined>(undefined);
  const openExtensionSetup = (stage?: ExtensionSetupStageId) => {
    extensionStageRef.current = stage;
    navigate("extension");
  };
  const [progressTab, setProgressTab] = useState<ProgressTab>(
    initialRoute.view === "history" ? initialRoute.tab : "overview",
  );
  const [agentsTab, setAgentsTab] = useState<AgentsTab>(
    initialRoute.view === "agents" ? initialRoute.tab : "agents",
  );
  const [diagnosticId, setDiagnosticId] = useState<string | undefined>(
    initialRoute.view === "agents" ? initialRoute.traceId : undefined,
  );
  const [evalTab, setEvalTab] = useState<EvalsTab>(
    initialRoute.view === "evals" ? initialRoute.tab : "catalog",
  );
  const [evalRunId, setEvalRunId] = useState<string | undefined>(
    initialRoute.view === "evals" ? initialRoute.runId : undefined,
  );
  const [evalTraceId, setEvalTraceId] = useState<string | undefined>(
    initialRoute.view === "evals" ? initialRoute.traceId : undefined,
  );
  const [reviewFlagId, setReviewFlagId] = useState<string | undefined>(
    initialRoute.view === "settings" ? initialRoute.flagId : undefined,
  );
  const [deepLinked, setDeepLinked] = useState(
    initialRoute.view !== "today",
  );
  const [state, setState] = useState<any>();
  const [initialReadFailed, setInitialReadFailed] = useState(false);
  const showAiSettings = Boolean(state) && state.aiConfiguration?.mode !== "managed";
  const snapshotsAvailable = state ? state.capabilities?.localSnapshots === true : initialLocalSnapshots;
  const showEvalSuite = Boolean(state?.capabilities?.evalSuite ?? evalSuiteEnabled);
  const showEvalSuiteRef = useRef(showEvalSuite);
  showEvalSuiteRef.current = showEvalSuite;
  const storageMode = useRef<"practice" | "test">("practice");
  const activeProfileIdRef = useRef("default");
  const [attempt, setAttempt] = useState<Attempt>();
  const [revisitChain, setRevisitChain] = useState<Attempt[]>([]);
  const [source, setSource] = useState("");
  useRegisterReportContext("workspace", () => ({
    view,
    ...(attempt?.id ? { attemptId: attempt.id } : {}),
    ...(attempt?.problem.title ? { problemTitle: attempt.problem.title } : {}),
    ...(view === "attempt" && attempt?.phase === "active"
      ? {
          codeSnapshot: {
            source,
            language: attempt.language,
            filePath: languageConfig(attempt.language).filename,
          },
        }
      : {}),
  }));
  const [connection, setConnection] = useState<BridgeConnection>(() =>
    initialBridgeState(),
  );
  const connectionRef = useRef<BridgeConnection>(connection);
  connectionRef.current = connection;
  const awaitingLeetCodeLogin = useRef(false);
  const problemHydrationTriedRef = useRef<Set<string>>(new Set());
  const loginPopupRef = useRef<PopupHandle | null>(null);
  const stopLoginWatchRef = useRef<(() => void) | undefined>(undefined);
  const bridgeProbeInFlight = useRef<Promise<BridgeConnection> | undefined>(
    undefined,
  );
  const lastAutoBridgeCheckAt = useRef(0);
  const [aocConnection, setAocConnection] = useState<AocConnection>(() =>
    initialAocConnection(),
  );
  const [puzzleCollection, setPuzzleCollection] = useState<PuzzleCollectionId>(
    initialRoute.view === "puzzles" ? initialRoute.collection : "aoc",
  );
  const [aocDay, setAocDay] = useState<number | undefined>(
    initialRoute.view === "puzzles" && initialRoute.collection === "aoc"
      ? initialRoute.item
      : undefined,
  );
  const [scMission, setScMission] = useState<number | undefined>(
    initialRoute.view === "puzzles" && initialRoute.collection === "systemscheck"
      ? initialRoute.item
      : undefined,
  );
  const aocDayOpen =
    view === "puzzles" &&
    puzzleCollection === "aoc" &&
    aocDay !== undefined &&
    canOpenAoc(aocConnection);
  const aocConnectionRef = useRef<AocConnection>(aocConnection);
  aocConnectionRef.current = aocConnection;
  const aocProbeInFlight = useRef<Promise<AocConnection> | undefined>(
    undefined,
  );
  const awaitingAocLogin = useRef(false);
  const aocLoginPopupRef = useRef<PopupHandle | null>(null);
  const stopAocLoginWatchRef = useRef<(() => void) | undefined>(undefined);
  const [systemsCheckConnection, setSystemsCheckConnection] =
    useState<SystemsCheckConnection>(() => initialSystemsCheckConnection());
  const scMissionOpen =
    view === "puzzles" &&
    puzzleCollection === "systemscheck" &&
    scMission !== undefined &&
    canOpenSystemsCheck(systemsCheckConnection);
  const scConnectionRef = useRef<SystemsCheckConnection>(systemsCheckConnection);
  scConnectionRef.current = systemsCheckConnection;
  const scProbeInFlight = useRef<Promise<SystemsCheckConnection> | undefined>(
    undefined,
  );
  const awaitingScLogin = useRef(false);
  const scLoginPopupRef = useRef<PopupHandle | null>(null);
  const stopScLoginWatchRef = useRef<(() => void) | undefined>(undefined);
  const [localOllamaConnection, setLocalOllamaConnection] =
    useState<LocalOllamaConnection>(() => initialLocalOllamaConnection());
  const localOllamaProbeInFlight = useRef<
    Promise<LocalOllamaConnection> | undefined
  >(undefined);
  const [localAcpConnection, setLocalAcpConnection] =
    useState<LocalAcpConnection>(() => initialLocalAcpConnection());
  const localAcpProbeInFlight = useRef<
    Promise<LocalAcpConnection> | undefined
  >(undefined);
  const puzzleWorkbenchOpen = aocDayOpen || scMissionOpen;
  const [agentStatus, setAgentStatus] = useState<any>();
  const [preferredLanguage, setPreferredLanguage] =
    useState<LanguageId>("java");
  const [todayMode, setTodayMode] = useState<TodayViewMode>("cue");
  useEffect(() => {
    setTodayMode(readStoredTodayMode("cue"));
  }, []);
  const handleTodayModeChange = (next: TodayViewMode) => {
    setTodayMode(next);
    writeStoredTodayMode(next);
  };
  const [sessionLanguage, setSessionLanguage] = useState<LanguageId>("java");
  const [aocLanguage, setAocLanguage] = useState<LanguageId>("java");
  const [javaStatus, setJavaStatus] = useState("Not loaded");
  const [javaDetail, setJavaDetail] = useState(DEFAULT_JAVA_DETAIL);
  const [cppStatus, setCppStatus] = useState("Not loaded");
  const [cppDetail, setCppDetail] = useState("C++23 · browser clangd-wasm + local fallback");
  const [engineStatuses, setEngineStatuses] = useState<
    Partial<Record<LanguageId, { state: string; detail: string }>>
  >({});
  const [busy, setBusy] = useState("");
  const [agentStopping, setAgentStopping] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [saveStatus, setSaveStatus] = useState("All changes saved");
  const [now, setNow] = useState(Date.now());
  const [selected, setSelected] = useState<Problem>();
  const [selectedPrescription, setSelectedPrescription] =
    useState<Prescription>();
  const [minutes, setMinutes] = useState(25);
  const [testSession, setTestSession] = useState(false);
  const [prepareOptionsOpen, setPrepareOptionsOpen] = useState(false);
  const [otherTab, setOtherTab] = useState(false);
  const [judgeBusy, setJudgeBusy] = useState(false);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [walkthroughStepIndex, setWalkthroughStepIndex] = useState(0);
  const demoAbortRef = useRef<AbortController | null>(null);
  const recorder = useRef<Recorder | undefined>(undefined);
  const active = useRef<Attempt | undefined>(undefined);
  active.current = attempt;
  const releaseLock = useRef<(() => Promise<void>) | undefined>(undefined);
  const owner = useRef(false);
  const opening = useRef(false);
  const closing = useRef(false);
  const automaticallyFinished = useRef("");
  const pollBusy = useRef(false);
  const pausePending = useRef(0);
  const agentWork = useRef<
    | {
        token: string;
        id: string;
        action: "evaluate" | "coach" | "reflect" | "prepare";
        messageId?: string;
        controller: AbortController;
        poll?: ReturnType<typeof setInterval>;
      }
    | undefined
  >(undefined);
  const profiles: ProfilesPayloadDto | undefined = state?.profiles;
  const activeProfile =
    profiles?.profiles?.find((p) => p.id === profiles.activeProfileId) ??
    profiles?.profiles?.[0];
  const activeProfileId = activeProfile?.id ?? "default";
  activeProfileIdRef.current = activeProfileId;
  useEffect(() => {
    setWalkthroughOpen(false);
  }, [activeProfileId]);
  const { reset: resetFeedbackCache } = useAiFeedbackLookup();
  const feedbackScope = `${activeProfileId}:${Boolean(state?.sandboxMode)}`;
  const prevFeedbackScopeRef = useRef(feedbackScope);
  useEffect(() => {
    if (prevFeedbackScopeRef.current === feedbackScope) return;
    prevFeedbackScopeRef.current = feedbackScope;
    resetFeedbackCache();
  }, [feedbackScope, resetFeedbackCache]);
  const showOnboarding = Boolean(
    state &&
      !state.sandboxMode &&
      state.ratings?.onboarding?.showWelcomePicker &&
      view !== "attempt" &&
      !deepLinked,
  );
  const prescription = useProblemPrescription(
    view === "today" &&
      !!state &&
      !state.recommendation &&
      !state.sandboxMode &&
      !showOnboarding,
    state?.serverTime,
    !!connection?.isSignedIn,
    !!agentStatus?.signedIn,
    preferredLanguage,
    Boolean(connection?.isPremium),
    activeProfileId,
  );
  const searchId = prescription.status.job?.id;
  const searchState = prescription.status.job?.state;
  const aiSettingsOpen = view === "settings" && settingsPage === "ai";
  const allowanceSignal = useMemo(
    () => ({ state, searchId, searchState, aiSettingsOpen }),
    [state, searchId, searchState, aiSettingsOpen],
  );
  const policy = state?.aiConfiguration;
  const {
    allowance,
    now: allowanceNow,
    loading: loadingAllowance,
    unavailable: allowanceUnavailable,
    retry: retryAllowance,
  } = useAiAllowance(Boolean(policy), allowanceSignal);
  const expectsAllowance = policy?.available !== false &&
    (policy?.mode === "managed" || policy?.allowManagedFallback);
  // The account menu paints before the policy that enables the allowance read.
  const pendingSidebarUsage = state
    ? expectsAllowance && loadingAllowance
    : hasAccountSettings && !initialReadFailed;
  const catalogSyncBusy = useRef(false);
  const applyConnection = useCallback((next: BridgeConnection) => {
    if (connectionRef.current.isSignedIn && !next.isSignedIn && viewRef.current === "attempt"
        && active.current?.phase === "active" && !active.current.demonstration && active.current.problem.questionId !== "demo") {
      setNotice("LeetCode disconnected. Reconnect in Settings → Connections to run tests or submit.");
    }
    connectionRef.current = next;
    setConnection(next);
    writeCachedBridgeConnection(next);
  }, []);
  const applyAgentStatus = useCallback((next: any) => {
    setAgentStatus(next);
    writeCachedAgentStatus(next);
  }, []);
  const warmLanguage = useCallback((next: LanguageId) => {
    void getLanguageEngine(next)
      .verify({ maxAgeMs: ENGINE_RESUME_MAX_AGE_MS })
      .catch(() => {});
  }, []);
  const verifyLanguage = useCallback(
    (next: LanguageId, opts?: { force?: boolean; maxAgeMs?: number }) =>
      getLanguageEngine(next).verify(opts),
    [],
  );
  const engineLifecycleRef = useRef<EngineLifecycleController | null>(null);
  const lifecycleStateRef = useRef<{
    activeLanguage: LanguageId;
    shouldAutoWarm: boolean;
    isPausedAttempt: boolean;
  }>({
    activeLanguage: "java",
    shouldAutoWarm: false,
    isPausedAttempt: false,
  });
  const saveProfileLanguage = async (next: LanguageId) => {
    const res = await api("/api/profiles", {
      action: "set-language",
      language: next,
    });
    const saved = normalizeLanguage(res.language ?? next);
    setPreferredLanguage(saved);
    await reload();
  };
  const reload = useCallback(async () => {
    const data = await api("/api/state");
    storageMode.current = data.sandboxMode ? "test" : "practice";
    const profileId = data.profiles?.activeProfileId ?? "default";
    activeProfileIdRef.current = profileId;
    const serverLang = normalizeLanguage(data.defaultLanguage);
    setPreferredLanguage(serverLang);
    setState(data);
    return data;
  }, []);
  useEffect(() => {
    if (
      !connection.isSignedIn ||
      !state ||
      state.sandboxMode ||
      view === "attempt" ||
      showOnboarding
    )
      return;
    const sync = state.ratings?.catalogSync;
    if (!sync?.needsRefresh) return;
    if (sync.backoffUntil && Date.now() < sync.backoffUntil) return;
    if (catalogSyncBusy.current) return;
    let live = true;
    const timer = setTimeout(async () => {
      catalogSyncBusy.current = true;
      try {
        const page: any = await bridge("list", {
          skip: sync.nextSkip ?? 0,
          limit: 100,
        });
        if (!live) return;
        await api("/api/catalog-sync", {
          action: "ingest-page",
          skip: sync.nextSkip ?? 0,
          totalNum: Number(page.totalNum ?? 0),
          questions: Array.isArray(page.questions) ? page.questions : [],
        });
        if (live) await reload().catch(() => {});
      } catch (e) {
        if (live) {
          await api("/api/catalog-sync", {
            action: "record-error",
            error: errorText(e),
          }).catch(() => {});
        }
      } finally {
        catalogSyncBusy.current = false;
      }
    }, 800);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [
    connection.isSignedIn,
    state?.ratings?.catalogSync?.nextSkip,
    state?.ratings?.catalogSync?.needsRefresh,
    state?.ratings?.catalogSync?.backoffUntil,
    state?.sandboxMode,
    view,
    showOnboarding,
    activeProfileId,
    reload,
  ]);
  const hydrateAttempt = async (
    raw: Attempt,
    fallbackProblem?: Problem,
  ): Promise<Attempt> => {
    const existingProblem =
      fallbackProblem ??
      (active.current?.problem.titleSlug === raw.problem.titleSlug
        ? active.current.problem
        : undefined);
    const preserved = preserveHydratedProblem(raw.problem, existingProblem);
    const problem = preserved.content
      ? preserved
      : await hydrateProblemFromCache(preserved);
    return problem === raw.problem ? raw : { ...raw, problem };
  };
  const showError = (e: unknown) => setError(errorText(e));
  const refreshAttempt = async (isCurrent = () => true) => {
    if (!active.current) return;
    const id = active.current.id;
    const { attempt: rawAttempt, revisitChain: rawChain } = await api(
      "/api/attempts/" + id,
    );
    const a = await hydrateAttempt(rawAttempt);
    if (active.current?.id === id && isCurrent()) {
      if (Array.isArray(rawChain)) setRevisitChain(rawChain);
      const current =
        recorder.current?.attempt.id === id
          ? recorder.current.acceptAttempt(a)
          : a;
      active.current = current;
      setAttempt(current);
    }
    return a as Attempt;
  };
  const acquire = async (id: string) => {
    await releaseLock.current?.();
    releaseLock.current = undefined;
    owner.current = false;
    setOtherTab(true);
    if (!navigator.locks) {
      owner.current = true;
      setOtherTab(false);
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const held = navigator.locks.request(
        "c2c-attempt-" + id,
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            resolve(false);
            return;
          }
          owner.current = true;
          setOtherTab(false);
          resolve(true);
          await new Promise<void>((release) => {
            releaseLock.current = () => {
              owner.current = false;
              release();
              return held.then(() => {});
            };
          });
        },
      );
    });
  };
  const syncBrowserUrl = useCallback(
    (route: AppRoute, mode: "push" | "replace" = "push") => {
      if (typeof window === "undefined") return;
      const nextPath = formatAppRoute(route);
      const current = `${window.location.pathname}${window.location.search}`;
      if (current === nextPath) return;
      if (mode === "push") {
        window.history.pushState(null, "", nextPath);
      } else {
        window.history.replaceState(null, "", nextPath);
      }
    },
    [],
  );
  useEffect(() => {
    if (view === "settings" && settingsPage === "data" && snapshotsAvailable === false) {
      setSettingsPage("profiles");
      syncBrowserUrl({ view: "settings", page: "profiles" }, "replace");
    }
  }, [view, settingsPage, snapshotsAvailable, syncBrowserUrl]);

  const open = useCallback(
    async (id: string, historyMode: "push" | "replace" | "none" = "push") => {
      if (opening.current) return;
      opening.current = true;
      setBusy("Recovering your session");
      setError("");
      try {
        const { attempt: rawAttempt, serverTime, revisitChain: rawChain } =
          await api("/api/attempts/" + id);
        let hydratedProblem = await hydrateProblemFromCache(rawAttempt.problem);
        if (
          !hydratedProblem.content &&
          hydratedProblem.titleSlug !== demoProblem.titleSlug &&
          connectionRef.current.isSignedIn
        ) {
          try {
            const fetched = await bridge("problem", {
              slug: hydratedProblem.titleSlug,
            });
            if (fetched?.content) {
              await cacheLeetCodeProblem(fetched).catch(() => {});
              hydratedProblem = {
                ...hydratedProblem,
                content: fetched.content,
                exampleInputs: fetched.exampleInputs,
                javaStarter: fetched.javaStarter,
                ...(fetched.cppStarter ? { cppStarter: fetched.cppStarter } : {}),
                ...(fetched.starters ? { starters: fetched.starters } : {}),
              };
            }
          } catch {
            /* Keep metadata-only problem when bridge fetch is unavailable. */
          }
        }
        const a =
          hydratedProblem === rawAttempt.problem
            ? rawAttempt
            : { ...rawAttempt, problem: hydratedProblem };
        const owned = await acquire(id);
        const r = new Recorder(a, serverTime, setSaveStatus);
        recorder.current = r;
        if (owned) await r.recover();
        const recovered = r.attempt;
        active.current = recovered;
        setNow(r.now());
        setRevisitChain(Array.isArray(rawChain) ? rawChain : []);
        setAttempt(recovered);
        setSource(recovered.source);
        setView("attempt");
        if (historyMode !== "none") {
          syncBrowserUrl({ view: "attempt", attemptId: id }, historyMode);
        }
        if (["active", "paused"].includes(recovered.phase)) {
          warmLanguage(attemptLanguage(recovered));
        }
        const openKey = openAttemptKey(
          storageMode.current,
          activeProfileIdRef.current,
        );
        if (isOngoingAttempt(recovered, storageMode.current === "test")) {
          localStorage.setItem(openKey, id);
        } else {
          localStorage.removeItem(openKey);
        }
      } catch (e) {
        showError(e);
      } finally {
        opening.current = false;
        setBusy("");
      }
    },
    [reload, warmLanguage, syncBrowserUrl],
  );
  useEffect(() => {
    migrateLegacyDuoStorage();
    const cachedBridge = readCachedBridgeConnection();
    if (cachedBridge) {
      connectionRef.current = cachedBridge;
      setConnection(cachedBridge);
    }
    const cachedAgent = readCachedAgentStatus();
    if (cachedAgent) setAgentStatus(cachedAgent);

    const applyParsedRouteState = (route: AppRoute, evalAllowed = showEvalSuiteRef.current) => {
      switch (route.view) {
        case "today":
          setAocDay(undefined);
          setScMission(undefined);
          setView("today");
          break;
        case "puzzles":
          setPuzzleCollection(route.collection);
          setAocDay(route.collection === "aoc" ? route.item : undefined);
          setScMission(route.collection === "systemscheck" ? route.item : undefined);
          setView("puzzles");
          break;
        case "history":
          setAocDay(undefined);
          setScMission(undefined);
          setProgressTab(route.tab);
          setView("history");
          break;
        case "agents":
          setAocDay(undefined);
          setScMission(undefined);
          setAgentsTab(route.tab);
          setDiagnosticId(route.traceId);
          setView("agents");
          break;
        case "evals":
          setAocDay(undefined);
          setScMission(undefined);
          if (!evalAllowed) {
            setView("today");
            return false;
          }
          setEvalTab(route.tab);
          setEvalRunId(route.runId);
          setEvalTraceId(route.traceId);
          setView("evals");
          break;
        case "settings":
          setAocDay(undefined);
          setScMission(undefined);
          setSettingsPage(route.page);
          setReviewFlagId(route.flagId);
          setView("settings");
          break;
        case "extension":
          setAocDay(undefined);
          setScMission(undefined);
          setView("extension");
          break;
      }
      return true;
    };

    void reload()
      .then((data) => {
        const evalAllowed = Boolean(data?.capabilities?.evalSuite ?? evalSuiteEnabled);
        const legacy = parseLegacyQueryRoute(window.location.search);
        if (legacy) {
          setDeepLinked(true);
          if (legacy.view === "attempt") {
            if (
              data.attempts.some(
                (a: AttemptSummary) => a.id === legacy.attemptId,
              )
            ) {
              void open(legacy.attemptId, "replace");
            } else {
              syncBrowserUrl({ view: "today" }, "replace");
              setView("today");
            }
            return;
          }
          if (!applyParsedRouteState(legacy, evalAllowed)) {
            syncBrowserUrl({ view: "today" }, "replace");
            return;
          }
          syncBrowserUrl(legacy, "replace");
          return;
        }

        const route = parseAppRoute(window.location.pathname, { accountSettings: hasAccountSettings }) ?? {
          view: "today",
        };
        if (route.view === "attempt") {
          setDeepLinked(true);
          if (
            data.attempts.some((a: AttemptSummary) => a.id === route.attemptId)
          ) {
            void open(route.attemptId, "replace");
          } else {
            syncBrowserUrl({ view: "today" }, "replace");
            setView("today");
          }
          return;
        }

        if (route.view !== "today") {
          setDeepLinked(true);
          if (!applyParsedRouteState(route, evalAllowed)) {
            syncBrowserUrl({ view: "today" }, "replace");
            return;
          }
          syncBrowserUrl(route, "replace");
          return;
        }

        syncBrowserUrl({ view: "today" }, "replace");
        const profileId = data.profiles?.activeProfileId ?? "default";
        const mode = data.sandboxMode ? "test" : "practice";
        const openKey = openAttemptKey(mode, profileId);
        let last = localStorage.getItem(openKey);
        // A host gives the account's first profile its own ID. Carry over the pointer saved
        // under the local default ID once, for that profile only.
        const startsFromDefault = data.profiles?.profiles?.some(
          (p: { id: string; isDefault: boolean }) => p.id === profileId && p.isDefault,
        );
        if (!last && profileId !== "default" && startsFromDefault) {
          const previousKey = openAttemptKey(mode, "default");
          const previous = localStorage.getItem(previousKey);
          if (previous && data.attempts.some((a: AttemptSummary) => a.id === previous)) {
            last = previous;
            localStorage.setItem(openKey, previous);
            localStorage.removeItem(previousKey);
          }
        }
        const lastAttempt = last
          ? (data.attempts as AttemptSummary[]).find((a) => a.id === last)
          : undefined;
        if (
          lastAttempt &&
          isOngoingAttemptSummary(lastAttempt, Boolean(data.sandboxMode))
        ) {
          void open(lastAttempt.id, "replace");
        } else if (last) {
          localStorage.removeItem(openKey);
        }
      })
      .catch((error) => {
        setInitialReadFailed(true);
        showError(error);
      });
    void api("/api/agent")
      .then(applyAgentStatus)
      .catch(() => applyAgentStatus({ signedIn: false }));
    void runBridgeProbe().then(applyConnection);
    const engineCleanups: Array<() => void> = [];
    for (const langId of ALL_LANGUAGE_IDS) {
      const eng = getLanguageEngine(langId);
      const syncEngine = () => {
        if (langId === "java") {
          setJavaStatus(eng.state);
          setJavaDetail(eng.detail);
        } else if (langId === "cpp") {
          setCppStatus(eng.state);
          setCppDetail(eng.detail);
        }
        setEngineStatuses((prev) => ({
          ...prev,
          [langId]: { state: eng.state, detail: eng.detail },
        }));
      };
      eng.listeners.add(syncEngine);
      syncEngine();
      engineCleanups.push(() => eng.listeners.delete(syncEngine));
    }
    const interval = setInterval(
      () => setNow(recorder.current?.now() ?? Date.now()),
      250,
    );
    return () => {
      clearInterval(interval);
      for (const cleanup of engineCleanups) cleanup();
      stopLoginWatchRef.current?.();
      stopAocLoginWatchRef.current?.();
      releaseLock.current?.();
    };
  }, [reload, open, hasAccountSettings]);
  useEffect(() => {
    if (
      !attempt ||
      attempt.problem.content ||
      attempt.problem.titleSlug === demoProblem.titleSlug
    ) {
      return;
    }
    const key = `${attempt.id}:${connection.isSignedIn ? "signed-in" : "cache-only"}`;
    if (problemHydrationTriedRef.current.has(key)) return;
    problemHydrationTriedRef.current.add(key);

    let live = true;
    void (async () => {
      let hydrated = await hydrateProblemFromCache(attempt.problem);
      if (!hydrated.content && connection.isSignedIn) {
        try {
          const fetched = await bridge("problem", {
            slug: hydrated.titleSlug,
          });
          if (fetched?.content) {
            await cacheLeetCodeProblem(fetched).catch(() => {});
            hydrated = {
              ...hydrated,
              content: fetched.content,
              exampleInputs: fetched.exampleInputs,
              javaStarter: fetched.javaStarter,
              ...(fetched.cppStarter ? { cppStarter: fetched.cppStarter } : {}),
              ...(fetched.starters ? { starters: fetched.starters } : {}),
            };
          }
        } catch {
          /* Keep metadata-only problem when bridge fetch is unavailable. */
        }
      }
      if (!live || !hydrated.content) return;
      if (recorder.current?.attempt.id === attempt.id) {
        const merged = preserveHydratedProblem(
          recorder.current.attempt.problem,
          hydrated,
        );
        if (merged !== recorder.current.attempt.problem) {
          recorder.current.attempt = {
            ...recorder.current.attempt,
            problem: merged,
          };
        }
      }
      if (active.current?.id === attempt.id) {
        const merged = preserveHydratedProblem(active.current.problem, hydrated);
        if (merged !== active.current.problem) {
          active.current = { ...active.current, problem: merged };
        }
      }
      setAttempt((prev) => {
        if (!prev || prev.id !== attempt.id) return prev;
        const merged = preserveHydratedProblem(prev.problem, hydrated);
        return merged === prev.problem ? prev : { ...prev, problem: merged };
      });
    })();
    return () => {
      live = false;
    };
  }, [
    attempt?.id,
    attempt?.problem.titleSlug,
    attempt?.problem.content,
    connection.isSignedIn,
  ]);
  useEffect(() => {
    const wrapEngine = (lang: LanguageId): ManagedCodingEngine => {
      const eng = getLanguageEngine(lang);
      return {
        get ready() {
          return eng.ready;
        },
        get state() {
          return eng.state;
        },
        isError: () =>
          lang === "cpp"
            ? CPP_ERROR_RE.test(eng.state)
            : lang === "java"
              ? JAVA_ERROR_RE.test(eng.state)
              : ENGINE_ERROR_RE.test(eng.state),
        isIdle: () =>
          lang === "cpp"
            ? CPP_IDLE_STATES.has(eng.state)
            : lang === "java"
              ? JAVA_IDLE_STATES.has(eng.state)
              : ENGINE_IDLE_STATES.has(eng.state),
        prepare: () => eng.prepare(),
        verify: (opts) => eng.verify(opts),
        cooldown: (minIdleMs) => eng.cooldown(minIdleMs),
      };
    };

    const controller = new EngineLifecycleController({
      getActiveLanguage: () => lifecycleStateRef.current.activeLanguage,
      shouldAutoWarm: () => lifecycleStateRef.current.shouldAutoWarm,
      isPausedAttempt: () => lifecycleStateRef.current.isPausedAttempt,
      isWindowActive: () => !document.hidden && document.hasFocus(),
      getEngine: wrapEngine,
      allEngines: () => ALL_LANGUAGE_IDS.map(wrapEngine),
    });
    engineLifecycleRef.current = controller;

    const handleVisibility = () => {
      if (document.hidden) controller.onInactive();
      else controller.onActive();
    };
    const handleFocus = () => controller.onActive();
    const handleBlur = () => controller.onInactive();
    const handleFreeze = () => controller.onFreeze();
    const handleResumeOrShow = () => {
      if (!document.hidden && document.hasFocus()) controller.onActive();
    };

    window.addEventListener("focus", handleFocus);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("pageshow", handleResumeOrShow);
    document.addEventListener("visibilitychange", handleVisibility);
    document.addEventListener("freeze", handleFreeze);
    document.addEventListener("resume", handleResumeOrShow);

    if (document.hidden || !document.hasFocus()) {
      controller.onInactive();
    } else {
      controller.onStateChange();
    }

    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("pageshow", handleResumeOrShow);
      document.removeEventListener("visibilitychange", handleVisibility);
      document.removeEventListener("freeze", handleFreeze);
      document.removeEventListener("resume", handleResumeOrShow);
      controller.dispose();
      if (engineLifecycleRef.current === controller) {
        engineLifecycleRef.current = null;
      }
    };
  }, []);
  useEffect(() => {
    const interval = setInterval(() => {
      if (
        owner.current &&
        recorder.current &&
        ["active", "paused"].includes(active.current?.phase ?? "")
      )
        void recorder.current.flush().catch(() => {});
    }, 800);
    return () => clearInterval(interval);
  }, []);
  const finish = useCallback(
    async (expired = false, accepted?: JudgeJob) => {
      const a = active.current,
        r = recorder.current;
      if (
        !a ||
        !r ||
        !owner.current ||
        closing.current ||
        !["active", "paused"].includes(a.phase)
      )
        return;
      closing.current = true;
      setBusy(
        expired ? "Time is up · saving your attempt" : "Saving your attempt",
      );
      try {
        r.record({
          type: "finish",
          detail: expired
            ? "time budget reached"
            : accepted
              ? "submission accepted"
              : "finished early",
          ...(accepted ? { jobId: accepted.id } : {}),
        });
        await r.flush();
        const result = await api("/api/attempts/" + a.id, { action: "finish" });
        if (!result.attempt.sealed)
          await api("/api/attempts/" + a.id, { action: "seal" });
        const { attempt: doneRaw, revisitChain: rawChain } = await api(
          "/api/attempts/" + a.id,
        );
        const done = await hydrateAttempt(doneRaw);
        if (Array.isArray(rawChain)) setRevisitChain(rawChain);
        setAttempt(done);
        setSource(done.source);
        r.attempt = done;
        await reload();
        setNotice(
          expired
            ? "Time is up. Attempt saved."
            : accepted
              ? "Accepted. Attempt saved."
              : "Attempt saved.",
        );
      } catch (e) {
        showError(e);
      } finally {
        closing.current = false;
        setBusy("");
      }
    },
    [reload],
  );
  useEffect(() => {
    if (
      attempt?.phase === "active" &&
      clockRemaining(attempt, now) <= 0 &&
      !otherTab
    )
      void finish(true);
  }, [attempt, now, finish, otherTab]);
  useEffect(() => {
    if (
      !attempt ||
      !["active", "paused"].includes(attempt.phase) ||
      !owner.current ||
      otherTab ||
      busy ||
      judgeBusy
    )
      return;
    const accepted = acceptedSubmission(attempt.jobs);
    if (!accepted) return;
    const key = `${attempt.id}:${accepted.id}`;
    if (automaticallyFinished.current === key) return;
    automaticallyFinished.current = key;
    // The normal finish flow flushes all buffered edits before sealing. Never
    // seal on the server as a side effect of receiving a judge result.
    void finish(false, accepted);
  }, [attempt, busy, judgeBusy, otherTab, finish]);
  const changePause = useCallback(
    async (
      action: "pause" | "resume",
      reason: "manual" | "window-blur" | "tab-hidden" = "manual",
    ) => {
      const r = recorder.current;
      if (
        !r ||
        !owner.current ||
        closing.current ||
        (action === "resume" && pausePending.current > 0) ||
        (action === "pause"
          ? r.attempt.phase !== "active" || r.now() >= r.attempt.deadline
          : r.attempt.phase !== "paused")
      )
        return;
      pausePending.current++;
      setBusy(action === "pause" ? "Pausing" : "Resuming");
      try {
        if (action === "resume") {
          await r.flush();
          const resumeLang = attemptLanguage(r.attempt);
          if (r.attempt.problem.questionId === "demo") {
            warmLanguage(resumeLang);
          } else if (resumeLang === "java") {
            await java().verify({ maxAgeMs: ENGINE_RESUME_MAX_AGE_MS });
          } else {
            await getLanguageEngine(resumeLang)
              .verify({ maxAgeMs: ENGINE_RESUME_MAX_AGE_MS })
              .catch(() => {});
          }
          // Warming the language engine must never resume an assessment in a background window.
          if (document.hidden || !document.hasFocus()) return;
        }
        r.record({
          type: action,
          origin: reason,
          detail: action === "pause" ? reason : "explicit user resume",
        });
        active.current = r.attempt;
        setAttempt(r.attempt);
        await r.flush();
        if (recorder.current === r) {
          active.current = r.attempt;
          setAttempt(r.attempt);
        }
      } catch (e) {
        showError(e);
      } finally {
        pausePending.current--;
        if (!pausePending.current) setBusy("");
      }
    },
    [],
  );
  useEffect(() => {
    const record = (detail: string, away?: "window-blur" | "tab-hidden") => {
      const r = recorder.current;
      if (
        !owner.current ||
        !r ||
        closing.current ||
        !["active", "paused"].includes(r.attempt.phase)
      )
        return;
      // changePause records and freezes locally before its first network wait.
      if (away) void changePause("pause", away);
      if (r.attempt.phase === "paused" || r.now() < r.attempt.deadline)
        r.record({ type: "focus", detail });
    };
    const visibility = () =>
      record(
        document.hidden ? "hidden" : "visible",
        document.hidden ? "tab-hidden" : undefined,
      );
    const blur = () => record("window blurred", "window-blur");
    const focus = () => record("window focused");
    const lastActivity = new Map<string, number>();
    const activity = (event: Event) => {
      const r = recorder.current;
      if (
        !owner.current ||
        !r ||
        r.attempt.phase !== "paused" ||
        closing.current
      )
        return;
      const now = r.now();
      if (now - (lastActivity.get(event.type) ?? 0) < 5000) return;
      lastActivity.set(event.type, now);
      // Store the kind of interaction, never keys, clipboard contents or destinations.
      r.record({
        type: "pause-activity",
        detail:
          event.type === "pointerdown"
            ? "Pointer interaction"
            : event.type === "keydown"
              ? "Keyboard interaction"
              : "Scroll interaction",
      });
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", blur);
    window.addEventListener("focus", focus);
    for (const type of ["pointerdown", "keydown", "wheel"])
      document.addEventListener(type, activity, {
        capture: true,
        passive: true,
      });
    const unload = (e: BeforeUnloadEvent) => {
      if (recorder.current?.attempt.phase === "active") {
        void changePause("pause", "tab-hidden");
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", unload);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", blur);
      window.removeEventListener("focus", focus);
      for (const type of ["pointerdown", "keydown", "wheel"])
        document.removeEventListener(type, activity, true);
      window.removeEventListener("beforeunload", unload);
    };
  }, [changePause]);
  useEffect(() => {
    if (
      attempt?.phase === "active" &&
      (document.hidden || !document.hasFocus())
    )
      void changePause("pause", document.hidden ? "tab-hidden" : "window-blur");
  }, [attempt?.id, attempt?.phase, changePause]);
  useEffect(() => {
    const timer = setInterval(async () => {
      const a = active.current;
      if (!a || a.problem.questionId === "demo" || pollBusy.current) return;
      const jobs = a.jobs.filter((j) =>
        ["sending", "judging", "unknown"].includes(j.state),
      );
      if (!jobs.length) return;
      pollBusy.current = true;
      try {
        for (const local of jobs) {
          try {
            const remote: any = await bridge("job", { id: local.id });
            let merged = mergeJob(local, remote);
            if (merged.state === "complete" && merged.kind === "submit") {
              try {
                const verification: any = await bridge("verify", {
                  id: local.id,
                });
                merged.sourceVerification =
                  verification.sourceVerification ?? verification;
              } catch {
                /* Result remains visible when readback is unavailable. */
              }
            }
            await api("/api/attempts/" + a.id, { action: "job", job: merged });
          } catch {
            /* Unknown requests are never re-submitted automatically. */
          }
        }
        if (active.current?.id === a.id) await refreshAttempt();
      } finally {
        pollBusy.current = false;
      }
    }, 2500);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const onPopState = () => {
      const route = parseAppRoute(window.location.pathname, { accountSettings: hasAccountSettings }) ?? {
        view: "today",
      };
      if (viewRef.current === "attempt" && route.view !== "attempt") {
        void changePause("pause");
        localStorage.removeItem(
          openAttemptKey(storageMode.current, activeProfileIdRef.current),
        );
      }
      if (route.view === "attempt") {
        setAocDay(undefined);
        setScMission(undefined);
        if (active.current?.id === route.attemptId) {
          setView("attempt");
          localStorage.setItem(
            openAttemptKey(storageMode.current, activeProfileIdRef.current),
            route.attemptId,
          );
        } else {
          void open(route.attemptId, "none");
        }
        return;
      }
      setError("");
      setNotice("");
      switch (route.view) {
        case "today":
          setAocDay(undefined);
          setScMission(undefined);
          setView("today");
          break;
        case "puzzles":
          setPuzzleCollection(route.collection);
          setAocDay(route.collection === "aoc" ? route.item : undefined);
          setScMission(route.collection === "systemscheck" ? route.item : undefined);
          setView("puzzles");
          break;
        case "history":
          setAocDay(undefined);
          setScMission(undefined);
          setProgressTab(route.tab);
          setView("history");
          break;
        case "agents":
          setAocDay(undefined);
          setScMission(undefined);
          setAgentsTab(route.tab);
          setDiagnosticId(route.traceId);
          setView("agents");
          break;
        case "evals":
          setAocDay(undefined);
          setScMission(undefined);
          setEvalTab(route.tab);
          setEvalRunId(route.runId);
          setEvalTraceId(route.traceId);
          setView("evals");
          break;
        case "settings":
          setAocDay(undefined);
          setScMission(undefined);
          setSettingsPage(route.page);
          setReviewFlagId(route.flagId);
          setView("settings");
          break;
        case "extension":
          setAocDay(undefined);
          setScMission(undefined);
          setView("extension");
          break;
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [changePause, open, hasAccountSettings]);
  // `sub` opens a nested page; omitted, the section's last sub-page is kept.
  function navigate(next: "settings", sub?: SettingsPage): void;
  function navigate(next: "history", sub?: ProgressTab): void;
  function navigate(next: "agents", sub?: AgentsTab): void;
  function navigate(next: View): void;
  function navigate(
    next: View,
    sub?: SettingsPage | ProgressTab | AgentsTab,
  ) {
    if (next !== "attempt") void changePause("pause");
    if (next !== "puzzles") {
      setAocDay(undefined);
      setScMission(undefined);
    }
    if (next === "extension" && view !== "extension") {
      extensionReturnRef.current = view;
    }
    const nextSettingsPage =
      next === "settings" && sub ? (sub as SettingsPage) : settingsPage;
    const nextProgressTab =
      next === "history" && sub ? (sub as ProgressTab) : progressTab;
    const nextAgentsTab =
      next === "agents" && sub ? (sub as AgentsTab) : agentsTab;

    let targetRoute: AppRoute;
    switch (next) {
      case "today":
        targetRoute = { view: "today" };
        break;
      case "puzzles":
        setAocDay(undefined);
        setScMission(undefined);
        targetRoute = { view: "puzzles", collection: puzzleCollection };
        break;
      case "history":
        setProgressTab(nextProgressTab);
        targetRoute = { view: "history", tab: nextProgressTab };
        break;
      case "agents":
        setAgentsTab(nextAgentsTab);
        if (sub && nextAgentsTab !== "workflows") setDiagnosticId(undefined);
        targetRoute = {
          view: "agents",
          tab: nextAgentsTab,
          ...(nextAgentsTab === "workflows" && !sub && diagnosticId
            ? { traceId: diagnosticId }
            : {}),
        };
        break;
      case "evals":
        if (!showEvalSuiteRef.current) {
          targetRoute = { view: "today" };
          syncBrowserUrl(targetRoute, "replace");
          setView("today");
          return;
        }
        setEvalTab("catalog");
        setEvalRunId(undefined);
        setEvalTraceId(undefined);
        targetRoute = { view: "evals", tab: "catalog" };
        break;
      case "settings":
        setSettingsPage(nextSettingsPage);
        targetRoute = {
          view: "settings",
          page: nextSettingsPage,
          flagId: reviewFlagId,
        };
        break;
      case "extension":
        targetRoute = { view: "extension" };
        break;
      case "attempt":
        targetRoute = active.current
          ? { view: "attempt", attemptId: active.current.id }
          : { view: "today" };
        break;
    }

    syncBrowserUrl(targetRoute, "push");
    setView(next);
    setError("");
    setNotice("");
    if (next !== "attempt")
      localStorage.removeItem(
        openAttemptKey(storageMode.current, activeProfileIdRef.current),
      );
    void reload().catch(showError);
    if (
      !["active", "paused"].includes(active.current?.phase ?? "") &&
      Date.now() - connectionRef.current.checkedAt > 3000
    ) {
      void checkBridge();
    }
  }
  const closeLoginPopup = useCallback(() => {
    stopLoginWatchRef.current?.();
    stopLoginWatchRef.current = undefined;
    awaitingLeetCodeLogin.current = false;
    void bridge("closeAuthWindow").catch(() => {});
    const popup = loginPopupRef.current;
    loginPopupRef.current = null;
    if (popup) {
      try {
        popup.close();
      } catch {
        /* Cross-origin opener policy may block close after third-party OAuth redirects. */
      }
    }
  }, []);
  const runBridgeProbe = useCallback(() => {
    if (!bridgeProbeInFlight.current) {
      bridgeProbeInFlight.current = probeLeetCodeBridge().finally(() => {
        bridgeProbeInFlight.current = undefined;
      });
    }
    return bridgeProbeInFlight.current;
  }, []);
  const checkBridge = useCallback(
    async (options: { manual?: boolean } = {}) => {
      if (options.manual) {
        setBusy("Checking LeetCode bridge");
        setError("");
        setNotice("");
      }
      try {
        const prev = connectionRef.current;
        const hadPendingLogin = awaitingLeetCodeLogin.current;
        const hadPopup = Boolean(loginPopupRef.current);
        const next = await runBridgeProbe();
        applyConnection(next);
        if (next.kind === "ready") {
          closeLoginPopup();
          if (hadPopup) window.focus();
          if (
            options.manual ||
            hadPendingLogin ||
            (prev.kind !== "checking" && !prev.isSignedIn) ||
            (prev.isSignedIn && prev.username !== next.username)
          ) {
            setError("");
            setNotice(
              `Connected to LeetCode as ${next.username}${next.isPremium ? " (Premium)" : ""}.`,
            );
          }
          return next;
        }
        if (prev.isSignedIn && !next.isSignedIn) {
          setNotice((curr) =>
            curr.startsWith("Connected to LeetCode") ? "" : curr,
          );
        }
        return next;
      } finally {
        if (options.manual) setBusy("");
      }
    },
    [closeLoginPopup, runBridgeProbe],
  );
  useEffect(() => {
    const onReturn = () => {
      if (
        document.hidden ||
        ["active", "paused"].includes(active.current?.phase ?? "")
      )
        return;
      const cooldown =
        awaitingLeetCodeLogin.current || !connectionRef.current.isSignedIn
          ? 1500
          : 3000;
      const t = Date.now();
      if (t - lastAutoBridgeCheckAt.current < cooldown) return;
      lastAutoBridgeCheckAt.current = t;
      void checkBridge();
    };
    const idleSync = setInterval(() => {
      if (
        document.hidden ||
        ["active", "paused"].includes(active.current?.phase ?? "") ||
        !(
          view === "today" ||
          (view === "settings" && settingsPage === "library") ||
          view === "extension" ||
          (view === "settings" && settingsPage === "connections")
        )
      )
        return;
      lastAutoBridgeCheckAt.current = Date.now();
      void checkBridge();
    }, 20_000);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      clearInterval(idleSync);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [checkBridge, view, settingsPage]);
  const connect = async () => {
    if (
      (connection.kind === "signed-out" ||
        connection.kind === "verification-required") &&
      connection.externalUrl
    ) {
      stopLoginWatchRef.current?.();
      const bounds = popupWindowBounds(window);
      const mode =
        connection.kind === "verification-required" ? "verify" : "login";
      try {
        await bridge("openAuthWindow", { mode, ...bounds });
        loginPopupRef.current = null;
        awaitingLeetCodeLogin.current = true;
        setError("");
        setNotice(
          connection.kind === "signed-out"
            ? "Sign in to LeetCode in the popup window. It will close automatically once signed in."
            : "Complete verification in the LeetCode popup. It will close automatically once cleared.",
        );
        stopLoginWatchRef.current = watchLeetCodeLogin({
          popup: null,
          check: () => checkBridge(),
          shouldStop: () =>
            ["active", "paused"].includes(active.current?.phase ?? ""),
        });
        return;
      } catch {
        // Fallback if the unpacked browser extension hasn't been reloaded to v0.1.6 yet.
        const popup = window.open(
          connection.externalUrl,
          "cue2code-leetcode-signin",
          popupWindowFeatures(window),
        );
        if (!popup) {
          setError(
            "Your browser blocked the sign-in popup. Reload Cue2Code Local Bridge in chrome://extensions or allow popups for http://127.0.0.1:4318.",
          );
          return;
        }
        popup.focus?.();
        loginPopupRef.current = popup;
        awaitingLeetCodeLogin.current = true;
        setError("");
        setNotice(
          "Sign in to LeetCode in the popup window. Reload Cue2Code Local Bridge in chrome://extensions for automatic popup closing.",
        );
        stopLoginWatchRef.current = watchLeetCodeLogin({
          popup,
          check: () => checkBridge(),
          shouldStop: () =>
            ["active", "paused"].includes(active.current?.phase ?? ""),
        });
        return;
      }
    }
    void checkBridge({ manual: true });
  };
  const closeAocLoginPopup = useCallback(() => {
    stopAocLoginWatchRef.current?.();
    stopAocLoginWatchRef.current = undefined;
    awaitingAocLogin.current = false;
    void bridge("closeAuthWindow").catch(() => {});
    const popup = aocLoginPopupRef.current;
    aocLoginPopupRef.current = null;
    if (popup) {
      try {
        popup.close();
      } catch {
        /* Cross-origin opener policy may block close after third-party OAuth redirects. */
      }
    }
  }, []);
  const runAocProbe = useCallback(() => {
    if (!aocProbeInFlight.current) {
      aocProbeInFlight.current = probeAocBridge().finally(() => {
        aocProbeInFlight.current = undefined;
      });
    }
    return aocProbeInFlight.current;
  }, []);
  const checkAocBridge = useCallback(
    async (options: { manual?: boolean } = {}) => {
      if (options.manual) {
        setBusy("Checking Advent of Code bridge");
        setError("");
        setNotice("");
      }
      try {
        const prev = aocConnectionRef.current;
        const hadPendingLogin = awaitingAocLogin.current;
        const hadPopup = Boolean(aocLoginPopupRef.current);
        const next = await runAocProbe();
        setAocConnection(next);
        if (next.kind === "ready") {
          closeAocLoginPopup();
          if (hadPopup) window.focus();
          if (
            options.manual ||
            hadPendingLogin ||
            (prev.kind !== "checking" && !prev.isSignedIn)
          ) {
            setError("");
            setNotice(
              `Connected to Advent of Code as ${next.username || "Adventurer"}.`,
            );
          }
          return next;
        }
        return next;
      } finally {
        if (options.manual) setBusy("");
      }
    },
    [closeAocLoginPopup, runAocProbe],
  );
  // Screens that show the Advent of Code / Systems Check / Local Ollama connectors.
  const aocWatched =
    (view === "puzzles" && puzzleCollection === "aoc") ||
    view === "extension" ||
    showOnboarding ||
    (view === "settings" && settingsPage === "connections");
  useEffect(() => {
    if (aocWatched) {
      void runAocProbe().then(setAocConnection);
    }
  }, [aocWatched, view, settingsPage, puzzleCollection, runAocProbe]);
  useEffect(() => {
    const onFocusAoc = () => {
      if (document.hidden || !aocWatched) return;
      if (awaitingAocLogin.current || !aocConnectionRef.current.isSignedIn) {
        void checkAocBridge();
      }
    };
    window.addEventListener("focus", onFocusAoc);
    document.addEventListener("visibilitychange", onFocusAoc);
    return () => {
      window.removeEventListener("focus", onFocusAoc);
      document.removeEventListener("visibilitychange", onFocusAoc);
    };
  }, [aocWatched, checkAocBridge]);
  const connectAoc = async () => {
    if (aocConnection.kind === "signed-out" && aocConnection.externalUrl) {
      stopAocLoginWatchRef.current?.();
      const bounds = popupWindowBounds(window);
      try {
        await bridge("openAuthWindow", { mode: "aoc-login", ...bounds });
        aocLoginPopupRef.current = null;
        awaitingAocLogin.current = true;
        setError("");
        setNotice(
          "Sign in to Advent of Code in the popup window. It will close automatically once signed in.",
        );
        stopAocLoginWatchRef.current = watchAocLogin({
          popup: null,
          check: () => checkAocBridge(),
          shouldStop: () =>
            ["active", "paused"].includes(active.current?.phase ?? ""),
        });
        return;
      } catch {
        const popup = window.open(
          aocConnection.externalUrl,
          "cue2code-aoc-signin",
          popupWindowFeatures(window),
        );
        if (!popup) {
          setError(
            "Your browser blocked the sign-in popup. Allow popups for http://127.0.0.1:4318 or sign in on adventofcode.com.",
          );
          return;
        }
        popup.focus?.();
        aocLoginPopupRef.current = popup;
        awaitingAocLogin.current = true;
        setError("");
        setNotice("Sign in to Advent of Code in the popup window.");
        stopAocLoginWatchRef.current = watchAocLogin({
          popup,
          check: () => checkAocBridge(),
          shouldStop: () =>
            ["active", "paused"].includes(active.current?.phase ?? ""),
        });
        return;
      }
    }
    void checkAocBridge({ manual: true });
  };

  const closeSystemsCheckLoginPopup = useCallback(() => {
    stopScLoginWatchRef.current?.();
    stopScLoginWatchRef.current = undefined;
    awaitingScLogin.current = false;
    void bridge("closeAuthWindow").catch(() => {});
    const popup = scLoginPopupRef.current;
    scLoginPopupRef.current = null;
    if (popup) {
      try {
        popup.close();
      } catch {}
    }
  }, []);
  const runSystemsCheckProbe = useCallback(() => {
    if (!scProbeInFlight.current) {
      scProbeInFlight.current = probeSystemsCheckBridge().finally(() => {
        scProbeInFlight.current = undefined;
      });
    }
    return scProbeInFlight.current;
  }, []);
  const checkSystemsCheckBridge = useCallback(
    async (options: { manual?: boolean } = {}) => {
      if (options.manual) {
        setBusy("Checking Systems Check bridge");
        setError("");
        setNotice("");
      }
      try {
        const prev = scConnectionRef.current;
        const hadPendingLogin = awaitingScLogin.current;
        const hadPopup = Boolean(scLoginPopupRef.current);
        const next = await runSystemsCheckProbe();
        setSystemsCheckConnection(next);
        if (next.kind === "ready") {
          closeSystemsCheckLoginPopup();
          if (hadPopup) window.focus();
          if (
            options.manual ||
            hadPendingLogin ||
            (prev.kind !== "checking" && !prev.isSignedIn)
          ) {
            setError("");
            setNotice(
              `Connected to Systems Check as ${next.username || "Cadet"}.`,
            );
          }
          return next;
        }
        return next;
      } finally {
        if (options.manual) setBusy("");
      }
    },
    [closeSystemsCheckLoginPopup, runSystemsCheckProbe],
  );
  const scWatched =
    (view === "puzzles" && puzzleCollection === "systemscheck") ||
    view === "extension" ||
    showOnboarding ||
    (view === "settings" && settingsPage === "connections");
  useEffect(() => {
    if (scWatched) {
      void runSystemsCheckProbe().then(setSystemsCheckConnection);
    }
  }, [scWatched, view, settingsPage, puzzleCollection, runSystemsCheckProbe]);
  useEffect(() => {
    const onFocusSc = () => {
      if (document.hidden || !scWatched) return;
      if (awaitingScLogin.current || !scConnectionRef.current.isSignedIn) {
        void checkSystemsCheckBridge();
      }
    };
    window.addEventListener("focus", onFocusSc);
    document.addEventListener("visibilitychange", onFocusSc);
    return () => {
      window.removeEventListener("focus", onFocusSc);
      document.removeEventListener("visibilitychange", onFocusSc);
    };
  }, [scWatched, checkSystemsCheckBridge]);
  const connectSystemsCheck = async () => {
    if (
      systemsCheckConnection.kind === "signed-out" &&
      systemsCheckConnection.externalUrl
    ) {
      stopScLoginWatchRef.current?.();
      const bounds = popupWindowBounds(window);
      try {
        await bridge("openAuthWindow", { mode: "sc-login", ...bounds });
        scLoginPopupRef.current = null;
        awaitingScLogin.current = true;
        setError("");
        setNotice(
          "Sign in to Systems Check in the popup window. It will close automatically once signed in.",
        );
        stopScLoginWatchRef.current = watchSystemsCheckLogin({
          popup: null,
          check: () => checkSystemsCheckBridge(),
          shouldStop: () =>
            ["active", "paused"].includes(active.current?.phase ?? ""),
        });
        return;
      } catch {
        const popup = window.open(
          systemsCheckConnection.externalUrl,
          "cue2code-sc-signin",
          popupWindowFeatures(window),
        );
        if (!popup) {
          setError(
            "Your browser blocked the sign-in popup. Allow popups for this origin or sign in on systemscheck.dev.",
          );
          return;
        }
        popup.focus?.();
        scLoginPopupRef.current = popup;
        awaitingScLogin.current = true;
        setError("");
        setNotice("Sign in to Systems Check in the popup window.");
        stopScLoginWatchRef.current = watchSystemsCheckLogin({
          popup,
          check: () => checkSystemsCheckBridge(),
          shouldStop: () =>
            ["active", "paused"].includes(active.current?.phase ?? ""),
        });
        return;
      }
    }
    void checkSystemsCheckBridge({ manual: true });
  };

  const runLocalOllamaProbe = useCallback(() => {
    if (!localOllamaProbeInFlight.current) {
      localOllamaProbeInFlight.current = probeLocalOllamaBridge().finally(() => {
        localOllamaProbeInFlight.current = undefined;
      });
    }
    return localOllamaProbeInFlight.current;
  }, []);
  const checkLocalOllamaBridge = useCallback(
    async (options: { manual?: boolean } = {}) => {
      if (options.manual) {
        setBusy("Checking Local Ollama bridge");
        setError("");
        setNotice("");
      }
      try {
        const next = await runLocalOllamaProbe();
        setLocalOllamaConnection(next);
        return next;
      } finally {
        if (options.manual) setBusy("");
      }
    },
    [runLocalOllamaProbe],
  );
  useEffect(() => {
    if (
      showAiSettings ||
      view === "extension" ||
      showOnboarding ||
      (view === "settings" && (settingsPage === "ai" || settingsPage === "connections"))
    ) {
      void runLocalOllamaProbe().then(setLocalOllamaConnection);
    }
  }, [showAiSettings, view, settingsPage, showOnboarding, runLocalOllamaProbe]);
  useLocalLlmBridge(localOllamaConnection, showAiSettings);

  const runLocalAcpProbe = useCallback(() => {
    if (!localAcpProbeInFlight.current) {
      localAcpProbeInFlight.current = probeLocalAcpBridge().finally(() => {
        localAcpProbeInFlight.current = undefined;
      });
    }
    return localAcpProbeInFlight.current;
  }, []);
  const checkLocalAcpBridge = useCallback(
    async (options: { manual?: boolean } = {}) => {
      if (options.manual) {
        setBusy("Checking local agent relay");
        setError("");
        setNotice("");
      }
      try {
        const next = await runLocalAcpProbe();
        setLocalAcpConnection(next);
        return next;
      } finally {
        if (options.manual) setBusy("");
      }
    },
    [runLocalAcpProbe],
  );
  useEffect(() => {
    if (
      showAiSettings ||
      view === "extension" ||
      showOnboarding ||
      (view === "settings" && (settingsPage === "ai" || settingsPage === "connections"))
    ) {
      void runLocalAcpProbe().then(setLocalAcpConnection);
    }
  }, [showAiSettings, view, settingsPage, showOnboarding, runLocalAcpProbe]);

  // Extension setup (the wizard and onboarding step) covers all connectors.
  const recheckExtension = () => {
    void checkBridge({ manual: true });
    void checkAocBridge();
    void checkSystemsCheckBridge();
    void checkLocalOllamaBridge();
    void checkLocalAcpBridge();
  };
  const watchExtension = (site: ExtensionSiteId) => {
    if (site === "leetcode") void checkBridge();
    else if (site === "aoc") void checkAocBridge();
    else if (site === "systemscheck") void checkSystemsCheckBridge();
    else if (site === "acp") void checkLocalAcpBridge();
    else void checkLocalOllamaBridge();
  };
  const signInThroughExtension = (site: ExtensionSiteId) => {
    if (site === "leetcode") void connect();
    else if (site === "aoc") void connectAoc();
    else if (site === "systemscheck") void connectSystemsCheck();
  };
  const choose = async (slug: string) => {
    setBusy("Preparing your problem");
    setError("");
    setSessionLanguage(preferredLanguage);
    warmLanguage(preferredLanguage);
    try {
      if (slug !== demoProblem.titleSlug) {
        const latest = await runBridgeProbe();
        applyConnection(latest);
        if (!latest.isSignedIn) {
          throw new Error(`${latest.label}. ${latest.detail}`);
        }
      }
      const p: Problem =
        slug === demoProblem.titleSlug
          ? demoProblem
          : await bridge("problem", { slug });
      if (p.locked)
        throw new Error("This problem is locked for the connected account.");
      const starter = starterForLanguage(p, preferredLanguage);
      if (!starter) {
        const cfg = languageConfig(preferredLanguage);
        throw new Error(
          `This problem has no ${cfg.shortLabel} starter code. Change your practice language in Settings to try another language.`,
        );
      }
      const normalized: Problem = { ...p, javaStarter: p.javaStarter ?? "" };
      await cacheLeetCodeProblem(normalized).catch(() => {});
      setSessionLanguage(preferredLanguage);
      warmLanguage(preferredLanguage);
      setSelected(normalized);
    } catch (e) {
      showError(e);
    } finally {
      setBusy("");
    }
  };
  const choosePracticeProblem = (slug: string) => {
    setSelectedPrescription(undefined);
    setMinutes(25);
    setTestSession(false);
    setPrepareOptionsOpen(true);
    void choose(slug);
  };
  const openDemo = () => choosePracticeProblem(demoProblem.titleSlug);
  const activateAttempt = async (
    raw: Attempt,
    serverTime: number,
    fallbackProblem?: Problem,
  ) => {
    const a = await hydrateAttempt(raw, fallbackProblem);
    await acquire(a.id);
    const r = new Recorder(a, serverTime, setSaveStatus);
    recorder.current = r;
    active.current = a;
    setNow(r.now());
    setAttempt(a);
    setSource(a.source);
    setSelected(undefined);
    setSelectedPrescription(undefined);
    setTestSession(false);
    setPrepareOptionsOpen(false);
    setView("attempt");
    syncBrowserUrl({ view: "attempt", attemptId: a.id }, "push");
    localStorage.setItem(
      openAttemptKey(storageMode.current, activeProfileIdRef.current),
      a.id,
    );
    await reload();
  };
  // Overtime the start dialog can promise. The server checks it again at launch.
  const sessionOvertimeMs =
    selected && selectedPrescription?.slug === selected.titleSlug
      ? calibrationOvertimeMs({
          rated:
            selected.questionId !== "demo" &&
            !testSession &&
            isManualTimeboxRated(selectedPrescription.minutes, minutes),
          revealed: Boolean(state?.ratings?.revealed),
          targetMs: minutes * 60_000,
          maxMinutes: state?.ratings?.preferences?.maxMinutes,
        })
      : 0;
  const start = async () => {
    if (!selected) return;
    const blocker = getStartProblemBlocker({
      sessionLanguage,
      isDemo: selected.questionId === "demo",
      connection: connectionRef.current,
      agentStatus,
      javaStatus: java().state,
      javaDetail: java().lastError || java().detail,
      cppStatus: cpp().state,
      busy: false,
      hasValidMinutes: minutes >= 1 && minutes <= 90,
    });
    if (blocker.blocked) {
      if (!blocker.pending && blocker.reason) setError(blocker.reason);
      return;
    }
    setBusy("Starting assessment");
    try {
      if (selected.questionId === "demo") {
        warmLanguage(sessionLanguage);
      } else if (sessionLanguage === "java") {
        await java().verify({ maxAgeMs: ENGINE_RESUME_MAX_AGE_MS });
      } else {
        await getLanguageEngine(sessionLanguage)
          .verify({ maxAgeMs: ENGINE_RESUME_MAX_AGE_MS })
          .catch(() => {});
      }
      const { attempt: a, serverTime } = await api("/api/state", {
        problem: selected,
        budgetMs: minutes * 60000,
        demonstration: selected.questionId === "demo" || testSession,
        language: sessionLanguage,
        ...(!testSession &&
        selectedPrescription &&
        selectedPrescription.slug === selected.titleSlug
          ? {
              prescriptionId: selectedPrescription.id,
              selectionSpoilerRevealed: Boolean(
                selectedPrescription.selectionSpoilerRevealed,
              ),
              overtimeShown: sessionOvertimeMs > 0,
              isPremium: Boolean(connectionRef.current.isPremium),
            }
          : {}),
      });
      setRevisitChain([]);
      await activateAttempt(a, serverTime, selected);
    } catch (e) {
      showError(e);
      // The dialog may be showing a time limit that is out of date.
      await reload().catch(() => {});
    } finally {
      setBusy("");
    }
  };
  const startRevisit = async (
    sourceAttempt: Attempt,
    opts?: { budgetMs?: number; startFrom?: "last" | "starter" },
  ) => {
    const lang = attemptLanguage(sourceAttempt);
    setBusy("Starting revisit");
    try {
      if (lang === "java") {
        await java().verify({ maxAgeMs: ENGINE_RESUME_MAX_AGE_MS });
      } else {
        await getLanguageEngine(lang)
          .verify({ maxAgeMs: ENGINE_RESUME_MAX_AGE_MS })
          .catch(() => {});
      }
      const { attempt: next, serverTime } = await api(
        "/api/attempts/" + sourceAttempt.id,
        { action: "start-revisit", ...opts },
      );
      setRevisitChain((prev) =>
        sourceAttempt.revisitOf
          ? prev.some((x) => x.id === sourceAttempt.id)
            ? prev
            : [...prev, sourceAttempt]
          : [sourceAttempt],
      );
      await activateAttempt(next, serverTime, sourceAttempt.problem);
    } catch (e) {
      showError(e);
    } finally {
      setBusy("");
    }
  };
  const edit = (value: string, edits: Edit[], origin: string) => {
    const a = active.current,
      r = recorder.current;
    if (
      !a ||
      !r ||
      a.phase !== "active" ||
      closing.current ||
      otherTab ||
      r.now() >= a.deadline
    )
      return;
    setSource(value);
    r.record({ type: "edit", edits, origin });
  };
  const pause = () =>
    void changePause(
      recorder.current?.attempt.phase === "paused" ? "resume" : "pause",
    );
  const judge = async (kind: "run" | "submit", input: string) => {
    if (!attempt || !recorder.current || judgeBusy) return;
    // The bridge rejects empty source, which would look like a judge failure.
    if (!source.trim()) {
      setError("Write some code before running or submitting.");
      return;
    }
    const lang = attemptLanguage(attempt);
    const isDemo = attempt.problem.questionId === "demo";
    if (!isDemo && lang === "cpp") {
      let pingVersion: string | undefined;
      try {
        const meta = await bridge("ping");
        pingVersion =
          typeof meta?.version === "string" ? meta.version : undefined;
      } catch (e) {
        showError(e);
        return;
      }
      if (!isBridgeVersionAtLeast(pingVersion, CPP_MIN_BRIDGE_VERSION)) {
        setError(
          `C++23 requires Cue2Code Local Bridge v${CPP_MIN_BRIDGE_VERSION}+ (loaded: ${pingVersion ? `v${pingVersion}` : "unknown"}). In chrome://extensions, remove the older Cue2Code Local Bridge and click "Load unpacked" on spikes/leetcode/extension from this branch, then retry.`,
        );
        return;
      }
    }
    setJudgeBusy(true);
    setError("");
    let local: JudgeJob | undefined;
    try {
      const id = crypto.randomUUID();
      const e = recorder.current.record({ type: kind, jobId: id });
      await recorder.current.flush();
      local = {
        id,
        kind,
        state: "sending",
        source,
        input: kind === "run" ? input : undefined,
        seq: e.seq,
        createdAt: e.at,
      };
      if (isDemo) {
        const controller = new AbortController();
        demoAbortRef.current = controller;
        const completed = await judgeDemo(lang, local, runInBrowser, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          return;
        }
        await api("/api/attempts/" + attempt.id, { action: "job", job: completed });
        await refreshAttempt();
        return;
      }
      await api("/api/attempts/" + attempt.id, { action: "job", job: local });
      await refreshAttempt();
      const remote = await bridge("start", {
        kind,
        slug: attempt.problem.titleSlug,
        code: source,
        input: kind === "run" ? input : undefined,
        idempotencyKey: id,
        lang: languageConfig(lang).leetcodeSlug,
      });
      await api("/api/attempts/" + attempt.id, {
        action: "job",
        job: mergeJob(local, remote),
      });
      await refreshAttempt();
    } catch (e) {
      if (
        isDemo &&
        (demoAbortRef.current?.signal.aborted ||
          (e instanceof Error && e.name === "AbortError"))
      ) {
        /* Demo execution aborted cleanly by user. */
      } else {
        showError(e);
        if (local && !isDemo) {
          try {
            await api("/api/attempts/" + attempt.id, {
              action: "job",
              job: { ...local, state: "unknown", error: errorText(e) },
            });
            await refreshAttempt();
          } catch {
            /* Recovery remains available through the original UUID. */
          }
        }
      }
    } finally {
      if (isDemo) demoAbortRef.current = null;
      setJudgeBusy(false);
    }
  };
  useAgentSymbols(
    attempt?.id,
    Boolean(busy && attempt?.sealed && attemptLanguage(attempt) === "java"),
  );
  const runAgent = async (
    action: "evaluate" | "coach" | "reflect" | "prepare",
    message?: CoachRequest,
  ) => {
    if (!attempt) return false;
    const token = crypto.randomUUID();
    const controller = new AbortController();
    agentWork.current = {
      token,
      id: attempt.id,
      action,
      messageId: message?.id,
      controller,
    };
    const isCurrent = () => agentWork.current?.token === token;
    setBusy(
      action !== "coach"
        ? "Reviewing the evidence"
        : "Talking through your reasoning",
    );
    setError("");
    const poll =
      action !== "evaluate"
        ? setInterval(() => {
            void refreshAttempt(isCurrent).catch(() => {});
          }, 1500)
        : undefined;
    agentWork.current.poll = poll;
    try {
      if (recorder.current) await recorder.current.flush();
      if (!isCurrent() || controller.signal.aborted) return false;
      if (!attempt.sealed)
        await api("/api/attempts/" + attempt.id, { action: "seal" });
      if (!isCurrent() || controller.signal.aborted) return false;
      const hydratedProblem = await hydrateProblemFromCache(attempt.problem);
      const problemSnapshot = hydratedProblem.content
        ? hydratedProblem
        : undefined;
      try {
        await api(
          "/api/agent",
          {
            action,
            id: attempt.id,
            message,
            ...(problemSnapshot ? { problemSnapshot } : {}),
          },
          { signal: controller.signal },
        );
      } catch (firstErr) {
        if (!isCurrent() || controller.signal.aborted) return false;
        const msg =
          firstErr instanceof Error ? firstErr.message : String(firstErr);
        if (
          action === "reflect" &&
          isCurrent() &&
          shouldAutoRetryReflectError(msg)
        ) {
          setBusy(
            /took too long|timed out|timeout/i.test(msg)
              ? "Coaching timed out — retrying automatically"
              : "Cue couldn’t reply. Retrying automatically…",
          );
          await new Promise<void>((resolve) => {
            if (controller.signal.aborted) {
              resolve();
              return;
            }
            const timer = setTimeout(() => {
              controller.signal.removeEventListener("abort", onAbort);
              resolve();
            }, 1500);
            const onAbort = () => {
              clearTimeout(timer);
              resolve();
            };
            controller.signal.addEventListener("abort", onAbort, {
              once: true,
            });
          });
          if (!isCurrent() || controller.signal.aborted) return false;
          await api(
            "/api/agent",
            {
              action,
              id: attempt.id,
              message,
              ...(problemSnapshot ? { problemSnapshot } : {}),
            },
            { signal: controller.signal },
          );
        } else {
          throw firstErr;
        }
      }
      if (isCurrent()) {
        await refreshAttempt(isCurrent);
        await reload();
      }
      return true;
    } catch (e) {
      if (isCurrent() && !controller.signal.aborted) {
        showError(e);
        await refreshAttempt(isCurrent).catch(() => {});
      }
      return false;
    } finally {
      clearInterval(poll);
      if (isCurrent()) {
        agentWork.current = undefined;
        setBusy("");
      }
    }
  };
  const stopAgent = async (opts?: {
    discardPending?: boolean;
    scope?: "reflection" | "coaching";
  }): Promise<
    { stopped: boolean; discarded: { id: string; text: string } | null } | undefined
  > => {
    const targetId = agentWork.current?.id ?? attempt?.id;
    if (!targetId || agentStopping) return undefined;
    const work = agentWork.current;
    const messageId = work?.messageId;
    if (work) {
      clearInterval(work.poll);
      agentWork.current = undefined;
      work.controller.abort();
    }
    setAgentStopping(true);
    setBusy("Stopping");
    setError("");
    try {
      const res = await api("/api/agent", {
        action: "stop",
        id: targetId,
        discardPending: opts?.discardPending ?? true,
        ...(messageId ? { messageId } : {}),
        ...(opts?.scope ? { scope: opts.scope } : {}),
      });
      await refreshAttempt(() => true).catch(() => {});
      await reload().catch(() => {});
      return {
        stopped: Boolean(res.stopped),
        discarded: res.discarded ?? null,
      };
    } catch (e) {
      showError(e);
      await refreshAttempt(() => true).catch(() => {});
      return undefined;
    } finally {
      setAgentStopping(false);
      if (!agentWork.current) setBusy("");
    }
  };
  const mutation = async (body: unknown) => {
    if (!attempt) return;
    const { attempt: rawAttempt } = await api("/api/attempts/" + attempt.id, body);
    const a = await hydrateAttempt(rawAttempt);
    const work = agentWork.current;
    if (
      (a.phase === "complete" || a.reflection?.coachingDeferred) &&
      work &&
      work.id === a.id
    ) {
      clearInterval(work.poll);
      work.controller.abort();
      agentWork.current = undefined;
      setBusy("");
    }
    setAttempt(a);
    if (!isOngoingAttempt(a, storageMode.current === "test")) {
      localStorage.removeItem(
        openAttemptKey(storageMode.current, activeProfileIdRef.current),
      );
    }
    await reload();
  };
  const teardownSessionForProfileChange = async () => {
    const work = agentWork.current;
    if (work) {
      clearInterval(work.poll);
      work.controller.abort();
      agentWork.current = undefined;
      void api("/api/agent", {
        action: "stop",
        id: work.id,
        discardPending: false,
      }).catch(() => {});
    }
    const r = recorder.current;
    if (r) {
      await r.flush().catch(() => {});
      if (r.attempt.phase === "active") {
        await changePause("pause").catch(() => {});
      }
      await releaseLock.current?.().catch(() => {});
      releaseLock.current = undefined;
      recorder.current = undefined;
    }
    owner.current = false;
    active.current = undefined;
    setAttempt(undefined);
    setRevisitChain([]);
    setSource("");
    setSelected(undefined);
    setSelectedPrescription(undefined);
    setTestSession(false);
    setPrepareOptionsOpen(false);
    setOtherTab(false);
    setDeepLinked(false);
    setDiagnosticId(undefined);
    setReviewFlagId(undefined);
    setEvalTab("catalog");
    setEvalRunId(undefined);
    setEvalTraceId(undefined);
    setAocDay(undefined);
    setScMission(undefined);
    syncBrowserUrl({ view: "today" }, "replace");
    setError("");
    setNotice("");
    setView("today");
  };
  const handleSwitchProfile = async (profileId: string) => {
    setBusy("Switching profile");
    try {
      await teardownSessionForProfileChange();
      await api("/api/profiles", { action: "switch", profileId });
      await reload();
    } finally {
      setBusy("");
    }
  };
  const handleCreateProfile = async (name: string) => {
    setBusy("Creating profile");
    try {
      await teardownSessionForProfileChange();
      await api("/api/profiles", { action: "create", name });
      await reload();
    } finally {
      setBusy("");
    }
  };
  const handleRenameProfile = async (profileId: string, name: string) => {
    await api("/api/profiles", { action: "rename", profileId, name });
    await reload();
  };
  const handleDeleteProfile = async (profileId: string) => {
    setBusy("Removing profile");
    try {
      const deletingActive = profileId === activeProfileIdRef.current;
      const deletedAttemptIds = deletingActive
        ? (state?.attempts ?? []).map((a: AttemptSummary) => a.id)
        : [];
      if (deletingActive) {
        await teardownSessionForProfileChange();
      }
      await api("/api/profiles", { action: "delete", profileId });
      await clearProfileBrowserData(profileId, deletedAttemptIds).catch(
        () => {},
      );
      await reload();
    } finally {
      setBusy("");
    }
  };
  const refreshRuntimes = async () => {
    setBusy("Checking AI runtimes");
    try {
      const s = await api("/api/agent");
      applyAgentStatus(s);
      if (!s.codexSignedIn && !s.signedIn) {
        const login = await api("/api/agent", {
          action: "login",
        });
        window.open(
          login.authUrl,
          "_blank",
          "noopener,noreferrer",
        );
        setNotice(
          "Complete sign-in, then click Check connection.",
        );
      }
    } catch (e) {
      showError(e);
    } finally {
      setBusy("");
    }
  };
  const completed =
    state?.attempts.filter(
      (a: AttemptSummary) => a.endedAt !== undefined && !a.demonstration,
    ) ?? [];
  const live = attempt && ["active", "paused"].includes(attempt.phase);
  const sidebarSession = resolveSidebarSession({
    attempts: state?.attempts,
    loadedAttempt: attempt,
    sandboxMode: Boolean(state?.sandboxMode),
    stateServerTime: state?.serverTime,
    now,
  });
  const inReviewOrCoaching = Boolean(
    view === "attempt" &&
      attempt &&
      !["active", "paused"].includes(attempt.phase),
  );
  const activeLanguage = selected
    ? sessionLanguage
    : attempt && view === "attempt"
      ? attemptLanguage(attempt)
      : view === "puzzles" && puzzleWorkbenchOpen
        ? aocLanguage
        : preferredLanguage;
  lifecycleStateRef.current = {
    activeLanguage,
    shouldAutoWarm: Boolean(state && !showOnboarding),
    isPausedAttempt: Boolean(view === "attempt" && attempt?.phase === "paused"),
  };
  useEffect(() => {
    engineLifecycleRef.current?.onStateChange();
  }, [state, showOnboarding, activeLanguage, view, attempt?.phase]);
  const demoWorkspace = selected?.questionId === "demo" || (view === "attempt" && attempt?.problem.questionId === "demo");
  const onAccountPage = view === "settings" && settingsPage === "account";
  const initialError = !state && initialReadFailed ? (
    <Panel className="panel workspace-load-error">
      <span>Couldn’t load your workspace.</span>
      <Button className="button secondary" onClick={() => window.location.reload()}>Reload page</Button>
    </Panel>
  ) : null;
  const showCppBridgeToast = Boolean(
    !demoWorkspace && view === "attempt" &&
      live &&
      attempt &&
      attemptLanguage(attempt) === "cpp" &&
      connection.bridgeReachable &&
      !isBridgeVersionAtLeast(connection.version, CPP_MIN_BRIDGE_VERSION),
  );

  useManagedToast(
    "workspace-error",
    !showOnboarding && error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );
  useManagedToast(
    "workspace-cpp-bridge",
    !showOnboarding && showCppBridgeToast
      ? {
          variant: "error",
          role: "alert",
          contentKey: `cpp-bridge:${connection.version ?? "unknown"}`,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss C++23 bridge warning",
          content: (
            <>
              <span>
                C++23 requires Cue2Code Local Bridge v{CPP_MIN_BRIDGE_VERSION}+
                (loaded: {connection.version ? `v${connection.version}` : "unknown"}).
                Reload unpacked from spikes/leetcode/extension.{" "}
              </span>
              <button
                type="button"
                className="overlay-toast-link"
                onClick={() => void checkBridge({ manual: true })}
              >
                Re-check bridge
              </button>
              <span> · </span>
              <button
                type="button"
                className="overlay-toast-link"
                onClick={() => navigate("settings", "connections")}
              >
                Fix in Settings → Connections
              </button>
            </>
          ),
        }
      : null,
  );
  useManagedToast(
    "workspace-other-tab",
    !showOnboarding && otherTab && attempt
      ? {
          variant: "warning",
          role: "alert",
          contentKey: `other-tab:${attempt.id}`,
          durationMs: null,
          dismissible: false,
          content: (
            <>
              <span>
                This attempt is open in another tab. Close that tab to edit here.{" "}
              </span>
              <button
                type="button"
                className="overlay-toast-link"
                onClick={() => void open(attempt.id)}
              >
                Check editing access
              </button>
            </>
          ),
        }
      : null,
  );
  useManagedToast(
    "workspace-sandbox",
    !showOnboarding && state?.sandboxMode
      ? {
          variant: "warning",
          role: "status",
          contentKey: "sandbox-mode",
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss test mode notice",
          content: "Test mode · Your real practice library is not connected.",
        }
      : null,
  );
  useManagedToast(
    "workspace-busy",
    !showOnboarding &&
      busy &&
      !shouldSuppressInlineBusyToast({ inReviewOrCoaching, busy })
      ? {
          variant: "working",
          role: "status",
          contentKey: busy,
          durationMs: null,
          dismissible: false,
          icon: <LoaderCircle className="spin" size={16} />,
          content: `${busy}…`,
        }
      : null,
  );
  useManagedToast(
    "workspace-notice",
    !showOnboarding && notice
      ? {
          variant: "success",
          role: "status",
          contentKey: notice,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: true,
          dismissLabel: "Dismiss notification",
          onDismiss: () => setNotice(""),
          content: notice,
        }
      : null,
  );
  if (showOnboarding) {
    return (
      <>
        <title>Cue2Code · Welcome</title>
        <WelcomeOnboarding
          showAccountSettings={hasAccountSettings}
          accountMenu={accountMenu}
          key={activeProfileId}
          profileName={activeProfile?.name ?? "Default"}
          initialLanguage={preferredLanguage}
          javaStatus={javaStatus}
          cppStatus={cppStatus}
          engineStatuses={engineStatuses}
          connection={connection}
          aocConnection={aocConnection}
          systemsCheckConnection={systemsCheckConnection}
          localOllamaConnection={localOllamaConnection}
          localAcpConnection={localAcpConnection}
          agentStatus={agentStatus}
          profiles={profiles}
          disabled={!!busy}
          error={error}
          notice={notice}
          busyText={busy}
          onDismissError={() => setError("")}
          onDismissNotice={() => setNotice("")}
          onPreviewLanguage={() => {}}
          onExtensionCheck={recheckExtension}
          onExtensionWatch={watchExtension}
          onExtensionSignIn={signInThroughExtension}
          onRefreshAgent={refreshRuntimes}
          onSwitchProfile={handleSwitchProfile}
          onCreateProfile={handleCreateProfile}
          onRenameProfile={handleRenameProfile}
          onDeleteProfile={handleDeleteProfile}
          onComplete={async (lang, opts) => {
            setPreferredLanguage(lang);
            await reload();
            if (opts?.startTour) {
              setWalkthroughStepIndex(0);
              setWalkthroughOpen(true);
            } else {
              writeWalkthroughState(activeProfileIdRef.current, "dismissed");
            }
          }}
          onError={showError}
        />
      </>
    );
  }
  if (view === "extension") {
    return (
      <>
        <title>Cue2Code · Extension setup</title>
        <ExtensionSetupWizard
          setup={deriveExtensionSetup(
            connection,
            aocConnection,
            systemsCheckConnection,
            localOllamaConnection,
            localAcpConnection,
          )}
          initialStage={extensionStageRef.current}
          busy={!!busy}
          onCheck={recheckExtension}
          onBackgroundCheck={watchExtension}
          onSignIn={signInThroughExtension}
          onClose={() => {
            extensionStageRef.current = undefined;
            navigate(extensionReturnRef.current);
          }}
        />
      </>
    );
  }
  const handleSidebarLinkClick = (
    e: ReactMouseEvent<HTMLElement>,
    action: () => void,
  ) => {
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return;
    }
    e.preventDefault();
    action();
  };
  const navHrefFor = (id: (typeof PRIMARY_NAV)[number]["id"]) => {
    switch (id) {
      case "today":
        return formatAppRoute({ view: "today" });
      case "puzzles":
        return formatAppRoute({ view: "puzzles", collection: puzzleCollection });
      case "history":
        return formatAppRoute({ view: "history", tab: progressTab });
      case "agents":
        return formatAppRoute({ view: "agents", tab: agentsTab });
      case "evals":
        return formatAppRoute({ view: "evals", tab: "catalog" });
    }
  };
  // Sections with nested pages show "Section › Page"; the rest show the section.
  const breadcrumbSection =
    view === "settings" ||
    view === "agents" ||
    view === "evals" ||
    view === "history" ||
    view === "puzzles"
      ? SECTION_LABELS[view]
      : null;
  const breadcrumbLeaf =
    view === "settings"
      ? SETTINGS_PAGE_LABELS[settingsPage]
      : view === "puzzles"
        ? PUZZLE_COLLECTION_LABELS[puzzleCollection]
      : view === "agents"
        ? AGENTS_TAB_LABELS[agentsTab]
        : view === "evals"
          ? EVALS_TAB_LABELS[evalTab]
          : view === "history"
            ? PROGRESS_TAB_LABELS[progressTab]
            : view !== "attempt"
              ? SECTION_LABELS[view]
              : attempt?.phase === "active"
                ? "Assessment"
                : "Your session";
  let tabContext = breadcrumbLeaf;
  if (view === "attempt" && attempt) {
    tabContext = `${SESSION_PHASE_LABELS[attempt.phase]} · ${attempt.problem.title}`;
  } else if (aocDayOpen) {
    tabContext = `Day ${aocDay} · Advent of Code`;
  } else if (scMissionOpen) {
    tabContext = `Mission ${scMission} · Systems Check`;
  } else if (breadcrumbSection && breadcrumbSection !== breadcrumbLeaf) {
    tabContext = `${breadcrumbSection} · ${breadcrumbLeaf}`;
  }
  return (
    <div
      className={
        "app-shell" +
        ((view === "attempt" && attempt) || puzzleWorkbenchOpen
          ? " assessment-shell"
          : "")
      }
    >
      <title>{`Cue2Code · ${tabContext}`}</title>
      <aside className="sidebar">
        <a
          className="brand"
          href="/"
          onClick={(e) => handleSidebarLinkClick(e, () => navigate("today"))}
          aria-label="Cue2Code home"
        >
          <BrandIcon />
          <span>
            cue2<span className="brand-light">code</span>
          </span>
        </a>
        <nav aria-label="Workspace">
          {TOP_LEVEL_NAV_IDS.map((navId) => {
            const item = SIDEBAR_NAV_BY_ID[navId];
            const Icon = item.icon;
            return (
              <NavLink
                component="a"
                href={navHrefFor(item.id)}
                key={item.id}
                data-tour={`nav-${navId === "history" ? "progress" : navId}`}
                active={view === item.id}
                label={item.label}
                aria-label={item.label}
                title={item.label}
                leftSection={<Icon size={16} />}
                onClick={(e) => handleSidebarLinkClick(e, () => navigate(item.id))}
              />
            );
          })}
          {SIDEBAR_SECTIONS.map((section) => {
            const visibleItems = section.items.filter(
              (item) =>
                item.kind !== "view" ||
                ((item.id !== "evals" || showEvalSuite) &&
                  (item.id !== "agents" || showAiSettings)),
            );
            if (visibleItems.length === 0) return null;
            return (
              <div
                key={section.id}
                className="sidebar-nav-section"
                role="group"
                aria-labelledby={`sidebar-section-${section.id}`}
              >
                <div
                  id={`sidebar-section-${section.id}`}
                  className="sidebar-nav-heading"
                >
                  {section.label}
                </div>
                <div className="sidebar-nav-items">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    if (item.kind === "href") {
                      return (
                        <NavLink
                          component="a"
                          href={item.href}
                          key={item.id}
                          data-tour={`nav-${item.id}`}
                          label={item.label}
                          aria-label={item.label}
                          title={item.title}
                          leftSection={<Icon size={16} />}
                        />
                      );
                    }
                    return (
                      <NavLink
                        component="a"
                        href={navHrefFor(item.id)}
                        key={item.id}
                        data-tour={`nav-${item.id}`}
                        active={view === item.id}
                        label={item.label}
                        aria-label={item.label}
                        title={item.label}
                        leftSection={<Icon size={16} />}
                        onClick={(e) =>
                          handleSidebarLinkClick(e, () => navigate(item.id))
                        }
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
        {sidebarSession && (
          <Button
            className="session-nav"
            disabled={!!busy}
            title={sidebarSession.title}
            onClick={() => {
              if (attempt?.id === sidebarSession.id) {
                setView("attempt");
                syncBrowserUrl(
                  { view: "attempt", attemptId: sidebarSession.id },
                  "push",
                );
                localStorage.setItem(
                  openAttemptKey(
                    storageMode.current,
                    activeProfileIdRef.current,
                  ),
                  sidebarSession.id,
                );
              } else {
                void open(sidebarSession.id);
              }
            }}
          >
            <span className="session-status">{sidebarSession.statusLabel}</span>
            <strong>{sidebarSession.title}</strong>
            <span>
              {sidebarSession.kind === "coding" ? (
                <>
                  <Timer size={14} />
                  {sidebarSession.phase === "paused"
                    ? "Paused"
                    : sidebarSession.inOvertime
                      ? `${duration(sidebarSession.remainingMs ?? 0)} overtime left`
                      : `${duration(sidebarSession.remainingMs ?? 0)} remaining`}
                </>
              ) : sidebarSession.kind === "checkin" ? (
                <>
                  <History size={14} />
                  Finish check-in
                </>
              ) : sidebarSession.kind === "review" ? (
                <>
                  <History size={14} />
                  Resume review
                </>
              ) : (
                <>
                  <History size={14} />
                  Resume practice
                </>
              )}
            </span>
            <ArrowUpRight size={16} />
          </Button>
        )}
        <div className="sidebar-footer" data-tour="sidebar-profile">
          {pendingSidebarUsage && <AllowanceMeterSkeleton />}
          {(allowance || (expectsAllowance && allowanceUnavailable)) && (
            <AiAllowanceMeter
              allowance={allowance}
              now={allowanceNow}
              href={formatAppRoute({ view: "settings", page: "ai" })}
              onOpen={(e) => handleSidebarLinkClick(e, () => navigate("settings", "ai"))}
            />
          )}
          <ProfileSwitcher
            profiles={profiles}
            variant="sidebar"
            menuExtras={
              <>
                <Menu.Item
                  component="a"
                  href={formatAppRoute({
                    view: "settings",
                    page: settingsPage,
                    flagId: reviewFlagId,
                  })}
                  aria-current={view === "settings" ? "page" : undefined}
                  leftSection={<SlidersHorizontal size={14} />}
                  onClick={(e) =>
                    handleSidebarLinkClick(e, () => navigate("settings"))
                  }
                >
                  Settings
                </Menu.Item>
                <Menu.Item
                  component="a"
                  href="/docs"
                  title="Docs and model leaderboards"
                  leftSection={<BookText size={14} />}
                >
                  Docs
                </Menu.Item>
                <Menu.Item
                  leftSection={<MapIcon size={14} />}
                  onClick={() => {
                    setWalkthroughStepIndex(0);
                    setWalkthroughOpen(true);
                  }}
                >
                  Platform tour
                </Menu.Item>
                {accountMenu != null && (
                  <>
                    <Menu.Divider />
                    {accountMenu}
                  </>
                )}
              </>
            }
            disabled={!!busy}
            sandboxMode={Boolean(state?.sandboxMode)}
            onSwitch={handleSwitchProfile}
            onCreate={handleCreateProfile}
            onRename={handleRenameProfile}
            onDelete={handleDeleteProfile}
            onError={showError}
          />
        </div>
      </aside>
      <main
        className={
          view === "attempt" || puzzleWorkbenchOpen
            ? "app-main main-session"
            : "app-main"
        }
      >
        <header className="topbar">
          <div className="breadcrumb">
            Workspace <ChevronRight size={14} />
            {/* A section whose first page shares its name shows once, not "Agents › Agents". */}
            {breadcrumbSection && breadcrumbSection !== breadcrumbLeaf && (
              <>
                {breadcrumbSection} <ChevronRight size={14} />
              </>
            )}
            <strong>{breadcrumbLeaf}</strong>
          </div>
          <div className="top-status">
            {state?.sandboxMode && <span className="local-tag">Test mode</span>}
            <WhatsNewButton
              onNavigate={(target) => {
                if (target === "today") navigate("today");
                else if (target === "progress") navigate("history");
                else if (target === "puzzles") navigate("puzzles");
                else if (target === "extension") navigate("extension");
                else if (target === "settings-ide") navigate("settings", "ide");
                else if (target === "settings-ai") navigate("settings", "ai");
                else if (target === "settings-connections")
                  navigate("settings", "connections");
              }}
            />
            <ReportProblemButton compact />
          </div>
        </header>
        {view === "today" && (
          <TodayView
            now={now}
            state={state}
            language={preferredLanguage}
            profileId={activeProfileId}
            mode={todayMode}
            onModeChange={handleTodayModeChange}
            prescription={prescription}
            connection={connection}
            agentStatus={agentStatus}
            busy={!!busy}
            completedCount={groupAttemptChains(completed).length}
            answeredReflectionsCount={countAnsweredReflectionChains(
              state?.followups ?? [],
              state?.attempts ?? [],
            )}
            initialSandboxMode={initialSandboxMode}
            loadError={initialError}
            onOpen={open}
            onOpenDemo={openDemo}
            onChoosePrescribed={(slug, budget, rx) => {
              setMinutes(budget);
              setSelectedPrescription(rx);
              setTestSession(false);
              setPrepareOptionsOpen(false);
              void choose(slug);
            }}
            onManageConnections={() => {
              // LeetCode is connected, so what is missing is an AI runtime.
              if (connection.isSignedIn) {
                setAiSettingsSection("providers");
                navigate("settings", "ai");
                return;
              }
              navigate("extension");
            }}
            onBridgeAction={connect}
            onViewProgress={() => navigate("history")}
            onOpenPuzzles={() => navigate("puzzles")}
            onRetryDrain={async () => {
              try {
                await api("/api/ratings", { action: "retry-drain" });
                await reload();
              } catch (e) {
                showError(e);
              }
            }}
            onReload={reload}
          />
        )}
        {view === "puzzles" && (
          <PuzzlesView
            key={activeProfileId}
            collection={puzzleCollection}
            activeAocDay={aocDay}
            activeSystemsCheckMission={scMission}
            aocConnection={aocConnection}
            systemsCheckConnection={systemsCheckConnection}
            onCollectionChange={(nextCollection) => {
              setPuzzleCollection(nextCollection);
              setAocDay(undefined);
              setScMission(undefined);
              syncBrowserUrl(
                { view: "puzzles", collection: nextCollection },
                "push",
              );
            }}
            onAocBridgeAction={connectAoc}
            onRecheckAocBridge={() => void checkAocBridge({ manual: true })}
            onSystemsCheckBridgeAction={connectSystemsCheck}
            onRecheckSystemsCheckBridge={() =>
              void checkSystemsCheckBridge({ manual: true })
            }
            onOpenExtensionSetup={() => navigate("extension")}
            onLanguageChange={setAocLanguage}
            onActiveAocDayChange={(dayNum) => {
              setAocDay(dayNum ?? undefined);
              if (viewRef.current === "puzzles") {
                syncBrowserUrl(
                  dayNum !== null
                    ? { view: "puzzles", collection: "aoc", item: dayNum }
                    : { view: "puzzles", collection: "aoc" },
                  "push",
                );
              }
            }}
            onActiveSystemsCheckMissionChange={(missionNum) => {
              setScMission(missionNum ?? undefined);
              if (viewRef.current === "puzzles") {
                syncBrowserUrl(
                  missionNum !== null
                    ? {
                        view: "puzzles",
                        collection: "systemscheck",
                        item: missionNum,
                      }
                    : { view: "puzzles", collection: "systemscheck" },
                  "push",
                );
              }
            }}
          />
        )}
        {view === "history" && (
          <ProgressView
            key={`${activeProfileId}:${Boolean(state?.sandboxMode)}`}
            state={state}
            tab={progressTab}
            loadError={initialError}
            onTabChange={(nextTab) => {
              setProgressTab(nextTab);
              syncBrowserUrl({ view: "history", tab: nextTab }, "push");
            }}
            onOpen={open}
            onRefresh={reload}
            onError={showError}
          />
        )}
        {view === "agents" && showAiSettings && (
          <AgentsHub
            key={activeProfileId}
            tab={agentsTab}
            onTabChange={(nextTab) => {
              setAgentsTab(nextTab);
              syncBrowserUrl(
                {
                  view: "agents",
                  tab: nextTab,
                  ...(nextTab === "workflows" && diagnosticId
                    ? { traceId: diagnosticId }
                    : {}),
                },
                "push",
              );
            }}
            profileName={activeProfile?.name}
            initialTraceId={diagnosticId}
            onSelectTrace={(id) => {
              setDiagnosticId(id || undefined);
              syncBrowserUrl(
                {
                  view: "agents",
                  tab: "workflows",
                  traceId: id || undefined,
                },
                "push",
              );
            }}
            onOpenAttempt={open}
            onConfigureModels={() => {
              setAiSettingsSection("models");
              navigate("settings", "ai");
            }}
          />
        )}
        {showEvalSuite && view === "evals" && (
          <EvalsView
            routeTab={evalTab}
            initialRunId={evalRunId}
            initialTraceId={evalTraceId}
            onRouteChange={(next, mode = "push") => {
              setEvalTab(next.tab);
              setEvalRunId(next.runId);
              setEvalTraceId(next.traceId);
              syncBrowserUrl(
                {
                  view: "evals",
                  tab: next.tab,
                  runId: next.runId,
                  traceId: next.traceId,
                },
                mode,
              );
            }}
          />
        )}
        {view === "agents" && !state && (
          <div className="page-content">
            <PageHeader title="Agents" />
            {initialError ?? <LoadingRows label="Loading agents" />}
          </div>
        )}
        {(view === "settings" || (view === "agents" && state && !showAiSettings)) && (
          <SettingsView
            page={view === "agents" ? "ai" : settingsPage}
            pending={!state && !onAccountPage ? initialError ?? (
              <LoadingRows label="Loading settings" rows={settingsPage === "ai" ? 5 : 4} />
            ) : null}
            onPageChange={(page) => navigate("settings", page)}
            pages={{
              account: accountSettings,
              profiles: (
                <ProfileSettings
                  language={preferredLanguage}
                  profileName={activeProfile?.name}
                  onLanguageChange={saveProfileLanguage}
                  todayMode={todayMode}
                  onTodayModeChange={handleTodayModeChange}
                  onStartTour={() => {
                    setWalkthroughStepIndex(0);
                    setWalkthroughOpen(true);
                  }}
                >
                  {profiles?.managementAvailable && (
                    <ProfileSwitcher variant="settings" profiles={profiles} disabled={!!busy}
                      sandboxMode={Boolean(state?.sandboxMode)} onSwitch={handleSwitchProfile}
                      onCreate={handleCreateProfile} onRename={handleRenameProfile}
                      onDelete={handleDeleteProfile} onError={showError} />
                  )}
                </ProfileSettings>
              ),
              ai: (
                <AiSettingsSections
                  section={aiSettingsSection}
                  onSectionChange={setAiSettingsSection}
                  models={
                    <AgentSettings
                      policy={state?.aiConfiguration}
                      allowance={allowance}
                      allowanceNow={allowanceNow}
                      loadingAllowance={expectsAllowance && loadingAllowance}
                      onRetryAllowance={expectsAllowance && allowanceUnavailable ? retryAllowance : undefined}
                      onPolicyChange={aiConfiguration => {
                        setState((current: typeof state) => ({ ...current, aiConfiguration }));
                        void api("/api/agent").then(setAgentStatus).catch(showError);
                      }}
                      key={`${activeProfileId}:${Boolean(state?.sandboxMode)}`}
                      onOpenUsage={() => navigate("agents", "usage")}
                    />
                  }
                  providers={
                    showAiSettings ? (
                      <AiConnections
                        agentStatus={agentStatus}
                        localOllamaConnection={localOllamaConnection}
                        busy={!!busy}
                        onRefreshRuntimes={refreshRuntimes}
                        onOpenExtensionSetup={() => openExtensionSetup("access")}
                        onRecheckExtension={() => {
                          void checkLocalOllamaBridge({ manual: true });
                          void checkLocalAcpBridge();
                        }}
                      />
                    ) : undefined
                  }
                />
              ),
              connections: (
                <ConnectionsView
                  connection={connection}
                  aocConnection={aocConnection}
                  systemsCheckConnection={systemsCheckConnection}
                  localOllamaConnection={localOllamaConnection}
                  localAcpConnection={localAcpConnection}
                  busy={!!busy}
                  onBridgeAction={connect}
                  onRecheckBridge={() => void checkBridge({ manual: true })}
                  onAocBridgeAction={connectAoc}
                  onRecheckAocBridge={() => void checkAocBridge({ manual: true })}
                  onSystemsCheckBridgeAction={connectSystemsCheck}
                  onRecheckSystemsCheckBridge={() =>
                    void checkSystemsCheckBridge({ manual: true })
                  }
                  onRecheckLocalOllama={() =>
                    void checkLocalOllamaBridge({ manual: true })
                  }
                  onRecheckLocalAcp={() =>
                    void checkLocalAcpBridge({ manual: true })
                  }
                  onOpenExtensionSetup={openExtensionSetup}
                />
              ),
              ide: (
                <IdeSettings
                  busy={!!busy}
                  javaStatus={javaStatus}
                  javaDetail={javaDetail}
                  cppStatus={cppStatus}
                  cppDetail={cppDetail}
                  engineStatuses={engineStatuses}
                  onWarmJava={() => {
                    void java().verify({ force: true }).catch(showError);
                  }}
                  onWarmCpp={() => {
                    void cpp().verify({ force: true }).catch(showError);
                  }}
                  onWarmEngine={(langId) => {
                    void getLanguageEngine(langId)
                      .verify({ force: true })
                      .catch(showError);
                  }}
                  onOpenDemo={openDemo}
                />
              ),
              reports: (
                <ReviewFlags
                  key={activeProfileId}
                  initialId={reviewFlagId}
                  onSelect={(id) => {
                    const flagId = id || undefined;
                    setReviewFlagId(flagId);
                    syncBrowserUrl(
                      { view: "settings", page: "reports", flagId },
                      "push",
                    );
                  }}
                />
              ),
              library: (
                <ProblemCatalog
                  onChoose={choosePracticeProblem}
                  disabled={!!busy}
                  connection={connection}
                  onBridgeAction={connect}
                  onOpenExtensionSetup={() => navigate("extension")}
                  onRecheck={() => void checkBridge({ manual: true })}
                />
              ),
              data: snapshotsAvailable ? (
                <DataManagement
                  key={activeProfileId}
                  profileId={activeProfileId}
                  profileName={activeProfile?.name}
                  attemptIds={(state?.attempts ?? []).map(
                    (a: AttemptSummary) => a.id,
                  )}
                  beforeSnapshot={async () => {
                    await recorder.current?.flush();
                  }}
                />
              ) : null,
            }}
          />
        )}
        {view === "attempt" &&
          attempt &&
          (live ? (
            <Assessment
              key={attempt.id}
              attempt={attempt}
              source={source}
              onEdit={edit}
              remaining={clockRemaining(attempt, now)}
              busy={!!busy || otherTab}
              judgeBusy={judgeBusy}
              onPause={pause}
              onFinish={() => finish(false)}
              onHome={() => navigate("today")}
              onJudge={judge}
              onStopDemoJudge={() => demoAbortRef.current?.abort()}
              javaStatus={javaStatus}
              javaDetail={javaDetail}
              cppStatus={cppStatus}
              onRetryEngine={() =>
                void verifyLanguage(attemptLanguage(attempt), {
                  force: true,
                }).catch(() => {})
              }
              saveStatus={
                otherTab ? "This attempt is open in another tab" : saveStatus
              }
              onAssistance={async (detail) => {
                recorder.current?.record({ type: "assistance", detail });
                await recorder.current?.flush();
              }}
              onRecordHelp={async (id, stage, detail) => {
                const r = recorder.current;
                if (
                  !r ||
                  !owner.current ||
                  closing.current ||
                  active.current?.phase !== "active" ||
                  r.now() >= r.attempt.deadline
                )
                  throw new Error(
                    "Resume the assessment timer to use Cue.",
                  );
                const event =
                  r.events.find(
                    (e) => e.assistanceId === id && e.assistanceStage === stage,
                  ) ??
                  r.record({
                    type: "assistance",
                    detail,
                    assistanceId: id,
                    assistanceStage: stage,
                  });
                await r.flush();
                return event;
              }}
            />
          ) : (
            <Review
              attempt={attempt}
              priorRounds={revisitChain}
              busy={!!busy}
              stopping={agentStopping}
              onMutate={mutation}
              onAgent={runAgent}
              onStopAgent={stopAgent}
              onError={showError}
              key={attempt.id}
              onHome={() => navigate("today")}
              onRevisit={(opts) => startRevisit(attempt, opts)}
            />
          ))}
        {view === "attempt" && !attempt && (!state || busy) && (
          <div className="page-content">
            {initialError ?? <LoadingRows label="Loading assessment" rows={5} />}
          </div>
        )}
        {view === "attempt" && state && !attempt && !busy && (
          <div className="empty-state">
            Choose an assessment to get started.
          </div>
        )}
      </main>
      {selected &&
        (() => {
          const isDemo = selected.questionId === "demo";
          const isPrescribed = Boolean(
            selectedPrescription &&
              selectedPrescription.slug === selected.titleSlug,
          );
          const prescribedMinutes = isPrescribed
            ? selectedPrescription!.minutes
            : undefined;
          const effectiveTest = isDemo || testSession;
          const rated =
            isPrescribed &&
            !effectiveTest &&
            isManualTimeboxRated(prescribedMinutes!, minutes);
          const modeLabel = effectiveTest
            ? "Test session"
            : !isPrescribed
              ? "Practice"
              : rated
                ? "Rated"
                : "Unrated";
          const presetMinutes =
            prescribedMinutes !== undefined
              ? [...new Set([15, 25, 40, prescribedMinutes])].sort(
                  (a, b) => a - b,
                )
              : [15, 25, 40];
          const cppUnavailable =
            sessionLanguage === "cpp" && cppStatus === "C++23 unavailable";
          const hasValidMinutes = minutes >= 1 && minutes <= 90;
          const startBlocker = getStartProblemBlocker({
            sessionLanguage,
            isDemo,
            connection,
            agentStatus,
            javaStatus,
            javaDetail,
            cppStatus,
            engineStatus: getLanguageEngine(sessionLanguage).state,
            busy: !!busy,
            hasValidMinutes,
          });

          return (
            <Modal
              opened
              onClose={() => {
                setSelected(undefined);
                setSelectedPrescription(undefined);
                setTestSession(false);
                setPrepareOptionsOpen(false);
              }}
              title={selected.title}
              size={460}
              className="c2c-prepare-modal"
              closeButtonProps={{ "aria-label": "Close preparation" }}
            >
              {prepareOptionsOpen ? (
                <div className="prepare-options-body">
                  <div className="prepare-field-head">
                    <label className="field-label" htmlFor="time-budget">
                      Timebox
                    </label>
                    {isPrescribed && minutes !== prescribedMinutes && (
                      <button
                        type="button"
                        className="text-button prepare-reset"
                        onClick={() => setMinutes(prescribedMinutes!)}
                      >
                        Reset to {prescribedMinutes} min
                      </button>
                    )}
                  </div>
                  <div className="c2c-timebox">
                    <SegmentedControl
                      aria-label="Suggested timeboxes"
                      value={String(minutes)}
                      onChange={(value) => setMinutes(Number(value))}
                      data={presetMinutes.map((n) => ({
                        value: String(n),
                        label: `${n} min`,
                      }))}
                    />
                    <NumberInput
                      id="time-budget"
                      aria-label="Time budget in minutes"
                      min={1}
                      max={90}
                      value={minutes}
                      onChange={(value) => setMinutes(Number(value))}
                      suffix=" min"
                      allowDecimal={false}
                    />
                  </div>
                  {isPrescribed &&
                    !effectiveTest &&
                    minutes !== prescribedMinutes && (
                      <p className="small prepare-rating-note">
                        {rated
                          ? `Within ±5 min of prescribed ${prescribedMinutes} min (rated).`
                          : `Outside ±5 min of prescribed ${prescribedMinutes} min (unrated).`}
                      </p>
                    )}
                  {!isDemo && (
                    <>
                      <Checkbox
                        checked={testSession}
                        onChange={(e) => setTestSession(e.currentTarget.checked)}
                        label="Test session (exclude from progress)"
                      />
                      {testSession && (
                        <p className="small prepare-option-note">
                          Run and Submit still use your real LeetCode account.
                        </p>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <p className="prepare-meta">
                  {selected.difficulty} ·{" "}
                  {hasValidMinutes
                    ? sessionOvertimeMs > 0
                      ? `${minutes} min target`
                      : `${minutes} min`
                    : "Custom time"}{" "}
                  · {languageConfig(sessionLanguage).shortLabel} · {modeLabel}
                </p>
              )}
              {rated && hasValidMinutes && (
                <p className="small prepare-rating-note">
                  {sessionOvertimeMs > 0
                    ? "This session helps set your level. You can keep working after the target."
                    : `The editor locks when the ${minutes} minutes are up.`}
                </p>
              )}
              {startBlocker.blocked && startBlocker.reason ? (
                startBlocker.pending ? (
                  <p className="small prepare-status" role="status">
                    <LoaderCircle className="spin" size={14} />{" "}
                    {startBlocker.reason}
                  </p>
                ) : (
                  <p className="small prepare-status error-text" role="alert">
                    <span>{startBlocker.reason}</span>
                    {startBlocker.canRetryEngine && (
                      <Button
                        className="button secondary compact"
                        onClick={() => warmLanguage(sessionLanguage)}
                      >
                        Retry
                      </Button>
                    )}
                  </p>
                )
              ) : (
                cppUnavailable && (
                  <p className="small prepare-status">
                    C++23 editor checks are unavailable. You can still run and submit code.
                  </p>
                )
              )}
              <div className="prepare-actions">
                {prepareOptionsOpen ? (
                  <Button
                    className="button secondary"
                    onClick={() => setPrepareOptionsOpen(false)}
                  >
                    <ArrowLeft size={16} /> Back
                  </Button>
                ) : (
                  <Button
                    className="button secondary"
                    onClick={() => setPrepareOptionsOpen(true)}
                  >
                    Session options
                  </Button>
                )}
                <Button
                  className="button primary"
                  disabled={startBlocker.blocked}
                  onClick={start}
                >
                  Start assessment <ArrowRight size={16} />
                </Button>
              </div>
            </Modal>
          );
        })()}
      {!showOnboarding &&
        view !== "attempt" &&
        !puzzleWorkbenchOpen && (
          <PlatformWalkthrough
            open={walkthroughOpen}
            steps={getWalkthroughSteps({
              showAiSettings,
              showEvalSuite,
              isSignedIn: Boolean(connection.isSignedIn),
            })}
            stepIndex={walkthroughStepIndex}
            isSignedIn={Boolean(connection.isSignedIn)}
            onStepIndexChange={setWalkthroughStepIndex}
            onNavigateStep={(step) => {
              if (!step.route) return;
              const { view: targetView, sub } = step.route;
              if (
                view === targetView &&
                (!sub ||
                  (targetView === "settings" && settingsPage === sub) ||
                  (targetView === "history" && progressTab === sub) ||
                  (targetView === "agents" && agentsTab === sub))
              ) {
                return;
              }
              switch (targetView) {
                case "settings":
                  navigate("settings", sub as SettingsPage | undefined);
                  break;
                case "history":
                  navigate("history", sub as ProgressTab | undefined);
                  break;
                case "agents":
                  navigate("agents", sub as AgentsTab | undefined);
                  break;
                case "today":
                  navigate("today");
                  break;
                case "puzzles":
                  navigate("puzzles");
                  break;
              }
            }}
            onFinish={() => {
              setWalkthroughOpen(false);
              writeWalkthroughState(activeProfileIdRef.current, "completed");
            }}
            onDismiss={() => {
              setWalkthroughOpen(false);
              writeWalkthroughState(activeProfileIdRef.current, "dismissed");
            }}
            onOpenDemo={openDemo}
          />
        )}
    </div>
  );
}

function Assessment({
  attempt,
  source,
  onEdit,
  remaining,
  busy,
  judgeBusy,
  onPause,
  onFinish,
  onHome,
  onJudge,
  onStopDemoJudge,
  javaStatus,
  javaDetail,
  cppStatus,
  onRetryEngine,
  saveStatus,
  onAssistance,
  onRecordHelp,
}: {
  attempt: Attempt;
  source: string;
  onEdit: (v: string, e: Edit[], o: string) => void;
  remaining: number;
  busy: boolean;
  judgeBusy: boolean;
  onPause: () => void;
  onFinish: () => void;
  onHome: () => void;
  onJudge: (k: "run" | "submit", i: string) => void;
  onStopDemoJudge?: () => void;
  javaStatus: string;
  javaDetail: string;
  cppStatus: string;
  onRetryEngine: () => void;
  saveStatus: string;
  onAssistance: (detail: string) => Promise<void>;
  onRecordHelp: RecordHelp;
}) {
  const lang = languageConfig(attempt.language);
  const workbenchId = useId();
  const [input, setInput] = useState(attempt.problem.exampleInputs.raw);
  useEffect(() => {
    if (attempt.problem.exampleInputs.raw) {
      setInput((prev) => (prev ? prev : attempt.problem.exampleInputs.raw));
    }
  }, [attempt.problem.exampleInputs.raw]);
  const [selectedTestCase, setSelectedTestCase] = useState(0);
  const [testCaseNotice, setTestCaseNotice] = useState("");
  const [tab, setTab] = useState<"tests" | "results">("tests");
  const [assistance, setAssistance] = useState("");
  const [showAssistance, setShowAssistance] = useState(false);
  const chatEditor = useEditorChat(source, lang.id);
  const features = useMemo(() => resolveWorkbenchFeatures("leetcode"), []);
  const layoutController = useWorkbenchLayout({
    storageKey: "cue2code-wb-layout-v1:leetcode",
    features,
    windows: [
      { id: "problem", defaultZone: "left" },
      { id: "tests", defaultZone: "bottom" },
      { id: "help", defaultZone: "right", defaultCollapsed: true },
    ],
    initialCollapsed: { left: false, right: true, bottom: false },
  });
  const [editorPreferences] = useEditorPreferences();
  const effectiveEditorPrefs = useMemo(
    () => resolveEditorPreferencesForLanguage(editorPreferences, lang.id),
    [editorPreferences, lang.id],
  );
  const [diagnosticStatus, setDiagnosticStatus] = useState(
    `Checking ${lang.shortLabel}…`,
  );
  const [diagnosticErrors, setDiagnosticErrors] = useState(0);
  const [diagnosticDetail, setDiagnosticDetail] = useState("");
  const [diagnosticsRetry, setDiagnosticsRetry] = useState(0);
  const paused = attempt.phase === "paused";
  const { inOvertime, shownMs } = visibleClock(remaining, attempt.overtimeMs);
  const overtimeNoticeText =
    "Target time reached. You can keep working until the overtime clock runs out.";
  const [overtimeNoticeDismissed, setOvertimeNoticeDismissed] = useState(false);
  const [overtimeAnnouncement, setOvertimeAnnouncement] = useState("");
  const announcedOvertimeRef = useRef(false);
  const announcedOneMinuteRef = useRef(false);
  const isExpired = remaining <= 0;
  const overtimeUrgent = inOvertime && !isExpired && remaining < 60_000;
  useEffect(() => {
    if (paused || isExpired) return;
    if (overtimeUrgent && !announcedOneMinuteRef.current) {
      announcedOneMinuteRef.current = true;
      if (!announcedOvertimeRef.current) {
        announcedOvertimeRef.current = true;
        setOvertimeAnnouncement(
          `${overtimeNoticeText} One minute of overtime left.`,
        );
      } else {
        setOvertimeAnnouncement("One minute of overtime left.");
      }
      return;
    }
    if (inOvertime && !announcedOvertimeRef.current) {
      announcedOvertimeRef.current = true;
      setOvertimeAnnouncement(overtimeNoticeText);
    }
  }, [inOvertime, overtimeUrgent, paused, isExpired, overtimeNoticeText]);
  const resumeBlocker = paused && attempt.problem.questionId !== "demo"
    ? getResumeAttemptBlocker({
        language: lang.id,
        javaStatus,
        javaDetail,
        cppStatus,
        engineStatus: getLanguageEngine(lang.id).state,
        busy,
      })
    : { blocked: false, pending: false, reason: "" };
  const cppUnavailable =
    lang.id === "cpp" && cppStatus === "C++23 unavailable";
  const parameterCount = testParameters(attempt.problem).length;
  const validInput =
    Boolean(input.trim()) &&
    (!parameterCount || Boolean(splitTestCases(input, parameterCount)));
  const pending = attempt.jobs.some(
    (j) => j.state === "sending" || j.state === "judging",
  );

  const toolbar = (
    <WorkbenchToolbar
      leading={
        <Button
          className="workspace-home"
          onClick={onHome}
          aria-label="Back to Cue"
          title={
            paused
              ? "Back to Cue · assessment remains paused"
              : "Back to Cue · the timer keeps running"
          }
          disabled={busy}
        >
          <Code2 size={20} />
        </Button>
      }
      title={attempt.problem.title}
      titleTooltip={attempt.problem.title}
      badges={
        <>
          <span className="difficulty">{attempt.problem.difficulty}</span>
          {attempt.demonstration && (
            <span className="workspace-demo">Test session</span>
          )}
          {attempt.revisitOf && (
            <span
              className="workspace-demo"
              title={
                attempt.revisitOf.startFrom === "starter"
                  ? "Unrated redo from a blank editor"
                  : attempt.revisitOf.direction
                    ? `Unrated revisit: ${attempt.revisitOf.direction}`
                    : "Unrated revisit from earlier reflection"
              }
            >
              {attempt.revisitOf.startFrom === "starter"
                ? "Redo · unrated"
                : "Revisit · unrated"}
            </span>
          )}
        </>
      }
      center={
        <div
          className={"workspace-timer" + (remaining < 60000 ? " urgent" : "")}
          aria-label={
            paused
              ? "Assessment paused"
              : inOvertime
                ? "Overtime remaining"
                : "Time remaining"
          }
        >
          <Clock3 size={16} />
          {inOvertime && (
            <span className="workspace-timer-label">Overtime</span>
          )}
          <strong>{duration(shownMs)}</strong>
          <Button
            onClick={onPause}
            disabled={busy || remaining <= 0 || (paused && resumeBlocker.blocked)}
            aria-label={paused ? "Resume assessment" : "Pause assessment"}
            title={paused ? "Resume" : "Pause"}
          >
            {paused ? <Play size={16} /> : <Pause size={16} />}
          </Button>
        </div>
      }
      actions={
        <>
          {attempt.problem.questionId === "demo" &&
          judgeBusy &&
          onStopDemoJudge ? (
            <Button
              className="button secondary stop-agent"
              onClick={onStopDemoJudge}
            >
              <Square size={14} fill="currentColor" />
              <span>Stop</span>
            </Button>
          ) : (
            <Button
              className="button secondary"
              disabled={
                paused ||
                busy ||
                judgeBusy ||
                pending ||
                !validInput ||
                remaining <= 0
              }
              onClick={() => {
                setTab("results");
                layoutController.openWindow("tests");
                onJudge("run", input);
              }}
            >
              <Play size={14} />
              <span>Run tests</span>
            </Button>
          )}
          <div className="workspace-submit-group">
            <Button
              className="button primary"
              title="Submit to the full judge suite. An accepted submission ends the assessment."
              disabled={
                paused ||
                busy ||
                judgeBusy ||
                pending ||
                remaining <= 0
              }
              onClick={() => {
                setTab("results");
                layoutController.openWindow("tests");
                onJudge("submit", input);
              }}
            >
              <ArrowUpRight size={14} />
              {pending || judgeBusy ? "Judging…" : "Submit"}
            </Button>
            <AssessmentMenu
              disabled={busy || remaining <= 0}
              assistanceDisabled={paused || busy || remaining <= 0}
              canPassTarget={Boolean(attempt.overtimeMs) && !inOvertime}
              onFinish={onFinish}
              onAssistance={() => setShowAssistance(!showAssistance)}
            />
          </div>
        </>
      }
    />
  );

  const supportContext = useMemo(
    () => ({
      initialSource: attempt.initialSource,
      supportCode: attempt.problem.supportCode?.[lang.id],
    }),
    [attempt.initialSource, attempt.problem.supportCode, lang.id],
  );
  const center = (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
      }}
    >
      <EditorSurface
        multiFileTabs={features.multiFileTabs}
        singleFileLabel={lang.filename}
        headerControls={<span className="wb-meta-tag">{lang.badge}</span>}
        editor={
          <CodeEditor
            value={source}
            language={lang.id}
            supportContext={supportContext}
            reviewTarget={{
              attemptId: attempt.id,
              source: "recording",
            }}
            onEdit={onEdit}
            onContextChange={chatEditor.onChange}
            onAskHelp={(context) => {
              chatEditor.requestHelp(context);
              layoutController.openWindow("help");
            }}
            helpDisabled={paused || busy || remaining <= 0}
            diagnosticsRetry={diagnosticsRetry}
            onDiagnostics={(count, status, detail) => {
              setDiagnosticErrors(count);
              setDiagnosticStatus(status);
              setDiagnosticDetail(detail ?? "");
            }}
            readOnly={paused || busy || remaining <= 0}
          />
        }
        saveStatus={saveStatus}
        diagnosticErrors={diagnosticErrors}
        diagnosticStatus={diagnosticStatus}
        diagnosticDetail={diagnosticDetail}
        retryLabel={
          /unavailable/i.test(diagnosticStatus)
            ? `Retry ${lang.shortLabel} checks`
            : undefined
        }
        onRetryDiagnostics={() => setDiagnosticsRetry((value) => value + 1)}
        statusMeta={`Tab accepts suggestions · ${effectiveEditorPrefs.tabSize} spaces · ${lang.badge}`}
      />
      {inOvertime && !isExpired && !paused && !overtimeNoticeDismissed && (
        <div className="overtime-notice">
          <p>{overtimeNoticeText}</p>
          <div className="overtime-notice-actions">
            <Button
              className="button secondary"
              onClick={(e) => {
                // This button is about to unmount, so hand focus back to the editor.
                e.currentTarget
                  .closest(".overtime-notice")
                  ?.parentElement?.querySelector<HTMLElement>(
                    ".monaco-editor textarea, .monaco-editor .native-edit-context",
                  )
                  ?.focus();
                setOvertimeNoticeDismissed(true);
              }}
            >
              Keep working
            </Button>
            <Button
              className="button secondary"
              disabled={busy || judgeBusy || pending || isExpired}
              onClick={onFinish}
            >
              Finish and get coaching
            </Button>
          </div>
        </div>
      )}
      {Boolean(attempt.overtimeMs) && (
        <span className="aoc-visually-hidden" role="status">
          {overtimeAnnouncement}
        </span>
      )}
      {showAssistance && (
        <div className="assistance-box">
          <label className="field-label" htmlFor="assistance">
            What help did you use?
          </label>
          <TextInput
            id="assistance"
            value={assistance}
            onChange={(e) => setAssistance(e.target.value)}
            placeholder={lang.outsideHelpExample}
          />
          <Button
            className="button secondary"
            disabled={!assistance.trim() || paused || remaining <= 0 || busy}
            onClick={async () => {
              await onAssistance(assistance);
              setAssistance("");
              setShowAssistance(false);
            }}
          >
            Save context
          </Button>
        </div>
      )}
    </div>
  );

  const windows: WorkbenchWindowDef[] = [
    {
      id: "problem",
      title: "Problem",
      icon: <BookOpen size={14} />,
      defaultZone: "left",
      headerActions: (
        <span className="wb-meta-tag">
          {attempt.problem.questionId === "demo" ? "Demo exercise" : "LeetCode"}
        </span>
      ),
      render: () => <ProblemDescription content={attempt.problem.content} />,
    },
    {
      id: "tests",
      title: "Tests",
      icon: <FlaskConical size={14} />,
      defaultZone: "bottom",
      badge: attempt.jobs.length > 0 ? attempt.jobs.length : undefined,
      disabled: !features.judgeTests,
      render: () => (
        <div className="test-area">
          <Tabs
            id={workbenchId}
            className="c2c-test-tabs"
            value={tab}
            onChange={(value) => setTab(value as "tests" | "results")}
          >
            <Tabs.List aria-label="Test workbench">
              <Tabs.Tab value="tests">Test cases</Tabs.Tab>
              {/* The run count is the dock badge on "Tests"; not repeated here. */}
              <Tabs.Tab value="results">Results</Tabs.Tab>
              <span className="judge-label">{attempt.problem.questionId === "demo" ? "Browser judge" : "LeetCode judge"}</span>
            </Tabs.List>
          </Tabs>
          <div
            className="test-scroll"
            role="tabpanel"
            id={`${workbenchId}-panel-${tab}`}
            aria-labelledby={`${workbenchId}-tab-${tab}`}
          >
            {tab === "tests" ? (
              <>
                {testCaseNotice && (
                  <p className="test-case-notice small" role="status">
                    {testCaseNotice}
                  </p>
                )}
                <TestCases
                  problem={attempt.problem}
                  value={input}
                  onChange={(value) => {
                    setInput(value);
                    setTestCaseNotice("");
                  }}
                  readOnly={paused || busy || remaining <= 0}
                  initialSelected={selectedTestCase}
                />
              </>
            ) : (
              <JudgeResults
                jobs={attempt.jobs}
                problem={attempt.problem}
                testInput={input}
                testInputReadOnly={paused || busy || remaining <= 0}
                onAddTestCase={(nextInput, index, existing) => {
                  setInput(nextInput);
                  setSelectedTestCase(index);
                  setTestCaseNotice(
                    existing
                      ? "This input is already in your test cases."
                      : "Failing case added. Run tests will include it with your other cases.",
                  );
                  setTab("tests");
                  layoutController.openWindow("tests");
                }}
              />
            )}
          </div>
        </div>
      ),
    },
    {
      id: "help",
      title: lang.helpLabel,
      icon: <BookMarked size={14} />,
      defaultZone: "right",
      defaultCollapsed: true,
      disabled: !features.helpChat,
      render: ({ close }) => (
        <JavaHelpChat
          attemptId={attempt.id}
          initial={attempt.javaHelp ?? []}
          language={lang.id}
          problemSnapshot={attempt.problem}
          open={layoutController.isWindowOpen("help")}
          disabled={paused || busy || remaining <= 0}
          onRecord={onRecordHelp}
          onClose={close}
          editor={chatEditor}
          embedded
        />
      ),
    },
  ];

  return (
    <>
      <WorkbenchShell
        inert={paused}
        ariaHidden={paused}
        toolbar={toolbar}
        center={center}
        windows={windows}
        features={features}
        layoutController={layoutController}
        splitStorageKeys={{
          left: "c2c-problem-width",
          right: "c2c-java-help-width",
          bottom: "c2c-editor-height-page",
        }}
        splitInitials={{ left: 35, right: 73, bottom: 68 }}
      />
      <Modal
        opened={paused}
        onClose={() => {}}
        withCloseButton={false}
        closeOnClickOutside={false}
        closeOnEscape={false}
        centered
        zIndex={10000}
        title="Assessment paused"
        overlayProps={{ blur: 14, backgroundOpacity: 0.9 }}
        classNames={{ content: "assessment-pause-card" }}
      >
        <div className="assessment-pause-content">
          <span className="round-icon">
            <Pause />
          </span>
          <h2>Take your time.</h2>
          <p>
            Your solving clock is stopped. The problem, code, tests and help
            stay covered until you resume.
          </p>
          <strong>
            {inOvertime
              ? `${duration(shownMs)} of overtime remaining`
              : `${duration(shownMs)} remaining`}
          </strong>
          {resumeBlocker.blocked && resumeBlocker.reason ? (
            resumeBlocker.pending ? (
              <p className="small prepare-status" role="status">
                <LoaderCircle className="spin" size={14} />{" "}
                {resumeBlocker.reason}
              </p>
            ) : (
              <p className="small prepare-status error-text" role="alert">
                <span>{resumeBlocker.reason}</span>
                {resumeBlocker.canRetryEngine && (
                  <Button
                    className="button secondary compact"
                    onClick={onRetryEngine}
                  >
                    Retry
                  </Button>
                )}
              </p>
            )
          ) : (
            cppUnavailable && (
              <p className="small prepare-status">
                C++23 editor checks are unavailable. You can still run and submit code.
              </p>
            )
          )}
          <Button
            className="button primary"
            onClick={onPause}
            disabled={busy || resumeBlocker.blocked}
            autoFocus
          >
            Resume assessment <Play size={16} />
          </Button>
          <Button className="text-button" onClick={onHome} disabled={busy}>
            Back to Cue · stay paused
          </Button>
          <small>
            Leaving this window pauses automatically. Coming back won’t restart
            the clock.
          </small>
          <span className="pause-save-status" role="status">
            {saveStatus}
          </span>
        </div>
      </Modal>
    </>
  );
}

function Review({
  attempt: a,
  priorRounds,
  busy,
  stopping,
  onMutate,
  onAgent,
  onStopAgent,
  onError,
  onHome,
  onRevisit,
}: {
  attempt: Attempt;
  priorRounds?: Attempt[];
  busy: boolean;
  stopping: boolean;
  onMutate: (b: unknown) => Promise<void>;
  onAgent: (
    a: "evaluate" | "coach" | "reflect" | "prepare",
    message?: CoachRequest,
  ) => Promise<boolean>;
  onStopAgent: (opts?: {
    discardPending?: boolean;
    scope?: "reflection" | "coaching";
  }) => Promise<
    { stopped: boolean; discarded: { id: string; text: string } | null } | undefined
  >;
  onError: (e: unknown) => void;
  onHome: () => void;
  onRevisit?: (opts?: {
    budgetMs?: number;
    startFrom?: "last" | "starter";
  }) => Promise<void> | void;
}) {
  const [showLearning, setShowLearning] = useState(
    a.phase === "learn" || (a.phase === "complete" && !!a.followup),
  );
  const reviewLang = attemptLanguage(a);
  const reviewLangCfg = languageConfig(reviewLang);
  const [editorPreferences] = useEditorPreferences();
  const coachedThemeTokens = useMemo(() => {
    const resolvedEditor = resolveEditorTheme(editorPreferences.theme);
    const effectiveUi = resolveEffectiveUiTheme(editorPreferences);
    return resolveWorkbenchThemeTokens(editorPreferences.theme, [], {
      includeDefault: resolvedEditor !== effectiveUi,
    });
  }, [editorPreferences]);
  const coachedThemeStyle = useMemo(
    () => workbenchThemeStyle(coachedThemeTokens),
    [coachedThemeTokens],
  );
  const coachedEditorPrefs = useMemo(
    () => resolveEditorPreferencesForLanguage(editorPreferences, reviewLang),
    [editorPreferences, reviewLang],
  );
  const [coachedDiagStatus, setCoachedDiagStatus] = useState(
    `Checking ${reviewLangCfg.shortLabel}…`,
  );
  const [coachedDiagErrors, setCoachedDiagErrors] = useState(0);
  const [coachedDiagDetail, setCoachedDiagDetail] = useState("");
  const [coachedDiagRetry, setCoachedDiagRetry] = useState(0);
  const [coached, setCoached] = useState(a.followup?.coachedCode ?? a.source);
  const [coachedDirty, setCoachedDirty] = useState(false);
  const coachedChat = useEditorChat(coached, reviewLang);
  const evaluation =
    a.evaluations[a.followup?.evaluationRevision ?? a.evaluations.length - 1];
  const coachedSupportContext = useMemo(
    () => ({
      initialSource: a.initialSource,
      supportCode: a.problem.supportCode?.[reviewLang],
    }),
    [a.initialSource, a.problem.supportCode, reviewLang],
  );
  const safe = (fn: () => Promise<void>) => void fn().catch(onError);
  if (showLearning && (a.phase === "learn" || a.phase === "complete"))
    return (
      <div className="page-content learning-page">
        <div className="page-heading compact">
          <div>
            <h1>Focused practice</h1>
            <p>Follow-up from {a.problem.title}.</p>
          </div>
          <div className="learning-page-actions">
            <Button
              className="text-button"
              onClick={() =>
                safe(async () => {
                  if (a.phase !== "review") await onMutate({ action: "reflect" });
                  setShowLearning(false);
                })
              }
            >
              Back to recording & review <ChevronRight size={16} />
            </Button>
            <ReportProblemButton compact />
          </div>
        </div>
        <details className="reflection-problem-disclosure">
          <summary>
            <BookOpen size={16} /> Problem statement · {a.problem.title}
          </summary>
          <ProblemDescription content={a.problem.content} />
        </details>
        <FocusedLearning
          attempt={a}
          busy={busy}
          stopping={stopping}
          onMutate={onMutate}
          onAgent={onAgent}
          onStopAgent={onStopAgent}
          onError={onError}
          onHome={onHome}
          editor={a.followup?.feedback ? coachedChat : undefined}
          saveWorkspace={async () => {
            if (coachedDirty || a.followup?.coachedCode === undefined) {
              await onMutate({ action: "coached-code", code: coached });
              setCoachedDirty(false);
            }
          }}
        />
        <Panel
          className="panel learning-summary"
          id="learning-review"
          data-report-region="evaluation"
          data-report-label="Assessment feedback summary"
          data-report-attempt-id={a.id}
          data-report-trace-id={evaluation?.research?.traceId}
        >
          <h3>Assessment feedback: {a.problem.title}</h3>
          {evaluation?.summary && (
            <CoachText sources={evaluation.research?.sources}>
              {evaluation.summary}
            </CoachText>
          )}
          <Findings evaluation={evaluation} />
          {/* Sources, the agent-run link and the rating share one footer row. */}
          <div className="learning-summary-meta">
            <ResearchSources research={evaluation?.research} />
            {evaluation && (
              <AiFeedbackPrompt
                variant="inline"
                prompt="Were these takeaways helpful?"
                target={{
                  kind: "debrief-evaluation",
                  attemptId: a.id,
                  createdAt: evaluation.createdAt,
                }}
              />
            )}
          </div>
        </Panel>
        {a.followup?.feedback && (
          <Panel
            className="panel coached-workspace"
            style={coachedThemeStyle as CSSProperties | undefined}
            data-wb-theme={coachedThemeTokens?.themeId}
            data-wb-scheme={coachedThemeTokens?.colorScheme}
          >
            <div className="pane-title">
              <FileTypeIcon filePath={reviewLangCfg.filename} size={15} />{" "}
              Optional coached workspace{" "}
              <span>
                {reviewLangCfg.badge} · Separate from your assessment
              </span>
            </div>
            <div className="coached-editor">
              <CodeEditor
                value={coached}
                language={reviewLang}
                supportContext={coachedSupportContext}
                reviewTarget={{ attemptId: a.id, source: "coached" }}
                diagnosticsRetry={coachedDiagRetry}
                onDiagnostics={(count, status, detail) => {
                  setCoachedDiagErrors(count);
                  setCoachedDiagStatus(status);
                  setCoachedDiagDetail(detail ?? "");
                }}
                onContextChange={coachedChat.onChange}
                onAskHelp={coachedChat.requestHelp}
                helpDisabled={busy || a.phase === "complete"}
                onEdit={(value) => {
                  setCoached(value);
                  setCoachedDirty(true);
                }}
              />
            </div>
            <div className="editor-status">
              <span className={coachedDiagErrors ? "error-text" : ""} role="status">
                <span title={coachedDiagDetail || undefined}>
                  {coachedDiagStatus}
                </span>
                {/unavailable/i.test(coachedDiagStatus) && (
                  <Button
                    className="button ghost compact"
                    onClick={() => setCoachedDiagRetry((v) => v + 1)}
                  >
                    Retry {reviewLangCfg.shortLabel} checks
                  </Button>
                )}
              </span>
              <span>
                {coachedEditorPrefs.tabSize} spaces · {reviewLangCfg.badge}
              </span>
            </div>
            <div className="coding-actions">
              <span className="small">
                Your timed assessment is preserved unchanged.
              </span>
              <Button
                className="button secondary"
                disabled={!coachedDirty || busy}
                onClick={() =>
                  safe(async () => {
                    await onMutate({ action: "coached-code", code: coached });
                    setCoachedDirty(false);
                  })
                }
              >
                {coachedDirty
                  ? "Save coached changes"
                  : "Coached changes saved"}
              </Button>
            </div>
          </Panel>
        )}
      </div>
    );
  return (
    <ReflectionWorkspace
      attempt={a}
      priorRounds={priorRounds}
      busy={busy}
      stopping={stopping}
      onMutate={onMutate}
      onAgent={onAgent}
      onStopAgent={onStopAgent}
      onError={onError}
      onHome={onHome}
      onRevisit={onRevisit}
      onLearn={() =>
        safe(async () => {
          if (a.phase === "review" || a.phase === "complete")
            await onMutate({ action: "learn" });
          setShowLearning(true);
        })
      }
    />
  );
}

function Findings({
  evaluation,
}: {
  evaluation: Attempt["evaluations"][number] | undefined;
}) {
  return (
    <div className="findings-grid">
      <div>
        <h4 className="finding-heading positive">Demonstrated</h4>
        {evaluation?.strengths.map((f, i) => (
          <div className="finding" key={i}>
            <CheckCircle2 size={16} />
            <div>
              <strong>
                <CoachText inline sources={evaluation?.research?.sources}>
                  {f.skill}
                </CoachText>
              </strong>
              <CoachText sources={evaluation?.research?.sources}>
                {f.observation}
              </CoachText>
              {f.evidence.length > 0 && (
                <small>
                  Evidence:{" "}
                  {f.evidence
                    .map((n) => (n === 0 ? "final snapshot" : `event ${n}`))
                    .join(", ")}
                </small>
              )}
            </div>
          </div>
        ))}
        {evaluation?.strengths.length === 0 && (
          <p>
            There isn’t enough evidence to make a confident strength claim yet.
          </p>
        )}
      </div>
      <div>
        <h4 className="finding-heading amber-text">Focus next</h4>
        {evaluation?.gaps.map((f, i) => (
          <div className="finding" key={i}>
            <Target size={16} />
            <div>
              <strong>
                <CoachText inline sources={evaluation?.research?.sources}>
                  {f.skill}
                </CoachText>
              </strong>
              <CoachText sources={evaluation?.research?.sources}>
                {f.observation}
              </CoachText>
              {f.evidence.length > 0 && (
                <small>
                  Evidence:{" "}
                  {f.evidence
                    .map((n) => (n === 0 ? "final snapshot" : `event ${n}`))
                    .join(", ")}
                </small>
              )}
            </div>
          </div>
        ))}
        {evaluation?.gaps.length === 0 && (
          <p>
            No consequential gap was established. A transfer exercise can
            provide more evidence.
          </p>
        )}
      </div>
    </div>
  );
}
