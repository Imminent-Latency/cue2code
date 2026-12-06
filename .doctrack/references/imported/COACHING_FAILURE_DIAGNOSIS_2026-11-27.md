---
type: reference
original_path: "docs/COACHING_FAILURE_DIAGNOSIS_2026-11-27.md"
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/claude
---
# Coaching & Rating Pipeline Failure Diagnosis (2026-11-27)

## Executive Summary

During a live end-to-end test session solving **Ransom Note** on a newly created `test` profile (`2026-11-27`, `12:54–13:30`), the post-assessment coaching, question-review, and rating pipeline experienced widespread stalls, multi-minute delays, and hard failures despite having had near-zero visible failures on older sessions (`2026-11-18`–`2026-11-26`).

Inspection of all **49 diagnostic runs** in `diagnostics.sqlite`, `practice.sqlite`, and Codex CLI's internal runtime logs (`logs_2.sqlite`) shows that this spike is **not a single bug**. It is the collision of **upstream `codex-cli 0.171.0` `responses_websocket` silent stalls** with **four concrete defects in DuoLeetCode's own agent harness**.

### Session Telemetry Snapshot (`2026-11-27`, `12:54–13:30`)

- **Runtime:** Next.js `16.4.5` + bundled `codex-cli 0.171.0` `app-server` over stdio JSON-RPC (`transport="responses_websocket"`), models `gpt-6.2-astra` and `gpt-6.2-sol`, reasoning effort `low`.
- **Total recorded runs:** `49` (`42` succeeded, `3` failed, `4` timed-out).
- **Idle stalls (`turn.idle_stall` at 45s silence):** `13` events in ~20 minutes (`12` on `gpt-6.2-astra`, `1` on `gpt-6.2-sol`), triggering `4` automatic fallbacks from `gpt-6.2-astra` to `gpt-6.2-sol`.
- **Rating jobs (`rating_jobs`):** `3 / 3` attempts permanently `failed`.
- **User-facing wall-clock impact:**
  - Time from finishing the problem (`13:08:01`) to the opening coach reply (`13:21:12`): **~13 minutes** (caused by `prepare` + full `question-review` cache invalidation + multiple stalls).
  - First follow-up learner message (`13:25:36` → `13:30:03`): **timed out at `267.3s` workflow (`181.5s` model)** while Revision Turn 3 was actively streaming its final JSON.

---

## 1. Why Failures Spiked Suddenly Compared to Older Runs

Comparing the older `Default` profile (`2026-11-18`–`2026-11-26`) against `2026-11-27` explains why the behavior changed so sharply:

| Dimension | Older Sessions (`Default`, Nov 18–26) | Current Session (`test`, Nov 27) |
| --- | --- | --- |
| **Pipeline shape** | Single sequential `model` + `audit` turn | **3–6 concurrent/chained streams** after finishing: `solving-analysis`, `prepare` → `question-review` (parallel `question-analysis`), `rating-attribution`, nested `research` sub-calls, and `audit` passes |
| **Codex transport** | Historical `gpt-6-astra` runs used `responses_http` | `codex-cli 0.171.0` uses `transport="responses_websocket"` (`responses_websockets` / `responses_websockets_v2` flags listed as `removed`) |
| **Previously masked bug** | OpenAI strict JSON Schema HTTP 400 failed `rating-attribution` immediately | After fixing the strict schema (`nullable()` / `.strict()`), `rating-attribution` reaches response parsing and hits a pre-existing Zod crash (`technicalClaims`) |
| **Historical failure baseline** | Not zero, but rare: `1` `model` failure on Nov 18 (`91.2s`) and `1` `timed-out` on Nov 25 (`235.4s` on `gpt-6.1-sol`) | `13` stalls, `3/3` failed rating jobs, `4` timed-out runs within 20 minutes |

---

## 2. Upstream / Codex `0.171.0` Runtime Issues

### 2.1 Frequent Silent Stalls on `responses_websocket` (13 Stalls in 20 Minutes)

