---
type: reference
original_path: "docs/COACHING_SESSION_FINDINGS_2026-11-29.md"
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/claude
---
# Coaching Session Findings: `Container With Most Water` (2026-11-29)

Trace-backed post-mortem of live coaching session `79bd617b-a112-40ef-bb75-d3ccb634c709` (`Container With Most Water`, active `test` profile `e57ba0e7-ec3a-418f-87be-ddb83d6474fc`, `phase: "review"`, `sealed: true`, 20 messages / 10 evaluations) run under `conversational-reflection-12` over the `openai_http` Codex transport.

---

## 1. Executive Summary

Compared to the earlier timeout/stalling and premature-exit baselines, two things worked well in this session:
1. **Transport reliability held up across a full 10-turn debrief:** `8 / 9` post-rerun coach runs completed on `gpt-6.2-astra/low` with `stalls=0`, and the single `40s` Pass-2 idle stall on Turn 7 (`b61a477d`) fell back cleanly to `gpt-6.2-sol/low` with zero user-facing errors.
2. **Active guiding replaced premature abandonment:** Rather than ending after the learner's failed `O(n^2)` cutoff experiment on Turn 2, the coach stayed in active guiding mode and helped connect the recorded widest-first intuition to a valid `O(n)` two-pointer solution.

However, full trace inspection in `diagnostics.sqlite` uncovered **four concrete UX, pedagogical, and architectural failures** hidden behind the UI:
1. **Turn-9 auditor contradiction (`1500fc9d` / `c42b0715`):** A stale pre-turn `conversationGuide` forced the evidence auditor to reject a clean `status: "ready"` completion draft (`"You can finish here."`) and inject a `[2,2]` question onto a turn where the UI simultaneously displayed `"Enough context for this debrief. Move on or keep talking."` **(Fixed today in `conversational-reflection-13`.)**
2. **Micro-scaffolding granularity trap (Turns 2–8):** Repeated `"ONE concrete leading question on a tiny example"` directives plus `question-review`'s ongoing `safe-discard` uncertainty locked the coach into 6 consecutive fill-in-the-blank arithmetic probes instead of starting with a high-level strategic question (such as asking what `O(n)` strategy works without extra data structures).
3. **Prompt, schema, and formatting over-constraint:** Every `gpt-6.2-astra/low` reply carried `23.8 KB` of instructions, a `20.8 KB` JSON `outputSchema`, and `106.2 KB` of context (`56,736` input tokens on Pass 1 of Turn 9), formatted through a mandatory `**Question:**` template and policed synchronously by an auditor whose rejection of hidden revisit metadata stalled Turn 7 to `254.8s`.
4. **Per-turn `question-review` latency tax:** [`canReuseFollowUpQuestionReview`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2647-L2685) invalidated the cached question bank on every short learner answer (`"the most would be 4."`, `"the left endpoint."`), running a full 3-call `question-generation → question-analysis → question-judgment` pass (`29.9s–91.9s`) before the coach started writing.

---

## 2. Full Trace Breakdown (Messages `[0]`–`[19]` & Runs Since `22:48:40Z`)

- **Messages `[0]`–`[1]` (before rerun):** Intake (`New to me`, `O(n^2)`, `O(1)`) followed by Turn 1 (`status=exploring`) asking why the recorded scan stopped when remaining width fell below `y_1`.
- **Messages `[2]`–`[19]` (live session under `conversational-reflection-12`):**

