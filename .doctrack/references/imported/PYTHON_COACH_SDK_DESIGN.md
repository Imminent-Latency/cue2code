---
type: reference
original_path: "docs/PYTHON_COACH_SDK_DESIGN.md"
doctrack_version: "4.1.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Monty Python Coach SDK Design (`PYTHON_COACH_SDK_DESIGN.md`)"
---
# Monty Python Coach SDK Design (`PYTHON_COACH_SDK_DESIGN.md`)

> [!NOTE]
> **Architecture Specification (v2.1 — Revised After Round-2 External Review)** — supersedes v1/v2 on branch `feat/agent-evals`. Narrowed to an **eval-only Stage-C pilot (`--harness=sdk` on HTTP `reflect()` Reflection Coach)** targeting residual HTTP failures (e.g. `gpt-oss:20b`, `inkling-2-small`) against **Improved Classic** under [`AGENT_EVALS_DESIGN.md`](./AGENT_EVALS_DESIGN.md). Uses verified `@pydantic/monty` `feedStart()` / `FunctionSnapshot.resumeError(err)` async suspension, atomic cell rollback & post-commit mutator lock, Stage-C removal of `/scratch/` helpers, explicit opening/`inferred` rules, and Phase-2 deadline reservation.

---

## 1. Scope Discipline & Round-1 Review Corrections

Round-1 trace analysis and design review showed why jumping straight to migrating four agents plus a new durable SQLite schema would confound the experiment:

1. **Where the SDK Actually Helps vs Classic Fixes:**
   - *Codex (`gpt-6.2-sol`, `gpt-6.2-astra`):* Rejected **21/42** self-audits (**12** for `explained → inferred` complexity over-crediting, even after all 5 scored openings needed revision). That is a **pedagogical attribution problem**, not a JSON/tool problem—fixed via shared prompt calibration examples in **both** Classic and SDK arms.
   - *OpenAI-compatible HTTP models (`Ollama Cloud`):* Accounted for **41/44** `response-validation` events (28 on `reflection coach`), plus `technicalClaims` confusion (`3/15` rollout failures), UUIDv4 corruption (`gpt-oss:120b`), `run_notebook` tool-exit loops (`inkling-2-small`), and mixed helper/tool confusion (`glm-5.3-flash`). Those provide the concrete reason to test a simpler Python SDK interface on HTTP models.
2. **Gated Pilot Strategy:**
   - **Shared Controls First (Classic + SDK):** Short learner aliases (`U1`, `U2`, ...), trailing-ellipsis citation snapping, early `technicalClaims` source checks, repeated no-op detection, bounded ACP `session/new` retry + stderr/`error.data` tracing, decoupled validation vs audit-repair accounting, and shared bare-bound / reasoned-intake / coach-supplied-explanation examples.
   - **Single-Agent Pilot (`--harness=sdk` on `reflect` HTTP):** Test the Python Coach SDK **only** on `reflect()` over `OpenAiCompatRuntime`, holding Codex structured output, the calibrated single-shot Evidence Auditor, questionReview fixtures, and turn deadlines constant as controls.
   - **Deferred Post-Pilot:** Migrating Question Review, building a multi-cell Python Evidence Auditor, migrating timed Java/C++ Help, and adding durable scratchpad persistence stay cleanly deferred until the pilot clears the go/no-go gate in [`AGENT_EVALS_DESIGN.md` §7](./AGENT_EVALS_DESIGN.md).

---

## 2. Pilot Architecture & End-to-End Flow

```mermaid
flowchart LR
  subgraph Control["Arm A: Improved Classic (Shared Controls)"]
    AC["HTTP / Codex Model"] --> AT["run_notebook + 4 JSON Doc Tools"]
    AT --> AJ["Shared JSON Schema + Output"]
    AJ --> AA["Fixed Single-Shot Evidence Auditor"]
  end

  subgraph Pilot["Arm B: Reflection Coach SDK Pilot (--harness=sdk)"]
    BC["HTTP Model (OpenAiCompatRuntime)"] -->|"Fenced ```python``` REPL<br/>(no native tool_calls/json_schema)"| Loop["Host Cell Loop (<= 24 cells, Stall Breaker)"]
    Loop -->|"feedStart() + FunctionSnapshot.resume()<br/>(host AbortSignal deadline)"| Monty["Monty Worker Pool (Release Between Cells via dump/loadSession)"]
    Monty -->|"1ms commit_analysis() (augmented schema + validateReflection + receipts)"| Prose["Phase 2: Plain Markdown Reply + Delivery Checks"]
    Prose --> BA["Same Fixed Single-Shot Evidence Auditor"]
    BA -->|"2 dedicated audit-repair rounds feed back into live session"| Loop
  end
```

