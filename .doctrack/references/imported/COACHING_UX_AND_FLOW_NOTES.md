---
type: reference
original_path: "docs/COACHING_UX_AND_FLOW_NOTES.md"
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/claude
---
# Coaching UX & Conversation Flow Notes (2026-11-27)

Follow-up design notes, combined review verification, and implemented fixes from the live `Ransom Note` reflection session (`160326da`, `test` profile `e57ba0e7`).

---

## 1. Combined Review Verification & Corrections

Comparing the original 4-reply notes against the full saved 6-reply session and trace database (`diagnostics.sqlite`) confirmed and corrected the following points:

1. **The missing piece is a handoff, not a mandatory-question rule:**
   - When the learner explicitly asked `"okay what's next?"` on turn 5, the coach asked one concrete counting/exhaustion question about `magazine = "ab"` and `note = "aa"` (`remaining-count`, even though that item was marked `resolved-internally` in `questionReview`), and a one-sentence learner answer closed `checks.approach` as `explained` on reply 6.
   - Older debriefs already tended to over-quiz (not under-quiz), so forcing every `exploring` turn to end in a quiz question is the wrong fix. Instead, when answering a side question or showing a worked example while a baseline check remains open, the coach needs a clear **handoff**: one concrete optional continuation beside the option to finish.
2. **Why `19:43` Reply 5 was lost for ~80 minutes (`783e06a5`):**
   - Pass 1 audit (`2d0cf6f5`) rejected `checks.spaceComplexity` (`inferred` → `open`); Pass 2 audit (`8dbfce81`, `105.3s`) then rejected ONLY an internal bookkeeping mismatch on `surfacedQuestionIds` (`"Keep only remaining-count in surfacedQuestionIds..."`), killing the reply. No automatic retry ran on non-timeout failures, leaving the learner waiting until manual retry at `21:02:42`.