| Turn (Msg) | Workflow ID (`Total`) | `question-review` (`Model`, `Duration`) | Coach + Audit Runs (`Model`, `Duration`) | Stalls | Audit Result | Final `status` |
| --- | --- | --- | --- | --- | --- | --- |
| 2 (`[3]`) | `4a582323` (`48.3s`) | *(reused / cached)* | `fed0db90` (`astra/low`, `48.2s`) + `2831c473` (`4.7s`) | `0` | Pass 1 `ok=true` | `exploring` |
| 3 (`[5]`) | `353de627` (`99.5s`) | `56738de7` (`astra/low`, `50.6s`) | `cba2f7e6` (`astra/low`, `48.9s`) + `1fef2632` (`4.6s`) | `0` | Pass 1 `ok=true` | `exploring` |
| 4 (`[7]`) | `36d74e6d` (`111.4s`) | `9acd48ec` (`astra/low`, `51.9s`) | `4d536161` (`astra/low`, `59.5s`) + `1cccbaeb` (`12.1s`) | `0` | Pass 1 `ok=true` | `exploring` |
| 5 (`[9]`) | `c18e968b` (`99.3s`) | `5833ed73` (`astra/low`, `52.2s`) | `86dc096f` (`astra/low`, `47.1s`) + `c48cb8a0` (`5.4s`) | `0` | Pass 1 `ok=true` | `exploring` |
| 6 (`[11]`) | `44a5e7b2` (`123.8s`) | `8b364855` (`astra/low`, `60.2s`) | `f65187a8` (`astra/low`, `63.6s`) + `40521682` (`18.8s`) | `0` | Pass 1 `ok=true` | `exploring` |
| 7 (`[13]`) | `c3e941b0` (`254.8s`) | `5e6bec1b` (`astra/low`, `71.3s`) | `b61a477d` (`astra -> sol/low`, `183.4s`) + `67b951b9` (`5.5s`) / `1bbf7b35` (`11.0s`) | `1` (Pass 2 `40s`) | Pass 1 `ok=false`, Pass 2 `ok=true` | `exploring` |
| 8 (`[15]`) | `04604fa7` (`159.2s`) | `7995bb44` (`astra/low`, `91.9s`) | `0acf194a` (`astra/low`, `67.2s`) + `c7298b4d` (`20.6s`) | `0` | Pass 1 `ok=true` | `exploring` |
| 9 (`[17]`) | `9a556cf9` (`214.5s`) | `f6bc0b69` (`astra/low`, `72.2s`) | `1500fc9d` (`astra/low`, `142.2s`) + `c42b0715` (`25.9s`) / `fa3a7db1` (`5.4s`) | `0` | Pass 1 `ok=false`, Pass 2 `ok=true` | `ready` |
| 10 (`[19]`) | `35fc489a` (`89.2s`) | `f5032e13` (`astra/low`, `29.9s`) | `6901c5d5` (`astra/low`, `59.2s`) + `608af6b0` (`5.7s`) | `0` | Pass 1 `ok=true` | `ready` |

*(Note: Audit duration is included inside the parent model run duration above; `workflow` wall-clock covers `question-review` + `model` + audit passes.)*

---

## 3. Detailed Findings

### Finding 1 — Why the Coach Asked a Question While Saying "You Can Move On" (Turn 9, `1500fc9d` / `c42b0715`)

On Turn 9 (after learner message `[16]` explained the opposite-end two-pointer pass and `O(n)` runtime), the coach's **hidden Pass 1 draft** correctly marked `status: "ready"`, credited `approach: "explained"`, `timeComplexity: "explained"`, `spaceComplexity: "inferred"`, and tried to close cleanly:

> *"You’ve got the two-pointer approach. I kept asking you to trace individual moves when you already had the whole loop in mind. Sorry for belaboring it. ... Your O(n) pass is right: each move closes the gap by one, and the two indices and running maximum take O(1) extra space. **You can finish here.** If you want a practical follow-up later, implement that single loop in place of the nested scan."*

