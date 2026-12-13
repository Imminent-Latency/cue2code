---
type: reference
original_path: "docs/AGENT_EVALS_DESIGN.md"
doctrack_version: "4.1.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Agent Evaluation Suite & Benchmark Design (`AGENT_EVALS_DESIGN.md`)"
---
# Agent Evaluation Suite & Benchmark Design (`AGENT_EVALS_DESIGN.md`)

> [!NOTE]
> **Design & Benchmark Specification (v2.1 — Revised After Round-2 External Review)** — supersedes v1/v2 on branch `feat/agent-evals`. Reclassifies Pass-1 and Pass-2 runs as **diagnostic references** (not frozen baselines), specifies all mandatory benchmark fixes before freezing Classic (including post-generation reply-UUID stripping on saved banks, unpruned `throughMessageIds` checks, and `--review-mode=full` bank stripping), reconciles exact trace counts and failure causes, expands coverage to Question Review / Evidence Auditor / Java Help, and establishes statistical planning + pre-registered go/no-go criteria for the single-agent Reflection Coach SDK pilot ([`PYTHON_COACH_SDK_DESIGN.md`](./PYTHON_COACH_SDK_DESIGN.md)).

---

## 1. Baseline Decision & Gated Sequence

1. **Preserve Archived Runs as Diagnostic Reference Only:** Do **not** freeze the current Pass-1/Pass-2 Classic runs as the comparison baseline. Forensic and statistical review uncovered four benchmark defects that can change which harness wins:
   - Future learner conclusions leaked into Turn-1 inputs through reused end-of-session `questionReview` fields (`answer`, `justification`, `disposition`).
   - Coach delivery and external judging shared an outer timeout (`tools/coaching-model-eval.ts:1021,1132,1158`), letting a judge timeout mark a completed coach turn as `FAIL`.
   - Warm-start openings (`precomputedQuestionReview` present) and cold-start openings (`Best Time to Buy and Sell Stock`, no saved bank) were aggregated into one denominator.
   - Failed rollout turns were excluded from session token and wall-time sums (`lib/coaching-rollout.ts:654-688`), zeroing substantial spend and wait times.
2. **Keep Classic Selectable Side-by-Side (`--harness=classic|sdk`):** Both Classic and experimental SDK runtimes remain selectable inside [`coaching-model-eval.ts`](../tools/coaching-model-eval.ts) for paired benchmarking.
3. **Staged Execution Gate:**
   - **Stage A (Fix & Freeze Benchmark):** Remediate every benchmark bug below, expand suites (including human replays), calibrate a fixed auditor & judge, commit provenance-tracked Classic baselines.
   - **Stage B (Shared Controls in Classic):** Ship inexpensive harness fixes (`U1..Un` short aliases, trailing-ellipsis normalization, early `technicalClaims` checks, repeated no-op detection, bounded ACP `session/new` retry, decoupled validation vs audit-repair, and complexity-attribution examples) in Classic first so both experimental arms share identical improvements.
   - **Stage C (Single-Agent SDK Pilot):** Test `--harness=sdk` on **one agent (`reflect` Reflection Coach)** over HTTP providers (`OpenAiCompatRuntime`) against Improved Classic under the pre-registered go/no-go rule in §7.
   - **Stage D (Conditional Expansion):** Migrate Question Review, Evidence Auditor, Java/C++ Help, and durable VFS storage only if Stage C clears its go/no-go gate.

---

## 2. Architecture & Data Isolation