### Reflection Coach Turn Sequence (`--harness=sdk`)

```mermaid
sequenceDiagram
  autonumber
  participant Svc as reflection-service.ts / Eval Harness
  participant Coach as Candidate Model (HTTP REPL)
  participant Host as Node Host + AbortController Deadline
  participant Monty as @pydantic/monty Worker Pool
  participant Audit as Fixed Single-Shot Evidence Auditor

  Svc->>Host: Start 1 end-to-end turn deadline (e.g. 180s)
  Svc->>Host: Pre-seed ReflectionDraftBuilder from Attempt + questionReview

  loop Phase 1: Python SDK Loop (<= 24 cells)
    Host->>Coach: System SDK contract + Turn prompt (U1..Un aliases + in-memory /scratch/)
    Coach-->>Host: Assistant message with ```python``` fence(s)
    Host->>Monty: checkout() + loadSession(lastDump)
    Host->>Monty: feedStart(cellCode)
    loop Suspend on each host/async call (read_doc, commit_analysis, replay, cite)
      Monty-->>Host: FunctionSnapshot(fn, args, kwargs)
      Host->>Host: Execute sync/async JS host fn under AbortSignal & remaining turn budget
      Host-->>Monty: snapshot.resume(plainJsResult)
    end
    Monty-->>Host: MontyComplete (stdout + return value)
    Host->>Monty: dump() -> release worker immediately before next LLM call!
    Host->>Coach: Cell outputs (or rollback Draft + return traceback/validation error)
    Note over Coach,Host: Ends Phase 1 once commit_analysis() returns ok=True (locks committed_draft)
  end

  Host->>Coach: Phase 2 prompt: Write ONLY 2-5 sentences of natural Markdown prose
  Coach-->>Host: Plain Markdown prose
  Host->>Host: Run prose delivery checks (non-empty, no **Question:**, no quiz if status=ready)
  Host->>Audit: Single-shot Evidence Audit over (committed_draft + actual prose + receipts)

  alt Audit rejects (<= 2 dedicated audit-repair rounds within shared deadline)
    Host->>Coach: Return concrete audit issues into SAME session (re-open commit lock for patch)
    Coach->>Monty: Patch draft via Python -> commit_analysis() -> regenerate prose
    Host->>Audit: Re-run single-shot Evidence Audit
  end

  Svc-->>Svc: Save evaluation + message (or save pendingDraft on failure)
```

---

## 3. Verified `@pydantic/monty` Runtime & Pool Contract

### 3.1 Host Async Call Handling (`feedStart` + `FunctionSnapshot`)
Local probes of `@pydantic/monty` inside this worktree established two critical behaviors that contradict naive `feedRun` assumptions:
1. Under `session.feedRun(code, { externalLookup })`, calling **either** an `async` JS function **or** a Promise-returning JS function without Python `await` returns a Python coroutine object, raising `MontyRuntimeError: TypeError: 'coroutine' object is not subscriptable`.
2. Monty's `NOTEBOOK_LIMITS.maxFeedDurationSecs` (`5s`) and `maxTurnDurationSecs` (`2s`) measure **only synchronous Python VM execution time** — they do **not** bound host Promise wait time! Raising `maxFeedDurationSecs` to `25s` leaves hung `fetch()` / LSP host calls unbounded by Monty.

