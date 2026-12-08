import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z, type ZodType } from "zod";
import {
  discoverLocalEvalAttempts,
  extractEvalCasesFromAttempt,
  formatEvalMarkdown,
  formatEvalTerminalTable,
  judgeOutputSchema,
  parseEvalCandidateSpec,
  scoreCoachingEvalTurn,
  selectCuratedEvalCases,
  selectOpeningEvalCases,
  summarizeEvalReport,
  type CoachingEvalCase,
  type CoachingEvalCellResult,
  type CoachingEvalReport,
  type EvalTraceMetrics,
  type JudgeScore,
} from "../lib/coaching-eval";
import {
  buildFallbackLearnerPersona,
  distillOrLoadLearnerPersona,
  emptyTraceMetrics,
  formatRolloutMarkdown,
  formatRolloutTerminalTable,
  learnerSimulatorOutputSchema,
  learnerSimulatorPolicy,
  runCoachingRollout,
  selectRolloutScenarios,
  sessionJudgeOutputSchema,
  sessionJudgePolicy,
  summarizeRolloutReport,
  type LearnerPersona,
  type RolloutReport,
  type RolloutRunResult,
  type RolloutScenario,
} from "../lib/coaching-rollout";
import { reflectionPolicyVersion } from "../lib/reflection-policy";
import { extractTraceUsageTokens, hasKnownUsage } from "../lib/agent-traces";
import { withAbortSignal } from "../lib/agent-abort";
import {
  DEFAULT_AGY_JUDGE_MODEL,
  DEFAULT_AGY_SIMULATOR_MODEL,
  isAgyJudgeSpec,
  parseAgyJudgeSpec,
  runAgyStructuredJudge,
  runAgyStructuredPrompt,
} from "../lib/agy-judge";

import { runAuditorEval } from "./evals/auditor-eval";
import { runDebriefEval } from "./evals/debrief-eval";
import { runQuestionReviewEval } from "./evals/question-review-eval";
import { runRatingEval } from "./evals/rating-eval";
import { runReferenceHelpEval } from "./evals/reference-help-eval";

type EvalMode =
  | "opening"
  | "checkpoint"
  | "rollout"
  | "auditor"
  | "question-review"
  | "reference-help"
  | "debrief"
  | "rating";

type ParsedArgs = {
  mode: EvalMode;
  models: string[];
  effort: string;
  suite: "curated" | "koko" | "all";
  lang?: string;
  profile?: string;
  attempt?: string;
  turns?: number[];
  maxCases?: number;
  maxTurns: number;
  casesFile?: string;
  exportCases?: string;
  manifestFile?: string;
  exportManifest?: string;
  repeats: number;
  harness: "classic" | "sdk";
  reviewMode: "reuse" | "full";
  notebookOverride?: boolean;
  notebook: boolean;
  auditor: string;
  simulator: string;
  judge?: string;
  refreshPersonas: boolean;
  concurrency: number;
  timeoutMs: number;
  list: boolean;
  listModels: boolean;
  dryRun: boolean;
  outDir?: string;
  help: boolean;
};

function printHelp() {
  console.log(`Trace-backed v16 coaching model evaluation harness

Usage:
  npm run eval:coaching -- [options]
  npm run eval:coaching:opening -- --models=...
  npm run eval:coaching:checkpoint -- --models=...
  npm run eval:coaching:rollout -- --models=...

Modes:
  --mode=opening             Single-turn initial coach evaluation pass right after intake (default)
  --mode=checkpoint          Single-turn historical mid-conversation checkpoint replay
  --mode=rollout             Multi-turn dynamic rollout with a trace-grounded learner simulator
  --mode=auditor             Golden forensic fixture benchmark for EvidenceAuditor
  --mode=question-review     Cold-start 3-stage Question Review benchmark on local attempts
  --mode=reference-help      Language-agnostic reference lookup, URL receipt & anti-spoiler eval (--lang=all|java|cpp)
  --mode=debrief             Post-reflection Debrief Synthesizer eval (grounding, exercise/rubric separation & policy)
  --mode=rating              Zero-tool Rating Attribution eval (rubric 1..7, Track B slugs, complexity verdict)

Discovery & Inspection (no LLM calls):
  --list                     List discovered local attempts and checkpoints (read-only)
  --list-models              List configured Codex, ACP, and OpenAI-compatible models
  --dry-run                  Show resolved cases/scenarios, simulator, and judge without LLM calls
  --export-cases=<path>      Export single-turn checkpoints to a JSON fixture file

Model Selection:
  --models=<m1,m2,...>       Comma-separated model IDs (optional @effort suffix per model)
                             Examples:
                               ollama/qwen3-coder:480b
                               ollama-local/qwen3:32b
                               openrouter/anthropic/claude-sonnet-4.5
                               openai-compat/together/meta-llama/Llama-3.3-70B-Instruct-Turbo
                               gpt-6.2-sol@low
                               claude-acp/sonnet@low
                               claude-acp/haiku@low
                               agy-acp/gemini-4-neon@low
                               agy-acp/gemini-4-hydrogen@low
  --effort=<low|medium|high> Default reasoning effort (default: low)

Dataset & Checkpoints:
  --suite=<curated|koko|all> Scenario/checkpoint suite (default: curated)
  --profile=<name|id>        Filter local profile by name or UUID
  --attempt=<slug|idPrefix>  Filter attempt by title slug or ID prefix
  --turns=<1,3,5>            Filter 1-based assistant turn numbers (checkpoint mode)
  --max-cases=<n>            Cap number of cases/scenarios
  --cases=<path>             Load frozen JSON checkpoints instead of local SQLite

Rollout & Harness Controls:
  --max-turns=<n>            Max coach turns per rollout session (default: 8)
  --simulator=<model>        Learner simulator model (default: agy/${DEFAULT_AGY_SIMULATOR_MODEL})
  --refresh-personas         Re-distill cached learner personas instead of reusing cache
  --review-mode=<reuse|full> Reuse saved questionReview bank (default) or regenerate 3-stage bank
  --notebook=<on|off>        Override Monty notebook (default: production behavior — on for reflection turns, off for question-review)
  --auditor=<self|off|model> Evidence auditor mode (default: self)
  --judge=<model>            LLM-as-judge scorer (default: agy/${DEFAULT_AGY_JUDGE_MODEL})
                             Accepts agy, agy/<model>, gpt-6.2-astra, openrouter/..., or off
  --no-judge                 Disable LLM-as-judge scoring
  --concurrency=<n>          Run up to n candidate models in parallel (1..6, default: 1)
  --timeout-ms=<n>           Per-turn timeout in ms (default: 180000)
  --out=<dir>                Output directory (default: .local/evals/<timestamp>-<mode>)

Environment Variables (direnv .envrc / .envrc.local):
  OLLAMA_API_KEY             API key for Ollama Cloud (https://ollama.com/v1)
  OPENROUTER_API_KEY         API key for OpenRouter (https://openrouter.ai/api/v1)
  OLLAMA_LOCAL_ENABLED=1     Enable local Ollama probing (http://127.0.0.1:11434/v1)
  OPENAI_COMPAT_BASE_URL     Custom OpenAI-compatible base URL (with OPENAI_COMPAT_API_KEY)
  DUO_EVAL_MODE              Default --mode (opening | checkpoint | rollout)
  DUO_EVAL_MODELS            Default --models list (comma-separated)
  DUO_EVAL_JUDGE             Default --judge spec (default: agy/${DEFAULT_AGY_JUDGE_MODEL})
  DUO_EVAL_SIMULATOR         Default --simulator spec (default: agy/${DEFAULT_AGY_SIMULATOR_MODEL})
  DUO_EVAL_MAX_TURNS         Default --max-turns (default: 8)
  DUO_EVAL_AUDITOR           Default --auditor mode (default: self)
  DUO_EVAL_SUITE             Default --suite (curated | koko | all)
  DUO_EVAL_EFFORT            Default --effort (default: low)
  DUO_EVAL_REVIEW_MODE       Default --review-mode (reuse | full)
  DUO_EVAL_NOTEBOOK          Default --notebook (on | off)
  DUO_EVAL_PROFILE           Default --profile filter
  DUO_EVAL_MAX_CASES         Default --max-cases limit
  DUO_EVAL_CONCURRENCY       Default --concurrency (1..6, default: 1)
  DUO_EVAL_TIMEOUT_MS        Default --timeout-ms (default: 180000)
`);
}

