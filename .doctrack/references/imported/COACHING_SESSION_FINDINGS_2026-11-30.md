---
type: reference
original_path: "docs/COACHING_SESSION_FINDINGS_2026-11-30.md"
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/claude
---
# Coaching Session Findings & Evolution Ledger: `Koko Eating Bananas` (2026-11-30)

Trace-backed post-mortem of live coaching session `92b25fa4-5c4d-4d8c-a433-c4e91b495c1c` (`Koko Eating Bananas`, active `test` profile `e57ba0e7-ec3a-418f-87be-ddb83d6474fc`, `phase: "complete"`, `learningExit: { reason: "sufficient" }`, 16 messages / 8 evaluations, 63 diagnostic trace runs) run across `06:30Z–09:18Z` over the `openai_http` Codex transport.

---

## 1. Executive Summary & Coaching Evolution Ledger (`v10` → `v16`)

Across the live Koko session, **both reliability improvements (`429` fast Sol fallback + 3-minute cooldown + `questionReview` caching)** and **core pedagogical upgrades (active guiding, contingency Rung-3 fallback + fade-up, clean `status: "ready"` closure)** worked as designed once active on the conversation turns. At the same time, the transcript and `diagnostics.sqlite` traces revealed **three remaining gaps** addressed in `conversational-reflection-16`:

1. **Premature sub-branch localization (Turns 3 & 5):** Immediately after resolving `sum / piles.length`, the coach drilled into a specific conditional branch (`hoursForRate == h`) and a specific update bug (`lower_bound = midpt + 1`) instead of reflecting back what the draft code attempted and letting the learner diagnose where the loop issues were.
2. **Abrupt, clinical topic transitions (Turns 3, 5, 9):** Topic switches jumped straight to cold rubric questions (for example, Turn 9 snapping from loop progress straight into *"what determines how many midpoint checks the search needs?"* with no conversational bridge back to the learner's `O(n log n)` intake estimate).
3. **`"Selected model is at capacity"` (`httpStatusCode: null`) stalled twice for 45s (`1159fd22`, `b96ae597`):** Because [`isCodexRateLimitNotification`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L179-L209) matched `429` / `rate limit` but not `"at capacity"` / `"try a different model"`, capacity disconnects waited the full `45s` `idleStallMs` before falling back to Sol.

### Policy & Runtime Evolution Ledger (`v10` → `v16`)

| Version | Reference Session & Doc | Key Problems Diagnosed | Changes Shipped |
| --- | --- | --- | --- |
| `v10 → v11` | `Ransom Note` (`160326da`), [`COACHING_UX_AND_FLOW_NOTES.md`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/COACHING_UX_AND_FLOW_NOTES.md) | Side questions lacked exit handoffs; auditor rejected hidden `surfacedQuestionIds`; transient failures stalled conversations | Added `openReflectionChecks` & continuation strip, stripped internal bookkeeping from audit (`stripInternalAuditFields`), added 1× auto-retry ([`agent-retry.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-retry.ts)), and added `isMetaReflectionMessage` bank reuse |
| `v12 → v13` | `Container With Most Water` (`79bd617b`), [`COACHING_SESSION_FINDINGS_2026-11-29.md`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/COACHING_SESSION_FINDINGS_2026-11-29.md) | Stale pre-turn `conversationGuide` forced auditor to reject a `status: "ready"` completion; mandatory `"tiny example"` prompt caused 6 micro-arithmetic turns; per-turn `question-review` cost `30–92s` | Scoped active guiding strictly to post-evaluation open checks, updated auditor never to reject `ready` turns for finishing without a question |
| `v14 → v15` | Post-mortem design synthesis, [`PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md) | Needed structured altitude control, lower latency, incomplete-attempt context, resilient recovery, and user interruptibility | Implemented 4-Rung Contingent Altitude Ladder + Wood's Shift Rule, removed `**Question:**` template, cached complete `questionReview` across follow-up turns (`canReuseFollowUpQuestionReview`), added incomplete-attempt `intendedImplementation` intake, added `429` fast Sol fallback + cooldown + `resumeFrom` checkpoints, and added user Stop/recall ([`agent-abort.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-abort.ts)) |
| `v16` | `Koko Eating Bananas` (`92b25fa4`), this document | Turns 3 & 5 still zoomed too deep too fast; abrupt topic switching lacked conversational signposting; `"at capacity"` (`httpStatusCode: null`) stalled `45s` | Added zoom-out learner-led diagnosis before Rung 2 narrowing, explicit conversational signposting between topics, non-verbatim private `questionReview` rule, unambiguous numerical example guidance, and `"at capacity"` immediate Sol fallback |

---

## 2. Full Trace Breakdown (`Koko Eating Bananas`, `92b25fa4-5c4d-4d8c-a433-c4e91b495c1c`)

- **Session summary:** 3 `run` jobs during coding (`Time Limit Exceeded`); intake submitted at `07:03:53Z` (`New to me`, `O(nlogn)`, `O(1)`) **before** the new `intendedImplementation` incomplete-attempt prompt was deployed; reflection ran across 16 messages (8 coach turns).

### A. Pre-Fix Preparation & Early Opening Attempts (`07:02Z–08:03Z`)
Runs executed before the `429` fast Sol fallback & `resumeFrom` deployment suffered repeated `45s` `idle-stall` timeouts under Astra `429` throttling:
- `773b2301` (`prepare`, `07:02:14Z`): **`618.3s` (`failed`)** — `question-analysis` (`55e7adba`) and `question-judgment` (`3e0e1a8b`) burned two `45s` stalls each before falling back to Sol.
- `bce1a9eb` (`prepare`, `07:49:14Z`): **`509.6s` (`succeeded`)** — again burned `2 × 45s` stalls on `060eb83a` and `ef5b5e88`.
- `b2180b12` (`reflect`, `07:57:44Z`): **`326.6s` (`timed-out`)** — audit `cbfc750e` stalled `2 × 45s` before Sol Pass 1 rejection; Pass 2 Astra draft hit `429` and timed out at `180s`.
- `e6421052` (`reflect`, `08:03:12Z`): **`180.0s` (`timed-out`)** — resumed revision hit Astra `429` and timed out before Sol fallback was wired into retries.

### B. Delivered Reflection Conversation (`08:17Z–09:18Z`, 8 Coach Turns)

| Turn (Msg) | Workflow ID (`Total`) | `question-review` | Coach + Audit (`Model`, `Duration`) | Fallback / Capacity Events | Audit Pass | Result `status` |
| --- | --- | --- | --- | --- | --- | --- |
| 1 (`[1]`) | `ca7928fd` (`186.2s`) | *(reused prepared bank)* | `9f811b2e` (`astra/low`, `186.1s`) + `1159fd22` (`sol/low`, `55.5s`) + `dcdc8bc4` (`astra`, `13.9s`) | Audit `1159fd22` hit **`"at capacity"`** at `+3.5s`, stalled **`45.0s`** (`idle-stall`) -> Sol | Pass 1 `false`, Pass 2 `true` | `exploring` |
| 2 (`[3]`) | `03305e00` (`92.9s`) | *(cached)* | `b96ae597` (`astra/low`, `92.9s`) + `076872b4` (`astra`, `9.0s`) | Draft hit **`"at capacity"`** at `+4.2s`, stalled **`45.0s`** (`idle-retry`) -> Astra | Pass 1 `true` | `exploring` |
| 3 (`[5]`) | `e9426ec9` (`59.4s`) | *(cached)* | `a1a5aae8` (`astra/low`, `59.3s`) + `2923184f` (`astra`, `13.5s`) | None | Pass 1 `true` | `exploring` |
| 4 (`[7]`) | `7c64d05e` (`44.3s`) | *(cached)* | `8a223a64` (`astra/low`, `44.3s`) + `cbb0f3bb` (`astra`, `10.8s`) | None | Pass 1 `true` | `exploring` |
| 5 (`[9]`) | `89b07519` (`59.5s`) | *(cached)* | `f833722f` (`astra -> sol/low`, `59.4s`) + `7def2e06` (`sol`, `9.5s`) | Astra `429` at `+3.2s` -> **instant `model.fallback` (`rate-limit-429`)** | Pass 1 `true` | `exploring` |
| 6 (`[11]`) | `3a05298b` (`54.2s`) | *(cached)* | `b594aa75` (`astra -> sol/low`, `54.2s`) + `aac47442` (`sol`, `3.7s`) | Astra `429` at `+3.3s` -> **instant `model.fallback` (`rate-limit-429`)** | Pass 1 `true` | `exploring` |
| 7 (`[13]`) | `660ce2e3` (`65.3s`) | *(cached)* | `184201e7` (`sol/low`, `65.3s`) + `cb36410c` (`sol`, `4.8s`) | **`+0.0s` `rate-limit-cooldown`** (skipped saturated Astra) | Pass 1 `true` | **`ready`** |
| 8 (`[15]`) | `d22767b8` (`59.9s`) | *(cached)* | `4ffd492e` (`astra/low`, `59.8s`) + `198058c6` (`astra`, `11.3s`) | None (cleanly resumed Astra after cooldown) | Pass 1 `true` | `ready` |

---

## 3. Detailed Pedagogical & Runtime Findings

### What Worked Well From `v14–v15`
1. **429 Fast Fallback + Cooldown Eliminated 90s–180s Hangs:** Turns 5 and 6 switched from Astra to Sol at `+3.2s` / `+3.3s` (`0s` stall wait), Turn 7 bypassed Astra at `+0.0s` via cooldown, and Turn 8 returned cleanly to Astra once cooldown expired.
2. **Follow-Up `questionReview` Caching Worked Cleanly:** All 7 follow-up turns skipped the 3-stage `question-review` pipeline completely and passed Pass-1 audit (`7 / 7`).
3. **Contingent Ladder & Clean Closure Worked:** The coach held active guiding without premature skip prompts while `approach` / `timeComplexity` were open, dropped to Rung 3 (`[29, 30]`) only after learner distraction on Msg `[6]`, faded right back up on Msg `[9]`, closed cleanly (`status: "ready"`) on Msg `[13]` as soon as `O(log k)` was articulated, and answered the post-ready `log₂(k) vs √k` question candidly.

### Remaining Gaps Found
1. **Finding 1 — Premature Sub-Branch Localization (Msgs `[3]` & `[5]`):**
   - After resolving `sum / piles.length`, the coach immediately isolated `hoursForRate == h` (`minimum-invariant`) and then spoonfed the infinite-loop bug inside `[5]` (*"what should `lower_bound` become so the search won’t test that failed speed again?"*), rather than first summarizing what the implementation was trying to do (`upper_bound`, `lower_bound`, binary search reaching TLE) and giving the learner space to spot the bug(s) themselves.
   - Root cause: `questionReview` stores narrow forensic questions, and both [`reviewedCoachingPolicy`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-policy.ts#L21-L24) and [`buildReflectionConversationGuide`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2798-L2805) started broken logic straight at sub-invariant narrowing without an outer self-diagnosis turn.
2. **Finding 2 — Cut-and-Dry Topic Shifts (Msg `[9]`):**
   - Msg `[9]` confirmed `midpt + 1` and snapped straight to *"Now that the updates make progress, what determines how many midpoint checks the search needs?"* without explicitly wrapping the loop phase, signaling a shift to complexity, or anchoring to the learner's stated `O(n log n)` intake estimate — causing the learner's Msg `[10]` answer (`"the loop condition?"`) to remain anchored in the previous topic.
   - Root cause: prose brevity constraint (`2–4` sentences) without explicit conversational signposting rules across `reflection-policy.ts` and `buildReflectionConversationGuide`.
   - Minor pedagogical note from `[11]` / `[15]`: using `16` candidates created an accidental `log₂(16) === √16 === 4` ambiguity.
3. **Finding 3 — `"Selected model is at capacity"` Stalled 45s (`1159fd22`, `b96ae597`):**
   - Codex emitted `httpStatusCode: null` with `additionalDetails: "Selected model is at capacity. Please try a different model."`, which missed `isCodexRateLimitNotification` and forced a `45s` wait on both turns.

---

## 4. Implemented Changes (`conversational-reflection-16`) & Verification

- **[`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts#L5-L47):** Bumped `reflectionPolicyVersion` to `"conversational-reflection-16"`; updated broken-logic entry & Rung 2 to start with a **zoom-out learner-led diagnosis** (reflect attempt + observed outcome → invite learner to locate issues before narrowing to one branch); added explicit **conversational signposting** rules under `NATURAL PROSE STYLE` (`2–5` sentences, explicit topic-wrap + transition anchored to learner's code/intake); added guidance to choose unambiguous numerical examples (avoiding `log₂(16) = √16`).
- **[`lib/question-review-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/question-review-policy.ts#L21-L24):** Updated `reviewedCoachingPolicy` so `questionReview` is treated strictly as private investigative context—not a verbatim granular script—entering via broader self-diagnosis first.
- **[`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L165-L210) & [`buildReflectionConversationGuide`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2723-L2815):**
  - Updated `buildReflectionConversationGuide` non-TLE unsolved branch and incomplete opening turns to prioritize learner-led diagnosis before single-branch narrowing, and added explicit conversational-transition signposting guidance.
  - Extended `isCodexRateLimitNotification` & `RateLimitFallbackError` to recognize `"at capacity"` / `"model is overloaded"` / `"try a different model"` (even with `httpStatusCode: null`) and emit `reason: "model-capacity"` for immediate Sol fallback + cooldown.
- **Verification:**
  - Added policy, guide, and `model-capacity` fallback assertions in [`tests/reflection-ux.test.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/reflection-ux.test.ts) and [`tests/agent-traces.test.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/agent-traces.test.ts).
  - `npx tsc --noEmit`: exited `0`.
  - `npm test`: **280 / 280 passed** (`0` failed).
  - `npm run build`: succeeded cleanly.