**Verified Contract (`feedStart` Suspension Loop):**
Local testing verified that driving the VM via `session.feedStart(code)` and resolving every `FunctionSnapshot` suspension in JS lets Python code write plain **synchronous-looking** calls (`doc = read_doc("Math.ceilDiv")`) with **strict JS `AbortSignal` host cancellation**:
1. Wrap the cell call under `cellController = AbortSignal.any([turnAbortSignal, AbortSignal.timeout(hostCallTimeoutMs)])`.
2. Advance `snap = await session.feedStart(code)`:
   - Whenever `snap instanceof FunctionSnapshot`: dispatch `snap.functionName` with `(snap.args, snap.kwargs)` in JS, `await` the host operation (bounded by `min(20_000, remainingTurnMs)`), and resume the snapshot cleanly (`snap = await snap.resume(plainResult)` or `await snap.resumeError(err)` where `err.name = "ValueError"` triggers Python `except ValueError` — never passing `{ throw: ... }`, which Monty passes as a literal Python dict).
   - Keep `NOTEBOOK_LIMITS` tight (`maxFeedDurationSecs: 5`, `maxTurnDurationSecs: 2`, `maxMemory: 64MB`) purely to guard against runaway Python loops (`while True:`), while JS enforces real wall-clock budgets on network/LSP calls.