3. **Coach-taught gaps must NOT clear `ready`:**
   - On replies 5, 6, and a subsequent turn, the coach repeatedly attempted to mark `checks.spaceComplexity` as `inferred` (or signal readiness) after supplying the indexed `charAt(i)` space bound itself, burning ~40–60 s per turn on Pass 1 audit rejections.
   - Keeping [`lib/reflection.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts#L279-L285) strict preserves downstream integrity: [`components/progress-view.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/progress-view.tsx#L35-L36) displays `"Understanding explained during reflection"` only when `reflectionStatus === "ready"`.
4. **Why `open` / `needs-practice` and offered optimizations felt invisible:**
   - [`components/agent-activity.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/agent-activity.tsx#L78-L90) and [`lib/agent-activity.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-activity.ts#L214-L215) showed `✓ Activity complete · N steps` beneath each reply.
   - `"Still to discuss"` in [`components/reflection-workspace.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/reflection-workspace.tsx) filtered only `status === "open"`, hiding `needs-practice` topics (such as `spaceComplexity` on replies 2–3), and nothing appeared in the `Conversation` tab while `exploring`.
   - The offered optimization card was gated behind `ready === true`, hiding `"Show an explanation"` / `"Give me a hint"` on reply 2 even though `optimization.status === "offered"` was already saved.
5. **Minor baseline notes:**
   - `pref-conversation` is seeded by default alongside `pref-moving-on` in `lib/learner-memory.ts`, not a learner-specific setting.
   - `tools/question-review-eval.ts` fails its legacy line 75 revision assertion (`1 !== 2`) because [`canReuseFollowUpQuestionReview`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts) intentionally reuses revision `1` when `coverageComplete === true` and the recording is unchanged; both turns still returned `ready` with `0/2` rejected audits.

---

## 2. Implemented Changes

### UI & Progress Clarity
- **Activity disclosure badge ([`lib/agent-activity.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-activity.ts#L214-L215), [`components/agent-activity.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/agent-activity.tsx#L78-L90)):**
  - Renamed succeeded label from `"Activity complete"` to `"View reply activity"` and removed the `<Check />` icon on succeeded activity runs while retaining the spinner when running and `<AlertCircle />` on failed/interrupted/timed-out runs.
- **Optional continuations, `needs-practice` visibility, and offered optimization while `exploring` ([`lib/reflection.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts#L127-L162), [`components/reflection-workspace.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/reflection-workspace.tsx), [`app/globals.css`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/app/globals.css)):**
  - Added [`openReflectionChecks`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts#L137-L162) returning both `open` and `needs-practice` baseline topics with labels and optional continuation prompts.
  - Added a `.reflection-continuations` strip in the `Conversation` pane when `!ready && !closed && !busy && !pending && last`, offering optional clickable topic buttons alongside `"Finish reflection"`, while keeping the green `"Enough context for this debrief"` banner and green `"Move on"` button strictly reserved for `ready`.
  - Surfaced the `.reflection-optimization` card whenever `evaluation?.development?.optimization.status === "offered"` (not yet deferred) even while `exploring`, adjusting copy when `!ready` and calling `onMutate({ action: "complete" })` without `reason: "sufficient"` so [`closeLearning`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/coaching.ts#L96-L131) resolves `"sufficient"` when `ready` and `"manual"` when `exploring` (never throwing `"There is not yet enough evidence"`).
  - Updated Takeaways `"Still to discuss"` to use `openReflectionChecks` so `needs-practice` topics appear too.
- **Progress manual-exit wording ([`app/api/state/route.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/app/api/state/route.ts#L53-L70), [`components/progress-view.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/progress-view.tsx#L34-L56)):**
  - Added `reflectionExplainedChecks` count to `/api/state` `followups` items so manual reflection exits with partial explained topics report `"Finished reflection early; K of 3 topics explained"` instead of `"Moved on manually; understanding check unfinished"`.

### Coaching Policy & Handoff Guidance
- **Per-turn conversation guide & stability ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts), [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts#L26-L29)):**
  - Kept [`validateReflection`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts#L279-L285) `ready` gating strict.
  - Added [`buildReflectionConversationGuide`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts) passing previous check statuses + open/`needs-practice` topics, directing the coach to offer **one concrete optional continuation beside the option to skip and move on** when answering a side question or worked example (without requiring `disposition === "ask-user"`), never marking a coach-taught explanation or bare agreement as `inferred`/`explained`, separating permission to move on from completed checks up front, and keeping check statuses stable when no new evidence arrived for that topic.

### Reliability Fixes
- **Stop failing replies on internal bookkeeping ([`lib/agent-evidence.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-evidence.ts#L134-L135), [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts)):**
  - Updated `evidenceAuditPolicy` (and corrected stale check enum documentation to `open | explained | inferred | needs-practice`) so the auditor audits learner-facing fields and never fails or rejects a reply over `surfacedQuestionIds`, `askedQuestionIds`, or `coachingSelectionNote`.
  - Added [`sanitizeQuestionTrackingIds`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts) to deduplicate and filter invalid/unverified question IDs in code (slicing `turnSurfacedIds` to `<= 6` for `questionReviewSchema`), removing hard `validateOutput` errors on `askedQuestionIds` / `surfacedQuestionIds`.
- **Automatic retry after transient reflection failures ([`lib/agent-retry.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-retry.ts), [`components/workspace.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/workspace.tsx#L1105-L1120)):**
  - Extracted [`shouldAutoRetryReflectError`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-retry.ts) and expanded `runAgent`'s bounded 1× auto-retry (with 1.5 s backoff) beyond timeouts to also recover from transient verification/delivery errors (`"inconsistent response"`, `"could not verify"`, `"did not complete"`, `"did not finish"`, network errors), while never auto-retrying intake, in-flight review, or auth errors.

---

## 3. Verification Results

### Unit & Integration Tests & Build
- Added [`tests/reflection-ux.test.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/reflection-ux.test.ts) and updated [`tests/agent-activity.test.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/agent-activity.test.ts).
- `npm test`: **252 / 252 passed** (`0` failed).
- `npm run typecheck` (`tsc --noEmit`): **0 errors**.
- `npm run build` (`next build`): **succeeded cleanly**.

### Baseline vs. Post-Change Live Evals (Isolated `:memory:` / `.local/*.sqlite`)
| Eval Suite | Baseline (before policy edits) | Post-Change |
| --- | --- | --- |
| `tools/reflection-eval.ts` | **3/3 turns passed** (`exploring → exploring → ready`); **1/4 audits rejected** (`surfacedQuestionIds` on Turn 2); Turn 1–3 model+audit times: `138.3s`, `164.9s`, `41.4s` (`question-review`: `373.5s`) | **3/3 turns passed** (`exploring → exploring → ready`); **0/3 audits rejected**; Turn 1–3 model+audit times: **`37.9s`, `67.7s`, `40.7s`** (`question-review`: **`168.2s`**) |
| `tools/reflection-calibration-eval.ts --effort=low` | **6/8 cases passed**, 2 failed Pass 2 audit (`correct code without learner explanation`, `same claim contradicted by repeated scanning`); **4/10 audits rejected** | **7/7 completed cases passed** (1 timed out at 180s deadline under concurrent run; both previous audit failures passed); **0/7 audits rejected** |
| `tools/question-review-eval.ts` | Turn 1 & Turn 2 both returned `ready`, **0/2 audits rejected**; expected line 75 assertion mismatch (`1 !== 2`) due to `canReuseFollowUpQuestionReview` | *(Intentional reuse behavior unchanged)* |

### Replies 4–6 (Initial 3-Turn Acceptance Replay, [`tools/ransom-note-acceptance.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tools/ransom-note-acceptance.ts))
Replayed read-only clone of attempt `160326da` into `:memory:` across Reply 4 → Reply 5 → Reply 6:
1. **Replies delivered:** `3 / 3` (`reply-4-handoff`: `46.7s`, `reply-5-approach-question`: `50.5s`, `reply-6-approach-explained-space-open`: `128.4s`).
2. **`repliesEndingExploringWithoutContinuation`:** `0 / 3`.
3. **`auditRejectionsPerReply`:** `0.00` (**0 / 3 audits rejected**; `0` Pass 1 rejections claiming `inferred` for `spaceComplexity`).

---

## 4. Follow-Up Review Validation & P1–P3 Fixes (2026-11-28)

Validated every technical finding from the **DuoLeetCode coaching and ratings review** against the codebase, runtime traces, and saved `e57ba0e7` (`test` profile) SQLite DB, and implemented the fixes in P1 → P2 → P3 priority order:

### Validated Review Findings
- **P1 · Rating eligibility ([`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts), [`lib/assessment-completion.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/assessment-completion.ts)):** `gradeAttemptWithAgent` previously selected the first `Accepted` submit (`submits.find`) and ignored `state === "complete"` and `sourceVerification.matches && questionMatches` (whereas `acceptedSubmission` checks the latest submit and source verification); `buildAttemptGradedPayload` trusted `attribution.accepted || jobs.some(...)` and awarded `"applied"` concept outcomes unconditionally; `attributionPolicy` named `String.toCharArray()`; and `drainPendingRatingJobs` slept `15s + 30s` even on deterministic schema/input failures.
- **P1 · Delivery & repair ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts), [`lib/reflection-service.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-service.ts)):** `connect`/`status`/`models` setup ran before `deadline` was computed; fresh-thread fallback revision dropped original `payload`; and audited drafts + issues were lost across retry requests.
- **P2 · Conversation controls ([`components/reflection-workspace.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/reflection-workspace.tsx), [`lib/reflection.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts)):** After the coach confirmed completion (`"Yes—you can finish here..."` or `"You can move on here"`), `Space complexity` remained under `Still to discuss` and beside secondary `Finish reflection` because `spaceComplexity` stayed `open` alongside the saved `count-traversal-storage` revisit; preset clicks cleared unsent `draft` composer text; and preset buttons could appear beneath direct `**Question:**` prompts or beside `.reflection-optimization`.
- **P2 · Question-bank updates & search provenance ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts)):** `canReuseFollowUpQuestionReview` reused complete banks unconditionally on follow-up turns even when new learner explanations arrived or `ask-user` questions remained open; and shared outer `searched` state allowed an abandoned thread's `webSearch` to credit a replacement thread that never searched.
- **P3 · Progress wording, auditor stripping, policy version ([`components/progress-view.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/progress-view.tsx), [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts), [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts)):** Progress labeled combined `explained + inferred` checks as `"topics explained"`; internal question-tracking IDs were still sent in auditor `candidate` and `candidateSchema`; and `reflectionPolicyVersion` remained `"conversational-reflection-10"`.

### Implemented P1–P3 Fixes
- **Rating eligibility & deterministic rubric enforcement ([`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts)):** Added `computeVerifiedSubmissionFacts` reusing `acceptedSubmission`, short-circuiting mismatched sources (`updates: []`, `conceptOutcomes: []`), clamping rubric rows deterministically against `acceptedInTimebox` / `wrongSubmits` / `manualOutsideHelp`, gating `"applied"` concepts to verified rows 2–3, replacing the `toCharArray()` prompt hint with a generic rule, and fast-failing deterministic errors via `isDeterministicRatingError`.
- **Delivery clock, revision context, cross-retry resume, & search provenance ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts), [`lib/types.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/types.ts), [`lib/reflection-service.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-service.ts), [`app/api/agent/route.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/app/api/agent/route.ts)):** Started `deadline` before `connect`/`status`/`models` setup (via `withSetupDeadline`), scoped `threadSearched` per thread, included `originalInput` on fresh-thread revisions, added configurable `activeStreamGraceMs = 30000` + `finalAuditAllowanceMs = 30000`, stripped `askedQuestionIds` / `surfacedQuestionIds` / `coachingSelectionNote` from auditor inputs via `stripInternalAuditFields`, and persisted `pendingDraft` (`resumeFrom` + `onAuditFailed`) across retries for the same `replyTo`.
- **Smart incremental question-bank refresh ([`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts)):** Updated `canReuseFollowUpQuestionReview` with `isMetaReflectionMessage` so retries and pure navigation turns without open `ask-user` questions reuse the saved bank, while substantive learner explanations or open `ask-user` items trigger targeted incremental refresh.
- **Conversation controls, draft preservation, topic prioritization, & Progress wording ([`lib/reflection.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts), [`components/reflection-workspace.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/reflection-workspace.tsx), [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts), [`app/api/state/route.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/app/api/state/route.ts), [`components/progress-view.tsx`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/components/progress-view.tsx), [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts)):** Added `buildReflectionControlsState` to make `Finish reflection` primary once the coach confirms completion and no unanswered topic remains, surface `Revisit the array-copy example` strictly as optional practice, suppress duplicate exit buttons beside `.reflection-optimization` and preset chips beneath direct `**Question:**` prompts, preserve unsent `draft` text on preset clicks, prioritize unanswered topics over saved revisits in `buildReflectionConversationGuide`, label manual reflection progress accurately (`"Finished reflection early; K of 3 topics covered"`), and bumped `reflectionPolicyVersion` to `"conversational-reflection-11"`.

### Additional Verification & Metrics (2026-11-28)
- **Unit & integration tests / typecheck / build:**
  - `npm test` ([tests/skill-ratings-integration.test.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/skill-ratings-integration.test.ts), [tests/agent-traces.test.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/agent-traces.test.ts), [tests/question-review.test.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/question-review.test.ts), [tests/reflection-ux.test.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tests/reflection-ux.test.ts), and full suite): **255 / 255 passed**.
  - `npm run typecheck`: **0 errors**; `npm run build`: **succeeded cleanly**.
- **Isolated `tools/question-review-eval.ts` (`DUO_DATABASE=:memory:`):** **Passed (`pass: true`)** — incremented `revision` `1 → 2`, kept `questions: 5`, refreshed only `1` question (`71.4 s` Turn 2 refresh; `0 / 2` rejected audits).
- **4-turn `Ransom Note` Replies 4–7 replay ([`tools/ransom-note-acceptance.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/tools/ransom-note-acceptance.ts)):**
  - *Run 1 (`task-2547`):* `3 / 4` replies delivered (`184.8 s`, `116.6 s`, `141.3 s`), `0 / 3` rejected audits, `1 / 4` timeout (Reply 7 timed out at `180.0 s` after 2 Astra mid-stream stalls left Sol at 4,082 chars).
  - *Run 2 (`task-2560`):* **`4 / 4` replies delivered** (`251.4 s`, `178.9 s`, `145.5 s`, `82.9 s`), **`0 / 4` rejected audits** (`0` space-inferred rejections), **`0 / 4` timeouts**, **`0 / 4` exploring replies without continuation**, **`3 / 4` explicit finish pairings in prose** (plus Reply 5 offering `"You can also skip the trace and move on now"`), and both Reply 6 and Reply 7 set `finishPrimary = true`, `takeawaysStillToDiscuss = []`, and saved `count-traversal-storage`.
- **Live rating job recovery (`test` profile `e57ba0e7`):** Triggered `POST /api/ratings` `{"action":"retry-drain"}` against the restarted `:4318` server (HTTP `200`). `160326da` moved from `failed` to `complete`, persisting verified `ev:160326da-f816-4e03-9927-ee900c5851b1` (`hashing-prefix` + `arrays-strings` at score `1.0`, `hash-map-set = applied`, `globalMu = 1053 ± 194`, `pendingJobCount = 0`).