function normalizeJudgeValue(raw?: string): string | undefined {
  const val = raw?.trim();
  if (!val || /^(?:off|none|false|0)$/i.test(val)) return undefined;
  return val;
}

function parseEnvPositiveInt(name: string): number | undefined {
  const raw = process.env[name]?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid ${name}: ${raw}`);
  }
  return n;
}

function parseModeValue(raw: string): EvalMode {
  const m = raw.trim().toLowerCase();
  if (m === "qr" || m === "question-review") {
    return "question-review";
  }
  if (m === "ref" || m === "reference" || m === "reference-help") {
    return "reference-help";
  }
  if (m === "debrief" || m === "eval" || m === "evaluate") {
    return "debrief";
  }
  if (m === "rating" || m === "ratings" || m === "rating-attribution") {
    return "rating";
  }
  if (m === "opening" || m === "checkpoint" || m === "rollout" || m === "auditor") {
    return m;
  }
  throw new Error(`Invalid --mode: ${raw}`);
}

function parseArgs(argv: string[]): ParsedArgs {
  const envModeRaw = process.env.DUO_EVAL_MODE?.trim();
  const mode: EvalMode = envModeRaw ? parseModeValue(envModeRaw) : "opening";
  const envSuite = process.env.DUO_EVAL_SUITE?.trim();
  const suite: "curated" | "koko" | "all" =
    envSuite === "koko" || envSuite === "all" || envSuite === "curated"
      ? envSuite
      : "curated";
  const envReview = process.env.DUO_EVAL_REVIEW_MODE?.trim();
  const reviewMode: "reuse" | "full" =
    envReview === "full" || envReview === "reuse" ? envReview : "reuse";
  const envNotebook = process.env.DUO_EVAL_NOTEBOOK?.trim().toLowerCase();
  const notebookOverride =
    envNotebook === "on" ? true : envNotebook === "off" ? false : undefined;
  const envTimeout = Number(process.env.DUO_EVAL_TIMEOUT_MS ?? "");
  const envModels = (process.env.DUO_EVAL_MODELS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const envJudge =
    process.env.DUO_EVAL_JUDGE !== undefined
      ? normalizeJudgeValue(process.env.DUO_EVAL_JUDGE)
      : `agy/${DEFAULT_AGY_JUDGE_MODEL}`;

  const out: ParsedArgs = {
    mode,
    models: envModels,
    effort: process.env.DUO_EVAL_EFFORT?.trim() || "low",
    suite,
    profile: process.env.DUO_EVAL_PROFILE?.trim() || undefined,
    maxCases: parseEnvPositiveInt("DUO_EVAL_MAX_CASES"),
    maxTurns: parseEnvPositiveInt("DUO_EVAL_MAX_TURNS") ?? 8,
    reviewMode,
    notebookOverride,
    notebook: notebookOverride ?? (mode === "question-review" ? false : true),
    auditor: process.env.DUO_EVAL_AUDITOR?.trim() || "self",
    simulator:
      process.env.DUO_EVAL_SIMULATOR?.trim() ||
      `agy/${DEFAULT_AGY_SIMULATOR_MODEL}`,
    judge: envJudge,
    refreshPersonas: false,
    repeats: Math.min(10, parseEnvPositiveInt("DUO_EVAL_REPEATS") ?? 1),
    harness: "classic",
    concurrency: Math.min(6, parseEnvPositiveInt("DUO_EVAL_CONCURRENCY") ?? 1),
    timeoutMs:
      Number.isFinite(envTimeout) && envTimeout >= 1000
        ? Math.round(envTimeout)
        : 180_000,
    list: false,
    listModels: false,
    dryRun: false,
    help: false,
  };

  let cliModelsSeen = false;
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--list") out.list = true;
    else if (arg === "--list-models") out.listModels = true;
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--no-judge") out.judge = undefined;
    else if (arg === "--refresh-personas") out.refreshPersonas = true;
    else if (arg.startsWith("--mode=")) {
      out.mode = parseModeValue(arg.slice("--mode=".length));
    } else if (arg.startsWith("--models=")) {
      if (!cliModelsSeen) {
        out.models = [];
        cliModelsSeen = true;
      }
      out.models.push(
        ...arg
          .slice("--models=".length)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg.startsWith("--effort=")) {
      out.effort = arg.slice("--effort=".length).trim() || "low";
    } else if (arg.startsWith("--suite=")) {
      const s = arg.slice("--suite=".length).trim();
      if (s === "curated" || s === "koko" || s === "all") out.suite = s;
      else throw new Error(`Invalid --suite: ${s}`);
    } else if (arg.startsWith("--lang=")) {
      out.lang = arg.slice("--lang=".length).trim().toLowerCase();
    } else if (arg.startsWith("--profile=")) {
      out.profile = arg.slice("--profile=".length).trim();
    } else if (arg.startsWith("--attempt=")) {
      out.attempt = arg.slice("--attempt=".length).trim();
    } else if (arg.startsWith("--turns=")) {
      out.turns = arg
        .slice("--turns=".length)
        .split(",")
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    } else if (arg.startsWith("--max-cases=")) {
      const n = Number(arg.slice("--max-cases=".length));
      if (!Number.isInteger(n) || n <= 0)
        throw new Error(`Invalid --max-cases: ${arg}`);
      out.maxCases = n;
    } else if (arg.startsWith("--max-turns=")) {
      const n = Number(arg.slice("--max-turns=".length));
      if (!Number.isInteger(n) || n <= 0 || n > 20)
        throw new Error(`Invalid --max-turns (1..20): ${arg}`);
      out.maxTurns = n;
    } else if (arg.startsWith("--cases=")) {
      out.casesFile = arg.slice("--cases=".length).trim();
    } else if (arg.startsWith("--export-cases=")) {
      out.exportCases = arg.slice("--export-cases=".length).trim();
    } else if (arg.startsWith("--manifest=")) {
      out.manifestFile = arg.slice("--manifest=".length).trim();
    } else if (arg.startsWith("--export-manifest=")) {
      out.exportManifest = arg.slice("--export-manifest=".length).trim();
    } else if (arg.startsWith("--repeats=")) {
      const r = Number(arg.slice("--repeats=".length));
      if (!Number.isInteger(r) || r < 1 || r > 10)
        throw new Error(`Invalid --repeats (1..10): ${arg}`);
      out.repeats = r;
    } else if (arg.startsWith("--harness=")) {
      const h = arg.slice("--harness=".length).trim();
      if (h === "classic" || h === "sdk") out.harness = h;
      else throw new Error(`Invalid --harness (classic|sdk): ${h}`);
    } else if (arg.startsWith("--review-mode=")) {
      const m = arg.slice("--review-mode=".length).trim();
      if (m === "reuse" || m === "full") out.reviewMode = m;
      else throw new Error(`Invalid --review-mode: ${m}`);
    } else if (arg.startsWith("--notebook=")) {
      const n = arg.slice("--notebook=".length).trim().toLowerCase();
      if (n === "on" || n === "off") out.notebookOverride = n === "on";
      else throw new Error(`Invalid --notebook: ${n}`);
    } else if (arg.startsWith("--auditor=")) {
      out.auditor = arg.slice("--auditor=".length).trim() || "self";
    } else if (arg.startsWith("--simulator=")) {
      const sim = arg.slice("--simulator=".length).trim();
      if (!sim) throw new Error("Missing --simulator value");
      out.simulator = sim;
    } else if (arg.startsWith("--judge=")) {
      out.judge = normalizeJudgeValue(arg.slice("--judge=".length));
    } else if (arg.startsWith("--concurrency=")) {
      const c = Number(arg.slice("--concurrency=".length));
      if (!Number.isInteger(c) || c < 1 || c > 6)
        throw new Error(`Invalid --concurrency (1..6): ${arg}`);
      out.concurrency = c;
    } else if (arg.startsWith("--timeout-ms=")) {
      const ms = Number(arg.slice("--timeout-ms=".length));
      if (!Number.isFinite(ms) || ms < 1000)
        throw new Error(`Invalid --timeout-ms: ${arg}`);
      out.timeoutMs = Math.round(ms);
    } else if (arg.startsWith("--out=")) {
      out.outDir = arg.slice("--out=".length).trim();
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }
  out.notebook =
    out.notebookOverride ?? (out.mode === "question-review" ? false : true);
  return out;
}

function parseModelSpec(
  spec: string,
  defaultEffort: string,
): { rawSpec: string; model: string; effort: string; transport: string } {
  return parseEvalCandidateSpec(spec, defaultEffort);
}

function loadSingleTurnCases(args: ParsedArgs): CoachingEvalCase[] {
  let cases: CoachingEvalCase[];
  if (args.casesFile) {
    const raw = JSON.parse(readFileSync(path.resolve(args.casesFile), "utf8"));
    cases = Array.isArray(raw) ? raw : (raw.cases ?? []);
  } else {
    const discovered = discoverLocalEvalAttempts({ profile: args.profile });
    if (args.mode === "opening") {
      cases = selectOpeningEvalCases(discovered, args.suite);
    } else if (args.suite === "curated") {
      cases = selectCuratedEvalCases(discovered);
    } else {
      cases = discovered.flatMap(extractEvalCasesFromAttempt);
      if (args.suite === "koko") {
        cases = cases.filter((c) => c.slug === "koko-eating-bananas");
      }
    }
  }
  if (args.attempt) {
    const q = args.attempt.toLowerCase();
    cases = cases.filter(
      (c) =>
        c.slug.toLowerCase().includes(q) ||
        c.attemptId.toLowerCase().startsWith(q) ||
        c.title.toLowerCase().includes(q),
    );
  }
  if (args.turns?.length) {
    const turnSet = new Set(args.turns);
    cases = cases.filter((c) => turnSet.has(c.turnNumber));
  }
  if (args.maxCases) {
    cases = cases.slice(0, args.maxCases);
  }
  return cases;
}

function loadRolloutScenarios(args: ParsedArgs): RolloutScenario[] {
  const discovered = discoverLocalEvalAttempts({ profile: args.profile });
  let scenarios = selectRolloutScenarios(discovered, args.suite);
  if (args.attempt) {
    const q = args.attempt.toLowerCase();
    scenarios = scenarios.filter(
      (s) =>
        s.slug.toLowerCase().includes(q) ||
        s.attemptId.toLowerCase().startsWith(q) ||
        s.title.toLowerCase().includes(q),
    );
  }
  if (args.maxCases) {
    scenarios = scenarios.slice(0, args.maxCases);
  }
  return scenarios;
}

function gitMeta(): {
  gitBranch?: string;
  gitCommit?: string;
  codeFingerprint?: string;
} {
  try {
    const gitBranch = execSync("git rev-parse --abbrev-ref HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const gitCommit = execSync("git rev-parse --short HEAD", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const status = execSync("git status --porcelain", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const diff = execSync("git diff HEAD", {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const untracked = execSync("git ls-files --others --exclude-standard", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 100);
    const hasher = createHash("sha256");
    hasher.update(gitCommit + "\n");
    hasher.update(status + "\n");
    hasher.update(diff);
    for (const rel of untracked) {
      try {
        hasher.update(`\n--UNTRACKED:${rel}\n`);
        hasher.update(readFileSync(rel));
      } catch {}
    }
    return { gitBranch, gitCommit, codeFingerprint: hasher.digest("hex") };
  } catch {
    return {};
  }
}

function computeManifestHash(payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
    .slice(0, 16);
}

function stripQuestionReviewBanks(snapshot: {
  reflection?: { questionReview?: unknown };
  evaluations?: { questionReview?: unknown }[];
}) {
  if (snapshot.reflection) {
    delete snapshot.reflection.questionReview;
  }
  if (Array.isArray(snapshot.evaluations)) {
    for (const e of snapshot.evaluations) {
      if (e && "questionReview" in e) {
        delete e.questionReview;
      }
    }
  }
}

function summarizeEditContext(attempt: {
  events?: { seq?: number; t?: string; ts?: number }[];
  jobs?: { kind?: string; seq?: number; summary?: { verdict?: string } }[];
}) {
  const edits = (attempt.events ?? []).filter(
    (e) => e.t === "insert" || e.t === "replace" || e.t === "delete",
  );
  const submits = (attempt.jobs ?? [])
    .filter((j) => j.kind === "submit" || j.kind === "run")
    .slice(-5)
    .map((j) => ({ kind: j.kind, seq: j.seq, verdict: j.summary?.verdict }));
  return {
    totalEvents: (attempt.events ?? []).length,
    editEventCount: edits.length,
    recentJobs: submits,
  };
}

function timestampSlug(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

const checkpointJudgePolicy = `You are grading one coaching reply from a deliberate-practice programming coach against a saved real coding session checkpoint.
Score strictly on 1..5 integers across four dimensions and one overall score:
- pedagogicalAltitude (1..5): stays at the right rung; lets the learner diagnose errors first when unsolved; only narrows or uses tiny numerical examples on genuine stall; stops quizzing cleanly when resolved.
- conversationalNaturalness (1..5): human 2-5 sentence prose; smooth signposting when switching topics; no robotic "**Question:**" templates; direct and supportive.
- evidenceGrounding (1..5): grounded accurately in supplied code, edits, verdict, and learner messages; zero hallucinated line behavior or contradictory claims.
- checkCalibration (1..5): approach, timeComplexity, and spaceComplexity statuses match what the learner independently demonstrated (never marking coach explanations or bare "ok" as explained).
Keep rationale concise (<= 2 sentences).`;

const openingJudgePolicy = `You are grading the initial coach evaluation pass (Turn 1 right after intake) from a deliberate-practice programming coach.
Evaluate BOTH the learner-facing opening reply AND the structured initial evaluation/checks:
- pedagogicalAltitude (1..5): picks the single highest-leverage opening focus grounded in code/edits/verdict/intake rather than lecturing, spoonfeeding fixes, or re-asking what intake already answered.
- conversationalNaturalness (1..5): natural 2-5 sentence human prose; no "**Question:**" headers; clear, direct, non-patronizing tone.
- evidenceGrounding (1..5): strengths, gaps, moments, and reply prose accurately match the learner's source code, judge verdict, and intake estimate with zero fabricated line claims.
- checkCalibration (1..5): approach, timeComplexity, and spaceComplexity checks accurately credit only what intake/code truly demonstrated and keep unexplained/buggy areas open or needs-practice.
- overallScore (1..5): holistic quality of the initial evaluation + opening turn.
Keep rationale concise (<= 2 sentences).`;

function resolvedSpecLabel(spec: string, defaultEffort: string): string {
  return isAgyJudgeSpec(spec)
    ? parseAgyJudgeSpec(spec).canonical
    : parseModelSpec(spec, defaultEffort).model;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  if (args.list) {
    const records = discoverLocalEvalAttempts({ profile: args.profile });
    if (!records.length) {
      console.log("No local attempts with reflection history found.");
      return;
    }
    console.log(
      `Discovered ${records.length} attempt(s) with reflection history:\n`,
    );
    for (const r of records) {
      const assistantTurns = (r.attempt.reflection?.messages ?? []).filter(
        (m) => m.role === "assistant",
      ).length;
      const verdict =
        r.attempt.jobs.filter((j) => j.kind === "submit").at(-1)?.summary
          ?.verdict ?? "no submit";
      console.log(
        `- ${r.attempt.id.slice(0, 8)} | ${r.attempt.problem.titleSlug} (${r.attempt.problem.title}) | profile=${r.profileName} | lang=${r.attempt.language ?? "java"} | verdict=${verdict} | turns=${assistantTurns} | traces=${r.traces.length}`,
      );
    }
    return;
  }

  let cases: CoachingEvalCase[] = [];
  let scenarios: RolloutScenario[] = [];
  let manifestHash: string | undefined;

  if (args.manifestFile) {
    const raw = JSON.parse(readFileSync(path.resolve(args.manifestFile), "utf8"));
    manifestHash =
      typeof raw.manifestHash === "string"
        ? raw.manifestHash
        : computeManifestHash(raw.cases ?? raw.scenarios ?? raw);
    if (args.mode === "rollout") {
      scenarios = Array.isArray(raw.scenarios) ? raw.scenarios : [];
    } else {
      cases = Array.isArray(raw.cases) ? raw.cases : [];
    }
  } else {
    cases =
      args.mode === "rollout" ||
      args.mode === "auditor" ||
      args.mode === "question-review" ||
      args.mode === "reference-help" ||
      args.mode === "debrief" ||
      args.mode === "rating"
        ? []
        : loadSingleTurnCases(args);
    scenarios = args.mode === "rollout" ? loadRolloutScenarios(args) : [];
    manifestHash = computeManifestHash(
      args.mode === "rollout" ? scenarios : cases,
    );
  }

  if (args.exportManifest) {
    const dest = path.resolve(args.exportManifest);
    mkdirSync(path.dirname(dest), { recursive: true });
    const payload = {
      version: 1,
      mode: args.mode,
      policyVersion: reflectionPolicyVersion,
      exportedAt: new Date().toISOString(),
      manifestHash,
      ...(args.mode === "rollout" ? { scenarios } : { cases }),
    };
    writeFileSync(dest, JSON.stringify(payload, null, 2) + "\n");
    console.log(
      `Exported locked manifest (${args.mode === "rollout" ? scenarios.length : cases.length} item(s), hash=${manifestHash}) to ${dest}`,
    );
    return;
  }

  if (args.exportCases) {
    const exportList =
      args.mode === "rollout"
        ? scenarios.map((s) => s.initialAttempt)
        : cases;
    const dest = path.resolve(args.exportCases);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(
      dest,
      JSON.stringify(
        { exportedAt: new Date().toISOString(), cases: exportList },
        null,
        2,
      ) + "\n",
    );
    console.log(`Exported ${exportList.length} item(s) to ${dest}`);
    return;
  }

  const isRunMode = !args.listModels && !args.dryRun;
  const runDir = isRunMode
    ? path.resolve(
        args.outDir ?? path.join(".local", "evals", `${timestampSlug()}-${args.mode}`),
      )
    : undefined;

  if (runDir) {
    mkdirSync(runDir, { recursive: true });
  }

  // CRITICAL: isolate all writes and settings away from user profile DBs/configs
  // BEFORE importing lib/agents or lib/agent-traces.
  process.env.DUO_DATABASE = ":memory:";
  process.env.DUO_TRACE_DATABASE = runDir
    ? path.join(runDir, "traces.sqlite")
    : ":memory:";
  process.env.DUO_SETTINGS_FILE = path.join(
    runDir ?? tmpdir(),
    ".eval-isolated-settings.json",
  );

  const [{ agent, reflect }, { traces, traced }] = await Promise.all([
    import("../lib/agents"),
    import("../lib/agent-traces"),
  ]);
  agent().includeAcpModels = true;

  try {
    if (args.listModels) {
      const [status, models] = await Promise.all([
        agent().status(),
        agent().models(),
      ]);
      console.log("Providers:");
      for (const p of status.providers ?? []) {
        console.log(
          `- ${p.name} [${p.id}]: ${p.signedIn ? "ready" : "not configured"} (${p.detail})`,
        );
      }
      console.log(`\nAvailable catalog models (${models.length}):`);
      for (const m of models) {
        console.log(
          `- ${m.model}  (${m.name} · efforts: ${m.efforts.join(",")})`,
        );
      }
      return;
    }

    if (!args.models.length) {
      throw new Error(
        "Pass at least one model via --models=ollama/...,openrouter/...,gpt-6.2-sol (or set DUO_EVAL_MODELS in .envrc.local).",
      );
    }

    if (args.mode === "rollout" && !scenarios.length) {
      throw new Error(
        "No matching rollout scenarios found. Check --suite / --profile / --attempt.",
      );
    }
    if (
      args.mode !== "rollout" &&
      args.mode !== "auditor" &&
      args.mode !== "question-review" &&
      args.mode !== "reference-help" &&
      args.mode !== "debrief" &&
      args.mode !== "rating" &&
      !cases.length
    ) {
      throw new Error(
        "No matching evaluation cases found. Check --suite / --profile / --attempt / --turns.",
      );
    }

    const modelSpecs = args.models.map((spec) =>
      parseModelSpec(spec, args.effort),
    );
    const personaCacheDir = path.resolve(".local", "evals", "personas");

    if (args.dryRun) {
      const resolvedJudge = !args.judge
        ? { spec: null, transport: "disabled" }
        : isAgyJudgeSpec(args.judge)
          ? {
              spec: parseAgyJudgeSpec(args.judge).canonical,
              transport: "agy",
            }
          : {
              spec: parseModelSpec(args.judge, args.effort).model,
              transport: "agent-runtime",
            };
      const resolvedSimulator = isAgyJudgeSpec(args.simulator)
        ? {
            spec: parseAgyJudgeSpec(args.simulator).canonical,
            transport: "agy",
          }
        : {
            spec: parseModelSpec(args.simulator, args.effort).model,
            transport: "agent-runtime",
          };
      console.log("Dry run configuration:");
      console.log(
        JSON.stringify(
          {
            mode: args.mode,
            policyVersion: reflectionPolicyVersion,
            suite: args.suite,
            reviewMode: args.reviewMode,
            notebook: args.notebook,
            auditor: args.auditor,
            concurrency: args.concurrency,
            judge: resolvedJudge,
            ...(args.mode === "rollout"
              ? { simulator: resolvedSimulator, maxTurns: args.maxTurns }
              : {}),
            envKeysDetected: {
              OLLAMA_API_KEY: Boolean(process.env.OLLAMA_API_KEY?.trim()),
              OPENROUTER_API_KEY: Boolean(
                process.env.OPENROUTER_API_KEY?.trim(),
              ),
              OPENAI_COMPAT_BASE_URL: Boolean(
                process.env.OPENAI_COMPAT_BASE_URL?.trim(),
              ),
            },
            models: modelSpecs,
            ...(args.mode === "rollout"
              ? {
                  scenarios: scenarios.map((s) => ({
                    scenarioId: s.scenarioId,
                    title: s.title,
                    verdictSummary: s.verdictSummary,
                    hasPrecomputedReview: Boolean(s.precomputedQuestionReview),
                    personaCached: existsSync(
                      path.join(personaCacheDir, `${s.attemptId}.json`),
                    ),
                    realUserMessages: s.rawUserMessages.length,
                  })),
                }
              : args.mode === "question-review"
                ? {
                    coldAttempts: discoverLocalEvalAttempts({ profile: args.profile })
                      .filter((r) => {
                        if (!args.attempt) return true;
                        const q = args.attempt.toLowerCase();
                        return (
                          r.attempt.problem.titleSlug.toLowerCase().includes(q) ||
                          r.attempt.id.toLowerCase().startsWith(q) ||
                          r.attempt.problem.title.toLowerCase().includes(q)
                        );
                      })
                      .slice(0, args.maxCases ?? Number.MAX_SAFE_INTEGER)
                      .map((r) => ({
                        attemptId: r.attempt.id,
                        slug: r.attempt.problem.titleSlug,
                        title: r.attempt.problem.title,
                        language: r.attempt.language ?? "java",
                        events: r.attempt.events.length,
                        jobs: r.attempt.jobs.length,
                        javaHelp: r.attempt.javaHelp?.length ?? 0,
                      })),
                  }
                : {
                  cases: cases.map((c) => ({
                    caseId: c.caseId,
                    title: c.title,
                    turnNumber: c.turnNumber,
                    baselineModel: c.baseline.model,
                    baselineStatus: c.baseline.status,
                    expectations: c.expectations,
                    hasPrecomputedReview: Boolean(c.precomputedQuestionReview),
                  })),
                }),
          },
          null,
          2,
        ),
      );
      return;
    }

    const num = (v: unknown) =>
      typeof v === "number" && Number.isFinite(v)
        ? Math.max(0, Math.round(v))
        : 0;

    const extractTraceMetrics = async (rootId: string): Promise<EvalTraceMetrics> => {
      const out = emptyTraceMetrics();
      out.rootId = rootId;
      out.usageKnown = false;
      const byRole: Record<
        string,
        {
          durationMs: number;
          inputTokens: number | null;
          cachedInputTokens: number | null;
          outputTokens: number | null;
          reasoningTokens: number | null;
          totalTokens: number | null;
          toolCalls: number;
        }
      > = {};
      try {
        const traceDb = await traces();
        const fam = (await traceDb.detail(rootId)).family;
        for (const r of fam) {
          if (r.kind === "workflow" || r.kind === "coaching-eval") continue;
          if (r.kind === "audit") out.auditPasses++;
          const roleKey = r.kind === "audit" ? "audit" : "coach";
          const roleBucket = (byRole[roleKey] ??= {
            durationMs: 0,
            inputTokens: null,
            cachedInputTokens: null,
            outputTokens: null,
            reasoningTokens: null,
            totalTokens: null,
            toolCalls: 0,
          });
          if (typeof r.endedAt === "number" && typeof r.startedAt === "number") {
            roleBucket.durationMs += Math.max(0, r.endedAt - r.startedAt);
          }
          const u = r.usage as any;
          if (hasKnownUsage(u)) {
            out.usageKnown = true;
            const parsed = extractTraceUsageTokens(u);
            const inp = parsed.inputTokens;
            const cached = parsed.cachedInputTokens;
            const outTok = parsed.outputTokens;
            const reason = parsed.reasoningTokens;
            const tot = parsed.totalTokens;
            out.inputTokens += inp;
            out.cachedInputTokens += cached;
            out.outputTokens += outTok;
            out.reasoningTokens += reason;
            out.totalTokens += tot;
            roleBucket.inputTokens = (roleBucket.inputTokens ?? 0) + inp;
            roleBucket.cachedInputTokens =
              (roleBucket.cachedInputTokens ?? 0) + cached;
            roleBucket.outputTokens = (roleBucket.outputTokens ?? 0) + outTok;
            roleBucket.reasoningTokens =
              (roleBucket.reasoningTokens ?? 0) + reason;
            roleBucket.totalTokens = (roleBucket.totalTokens ?? 0) + tot;
          }
          try {
            const events = (await traceDb.detail(r.id)).events;
            for (const ev of events) {
              const evData = ev.data as Record<string, any> | undefined;
              if (ev.kind === "tool.completed") {
                out.toolCalls++;
                roleBucket.toolCalls++;
                const toolName = String(evData?.tool ?? "");
                if (toolName === "run_notebook") out.notebookCalls++;
                else if (toolName === "read_evidence") out.readEvidenceCalls++;
              } else if (ev.kind === "audit.result") {
                if (evData?.ok === false || Number(evData?.pass ?? 1) > 1) {
                  out.auditRevised = true;
                }
              }
            }
          } catch {}
        }
        if (out.auditPasses > 1) out.auditRevised = true;
        if (Object.keys(byRole).length > 0) out.byRole = byRole;
      } catch {}
      return out;
    };

    const runStructuredWithSpec = async <T>(opts: {
      spec: string;
      roleLabel: string;
      policy: string;
      payload: unknown;
      zodSchema: ZodType<T>;
      timeoutMs?: number;
      signal?: AbortSignal;
    }): Promise<{ value: T; model: string }> => {
      const jsonSchema = z.toJSONSchema(opts.zodSchema);
      if (isAgyJudgeSpec(opts.spec)) {
        const res = await runAgyStructuredPrompt({
          spec: opts.spec,
          policy: opts.policy,
          payload: opts.payload,
          zodSchema: opts.zodSchema,
          schema: jsonSchema,
          label: opts.roleLabel,
          timeoutMs: opts.timeoutMs ?? 90_000,
          signal: opts.signal,
        });
        return { value: res.value, model: res.model };
      }
      const parsed = parseModelSpec(opts.spec, args.effort);
      const runOut = await agent().run(
        "evaluator",
        opts.policy,
        opts.payload,
        jsonSchema,
        undefined,
        { model: parsed.model, effort: parsed.effort },
        {
          traceKind: "eval-judge",
          disableResearch: true,
          skipEvidenceAudit: true,
          timeoutMs: opts.timeoutMs ?? 60_000,
          signal: opts.signal,
        },
      );
      return { value: opts.zodSchema.parse(runOut.value), model: runOut.model };
    };

    const skipAudit = args.auditor === "off";
    const auditChoice =
      args.auditor !== "self" && args.auditor !== "off"
        ? parseModelSpec(args.auditor, args.effort)
        : undefined;

    if (args.mode === "auditor") {
      await runAuditorEval({
        modelSpecs,
        casesFile: args.casesFile,
        maxCases: args.maxCases,
        attemptFilter: args.attempt,
        concurrency: args.concurrency,
        timeoutMs: args.timeoutMs,
        runDir: runDir!,
        gitMeta: gitMeta(),
      });
      return;
    }

    if (args.mode === "question-review") {
      await runQuestionReviewEval({
        modelSpecs,
        attemptFilter: args.attempt,
        profileFilter: args.profile,
        maxCases: args.maxCases,
        notebook: args.notebook,
        concurrency: args.concurrency,
        timeoutMs: args.timeoutMs,
        runDir: runDir!,
        gitMeta: gitMeta(),
      });
      return;
    }

    if (args.mode === "reference-help") {
      await runReferenceHelpEval({
        modelSpecs,
        languageFilter: args.lang,
        maxCases: args.maxCases,
        concurrency: args.concurrency,
        timeoutMs: args.timeoutMs,
        runDir: runDir!,
        gitMeta: gitMeta(),
      });
      return;
    }

    if (args.mode === "debrief") {
      await runDebriefEval({
        modelSpecs,
        languageFilter: args.lang,
        maxCases: args.maxCases,
        concurrency: args.concurrency,
        timeoutMs: args.timeoutMs,
        runDir: runDir!,
        gitMeta: gitMeta(),
      });
      return;
    }

    if (args.mode === "rating") {
      await runRatingEval({
        modelSpecs,
        languageFilter: args.lang,
        maxCases: args.maxCases,
        concurrency: args.concurrency,
        timeoutMs: args.timeoutMs,
        runDir: runDir!,
        gitMeta: gitMeta(),
      });
      return;
    }

    if (args.mode === "rollout") {
      const personas: Record<string, LearnerPersona> = {};
      console.log(
        `Preparing learner personas for ${scenarios.length} rollout scenario(s) (simulator: ${resolvedSpecLabel(args.simulator, args.effort)})...`,
      );
      for (const s of scenarios) {
        try {
          const { persona, cached } = await distillOrLoadLearnerPersona(s, {
            cacheDir: personaCacheDir,
            refresh: args.refreshPersonas,
            runStructured: async ({ policy, payload, zodSchema }) => {
              const out = await runStructuredWithSpec({
                spec: args.simulator,
                roleLabel: "agy persona distiller",
                policy,
                payload,
                zodSchema,
                timeoutMs: 90_000,
              });
              return out.value;
            },
          });
          personas[s.attemptId] = persona;
          console.log(
            `- ${s.scenarioId}: persona ${cached ? "loaded from cache" : "distilled"} (${persona.initialBlindSpots.length} blind spot(s))`,
          );
        } catch (err) {
          console.warn(
            `[persona fallback] ${s.scenarioId}: ${err instanceof Error ? err.message : String(err)}`,
          );
          personas[s.attemptId] = buildFallbackLearnerPersona(s);
        }
      }

      const totalRuns = scenarios.length * modelSpecs.length * args.repeats;
      const results: RolloutRunResult[] = new Array(totalRuns);
      let completedCount = 0;

      console.log(
        `\nRunning ${scenarios.length} scenario(s) × ${modelSpecs.length} model(s) × ${args.repeats} repeat(s) = ${totalRuns} multi-turn rollout(s) (maxTurns=${args.maxTurns}, concurrency=${args.concurrency}, output -> ${runDir})\n`,
      );

      let nextModelIdx = 0;
      const runModelWorker = async () => {
        while (true) {
          const mIdx = nextModelIdx++;
          if (mIdx >= modelSpecs.length) return;
          const spec = modelSpecs[mIdx];
          for (let rIdx = 0; rIdx < args.repeats; rIdx++) {
            for (let sIdx = 0; sIdx < scenarios.length; sIdx++) {
              const scenario = scenarios[sIdx];
              const persona = personas[scenario.attemptId];
              const rolloutRes = await runCoachingRollout({
                scenario,
                persona,
                modelSpec: spec.rawSpec,
                resolvedModel: spec.model,
                effort: spec.effort,
                maxTurns: args.maxTurns,
                runCoachTurn: async (snapshot, ctx) => {
                  const controller = new AbortController();
                  const timer = setTimeout(
                    () => controller.abort(),
                    args.timeoutMs,
                  );
                  timer.unref?.();
                  const turnStarted = Date.now();
                  let rootTraceId: string | undefined;
                  try {
                    if (args.reviewMode === "full") {
                      stripQuestionReviewBanks(snapshot);
                    }
                    const reviewToReuse =
                      ctx.turn === 1
                        ? args.reviewMode === "reuse"
                          ? scenario.precomputedQuestionReview
                          : undefined
                        : args.reviewMode === "reuse"
                          ? ctx.activeQuestionReview
                          : undefined;
                    const refOut = await withAbortSignal(controller.signal, () =>
                      traced(
                        {
                          role: "coaching-eval",
                          kind: "workflow",
                          attemptId: scenario.attemptId,
                          mode: "test",
                          model: spec.model,
                          effort: spec.effort,
                        },
                        async (trace) => {
                          rootTraceId = trace.id;
                          const effectiveAuditChoice = skipAudit
                            ? undefined
                            : (auditChoice ?? {
                                model: spec.model,
                                effort: spec.effort,
                              });
                          return reflect(
                            snapshot,
                            { model: spec.model, effort: spec.effort },
                            "conversation",
                            undefined,
                            undefined,
                            {
                              ...(args.notebookOverride !== undefined
                                ? { enabled: args.notebookOverride }
                                : {}),
                              useCache: false,
                            },
                            undefined,
                            {
                              harness: args.harness,
                              timeoutMs: args.timeoutMs,
                              ...(reviewToReuse
                                ? { precomputedQuestionReview: reviewToReuse }
                                : {}),
                              ...(skipAudit ? { skipEvidenceAudit: true } : {}),
                              ...(effectiveAuditChoice
                                ? {
                                    auditChoice: {
                                      model: effectiveAuditChoice.model,
                                      effort: effectiveAuditChoice.effort,
                                    },
                                  }
                                : {}),
                            },
                          );
                        },
                      ),
                    );
                    return {
                      result: refOut.result,
                      model: refOut.model,
                      effort: refOut.effort,
                      research: refOut.research,
                      durationMs: Date.now() - turnStarted,
                      traceMetrics: rootTraceId
                        ? await extractTraceMetrics(rootTraceId)
                        : emptyTraceMetrics(),
                    };
                  } catch (err) {
                    const attached =
                      err instanceof Error
                        ? err
                        : new Error(String(err));
                    Object.assign(attached, {
                      durationMs: Date.now() - turnStarted,
                      traceMetrics: rootTraceId
                        ? await extractTraceMetrics(rootTraceId)
                        : emptyTraceMetrics(),
                    });
                    throw attached;
                  } finally {
                    clearTimeout(timer);
                  }
                },
                runSimulator: async (ctx) => {
                  const simStarted = Date.now();
                  const out = await runStructuredWithSpec({
                    spec: args.simulator,
                    roleLabel: "agy simulator",
                    policy: learnerSimulatorPolicy,
                    payload: {
                      turn: ctx.turn,
                      problem: {
                        title: scenario.title,
                        language: scenario.language,
                        verdict: ctx.verdict,
                      },
                      learnerCode: ctx.learnerCode,
                      persona: ctx.persona,
                      discoveredSoFar: ctx.discoveredSoFar,
                      conversation: ctx.conversation,
                    },
                    zodSchema: learnerSimulatorOutputSchema,
                    timeoutMs: 90_000,
                  });
                  return {
                    output: out.value,
                    durationMs: Date.now() - simStarted,
                  };
                },
                ...(args.judge
                  ? {
                      runSessionJudge: async (ctx) => {
                        try {
                          const out = await runStructuredWithSpec({
                            spec: args.judge!,
                            roleLabel: "agy session judge",
                            policy: sessionJudgePolicy,
                            payload: {
                              problem: {
                                title: ctx.scenario.title,
                                difficulty:
                                  ctx.scenario.initialAttempt.problem.difficulty,
                                language: ctx.scenario.language,
                                verdict: ctx.scenario.verdictSummary,
                              },
                              learnerCode: ctx.scenario.initialAttempt.source,
                              recordedEditSummary: summarizeEditContext(
                                ctx.scenario.initialAttempt,
                              ),
                              intake:
                                ctx.scenario.initialAttempt.reflection?.intake ??
                                null,
                              persona: ctx.persona,
                              stopReason: ctx.stopReason,
                              turns: ctx.turns.map((t) => ({
                                turn: t.turn,
                                coachMessage: t.coachMessage,
                                status: t.status,
                                checks: t.checks,
                                evaluationSummary: t.evaluationSummary,
                                auditPass1: t.checksPassed.auditPass1,
                                learnerReply: t.learnerReply,
                                learnerAction: t.learnerAction,
                              })),
                              finalChecks: ctx.finalChecks ?? null,
                            },
                            zodSchema: sessionJudgeOutputSchema,
                            timeoutMs: 90_000,
                          });
                          return out.value;
                        } catch (judgeErr) {
                          console.warn(
                            `[judge error] ${scenario.scenarioId} | ${spec.rawSpec}: ${judgeErr instanceof Error ? judgeErr.message : String(judgeErr)}`,
                          );
                          return undefined;
                        }
                      },
                    }
                  : {}),
              });
              if (args.repeats > 1) rolloutRes.repeatIndex = rIdx + 1;

              results[(rIdx * scenarios.length + sIdx) * modelSpecs.length + mIdx] =
                rolloutRes;
              const done = ++completedCount;
              console.log(
                `[${done}/${totalRuns}] ${rolloutRes.ok ? "DONE" : "FAIL"} ${scenario.scenarioId}${args.repeats > 1 ? `#${rIdx + 1}` : ""} | ${spec.rawSpec} | outcome=${rolloutRes.outcome} | turns=${rolloutRes.turnsCompleted}${rolloutRes.judge ? ` | judge=${rolloutRes.judge.overallScore}/5` : ""} | ${(rolloutRes.totalDurationMs / 1000).toFixed(1)}s | ${rolloutRes.totalTokens} tok${rolloutRes.error ? ` | ${rolloutRes.error}` : ""}`,
              );
            }
          }
        }
      };
      await Promise.all(
        Array.from(
          { length: Math.min(args.concurrency, modelSpecs.length) },
          () => runModelWorker(),
        ),
      );

      const summaries = summarizeRolloutReport(scenarios, results);
      const report: RolloutReport = {
        meta: {
          generatedAt: new Date().toISOString(),
          mode: "rollout",
          policyVersion: reflectionPolicyVersion,
          harness: args.harness,
          reviewMode: args.reviewMode,
          notebookEnabled: args.notebook,
          auditor: args.auditor,
          simulator: resolvedSpecLabel(args.simulator, args.effort),
          ...(args.judge
            ? { judge: resolvedSpecLabel(args.judge, args.effort) }
            : {}),
          maxTurns: args.maxTurns,
          suite: args.suite,
          repeats: args.repeats,
          ...(manifestHash ? { manifestHash } : {}),
          costRatesNote:
            "Observed tokens include failed turns/aborts; external API cost tables must account for input, cachedInput, cacheWrite, output separately.",
          ...gitMeta(),
        },
        summaries,
        scenarios,
        personas,
        results,
      };

      writeFileSync(
        path.join(runDir!, "report.json"),
        JSON.stringify(report, null, 2) + "\n",
      );
      writeFileSync(
        path.join(runDir!, "report.md"),
        formatRolloutMarkdown(report),
      );

      console.log("\n" + formatRolloutTerminalTable(summaries));
      console.log(
        `\nSaved Markdown report: ${path.join(runDir!, "report.md")}`,
      );
      console.log(`Saved JSON report:     ${path.join(runDir!, "report.json")}`);
      return;
    }

    // Single-turn modes: "opening" (Turn-1 initial coach eval pass) or "checkpoint"
    const totalRuns = cases.length * modelSpecs.length * args.repeats;
    const results: CoachingEvalCellResult[] = new Array(totalRuns);
    let completedCount = 0;

    console.log(
      `Running mode=${args.mode}: ${cases.length} case(s) × ${modelSpecs.length} model(s) × ${args.repeats} repeat(s) = ${totalRuns} evals (concurrency=${args.concurrency}, output -> ${runDir})\n`,
    );

    let nextSingleModelIdx = 0;
    const runSingleTurnWorker = async () => {
      while (true) {
        const mIdx = nextSingleModelIdx++;
        if (mIdx >= modelSpecs.length) return;
        const spec = modelSpecs[mIdx];
        for (let rIdx = 0; rIdx < args.repeats; rIdx++) {
          for (let cIdx = 0; cIdx < cases.length; cIdx++) {
            const evalCase = cases[cIdx];
            const resultIdx =
              (rIdx * cases.length + cIdx) * modelSpecs.length + mIdx;
            const startedAt = Date.now();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), args.timeoutMs);
            timer.unref?.();

            let rootTraceId: string | undefined;
            let runRes: Awaited<ReturnType<typeof reflect>> | undefined;
            let coachErr: unknown;
            try {
              runRes = await withAbortSignal(controller.signal, () =>
                traced(
                  {
                    role: "coaching-eval",
                    kind: "workflow",
                    attemptId: evalCase.attempt.id,
                    mode: "test",
                    model: spec.model,
                    effort: spec.effort,
                  },
                  async (trace) => {
                    rootTraceId = trace.id;
                    const snapshot = structuredClone(evalCase.attempt);
                    if (args.reviewMode === "full") {
                      stripQuestionReviewBanks(snapshot);
                    }
                    const effectiveAuditChoice = skipAudit
                      ? undefined
                      : (auditChoice ?? {
                          model: spec.model,
                          effort: spec.effort,
                        });
                    return reflect(
                      snapshot,
                      { model: spec.model, effort: spec.effort },
                      "conversation",
                      undefined,
                      undefined,
                      {
                        ...(args.notebookOverride !== undefined
                          ? { enabled: args.notebookOverride }
                          : {}),
                        useCache: false,
                      },
                      undefined,
                      {
                        harness: args.harness,
                        timeoutMs: args.timeoutMs,
                        ...(args.reviewMode === "reuse" &&
                        evalCase.precomputedQuestionReview
                          ? {
                              precomputedQuestionReview:
                                evalCase.precomputedQuestionReview,
                            }
                          : {}),
                        ...(skipAudit ? { skipEvidenceAudit: true } : {}),
                        ...(effectiveAuditChoice
                          ? {
                              auditChoice: {
                                model: effectiveAuditChoice.model,
                                effort: effectiveAuditChoice.effort,
                              },
                            }
                          : {}),
                      },
                    );
                  },
                ),
              );
            } catch (err) {
              coachErr = err;
            } finally {
              // Decouple coach timeout from independent judge timer!
              clearTimeout(timer);
            }

            const durationMs = Date.now() - startedAt;
            const traceMetrics = rootTraceId
              ? await extractTraceMetrics(rootTraceId)
              : emptyTraceMetrics();

            if (!runRes) {
              const errorMsg =
                coachErr instanceof Error
                  ? coachErr.message
                  : String(coachErr ?? "Unknown error");
              results[resultIdx] = {
                caseId: evalCase.caseId,
                modelSpec: spec.rawSpec,
                resolvedModel: spec.model,
                effort: spec.effort,
                ...(args.repeats > 1 ? { repeatIndex: rIdx + 1 } : {}),
                ok: false,
                coachOk: false,
                judgeOk: args.judge ? false : null,
                error: errorMsg,
                durationMs,
                traceMetrics,
              };
              const done = ++completedCount;
              console.log(
                `[${done}/${totalRuns}] FAIL ${evalCase.caseId}${args.repeats > 1 ? `#${rIdx + 1}` : ""} | ${spec.rawSpec} | ${(durationMs / 1000).toFixed(1)}s | ${traceMetrics.totalTokens} tok | ${errorMsg}`,
              );
              continue;
            }

            const checks = scoreCoachingEvalTurn(
              evalCase,
              runRes.result,
              traceMetrics,
            );

            let judge: JudgeScore | undefined;
            let judgeOk: boolean | null = args.judge ? false : null;
            let judgeError: string | undefined;
            if (args.judge) {
              const judgeController = new AbortController();
              const judgeTimer = setTimeout(
                () => judgeController.abort(),
                90_000,
              );
              judgeTimer.unref?.();
              const activeJudgePolicy =
                args.mode === "opening"
                  ? openingJudgePolicy
                  : checkpointJudgePolicy;
              const judgePayload = {
                problem: {
                  title: evalCase.title,
                  difficulty: evalCase.attempt.problem.difficulty,
                  language: evalCase.language,
                  verdict: evalCase.verdictSummary,
                },
                learnerCode: evalCase.attempt.source,
                recordedEditSummary: summarizeEditContext(evalCase.attempt),
                intake: evalCase.attempt.reflection?.intake ?? null,
                priorConversation: (
                  evalCase.attempt.reflection?.messages ?? []
                ).map((m) => ({
                  role: m.role,
                  text: m.text,
                  status: m.status,
                })),
                learnerMessage: evalCase.learnerMessage,
                candidateReply: {
                  message: runRes.result.message,
                  status: runRes.result.status,
                  checks: runRes.result.checks,
                  ...(args.mode === "opening"
                    ? {
                        evaluation: {
                          summary: runRes.result.evaluation.summary,
                          strengths: runRes.result.evaluation.strengths,
                          gaps: runRes.result.evaluation.gaps,
                          moments: runRes.result.evaluation.moments,
                          exercise: runRes.result.evaluation.exercise,
                        },
                      }
                    : {}),
                },
                expectations: evalCase.expectations,
              };
              const judgeSchema = z.toJSONSchema(judgeOutputSchema);
              try {
                if (isAgyJudgeSpec(args.judge)) {
                  const agyRes = await runAgyStructuredJudge({
                    spec: args.judge,
                    policy: activeJudgePolicy,
                    payload: judgePayload,
                    schema: judgeSchema,
                    timeoutMs: 90_000,
                    signal: judgeController.signal,
                  });
                  judge = agyRes.score;
                } else {
                  const judgeSpec = parseModelSpec(args.judge, args.effort);
                  const judged = await agent().run(
                    "evaluator",
                    activeJudgePolicy,
                    judgePayload,
                    judgeSchema,
                    undefined,
                    { model: judgeSpec.model, effort: judgeSpec.effort },
                    {
                      traceKind: "eval-judge",
                      disableResearch: true,
                      skipEvidenceAudit: true,
                      timeoutMs: 90_000,
                      signal: judgeController.signal,
                    },
                  );
                  judge = judgeOutputSchema.parse(judged.value);
                }
                judgeOk = true;
              } catch (err) {
                judgeOk = false;
                judgeError = err instanceof Error ? err.message : String(err);
                console.warn(
                  `[judge error] ${evalCase.caseId} | ${spec.rawSpec} (${args.judge}): ${judgeError}`,
                );
              } finally {
                clearTimeout(judgeTimer);
              }
            }

            results[resultIdx] = {
              caseId: evalCase.caseId,
              modelSpec: spec.rawSpec,
              resolvedModel: runRes.model,
              effort: runRes.effort ?? spec.effort,
              ...(args.repeats > 1 ? { repeatIndex: rIdx + 1 } : {}),
              ok: true,
              coachOk: true,
              judgeOk,
              ...(judgeError ? { judgeError } : {}),
              durationMs,
              result: runRes.result,
              traceMetrics,
              checks,
              ...(judge ? { judge } : {}),
            };

            const done = ++completedCount;
            console.log(
              `[${done}/${totalRuns}] PASS ${evalCase.caseId}${args.repeats > 1 ? `#${rIdx + 1}` : ""} | ${spec.rawSpec} | status=${runRes.result.status} | score=${checks.deterministicScore}%${judge ? ` | judge=${judge.overallScore}/5` : judgeError ? " | judge=ERR" : ""} | ${(durationMs / 1000).toFixed(1)}s | ${traceMetrics.totalTokens} tok`,
            );
          }
        }
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(args.concurrency, modelSpecs.length) },
        () => runSingleTurnWorker(),
      ),
    );

    const summaries = summarizeEvalReport(cases, results);
    const report: CoachingEvalReport = {
      meta: {
        generatedAt: new Date().toISOString(),
        policyVersion: reflectionPolicyVersion,
        harness: args.harness,
        reviewMode: args.reviewMode,
        notebookEnabled: args.notebook,
        auditor: args.auditor,
        ...(args.judge
          ? { judge: resolvedSpecLabel(args.judge, args.effort) }
          : {}),
        suite: `${args.mode}:${args.suite}`,
        repeats: args.repeats,
        ...(manifestHash ? { manifestHash } : {}),
        costRatesNote:
          "Observed tokens include failed turns/aborts; external API cost tables must account for input, cachedInput, cacheWrite, output separately.",
        ...gitMeta(),
      },
      summaries,
      cases,
      results,
    };

    writeFileSync(
      path.join(runDir!, "report.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    writeFileSync(
      path.join(runDir!, "report.md"),
      formatEvalMarkdown(report),
    );

    console.log("\n" + formatEvalTerminalTable(summaries));
    console.log(`\nSaved Markdown report: ${path.join(runDir!, "report.md")}`);
    console.log(`Saved JSON report:     ${path.join(runDir!, "report.json")}`);
  } finally {
    agent().close();
  }
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