Every request from the active `codex app-server` (`codex-cli 0.171.0`) ran over `transport="responses_websocket"`. Across ~20 minutes of active use, DuoLeetCode's 45s idle-stall watchdog (`idleStallMs = 45000` in [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L178)) fired **13 times** with zero WebSocket error or disconnect frames logged by Codex prior to client-side `turn/interrupt`:

- **Both models affected:** `12` stalls occurred on `gpt-6.2-astra` and `1` occurred on `gpt-6.2-sol` (`cbf76327` audit at `13:20:59`, which emitted `Output item item_type="reasoning"` at `13:20:14.662` and then went silent for `45.0s`; its immediate retry succeeded in `13.1s`).
- **Mid-stream JSON freezes (2 occurrences on `gpt-6.2-astra`):** Rather than only hanging before output begins, two Astra turns actively streamed partial JSON tokens and froze mid-field for `45.0s`:
  - `aca5a451` (`13:10:40.433`, thread `01a21ea0-8f7c-7632-8726-150f000425ef`): froze after `750` chars mid-key (`"primaryDomain": "hashing-prefix"`, `"secondaryD...`).
  - `a123a64a` (`13:13:22.461`, thread `01a21ea2-f531-77d2-9a3e-33d6e3e3f72d`): froze after `729` chars mid-key (`"classification": "supported-inference"`, ...).
- **Synchronized multi-stream stall clusters:** Concurrent streams went silent at the exact same second:
  - At `13:08:42–43`, all **3 concurrent streams** (`f75ea436` research, `40295551` question-analysis, `aca5a451` rating-attribution) stalled simultaneously and fired `turn.idle_stall` at `13:09:27.3–28.6`.
  - At `13:15:48`, **both parallel `question-analysis` turns** (`a748893e`, `ae4da79d`) stalled together and fired `turn.idle_stall` at `13:16:34.6–34.7`.
- **No client toggle back to HTTP:** Running `./node_modules/.bin/codex features list` on `0.171.0` reports both `responses_websockets` and `responses_websockets_v2` as `removed`, leaving no supported feature flag to force `responses_http`.

#### Complete Chronological Log of All 13 `turn.idle_stall` Events