### 3.2 Worker Pool Non-Deadlock Scheduling (`maxProcesses: 4`)
[`reflection-notebook.ts`](../lib/reflection-notebook.ts#L168-L191) defaults each backend pool to `minProcesses: 1, maxProcesses: 4`. Holding a checked-out worker across a `10–60s` LLM network call (or while waiting on an auditor / eval concurrency slot) quickly starves or times out concurrent checkouts (`MontyPoolTimeout`).

**Pool Release Contract:**
- Check out a worker **only** for the duration of executing a cell (`~1–50ms` + any `read_doc` fetch).
- Immediately after `MontyComplete` (or crash recovery), call `lastGoodDump = await session.dump()` and `await session.close()` in `finally` to return the worker to the pool **before** calling the LLM or Evidence Auditor.
- On the next cell, re-checkout and restore `await session.loadSession(lastGoodDump)`. Session-scoped TypeScript objects (`ReflectionDraftBuilder`, in-memory `/scratch/*` map, `verifiedSourceRegistry`, `AgentEvidence` receipts) live in JS host state alongside `lastGoodDump` cleanly across checkouts.

---

## 4. Provider Transport & Phase Transitions (§3.1 / §4.4 Resolution)

### 4.1 Transport in Pilot (`HTTP`) vs Controls (`Codex`/`ACP`)
- **Eval-Only HTTP Pilot (`--harness=sdk` on `OpenAiCompatRuntime`):** Uses a **pure fenced ````python```` REPL loop** (deliberately omitting `tools`, `tool_choice`, and `response_format: json_schema` in Stage-C eval runs so HTTP models focus strictly on Python REPL code + Phase-2 prose; production `reflect()` stays unchanged until Stage C passes).
- *(Post-pilot if expanded to Codex/ACP:)* Use a **single `run_python` MCP tool** keeping the run inside 1 native agent turn.

### 4.2 Resolving Edge Cases in the Phase-1 REPL Loop
Every ambiguous case is pinned down deterministically:

1. **Multiple ````python```` fences in one model message:** Extract all complete ````python```` (or bare `py`) fenced blocks in document order and execute them sequentially in a batch within the outer step. Stop batch execution immediately on the first unhandled cell error (rolling back any uncommitted draft mutations from that failing cell) OR as soon as `commit_analysis()` returns `ok: True`.
2. **Mixed prose + code during Phase 1:** Any assistant prose outside ````python```` fences during Phase 1 is **ignored** as chain-of-thought narration — never shown to the learner and never treated as Phase-2 output.
3. **Zero fences before `commit_analysis()`:** Reply once with `"No \`\`\`python\`\`\` block found and draft is not committed yet. Write a \`\`\`python\`\`\` block to inspect or call commit_analysis(...)."` (counts toward the stall detector).
4. **Post-commit mutator lock & audit reopen contract:** Once `commit_analysis()` returns `{"ok": True, ...}`, host state immediately locks `committed_draft`. Any trailing Python mutator calls (`set_check`, `set_summary`, `add_tech_claim`, etc.) raise `RuntimeError("Draft already committed")` so silent post-commit drift is impossible; an audit rejection explicitly calls `reopen_commit()` before feeding issues back into the session.
5. **Validation error vs uncaught exception rollback:** Before executing each cell, clone `draftState`. On an uncaught Python exception, restore the pre-cell `draftState` snapshot cleanly (atomic rollback). On a schema/validation rejection inside `commit_analysis()`, keep `committed_draft` unlocked, restore pre-call draft state so partial normalization cannot mutate host state, and return structured `{ok: False, errors: [...]}` to Python so the model can patch and retry.
6. **Phase 2 (Markdown Prose Generation) + Real Prose Validation + Deadline Reservation:**
   - Do not enter another Phase-1 inspection cell if remaining end-to-end turn deadline falls below the Phase-2 prose + single-shot audit reservation window; return a clean timeout/incomplete status rather than overrunning into orphaned Phase 2.
   - Prompt cleanly with committed summary/status/checks intact: write 2–5 natural Markdown sentences matching the committed checks (no quiz/question when `status === "ready"`).
   - Run **delivery validation on the real Phase-2 prose** before sending to the Evidence Auditor: non-empty string (`1..10000` chars), zero `**Question:**` template headers, and if `status === "ready"`, disallow mandatory open-question closures (`hasDirectCoachQuestion` check or rewrite nudge within the turn budget).
   - Under the external audit barrier, the UI displays live phase progress (`Investigating → Writing reply → Checking evidence`), holding publication of the learner-facing reply until the single-shot auditor approves it.

---

## 5. Preserving Classic Validation & Complete Pilot SDK Contract

### 5.1 Fixing `commit_analysis()` Validation (Preserving `technicalClaims` & Bank Constraints)
v1's pseudocode ran bare `reflectionOutputSchema.parse(...)`, which silently stripped `technicalClaims` (`agents.ts:1109-1114`) and failed to constrain `askedQuestionIds` / `surfacedQuestionIds` against the live `questionReview` bank (`agents.ts:3100-3111`).

**Fixed In-Cell Validation Pipeline inside `commit_analysis()`:**
1. Construct `turnOutputSchema = reflectionOutputSchema.extend({ askedQuestionIds: ..., surfacedQuestionIds: ..., technicalClaims: technicalClaimsSchema })` identically to `reflect()` in [`agents.ts`](../lib/agents.ts#L3100-L3114).
2. Assemble `rawCandidate` from `draftBuilder` (retaining `technicalClaims`, injecting `"PENDING_PROSE_PLACEHOLDER"` strictly for Zod `message.min(1)` structural checking of the analysis payload).
3. Run `normalizeReflectionOutput(attempt, rawCandidate)` → `turnOutputSchema.parse(...)` → `validateReflection(attempt, parsed)` → `research.finish(parsed)`.
4. Lock `committed_draft = parsed` (preserving `technicalClaims` and all validated bank IDs). **Never skip post-Phase-2 validation:** once Phase 2 produces real `prose`, overwrite `committed_draft.message = prose`, run `turnOutputSchema.parse(committed_draft)` + `validateReflection` + prose delivery checks again before invoking the fixed single-shot Evidence Auditor.

### 5.2 SDK Functions & Pre-Bound Data (Pilot Scope: `reflect`)
1. **Read-Only Inspection & Messages (`U1..Un`):**
   - Existing `problem`, `initial_source`, `final_source`, `last_seq`, `events`, `jobs`, `pauses`, `annotations`, `assistance`, `intake`, `search_edits()`, `replay()`, `diff()`, `code_lines()`, `read_evidence()`, `read_assistance()`.
   - **`messages`:** `[{alias: "U1"|"A1", id, role, kind?, text, createdAt}]` so models never need to transcribe 36-char UUIDv4 strings. *(Stage-C keeps the pilot surface minimal by deferring `/scratch/*` VFS helpers until after Stage C passes; see §7.)*
2. **Unified Language Docs & Symbols:**
   - `read_doc(target, section=None, version=None)` — forgiving version strings/ints, maps friendly names (`"Math.ceilDiv"`, `"PriorityQueue"`, `"std::vector"`) to [`readJavaReference`](../lib/java-reference.ts#L51) / [`readCppReference`](../lib/cpp-reference.ts#L84), mints verified `sourceId`.
   - `read_stdlib_source(module, path, start_line=1, end_line=120, version=25)` & `resolve_symbol(seq, line, column)`.
   - `search_docs(query, symbols=[], tier="official")` — returns structured `{ok: False, reason: "unavailable"}` when web search is unsupported on the endpoint instead of throwing.
   - `list_sources()` — lists already-verified `sourceId`s inherited from `questionReview` / `assistance` / earlier cells.
3. **Grounded Builders:**
   - `cite(ref, quote)` → accepts `"U1"`, `-1`, UUID prefix `>= 8` chars; normalizes typography and leading/middle/trailing `...`; raises `ValueError` displaying actual text of `ref` on mismatch.
   - `make_focus(start_seq, end_seq=None, label="", mode=None, pause_seq=None)` → enforces sequence bounds & aligns `"snapshot"`/`"range"`.
   - `add_tech_claim(claim, source_ids, basis="documented", use="explanation")` → rejects empty or unverified `source_ids` immediately in 1ms with clear instruction that Big-O math and learner code behavior do **not** go in `technicalClaims`.

### 5.3 Explicit Incremental State Transition Rules (§4.4 Resolution)
At turn initialization, `ReflectionDraftBuilder` seeds from `previousDevelopment` and the prior turn's `checks` + `questionReview`, then clears turn-ephemeral fields (`summary`, `strengths`, `gaps`, `moments`, `coachingSelectionNote`). Rules enforced both in SDK and prompt:
1. **Opening Turn (`priorChecks` empty):** Every topic starts unassessed; `set_check(topic, ...)` may assign `explained` (literal quote from intake / initial message), `inferred` (grounded via `recordingEvidence` with `evidence=[]` and `uncertainty=null`), `open`, or `needs-practice` freely without follow-up message constraints.
2. **Unchanged Supported Checks:** `explained` and `inferred` checks carry forward automatically with their verified evidence — **zero per-turn re-acknowledgement or boilerplate re-entry required**.
3. **Follow-Up Transitions (`inferred` & `explained`):**
   - Transitioning to or updating `inferred` uses `recordingEvidence` (`seq >= 0`, `evidence=[]`, `uncertainty=null`) and may draw directly on recorded code/solve notes without requiring a new learner quote.
   - Calling `set_check(topic, "explained", ...)` on a follow-up turn **must** cite at least one relevant **new** user message from after the prior check revision (`messageId` in `newTurnUserIds`) — or pass `correct_prior_assessment(...)` if upgrading based on an overlooked earlier message!
4. **Explicit Prior-Misread Correction Path (`correct_prior_assessment(topic, status, evidence, assessment, seqs=[], uncertainty=None)`):** Lets the coach cleanly fix a check or finding when it realizes it previously misread an earlier learner quote or code snapshot, tagging `correction=True` for clear audit provenance without blocking genuine fixes.

---

## 6. Guardrails, Shared Deadline & Error Recovery

1. **One Shared End-to-End Turn Deadline:** All host `fetch` waits, Phase-1 Python cells, Phase-2 Markdown prose generation, single-shot Evidence Audit, and audit repair share the same turn `deadline` (`timeoutMs`, e.g., `180s` app / configured eval deadline). No per-stage timers can exceed the caller budget silently without explicit allowance semantics.
2. **Budgets & Stall Detector (Shared Controls):**
   - Up to **24 cells** in Phase 1; stall detector nudges after `2` consecutive no-op/duplicate cells (`pass`, literal `print('ok')`, zero draft/helper progress) or `3` consecutive identical helper errors, and aborts cleanly if ignored on the following cell.
   - In-cell validation failures cost **0** external audit passes; the fixed single-shot Evidence Auditor gets **2 dedicated audit-repair rounds** fed back into the open `ReflectionDraftBuilder` + Monty dump (`committed_draft` unlocked so the coach can patch state or prose).

---

## 7. Deferred Post-Pilot Roadmap (Explicitly Out of Stage-C Scope)

The following items from v1 remain cleanly designed here and **strictly deferred** until the Stage-C pilot meets all 4 go/no-go metrics:

1. **Ephemeral `/scratch/*` + Durable VFS Storage (`attempt_vfs_files`) — Only If Experiments Prove Need:**
   - First-stage pilot drops the 5 `/scratch/` helpers (`vfs_ls`, `vfs_read`, `vfs_write`, `vfs_edit`, `vfs_delete`) to keep Stage C minimal.
   - v1's `(attempt_id, session_epoch, path)` key in shared `practice.sqlite` (`user_version=5`) risked locking out `<= user_version=4` builds ([`store.ts`](../lib/store.ts#L62)), breaking foreign keys on cloned `:memory:` eval attempts, colliding across concurrent evals/forks/discarded turns, and losing committed transactions under `PRAGMA synchronous=NORMAL`.
   - **Deferred Spec (for future isolated experiment DB):** Keep `practice.sqlite` at `user_version <= 4` during pilots; use a separate experimental SQLite DB with **`PRAGMA synchronous = FULL`** (`synchronous=2`); key unpublished scratch files by **`(run_id, branch_id, reply_to, path)`** and promote to accepted state only on turn acceptance (tested against seeded file-backed DBs for discard, concurrent retries, and restart).
2. **Richer Interrupted-Turn Recovery (`pendingDraft`):** When extending `pendingDraft` for SDK mode, save `{ phase, version, committedDraft, prose?, receipts, replyTo, savedAt }` inside existing 15-minute resume logic ([`reflection-service.ts`](../lib/reflection-service.ts#L55-L89)) so interrupted turns know cleanly whether to resume at Phase 2 prose, audit, or repair.
3. **Additional Agents (`question-review`, `audit`, `java-help`):**
   - *Question Review & Multi-Cell Auditor:* Migrate only after Reflection Coach SDK proves paired gains.
   - *Timed Java/C++ Help Isolation (`app/api/java-help/route.ts:106`, `lib/agents.ts:3265`):* If migrated later, bind **strictly** the request-time snapshot (`question`, `priorHelp`, `currentSource`, optional `cursor`/`selection`) — **never** mount full post-help `Attempt` history, avoiding accidental leakage of future edits or reflection state.

---

## 8. Round-1 Review Resolution Matrix

| External Review Critique | Concrete Change in v2 Specs |
| :--- | :--- |
| Reclassify Pass 1/2 runs; fix leaks, judge timeout decoupling, cold vs warm splits, failed-turn tokens | [`AGENT_EVALS_DESIGN.md` §§1, 3, 4](./AGENT_EVALS_DESIGN.md) |
| Prefix-clean `questionReview` reconstruction + prefix-invariance regression test | [`AGENT_EVALS_DESIGN.md` §4.1](./AGENT_EVALS_DESIGN.md) |
| Learner-facing rollout taxonomy, required final response on exit, human replays (`ransom-note-acceptance.ts`) | [`AGENT_EVALS_DESIGN.md` §4.3](./AGENT_EVALS_DESIGN.md) |
| Fix FPR definition, fixed calibrated auditor, blinded judge + diff context, counts/test reconciliation, data egress policy | [`AGENT_EVALS_DESIGN.md` §§3.3, 4.4–7](./AGENT_EVALS_DESIGN.md) |
| Put cheap fixes + Codex complexity examples in Classic first; narrow pilot to HTTP `reflect()` | §§1, 2 (above) & [`AGENT_EVALS_DESIGN.md` §1](./AGENT_EVALS_DESIGN.md) |
| Fix Monty `feedRun` coroutine bug, host `AbortSignal` deadline vs `maxFeedDurationSecs`, worker pool release between cells | §3 (above — verified against `@pydantic/monty`) |
| Fix `reflectionOutputSchema` stripping `technicalClaims`; check real prose; single shared end-to-end turn deadline | §§4.2, 5.1, 6 (above) |
| Defer durable VFS (`user_version=5`); fix FK/collision/`synchronous=FULL`/`pendingDraft` specs; restrict timed-help inputs | §§5.3, 7 (above) |

---

## 9. Executed Stage-C Pilot Outcomes

For the executed Stage-B Improved Classic vs. Stage-C Python SDK (`--harness=sdk`) results, paired statistical tests, and final Go/No-Go recommendation, see [`STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`](./STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md).