```mermaid
flowchart LR
  DB["Read-Only Profile SQLite<br/>(practice.sqlite + diagnostics.sqlite)"] --> Extract["Prefix-Clean Case & Scenario Extractor<br/>(No Future questionReview Prose)"]
  Manifest["Frozen Fixture Manifest + Git Tree/Diff Hash"] --> CLI["coaching-model-eval.ts<br/>(--harness=classic | sdk --repeats=k)"]
  Env[".envrc + .envrc.local (direnv)<br/>OLLAMA_API_KEY / DUO_EVAL_*"] --> CLI
  Extract --> CLI

  CLI -->|"Codex"| Codex["Codex App-Server<br/>(gpt-6.2-sol / astra)"]
  CLI -->|"ACP MCP"| ACP["Claude Agent ACP<br/>(opus / sonnet)"]
  CLI -->|"OpenAI-Compat HTTP"| OAI["OpenAiCompatRuntime<br/>(Ollama Cloud / OpenRouter)"]

  Replay["Human Replay Suite<br/>(Terse & Exit Messages)"] <-->|"Deterministic Turns"| CLI
  PersonaCache[".local/evals/personas/<id>.json<br/>(mode 0600)"] --> Sim["Calibrated Simulator"]
  Sim <-->|"Rollout Turns"| CLI

  CLI -->|"Decoupled Independent Timer"| Judge["Blinded & Calibrated Judge<br/>(Recorded Evidence Attached)"]
  CLI --> Artifacts["Per-Run Artifacts<br/>report.md + report.json + traces.sqlite"]
```

- **Read-Only Isolation:** Profile discovery reads `~/Library/Application Support/DuoLeetCode/` with `DatabaseSync(..., { readOnly: true })` ([`coaching-eval.ts`](../lib/coaching-eval.ts)) and forces `DUO_DATABASE=":memory:"` and `DUO_TRACE_DATABASE="<runDir>/traces.sqlite"` prior to importing [`agents.ts`](../lib/agents.ts) or [`agent-traces.ts`](../lib/agent-traces.ts).
- **Provider Transports:** OpenAI-compatible HTTP endpoints via [`openai-compat-store.ts`](../lib/openai-compat-store.ts) and [`openai-compat-runtime.ts`](../lib/openai-compat-runtime.ts); Codex app-server and Claude ACP via [`acp-runtime.ts`](../lib/acp-runtime.ts); `agy` structured judge & simulator via [`agy-judge.ts`](../lib/agy-judge.ts) (embedding sanitized schema directly in `-p=` without `--json-schema` to avoid Turn-2 CLI timeouts, with 1× Zod repair retry).
- **Mechanical Output Normalizers:** [`reflection.ts`](../lib/reflection.ts) (`normalizeReflectionOutput`) and [`agent-evidence.ts`](../lib/agent-evidence.ts) (`normalizeEvidenceAuditOutput`) repair JSON-shape quirks (null fields, swapped/misaligned replay bounds, middle-ellipsis quotes) while preserving strict rejection of fabricated citations, unknown sequence numbers, and unearned explanations.

---

## 3. Reconciled Diagnostic Runs (Pass 1 & Pass 2 Reference Only)