**Why the user never saw that draft:**
1. [`buildReflectionConversationGuide`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2506-L2584) computes `conversationGuide` from `prevChecks` *before* evaluating the learner's latest message. Because `prevChecks.approach` was `needs-practice` from Turn 8 and there was no Accepted submit, `conversationGuide` emitted `"end with ONE concrete leading question on a tiny example..."` with no exception for resolving checks on the current turn.
2. The evidence auditor receives `context` (including `conversationGuide`). Audit run `c42b0715` enforced `conversationGuide` literally and rejected Pass 1 (`invalid-response`, `domain: "response"`):
   > *"Replace “You can finish here” with one concrete question that moves from tracing to implementation, such as “For `[2,2]`, where would you update `max` in your loop so the pair is counted before the pointers meet?” The learner described the procedure, so keep that credit and don’t ask for another endpoint trace."*
3. On Pass 2, the coach complied—replacing `"You can finish here"` with the auditor's `[2,2]` question while keeping `status: "ready"`.
4. Because `status === "ready"`, [`components/reflection-workspace.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/reflection-workspace.tsx#L864-L869) simultaneously rendered `Enough context for this debrief. Move on or keep talking.` and the primary `Move on` / `Finish reflection` affordance right beneath the forced question.

**Immediate Fix Applied (`conversational-reflection-13`):**
- [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2556-L2569): Scoped active guiding to apply only while a check still remains `open` or `needs-practice` *after* evaluating the learner's latest message, and added an explicit instruction that transitioning `status` to `ready` lets the learner finish cleanly without appending another mandatory question.
- [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts#L5-L33): Bumped `reflectionPolicyVersion` to `"conversational-reflection-13"` and mirrored the same `ready`-transition rule in `reflectionPolicyFor`.
- [`lib/agent-evidence.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-evidence.ts#L134): Instructed `evidenceAuditPolicy` never to reject a `status="ready"` response for finishing cleanly without a follow-up question, noting explicitly that `conversationGuide` is computed from prior checks.
- [`tests/reflection-ux.test.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/reflection-ux.test.ts#L552-L632): Added assertions verifying all three guards (`buildReflectionConversationGuide`, `reflectionPolicyFor`, `evidenceAuditPolicy`).

---

### Finding 2 — Micro-Scaffolding / Granularity Trap (Turns 2–8)

Across Turns 2–8, the coach walked through 6 consecutive tiny arithmetic steps before the learner intervened on message `[16]`:
1. `[3]` `[2, ?, ?, 5]` → *"what's the most area either middle wall could give you as its partner?"* → `[4]` `"the most would be 4."`
2. `[5]` → *"With `6` saved, which endpoint can you move inward..."* → `[6]` `"the left endpoint."`
3. `[7]` `[8, ?, 5]` → *"Which endpoint can you discard now, and what limits the area..."* → `[8]` `"the right endpoint."`
4. `[9]` → *"Even if the middle wall were `100` tall, why couldn't it beat `10`..."* → `[10]` `"because the left most height is our ceiling."`
5. `[11]` `[8, 100, 5]` → *"how much water can that pair hold?"* → `[12]` `"it can only hold 5"`
6. `[13]` `[8, ?, ?, 5]` → *"how would you use width and height to show neither middle wall can beat `15`..."* → `[14]` `"height would be our ceiling, and width would be our floor."`
7. `[15]` `[8, ?, ?, 5]` → *"how much could the farther one hold..."* → `[16]` *"I mean I understand how its going to work... I've had this in mind now for the last 5 turns."*

**Two codebase causes produced this:**
1. **Unqualified micro-tactic anchoring:** We repeated `"end with ONE concrete leading question on a tiny example"` across [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2560), [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts#L28), and [`lib/reflection-development.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-development.ts#L118), atop [`developmentPolicy`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-development.ts#L116)'s `"Use a small trace with the predicted step left blank."` Rather than trying a higher-level strategic nudge first (like *"Are there any other strategies you could employ without extra data structures to lower runtime to $O(n)$?"*) and zooming down only if stuck, the model defaulted straight to fill-in-the-blank arithmetic every turn.
2. **`question-review` "independent proof" loop:** In `56738de7` through `f6bc0b69`, `question-review` kept `safe-discard` tagged with `uncertainty: "The reply establishes the bound for this example, not whether the learner independently derived the general endpoint rule."` Combined with `conversationGuide` prohibiting resolving `approach` until independent derivation, the coach stayed locked at the micro-example level trying to elicit a formal bound proof instead of zooming back up to synthesis.

---

### Finding 3 — Prompt, Schema, and Formatting Over-Constraint

Measuring Turn 9 (`1500fc9d`) directly from `diagnostics.sqlite` shows how overloaded a single `gpt-6.2-astra/low` reflection turn has become:
- **Instructions:** `23,838` chars (`reflectionPolicy` + `developmentPolicy` + `reviewedCoachingPolicy` + tool instructions)
- **JSON `outputSchema`:** `20,812` chars (simultaneously governing natural chat prose, `checks`, `focus`, `evaluation.strengths/gaps/moments/exercise`, `evaluation.development.approaches/revisits/optimization`, plus tracking IDs)
- **`taskContext` + `learnerContext`:** `106,190` chars (`26.9 KB` conversation, `25.8 KB` `previousEvaluation`, `18.2 KB` `questionReview`, `9.1 KB` `jobs`, `3.9 KB` `previousDevelopment`, `1.8 KB` `conversationGuide`) → **`56,736` input tokens** on Pass 1 alone (`115,981` total input tokens across 2 passes).

This creates three problems:
1. **Worksheet prose template:** [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts#L40) mandates *"a distinct **Question** paragraph"*, turning natural coaching conversation into a repetitive `[brief validation] + [mini-array] + **Question:** ...` card.
2. **Cognitive split under strict JSON:** One `low`-effort model pass must be both a responsive teacher and a meticulous state-machine bookkeeper.
3. **Auditor blast radius on hidden bookkeeping:** On Turn 7 (`b61a477d`), Pass 1 was rejected (`67b951b9`) over a hidden wording flaw in the `endpoint-bound` revisit (`"use the height of the shorter wall being discarded, not the wall retained after the move"`), triggering a Pass-2 `40s` Astra stall, a `gpt-6.2-sol` fallback, and a **254.8s** user wait for a 1-sentence array question.

---

### Finding 4 — Per-Turn `question-review` Re-Execution Latency

In [`canReuseFollowUpQuestionReview`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2647-L2685), reuse is allowed only when all new user messages match `META_REFLECTION_PATTERNS` (`isMetaReflectionMessage`) and no question has `disposition === "ask-user"`. Every domain response—even `"the most would be 4."` or `"the left endpoint."`—forces a full synchronous 3-stage `question-generation → question-analysis → question-judgment` run (`50.6s`, `51.9s`, `52.2s`, `60.2s`, `71.3s`, `91.9s`, `72.2s`, `29.9s`) **before** the coach turn even begins, accounting for **~40–58%** of total turn latency despite the recording itself never changing during reflection.

---

## 4. Summary Matrix

| Root Cause | User-Visible Symptom | Status |
| --- | --- | --- |
| Stale pre-turn `conversationGuide` enforced literally by auditor on Turn 9 | Coach forced a `[2,2]` question onto a `status="ready"` turn showing `Move on` | **Fixed today** in `conversational-reflection-13` |
| Mandatory `"tiny example"` wording + `safe-discard` proof gating | 6 consecutive micro-arithmetic turns (`[2,?,?,5]` … `[8,?,?,5]`) despite learner already having the `O(n)` idea | Addressed in `docs/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md` |
| `**Question:**` rule + `20.8 KB` schema + hidden-bookkeeping auditor rejections | Rigid worksheet tone + `254.8s` Turn 7 wait from hidden revisit wording rejection | Addressed in `docs/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md` |
| Synchronous per-turn 3-stage `question-review` refresh on immutable recording | `30–92s` added latency on every short learner answer | Addressed in `docs/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md` |