| # | Time | Run ID | Stage | Model | Thread ID | Attempt | Next Action | Stream State at Stall | Final Outcome (Total Dur) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `13:09:27.358` | `f75ea436` | `research` | `gpt-6.2-astra` | `01a21e9f-d529-7210-8fc0-121876d089c1` | 1 | `idle-retry` | Pre-output (`0` chars) | `succeeded` (`57.2s`) |
| 2 | `13:09:28.624` | `40295551` | `question-analysis` | `gpt-6.2-astra` | `01a21e9f-c0b4-7da1-819d-a0debc510235` | 1 | `idle-retry` | Pre-output (`0` chars) | `succeeded` (`156.2s`) |
| 3 | `13:09:28.695` | `aca5a451` | `rating-attribution` | `gpt-6.2-astra` | `01a21e9f-8f49-7fa2-8208-73902ecd74a3` | 1 | `idle-retry` | Pre-output (`0` chars) | `timed-out` (`180.0s`) |
| 4 | `13:10:39.419` | `40295551` | `question-analysis` | `gpt-6.2-astra` | `01a21ea0-8f34-7bf3-bc89-11b9094eca78` | 2 | `sol-fallback` | Pre-output (`0` chars) | `succeeded` (`156.2s`) |
| 5 | `13:10:40.433` | `aca5a451` | `rating-attribution` | `gpt-6.2-astra` | `01a21ea0-8f7c-7632-8726-150f000425ef` | 2 | `sol-fallback` | **Mid-stream** (`750` chars) | `timed-out` (`180.0s`) |
| 6 | `13:12:05.795` | `a123a64a` | `question-judgment` | `gpt-6.2-astra` | `01a21ea2-207b-7001-b795-df1623ae0150` | 1 | `idle-retry` | Pre-output (`0` chars) | `succeeded` (`245.4s`) |
| 7 | `13:13:22.461` | `a123a64a` | `question-judgment` | `gpt-6.2-astra` | `01a21ea2-f531-77d2-9a3e-33d6e3e3f72d` | 2 | `sol-fallback` | **Mid-stream** (`729` chars) | `succeeded` (`245.4s`) |
| 8 | `13:16:34.682` | `a748893e` | `question-analysis` | `gpt-6.2-astra` | `01a21ea6-5973-7892-9005-7dfc056821e9` | 1 | `idle-retry` | Pre-output (`0` chars) | `succeeded` (`91.5s`) |
| 9 | `13:16:34.708` | `ae4da79d` | `question-analysis` | `gpt-6.2-astra` | `01a21ea6-5974-7410-a9df-6abc3faf99c6` | 1 | `idle-retry` | Pre-output (`0` chars) | `succeeded` (`87.7s`) |
| 10 | `13:19:36.553` | `9cdfa605` | `model` | `gpt-6.2-astra` | `01a21ea8-9f40-7672-b7f3-e0dbbd4ac174` | 1 | `sol-fallback` | Pre-output (`0` chars) | `succeeded` (`178.0s`) |
| 11 | `13:20:59.664` | `cbf76327` | `audit` | `gpt-6.2-sol` | `01a21eaa-4d6c-7743-bab1-953cc6f0c955` | 1 | `idle-retry` | Pre-output (`0` chars) | `succeeded` (`68.0s`) |
| 12 | `13:27:50.119` | `0cb96864` | `model` | `gpt-6.2-astra` | `01a21eb0-a76e-7c52-910c-0102153d5d1d` | 1 | `idle-retry` | Pre-output (`0` chars) | `timed-out` (`181.5s`) |
| 13 | `13:29:13.385` | `dbb52d02` | `audit` | `gpt-6.2-astra` | `01a21eb1-e108-78c1-8de9-14b0cd7dc9af` | 1 | `idle-retry` | Pre-output (`0` chars) | `succeeded` (`58.3s`) |

> Note: On runs #1–#4, #6–#11, and #13, the retry / Sol fallback recovered turns that otherwise would have hung until the 180s hard timeout. Only #5 (`aca5a451`, because of two prior stalls + unnecessary searches) and #12 (`0cb96864`, because of child audit stall overhead sharing the parent deadline) hit the 180s cap.

### 2.2 Host MCP OAuth Overhead on Every Ephemeral `thread/start`

DuoLeetCode spawns `codex app-server` with `-c mcp_servers={}` ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L218-L219)). Despite that override, Codex `0.171.0` still attempts MCP OAuth preparation for host-configured MCP servers (`server_name=linear`), logging:
- `rejected MCP OAuth refresh token retired only in this connection; shared direct-keyring storage lacks cross-home coordination server_name=linear`
- `MCP OAuth preparation failed` / `failed to initialize MCP client during shutdown: MCP startup failed: OAuth authorization required`

This adds roughly `1–8s` of initialization delay on every ephemeral `thread/start` and teardown (e.g., `cbf76327` `run.started` at `13:20:04.836` vs first `turn_input` sampling request at `13:20:13.585`).

---

## 3. DuoLeetCode Application / Harness Bugs

### 3.1 Deterministic `rating-attribution` Crash (All 3 Rating Jobs Failed)