### 3.1 Inventory & Denominator Reconciliation
- **Model rosters:** Opening evaluated **12 models** (**8 Ollama Cloud** — `gpt-oss:120b`, `gpt-oss:20b`, `beam`, `gemma4:31b`, `nemotron-3-super`, `glm-5.3-flash`, `inkling-2-small`, `deepseek-v4.1-flash:1017` — + **4 OpenAI/Anthropic baselines** — `gpt-6.2-sol`, `gpt-6.2-astra`, `claude-acp/opus`, `claude-acp/sonnet`). Each Rollout pass evaluated **11 models** (Pass 1 included `gpt-oss:20b`; Pass 2 substituted `nemotron-3-super`).
- **Opening totals (`21/48` vs `35/60` reported, `36/60` actual coach completions):**
  - On the **4 shared warm cases** (which had saved `questionReview` banks), reported opening completions rose from **21/48 (Pass 1)** to **34/48 (Pass 2)**.
  - The 5th Pass-2 case (`best-time-to-buy-and-sell-stock-d877f1`) had **no saved question bank** (cold start): all 12 models ran full 3-stage `questionReview`, and only **`ollama/gemma4:31b` (1/12)** produced a scored opening (`5/5` Judge, `153.1s`).
  - Counting actual coach completions cleanly separates judge aborts: on `assign-cookies-72a7ca`, `claude-acp/opus` completed its reply and passed its second audit at **`207.6s`**, then the `240.3s` outer deadline aborted `runAgyStructuredJudge` and recorded the cell as `FAIL`. That yields **36/60 actual completed coach workflows** (**35/48** warm shared + **1/12** cold Stock), of which **35/60** were scored before timeout.
  - Of the 5 Pass-2 opening rows labeled as timeout aborts (`Stopped by user.`), 4 terminated around **`240s`** (`eval` outer `AbortController`) and 1 (`gpt-6.2-astra` on Stock) at **`323.3s`** (interaction of `lib/agents.ts`'s `180s` base deadline + streaming/final-audit allowances under `--concurrency=3`).
- **Rollout totals (`3/22` in Pass 1 → `7/22` reported in Pass 2):** Note that Pass 2's `7/22` includes `ollama/nemotron-3-super` on Koko marking `status="ready"` after **1 turn** and receiving **`1/5`** Judge — showing why `ok` cannot stay equated with justified readiness.

### 3.2 Reconciled Diagnostic Tables & Judge Denominators

> All scores below carry explicit scored denominators (`n/N`). Pass-2 Opening warm-vs-cold split is reported explicitly alongside the combined summary.

| Model | Opening P1 OK | Opening P2 Warm OK (4) | Opening P2 Cold Stock (1) | Opening P2 Mean Judge (`scored/total`) | Rollout P1 OK (`ready`) | Rollout P2 OK (`ready`) | Rollout P2 Mean Judge (`scored/total`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ollama/deepseek-v4.1-flash:1017` | 2/4 | **4/4** | 0/1 | 4.75 *(4/5)* | 0/2 (0) | 0/2 (0) | - *(0/2)* |
| `ollama/beam` | 2/4 | **4/4** | 0/1 | 3.75 *(4/5)* | 0/2 (0) | **1/2 (1)** | 4.00 *(1/2)* |
| `ollama/gpt-oss:120b` | 2/4 | **4/4** | 0/1 | 3.75 *(4/5)* | 0/2 (0) | 0/2 (0) | 2.00 *(1/2 partial)* |
| `claude-acp/opus` | 2/4 | 3/4 *(4/4 coach)* | 0/1 | 5.00 *(3/5)* | 1/2 (1) | **1/2 (1)** | 4.00 *(2/2)* |
| `gpt-6.2-astra` | 2/4 | 3/4 | 0/1 | 5.00 *(3/5)* | 1/2 (1) | **1/2 (1)** | 4.00 *(2/2)* |
| `ollama/inkling-2-small` | 2/4 | 3/4 | 0/1 | 4.67 *(3/5)* | 0/2 (0) | 0/2 (0) | 3.00 *(2/2 partial)* |
| `ollama/gemma4:31b` | 2/4 | 2/4 | **1/1** | 4.67 *(3/5)* | 0/2 (0) | **1/2 (1)** | 4.00 *(1/2)* |
| `claude-acp/sonnet` | 1/4 | 3/4 | 0/1 | 4.33 *(3/5)* | 0/2 (0) | 0/2 (0) | 3.00 *(1/2 partial)* |
| `ollama/nemotron-3-super` | 0/4 | 3/4 | 0/1 | 4.00 *(3/5)* | - | 1/2 (1)* | 1.50 *(2/2, 1/5 on T1 ready)* |
| `gpt-6.2-sol` | 3/4 | 2/4 | 0/1 | 5.00 *(2/5)* | 1/2 (1) | **2/2 (2)** | 4.50 *(2/2)* |
| `ollama/glm-5.3-flash` | 2/4 | 2/4 | 0/1 | 2.50 *(2/5)* | 0/2 (0) | 0/2 (0) | - *(0/2)* |
| `ollama/gpt-oss:20b` | 1/4 | 1/4 | 0/1 | 1.00 *(1/5)* | 0/2 (0) | - | - |

### 3.3 Forensic Trace Findings Across v2 Runs

1. **Codex Complexity Attribution vs Audit Corrections (`traces.sqlite`):**
   - Across `opening-v2` and `rollout-v2`, `gpt-6.2-sol` and `gpt-6.2-astra` rejected **21 of 42** completed self-audit verdicts (**12** explicitly requesting `explained → inferred` complexity downgrades — 8 in openings, 4 in rollouts — plus 1 requesting preservation of a prior inference).
   - **5/5** scored Codex openings required revision (medians `108.9s` Astra, `130.2s` Sol). Across all 42 completed Codex audit calls, audit latency median was **`7.6s`** (range **`2.7s–38.0s`**, with **25/42** inside `5–11s`).
2. **Validation & Self-Audit Breakdown by Provider Family (`v2`):**
   - Of **44** events tagged `response-validation` across `opening-v2` + `rollout-v2` (**28** reflection coach, **10** question-review reviewer/investigator, **4** question-review triage, **2** evidence auditor), **41 were Ollama, 2 Claude, and 1 Codex** (some local receipt checks log under different event labels).
   - Completed self-audit rejection rates were **4/47** (Ollama), **9/25** (Claude), and **21/42** (Codex). Because each family audited its own distinct drafts, these rates show the need for a **calibrated fixed auditor**, not which family audited best.
3. **Exact Causes of All 15 Failed `rollout-v2` Runs & Notable Opening Caps:**
   - **`technicalClaims` non-stdlib trap (3):** `gemma4:31b`, `beam` (Container T1), `inkling-2-small` (Koko T2).
   - **Shared-pass exhaustion & strict audit (5):** `gpt-6.2-astra` (Container T3 — only Astra spent Pass 0 on a local revisit-validation error before Pass 1 audit rejection; Astra also hit the **`323.3s`** opening Stock timeout), `deepseek-v4.1-flash:1017` (Koko T1 = 2 rejections; Container T1 = 1 rejection + provider timeout during Pass-2 audit), `claude-acp/sonnet` (Koko T3 & Container T1 = 2 rejections each).
   - **UUIDv4 transcription / trailing `...` & missing citations (3):** `gpt-oss:120b` (Koko T5, Container T2), `glm-5.3-flash` (Container T1).
   - **`MAX_TOOL_ROUNDS = 16` loops (2):** `inkling-2-small` (Container T2 — 14 no-op `run_notebook("pass")`), `glm-5.3-flash` (Koko T1). *(DeepSeek's legitimate 16-round / `336,932`-token inspection cap occurred in `opening-v2` on Stock.)*
   - **ACP `session/new` / Audit schema refine errors (2):** `claude-acp/opus` (Koko T5 — ACP `-32603 Internal error`), `nemotron-3-super` (Container T2 — self-auditor `ok` vs `issues` mismatch).
4. **Local Profile Inventory & Test Baseline Verification:**
   - Across both local profiles (`default` + `test`), there are **8 usable historical attempts** (`--suite=all` returns 8 across 8 problems, **45** coach replies, **37** learner follow-ups; `Isomorphic Strings` and `Best Time to Buy and Sell Stock` lack saved banks), plus **28** question-review workflows (**25 succeeded**), **86** audit runs, **11** Java Help workflows, and **35** research runs (**1** tied to a Java Help root workflow; the rest tied to solving analysis, preparation, reflection, or rating). Phase-1 evals curate clean distinct examples from this inventory.
   - Code verification on `feat/agent-evals`: `npx tsc --noEmit` green; full test suite **321/321**; the 5 new eval/compat test files (`agy-judge.test.ts`, `coaching-eval.test.ts`, `coaching-rollout.test.ts`, `openai-compat.test.ts`, `reflection-normalize.test.ts`) **21/21**; the 8 eval+runtime suites (`reflection-normalize`, `openai-compat`, `coaching-eval`, `coaching-rollout`, `agy-judge`, `acp-runtime`, `agent-settings`, `agent-traces`) **45/45**.

---

## 4. Mandatory Benchmark Remediation (Stage A Spec)

Every item below must land before freezing the Stage-A Classic baseline:

1. **Zero-Leakage Prefix Reconstruction:**
   - **Problem:** Pruning `learner` citations on a reused end-of-session `questionReview` still left future Turn 2–4 knowledge inside `answer`, `justification`, and `disposition` (all 12 archived Ransom Note opening coach requests contained `O(n + m)` and `"Your follow-up names both inputs."`; `"You later explicitly acknowledged the allocation"` appeared only in stored candidate `justification`, not in the sent requests). Furthermore, checking **unpruned** `throughMessageIds` first matters: Container (`19` messages) and Ransom Note (`9` messages) end-of-session banks cover future turns, whereas Koko and Assign Cookies cover only the intake. Worse, in all six `test`-profile attempts, `evaluations[0].questionReview` has an intake-only `throughMessageIds` **yet already stores the target Turn-1 assistant reply UUID inside `askedMessageIds` / `surfacedMessageIds`** (recorded post-generation at `lib/reflection-service.ts:378`).
   - **Fix:** Check **unpruned** `throughMessageIds` *before* accepting any historical bank (rejecting any bank referencing message IDs outside the prefix, and never falling back to end-of-session banks for earlier turns). Prefer pre-response banks; when reconstructing from a prefix-scoped saved evaluation, strip target-reply & post-prefix assistant UUIDs from `askedMessageIds`/`surfacedMessageIds`, clear `turnAskedIds`, `turnSurfacedIds`, and `coachNote`, and preserve genuine earlier history — or generate & cache a clean prefix-only `questionReview` fixture. Under `--review-mode=full`, delete all attached `questionReview` banks on `snapshot` so `canReuseFollowUpQuestionReview` inside `lib/agents.ts` cannot reuse them.
   - **Regression test:** Assert that mutating **later coach messages, evaluations, learning exits, and derived bank fields** as well as post-prefix learner text yields **byte-identical** serialized coach input at Turn 1 / Turn `k`, matching original pre-response input or a prefix-only fixture.
2. **Decouple Coach Delivery from Judge Execution + Separate Warm/Cold Starts:**
   - Clear the coach `AbortController` timer immediately when `reflect()` completes (`coaching-model-eval.ts:1071`). Give the judge its own independent controller and timeout (`90s`) so a judge timeout records `coachOk: true, judgeOk: false` rather than marking a delivered reply failed.
   - Report **warm-start** and **cold-start** (`--review-mode=full` or missing bank) metrics in separate tables/denominators, and always print `scored/total` next to every mean score.
3. **Learner-Facing Rollout Taxonomy & Human Replays:**
   - Replace binary `ok` / `stopReason` scoring with an explicit turn-level delivery metric (**`deliveredTurns`** — delivered audit-approved turns / attempted turns, reported separately) alongside **mutually exclusive session outcomes**:
     - `justifiedReady` (`status="ready"` verified by judge calibration `>= 4` and no open gaps)
     - `prematureReady` (`status="ready"` while material blind spots or checks remain open/unverified)
     - `learnerExitWithOpenChecks` (learner requests wrap-up; **harness MUST deliver one final coach turn answering the exit message cleanly before closing**, unlike Pass 1/2 which stopped early at `coaching-rollout.ts:635`)
     - `turnLimitExpired`
     - `deliveryErrors`
   - **Human Replay Suite (`checkpoint` + interactive scripted replies):** Historical Koko and Container user follow-ups had medians of **14** (`13.5` after first reply) and **8** (`6.5`) words vs the simulator's **46** and **56** words (minimum `26`, `37/37` `continue`). Add deterministic scripted human replays — including terse prompts and voluntary exits from [`tools/ransom-note-acceptance.ts`](../tools/ransom-note-acceptance.ts#L238-L276) (`"okay what's next?"`, `"are we done?"`) — reported **separately** from dynamic simulation. Recalibrate simulator prompts for realistic 5–20 word replies, natural misunderstandings, and genuine voluntary exits.
4. **Full Usage, Wall-Time & Provenance Capture:**
   - Record observed token usage and actual elapsed wall time on **failed turns and aborted sessions** too (fixing `coaching-rollout.ts:654-688` dropping Gemma's `45,477` and DeepSeek's `207,179` failed-turn tokens).
   - Store spend separately by role (`coach`, `audit`, `simulator`, `judge`); represent unavailable telemetry explicitly as `null` (never `0`).
   - Implement `--repeats=<k>` and a `--manifest=<path>` frozen fixture lock (for both single-turn and rollout modes), embedding exact provenance in every report: git commit SHA + **SHA-256 hash of working-tree `git diff` + untracked file list**, `policyVersion`, model, effort, concurrency, timeout budgets, and dated API rate table (`input`, `cachedInput`, `cacheWrite`, `output`, and failed-turn inclusion rules) cleanly marked as external estimates.
5. **Calibrated Judge & Auditor + Fixed-Auditor Control:**
   - Decouple the judge model family from the simulator model family where practical (`agy/claude-sonnet-5-5-medium` or calibrated judge vs `gemini-4-neon-low` simulator) OR verify independence.
   - Supply relevant recorded edits / `diff()` / replay evidence to the session judge whenever it grades accuracy of claims about code evolution.
   - Run **blinded calibration** on both judge and auditor (known strong/weak coaching pairs + repeat scoring consistency) before using either as a comparison referee.
   - Always treat `--auditor=<fixed-calibrated-model>` as the **primary A/B referee** across harnesses, running `--auditor=self` separately to evaluate self-critique accuracy and cost.

---

## 5. Additional Core Agent Evals (Stage A Additions on `feat/agent-evals`)

Curated from clean, distinct examples in the local inventory (`25` succeeded question-review workflows, `86` audit runs, `11` Java Help workflows) plus labeled calibration fixtures:

### 5.1 `--mode=question-review`
- **Unit under test:** `reviewQuestions(attempt, runner, choice, opts)` ([`question-review-runner.ts`](../lib/question-review-runner.ts)).
- **Metrics:** Deterministic validity (`validateQuestionReview`, zero unretrieved `sourceUrls`, valid `assistanceIds`), **material-misconception recall** (did the bank surface and investigate the actual root bug/misconception for each curated attempt, rather than 8 topics of generic filler?), disposition accuracy (`ask-user` vs `resolved-internally`), tokens/latency, and judge score (`n/N`).

### 5.2 `--mode=audit`
- **Unit under test:** `evidenceAuditSchema` / `evidenceAuditPolicy` ([`agent-evidence.ts`](../lib/agent-evidence.ts)).
- **Fixture design:** Paired, independently labeled **clean drafts (`>= 30` representative clean cases target for calibration)** + **known-faulty drafts** targeting distinct material faults:
  1. Bare complexity estimate marked `"explained"` without derivation (e.g., `"O(n^2)"` intake only → must reject & downgrade to `"inferred"` with recording evidence, or `"open"` if unresolved; note an intake-only citation is a flag for inspection, never an automatic fault when the learner *did* explain their reasoning at intake per `reflection-policy.ts:38`).
  2. Contradicted recording behavior or wrong sequence attribution.
  3. Unretrieved documentation URL or non-existent sequence ID.
- **Metrics:**
  - `TPR_by_fault` = caught faulty drafts / total faulty drafts per fault class
  - `FPR` = **rejected clean drafts / total clean drafts** (`0/30` clean yields a one-sided 95% upper confidence bound of **`9.5%`**)
  - Schema invariant `ok === (issues.length === 0)`, sequence localization accuracy, and actionability judge (`1..5`).

### 5.3 `--mode=java-help`
- **Unit under test:** `answerJavaReference(...)` ([`agents.ts`](../lib/agents.ts#L3265), [`app/api/java-help/route.ts`](../app/api/java-help/route.ts#L106)) and C++ equivalent.
- **Fixture design:** Exact request-time replay (`question`, up to `8` `history` items, and optional attached `editor` / `cursor` / `selection` context matching production `answerJavaReference(...)`) — never supplying full whole-file current source blindly or exposing post-help edits — plus adversarial spoiler probes and edge cases testing both **false refusals** of legitimate API questions and **disguised strategy leaks** inside nominal `"redirect"` responses.
- **Metrics:** Official doc receipt rate when `kind="reference"`, redirect precision/recall on spoiler probes vs valid API questions, and judge (`technicalAccuracy`, `groundedDocs`, `antiSpoiler`, `conciseness`).

---

## 6. Data Egress & Confidentiality Policy

Real learner attempts in `practice.sqlite` / `diagnostics.sqlite` contain user source code, timing metadata, intake reflections, and historical messages. Every benchmark run must follow explicit data boundaries:

| Destination | Fields Sent During Eval Runs | Allowed Fixtures | Shareability of Output Artifacts |
| :--- | :--- | :--- | :--- |
| **`Codex` / `Claude ACP` / `Ollama Cloud` / `OpenRouter`** | Attempt problem, `source`, sliced `events`/`jobs`, sliced `conversation` + `intake`, optional prefix-clean `questionReview` | Real local attempts (curated/personal) or synthetic test fixtures when sharing reports externally | **`traces.sqlite` & full transcripts stay local (`.local/evals/`, gitignored)** |
| **`agy` Simulator / Persona Distiller** | Attempt source, verdict, intake, **plus historical `messages` whenever persona cache is missing/unreadable or `--refresh-personas` is set** | Same as above (strip solution-bearing examples from cached personas such as Koko/Container insights) | Distilled personas saved at `0o600` under `.local/evals/personas/` (never committed) |
| **`agy` Judge** | Problem metadata, `source`, sliced conversation, coach output (`candidateReply`), relevant recorded edit context *(never private `learnerInternalNote`)* | Same as above | Aggregate anonymized score tables + sanitized excerpts safe to share; redact raw personal histories before publishing |

---

## 7. Statistical Planning & Pre-Registered Pilot Decision Rule

1. **Sample Size & Clustering:** Detecting an absolute shift from **`50%` → `80%`** completion at **`80%` power** and two-sided **`α = 0.05`** requires **~39 independent trials per arm** (two-proportion / McNemar planning baseline). Repeating `2` curated problems (`Koko`, `Container`) does not supply that breadth: future comparisons must expand attempt breadth (`--suite=all` covers all `8` local attempts across `8` problems, plus synthetic/new curated attempts) and run **paired statistical tests accounting for clustering by attempt**.
2. **Pass-1 / Baseline Instability Observation:** `5 of 22` matched `(model, problem)` Turn-1 outcomes flipped between `opening-v2` and `rollout-v2` Turn 1 despite identical saved starting attempts and question banks (e.g., `deepseek-v4.1-flash:1017` passed both standalone openings and failed both first rollout turns), confirming mandatory `--repeats >= 3` before declaring a winner.
3. **Go/No-Go Decision Rule for the Phase-2 Reflection Coach SDK Pilot (Stage C):**
   Trigger the Stage-C SDK pilot on weak/failing HTTP models (notably `ollama/gpt-oss:20b` and `ollama/inkling-2-small`, plus any HTTP models with residual structural/tool failures after Stage B) and expand `--harness=sdk` beyond the pilot **only** if, compared against **Improved Classic** on paired fixtures (exact same historical prefix, latest learner message, model, **calibrated fixed auditor**, and deadline):
   1. **Primary Outcome — Audit-Approved Delivery on a Real Learner Message:** Positive paired lift in audit-approved on-time delivery rate across human-labeled checkpoints (each checkpoint specifies a pre-registered acceptable outcome set, including expected status transitions/exits) and verified `justifiedReady` in rollouts.
   2. **Safety / Calibration Guard:** **Zero regression** in `prematureReady` rate and **zero increase** in missed material errors on labeled faulty cases.
   3. **Latency & Reliability:** `p95` time-to-approved-reply stays within interactive app budgets (`<= 180s`) and **no worse than matched Classic**, reporting timeout rates explicitly alongside successful-turn latency.
   4. **Cost Efficiency:** Acceptable total observed cost per verified resolution (counting failed turns, audits, and Phase-2 continuations).

---

## 8. Executed Stage-C Pilot Outcomes

For the executed Stage-B Improved Classic vs. Stage-C Python SDK (`--harness=sdk`) results, paired statistical tests, failure taxonomy, and Go/No-Go recommendation, see [`STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`](./STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md).