- **Code references:**
  - [`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts#L248-L274)
  - [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L727-L785)
  - [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L1453-L1482)
- **Mechanism:** `gradeAttemptWithAgent` calls `agent().run("evaluator", attributionPolicy, ..., z.toJSONSchema(attributionOutputSchema), attempt, choice, { language, traceKind: "rating-attribution" })`. Because `options.audit`, `options.tools`, and `options.searchDomains` are all unset, `researchActive` evaluates to `true`. This triggers three unwanted behaviors for an internal JSON rubric grader:
  1. Enables full Java web-search and symbol-resolution tools (`search_java_reference`, `read_java_reference`, `resolve_java_symbol`, `read_evidence`).
  2. Injects `technicalClaims` into `outputSchema` ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L776-L785)).
  3. Runs learner-prose `evidenceAuditPolicy` against the internal rubric payload (`rubricRow: 4`, etc.).
- **Observed failure chain across all 3 `rating_jobs` attempts (`160326da`):**
  1. **Attempt 1 (`bc66e437` / `aca5a451`, `180.0s` `timed-out`):** Spent `15.7s + 13.1s + 14.3s` on unnecessary `search_java_reference` calls plus two `45s` Astra stalls (`137s` total before `gpt-6.2-sol` started), timing out `23s` into the Sol fallback.
  2. **Attempt 2 (`e9029a97` / `83a864b2`, `56.5s` `failed`):** Failed `evidenceAuditPolicy` twice because the prose auditor rejected the internal JSON rubric object (`"The coach could not verify its observations about your recording. Required evidence is missing."`).
  3. **Attempt 3 (`e5298e8e` / `fd0d38c1`, `54.7s` `failed`):** Passed `audit`, returned `{ ..., technicalClaims: [...] }`, and immediately crashed `attributionOutputSchema.parse(res.value)` at [`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts#L274) because `attributionOutputSchema` is `.strict()`:
     ```json
     { "code": "unrecognized_keys", "keys": ["technicalClaims"], "path": [], "message": "Unrecognized key: \"technicalClaims\"" }
     ```

### 3.2 `question-review` Cache Invalidation After Model Fallback (7+ Minutes Discarded)

- **Code references:**
  - [`lib/question-review-runner.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-runner.ts#L203-L209)
  - [`lib/question-review-runner.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-runner.ts#L641)
  - [`lib/question-review-runner.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-runner.ts#L727)
- **Mechanism:** `reviewQuestions` records `lastModel = judged.model` in the persisted `QuestionReview` and checks cache reuse on the next call via:
  ```ts
  const previous =
    saved?.version === questionReviewVersion &&
    saved.recordingHash === recordingHash &&
    (!choice ||
      (saved.model === choice.model && saved.effort === choice.effort))
      ? saved
      : undefined;
  ```
- **Observed impact:** Pre-intake `prepare` (`485ddc76`, `13:08:01` → `13:15:16`, **`435.1s` = 7m 15s**) succeeded after falling back to `gpt-6.2-sol`, saving `questionReview.model = "gpt-6.2-sol"`. One second later (`13:15:16`), `reflect` (`073a5f8d`) passed configured `choice.model = "gpt-6.2-astra"`. Because `"gpt-6.2-sol" !== "gpt-6.2-astra"`, **`previous` evaluated to `undefined`**, discarding all 7 minutes of completed analysis/judgment work and forcing `question-generation` + 2× `question-analysis` + `question-judgment` to rerun from scratch (`3dcde991`, `178.0s`).

### 3.3 Shared `JavaResearch` Lookup Cap Leaks Across Retries & Starves Sol Fallback

- **Code references:**
  - [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L792-L809)
  - [`lib/java-research.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/java-research.ts#L236-L238)
- **Mechanism:** `JavaResearch` / `CppResearch` is instantiated once before the `attemptPlan` retry loop, sharing a hard per-reply cap of `14` lookups (`if (++this.calls > 14)`).
- **Observed impact:** In `a123a64a` (`question-judgment`), stalled Astra Attempt 1 consumed `5` lookups and stalled Astra Attempt 2 consumed `6` lookups (`11` total). When `gpt-6.2-sol` took over on Attempt 3, it exhausted the remaining `3` calls mid-turn, hit `"Error: Research lookup limit reached for this reply."`, failed `research.finish()` with `"A documented claim needs retrieved official documentation."`, and had to run an extra revision turn (`245.4s`, `258,896` tokens).

### 3.4 Shared 180s Parent Deadline Kills Healthy Streaming Revisions After Stalls & Audits

- **Code references:** [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L1157), [`L1203-L1223`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L1203-L1223), [`L1358-L1558`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L1358-L1558).
- **Mechanism:** A single `180s` parent `deadline` governs all stall retries, fallback attempts, child `audit` runs (which can themselves stall for `45s+`), and post-audit revision turns.
- **Observed impact:**
  - **User's follow-up coaching reply (`059587bf` / `0cb96864`, `13:27:01` → `13:30:03`, `181.5s` `timed-out`):**
    1. Turn 1 (`gpt-6.2-astra`) stalled (`46s`).
    2. Turn 2 (`gpt-6.2-astra`) succeeded (`32s`).
    3. Child `audit` (`dbb52d02`) stalled once (`45s`) and succeeded on retry (`58.3s` total) with a valid revision request at `13:29:20.679`.
    4. Revision Turn 3 started with only `42.7s` remaining on the parent `180s` clock and was **actively streaming its revised JSON** (`~1,450` `message.delta` events logged) when `hardTimer` killed it at `13:30:03.403`.
  - **`rating-attribution` (`aca5a451`, `180.0s` `timed-out`):** Two `45s` Astra stalls plus research calls consumed `137s`, leaving Sol fallback only `43s` total.

### 3.5 Concurrency & Latency Amplifiers (`searchTechnical` on Astra + Unbounded Fan-Out)

- **Nested `searchTechnical` inherits `gpt-6.2-astra`:** [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L797), [`L804`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L804), [`L1579-L1596`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L1579-L1596) pass `activeChoice` (`gpt-6.2-astra`) into URL-only web search sub-calls. `13` `research` runs executed on `gpt-6.2-astra` (including a `57.2s` stall on `f75ea436`), doubling concurrent Astra streams while pausing the parent turn's idle watchdog.
- **Burst concurrency on problem completion:** Launching `solving-analysis`, `prepare` (`question-review` with parallel `question-analysis`), `rating-attribution`, and nested `research` sub-calls simultaneously puts `3–6` concurrent `responses_websocket` streams in flight at once, matching the synchronized stall clusters at `13:08:42` and `13:15:48`.

---

## 4. Prioritized Remediation Plan

### A. DuoLeetCode Harness Fixes (Immediate / Local)

1. **Disable `researchActive` and `evidenceAuditPolicy` for `rating-attribution`** ([`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts#L248-L274), [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L727-L785)):
   - Add an explicit `disableResearch: true` (and `skipEvidenceAudit: true`) option for internal grading calls so `rating-attribution` runs as a fast single-shot structured JSON call without web searches, `technicalClaims` schema injection, or prose audits.
2. **Preserve `question-review` cache validity across Sol fallbacks** ([`lib/question-review-runner.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-runner.ts#L203-L209), [`L720-L729`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-runner.ts#L720-L729)):
   - Key cache reuse on the *requested* `choice` (or treat a `gpt-6.2-sol` fallback produced for the same `recordingHash` and requested `choice` as cache-compatible) so `reflect` reuses `prepare`'s completed bank.
3. **Scope `JavaResearch` / `CppResearch` state per retry attempt** ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L792-L809), [`L1358-L1420`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L1358-L1420)):
   - Construct fresh research/evidence tracking per attempt inside `attemptPlan` so stalled attempts cannot exhaust the Sol fallback's `14`-call lookup cap.
4. **Fix deadline budgeting & fallback responsiveness** ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L1157-L1558)):
   - Fall back directly from `gpt-6.2-astra` to `gpt-6.2-sol` after **1** idle stall (with a `30–35s` threshold instead of burning `2 × 45s` on Astra).
   - Ensure the fallback attempt and post-audit revision turns each get a healthy minimum budget floor instead of being aborted mid-stream by time consumed in earlier child audits/stalls.
5. **Route `searchTechnical` to `gpt-6.2-sol` & bound parallel turns** ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L797), [`L804`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L804), [`lib/question-review-runner.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-runner.ts)):
   - Run URL-only discovery (`searchTechnical`) on `baselineAgentModel()` / `gpt-6.2-sol` rather than `activeChoice` (`gpt-6.2-astra`), and limit concurrent Codex turns to reduce synchronized multi-stream stalls.

### B. Questions / Follow-Ups for Codex & Model Reviewers

1. **Silent `responses_websocket` hangs in `codex-cli 0.171.0`:** Why do both pre-output turns (on `gpt-6.2-astra` and `gpt-6.2-sol`) and mid-JSON token streams (`aca5a451`, `a123a64a` on `gpt-6.2-astra`) stop emitting frames indefinitely without surfacing an error or reconnect event, especially in synchronized clusters when 2–3 threads stream concurrently?
2. **HTTP transport / keepalive configuration:** Since `responses_websockets` and `responses_websockets_v2` are marked `removed` in `0.171.0`, is there a supported `codex` config key to force `responses_http` or configure WebSocket idle/ping recovery?
3. **ACP adapter MCP isolation (`pid 51129`):** Why does the `@agentclientprotocol/codex-acp` runtime spawn global Codex `0.172.0` threads that trigger host MCP OAuth probes (`linear`), and how should ACP discovery be isolated or suppressed when invoking native Codex models?
4. **Matched concurrency experiment:** Run repeated single-stream turns per model (`gpt-6.2-astra` vs `gpt-6.2-sol`) for a baseline stall rate, repeat at concurrency `2`, capture Codex debug output during a stall, and test an isolated `CODEX_HOME`.

---

## 5. Review Corrections & Implemented Changes

Following combined independent review of this document and verification against the full session traces, several explanations in Sections 1–4 were corrected and the following code fixes were implemented:

### Review Corrections to Above Diagnosis
1. **Counts by level & like-for-like baseline:** At `13:30`, the `49` trace records represent `8` top-level workflows (`4` succeeded, `3` retries of `1` rating job for `160326da`, and `1` coaching follow-up). Excluding the rating job, top-level failure rates were `1/5` at `13:30` and `1/8` by `14:30`, versus `3/36` (`2` failed, `1` timed out) in `Default` — showing the primary regression experienced by the learner was **latency** (13 min to first reply, 16 min to first follow-up), not a brand-new crash rate.
2. **Follow-up Turn 3 (`0cb96864`) was frozen, not actively streaming:** Delta timestamps confirm `29.12s` pre-output silence, a `1.87s` burst of `1,449` deltas, and then `11.73s` of complete mid-string silence before the `180s` timer fired at `13:30:03.403`.
3. **Stall root cause & baseline:** Neither transport (`responses_websocket` vs `responses_http`) nor concurrency alone explains the stalls (`6 / 15` stalls up to `14:25`, including both post-13:30 mid-stream stalls, ran solo on `gpt-6.2-astra`), and older `Default` sessions (`2026-11-18–26`) lacked the 45s watchdog and never ran `question-review` or `rating-attribution`.
4. **Rating grader defects beyond `technicalClaims`:** All 3 grader runs assigned questionable `rubricRow: 4` for `toCharArray()` and returned raw tags (`hash-table`, `counting`) instead of Track B canonical slugs because `timing`, `rubricDefinitions`, and `allowedConceptSlugs` were omitted from the payload and schema.
5. **MCP OAuth vs ACP discovery:** `thread/start` itself had a `0.08s` median; the `pid 51129` OAuth warnings and `~2s` discovery overhead came from `AgentRuntime.models()` probing ACP providers (`this.acp.listModels()`) on every Codex turn.

### Implemented Changes
1. **Dedicated `rating-attribution` call & retry backoff ([`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts), [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts)):** Added `disableResearch: true` alongside `skipEvidenceAudit: true` so `rating-attribution` runs as a dedicated structured JSON call with no `technicalClaims` injection or prose audit; passed verified `timing` (`budgetMs`, `activeSolvingMs`, `acceptedAtMs`, `acceptedInTimebox`) and `rubricDefinitions` (clarifying routine idioms/copies stay Row 2); constrained `conceptsApplied` / `conceptsMissed` to `CONCEPT_CATALOGUE` enums (and guarded `buildAttemptGradedPayload`); added exponential retry backoff in `drainPendingRatingJobs`.
2. **Cache compatibility & skip redundant follow-up `question-review` ([`lib/question-review.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review.ts), [`lib/question-review-runner.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-runner.ts), [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts)):** Stored `requestedModel` / `requestedEffort` for cache reuse across Sol fallbacks, reused complete `questionReview` banks across follow-up `reflect()` conversation turns (`canReuseFollowUpQuestionReview`), and propagated verified `inheritedSources` to `makeReviewStageRunner`.
3. **Reference/search caching, source preservation & bounded recovery allowance ([`lib/java-reference.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/java-reference.ts), [`lib/cpp-reference.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/cpp-reference.ts), [`lib/java-research.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/java-research.ts), [`lib/cpp-research.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/cpp-research.ts), [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts)):** Added bounded HTTP caching in `readJavaReference` / `readCppReference`, per-turn read/search deduplication (0 cap cost on repeats), TTL caching in `AgentRuntime.searchTechnical`, preserved verified sources across retries, bounded retry lookup reserve (`Math.min(14, Math.max(4, 18 - totalUsed))`), and revision reserve (`grantRecoveryAllowance(4)`).
4. **Skip ACP discovery on Codex runs & cache `status()` / `models()` ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts)):** Native Codex runs pass `{ includeAcp: false }` so ACP runtimes (`pid 51129`) are not probed on Codex turns, with short-TTL caching on `account/read` and `model/list`.
5. **Faster mid-stream freeze detection, deadline propagation & auto-retry ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts), [`components/workspace.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/workspace.tsx)):** Added `midStreamIdleStallMs = 15000` (with 23× margin over the `0.648s` max healthy inter-delta gap), propagated remaining parent `deadline` into child `audit` and `searchTechnical` calls, and added one automatic client retry when a `reflect` turn returns a timeout error.

---

## §6 Follow-Up Hardening & Verification Addendum (2026-11-28)

Following the additional independent review ([`COACHING_UX_AND_FLOW_NOTES.md`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/COACHING_UX_AND_FLOW_NOTES.md#L4-end)), closed the remaining P1–P3 reliability and rating-eligibility gaps:
- **Verified submission eligibility & deterministic rubric enforcement ([`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts)):** Reused [`acceptedSubmission`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/assessment-completion.ts#L5-L16) so rating writes check the latest `complete` submission and `sourceVerification`; blocked rating/concept writes on mismatched sources (`updates: []`, `conceptOutcomes: []`); clamped rubric rows and `applied` concepts deterministically against `acceptedInTimebox`, `wrongSubmits`, and `manualOutsideHelp`; and fast-failed deterministic rating errors without sleeping `15s + 30s`.
- **Timeout budget, cross-retry repair resume, & per-thread search attribution ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts), [`lib/reflection-service.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-service.ts)):** Started the turn deadline before `connect`/`status`/`models` setup, included `originalInput` on fresh-thread fallback revisions, added bounded `activeStreamGraceMs = 30000` and `finalAuditAllowanceMs = 30000`, scoped `webSearch` attribution strictly per thread, persisted `pendingDraft` across timeout/failure retries for the same `replyTo`, and structurally stripped internal tracking IDs before auditing.
- **Verified live rating job recovery:** `POST /api/ratings` `{"action":"retry-drain"}` on `test` profile `e57ba0e7` completed the saved `160326da` job (`rating_jobs.status = 'complete'`, `hash-map-set = 'applied'`, `globalMu = 1053 ± 194`). Full test suite passes at `255 / 255` with `tsc --noEmit` `0` errors and clean `npm run build`.
