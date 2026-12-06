---
type: reference
original_path: "docs/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md"
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/claude
---
# Pedagogy Research Synthesis & Coaching Redesign Proposal

This document synthesizes cognitive-science, computer-science-education (CSEd), and LLM-tutoring research across our expanded primary-source corpus in [PEDAGOGY_LITERATURE_LIBRARY.md](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/PEDAGOGY_LITERATURE_LIBRARY.md), and proposes a concrete, phased architecture and prompt redesign for DuoLeetCode based on that research and our live findings in [COACHING_SESSION_FINDINGS_2026-11-29.md](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/COACHING_SESSION_FINDINGS_2026-11-29.md).

*(Note: Future model fine-tuning is explicitly out of scope for implementation right now; Section 5.5 only notes how the proposed telemetry naturally prepares clean data for later alignment if desired.)*

---

## Part I — Pedagogy & LLM Tutoring Research Synthesis

For the full **62-entry categorized primary-source bibliography** and subsystem cross-map across all 8 research domains, see [`docs/PEDAGOGY_LITERATURE_LIBRARY.md`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/PEDAGOGY_LITERATURE_LIBRARY.md). Below are the core causal mechanisms that explain what happened in session `79bd617b` and govern our redesign.

### 1. Why Micro-Drilling Backfired: Contingency, Expertise Reversal, & Affect

1. **Contingent Tutoring & Wood's Shift Rule (Wood, Bruner, & Ross, 1976; Wood & Wood, 1996):**
   Effective tutors obey a bidirectional **contingency shift rule**: *increase control/support only when the learner struggles; fade control (shift upward to synthesis/autonomy) immediately when the learner succeeds.* Staying trapped in fill-in-the-blank arithmetic (`[2,?,?,5]` → `[8,?,5]` → `[8,?,?,5]`) across 6 consecutive turns despite repeated right answers directly violated contingency.
2. **The Expertise Reversal Effect (Kalyuga, Ayres, Chandler, & Sweller, 2003) & Cognitive Load Theory (Sweller et al., 1998/2019):**
   Instructional scaffolding that helps a novice (step-by-step micro-guidance, redundant explanations) becomes **ineffective or actively harmful** once a learner already holds relevant schemas—burning working memory on the *redundancy effect*. An intermediate learner who only needed an $O(n)$ pattern nudge experienced 6 micro-steps as patronizing friction.
3. **The Assistance Dilemma (Koedinger & Aleven, 2007), Structuring vs. Problematizing (Reiser, 2004), & VanLehn Granularity (2011):**
   - **Reiser (2004)** warns that excessive **Structuring** causes *lock-in*, stripping agency; healthy scaffolding pairs light **structuring constraints** (*"without extra data structures"*) with **problematizing** (*"can we reach $O(n)$?"*).
   - **VanLehn (2011)** further showed across decades of ITS trials that finer substep conversational granularity ($d \approx 0.76\text{–}0.79$) does **not** systematically outperform clean step-level guidance.
4. **Motivation & Affective Dynamics (Ryan & Deci, 2000; D'Mello & Graesser, 2012; Lepper & Woolverton, 2002):**
   - **Self-Determination Theory:** Over-scaffolding and Turn 9's forced post-`ready` question simultaneously thwart **Autonomy** and signal low perceived **Competence**.
   - **Affective Dynamics:** Confusion is productive only while solvable; prolonged impasses or condescending repetition transition **Flow/Confusion → Frustration → Boredom**, visibly triggering learner impatience on Turn 8 (`"I've had this in mind now for the last 5 turns."`).

### 2. Consolidation, Conceptual Change, & CSEd Metacognition

1. **Productive Failure & Two-Loop Architecture (Kapur, 2008; VanLehn, 2006; Bastani et al., PNAS 2025; Prather et al., ICER 2024):**
   - **Bastani et al. (2025)** proved in a ~1,000-student RCT that unguarded GenAI boosts practice (+48%) while causing a **-17% unassisted exam drop** ("crutch effect"), whereas a guarded tutor (+127% practice) eliminates that harm; **Prather et al. (2024)** documented a matching *"illusion of competence"* in novice programmers.
   - DuoLeetCode's timed IDE solve IS Kapur's un-scaffolded **productive-failure** phase. The reflection coach is the **consolidation Inner Loop** (`VanLehn, 2006`), which succeeds by building directly from the learner's own recorded representations (e.g., `widest-first` + failed `y_1` cutoff) and delegating delayed unassisted re-implementation (`Roediger & Karpicke, 2006`; `Bjork, 1994`; `Corbett & Anderson, 1995`) to the **Outer Loop** (`revisits` and exercises).
2. **Contrasting Cases & Refutation Patterns (Schwartz & Bransford, 1998; Posner et al., 1982):**
   When a learner holds an entrenched intuition (`"y_1 is our floor"`), endless Socratic guessing stalls conceptual change. *Contrasting cases* + concise *refutation* (*acknowledge intuition → show exact anomaly → state plausible replacement*) create a *"time for telling"* that enables accommodation cleanly.
3. **Feedback Level, ICAP Depth, & Algorithmic Control (Hattie & Timperley, 2007; Shute, 2008; Chi & Wylie, 2014; Schoenfeld, 1985; Loksa et al., 2016; Margulieux & Catrambone):**
   - Micro-blank questions trap learners in **Active** (`"4"`, `"left"`) engagement under ICAP ($I > C > A > P$), whereas **Process / Control / Self-Regulation** prompts (*Schoenfeld*, *Loksa*, *Hattie & Timperley*) target the exact strategic decision needed (stepping back from tuning an $O(n^2)$ guard to searching for an $O(n)$ pattern) and trigger **Constructive** self-explanation (`Chi et al., 1994`).

### 3. LLM Tutor Architecture, Prompt Density, & Formatting Engineering

1. **Pedagogical Decision-Making Before Prose — *Bridge* (Wang & Demszky, NAACL 2024), *MathDial* (Macina et al., 2023), *Graesser EMT* (1995), & *Verify-Then-Generate* (Daheim et al., EMNLP 2024):**
   - **Bridge:** Explicitly inferring `(A) learner error/state`, `(B) remediation strategy`, and `(C) intention` prior to writing boosted GPT-4 preference by **+76%**, while context-insensitive pre-decisions *degraded* quality by **-97%** (exactly what happened when stale `conversationGuide` forced Turn 9's override).
   - **Daheim et al. (2024):** Verify/localize errors *once* upstream before generation rather than re-running heavy 3-stage verification (`question-review`, `30–92s`) on every short follow-up turn.
   - **Graesser et al. (1995):** Follow the naturalistic **Pump → Hint → Prompt → Assertion** move progression rather than defaulting to restrictive `Prompt` fill-in-the-blanks.
2. **Prompt Overload, Long-Context Decay, & JSON Format Tax (Harada et al., ICLR 2025; Liu et al., TACL 2024; Levy et al., ACL 2024; Tam et al., EMNLP 2024):**
   - **Curse of Instructions (`Harada et al., 2025`):** Simultaneous compliance decays exponentially ($\approx p^N$) as instruction count $N$ grows, explaining why our `23.8 KB` accumulated prompt stack misfires under complex interactions.
   - **Same Task, More Tokens (`Levy et al., 2024`) & Lost in the Middle (`Liu et al., 2024`):** Reasoning degrades as input tokens bloat (`56.7k` tokens on Turn 9!) and middle-context rules get ignored.
   - **Let Me Speak Freely (`Tam et al., 2024`):** Strict JSON schemas degrade multi-step reasoning, placing classification keys before prose harms quality, and two-step **`NL-to-Format`** decoupling restores performance.
3. **Evaluation & Future Alignment (LearnLM, Kestin et al. 2025, CodeAid 2024, CS50 Duck 2024, MRBench 2025, MathTutorBench 2025, Sonkar 2024, Scarlatos 2025):**
   - Domain correctness $\neq$ tutoring skill; evaluating and later aligning tutors via **LearnLM / MRBench** multi-dimensional rubrics and **DPO** over chosen/rejected tutoring moves (`Sonkar, 2024`; `Scarlatos, 2025`) outperforms SFT alone.

---

## Part II — Proposed Architecture & Design Changes for DuoLeetCode

Grounded in these findings and session `79bd617b`, here is a 5-pillar redesign of the reflection coaching pipeline.

### Pillar 1 — Decouple Live Tutoring from Structured Bookkeeping & Evidence Refresh

Split what is currently one heavy synchronous loop ([`reflect`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2687-L2890)) into distinct, single-responsibility steps aligned with *Bridge*, *Verify-Then-Generate*, and *Tam et al.* (`NL-to-Format`):

| Responsibility | Current Coupling | Proposed Design |
| --- | --- | --- |
| **Upstream Error Localization (`question-review`)** | Re-run synchronously (`30–92s`) before coach starts on nearly every non-meta reply via [`canReuseFollowUpQuestionReview`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2647-L2685) | Run once during `stage=preparation` (*Daheim et al.* verify-then-generate); reuse the immutable-recording bank across normal debrief turns (refreshing only asynchronously or on new recording/help events) |
| **Live Coach Reply** (synchronous, user-waiting) | Must output full `20.8 KB` [`reflectionOutputSchema`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts#L105-L122) + `**Question:**` template (`48–183s`) | **Minimal "Bridge Decision + Prose" output (~1 KB):** `{ learnerState, knowledgeType, learnerAffect, currentRung, pedagogicalMove, focusSeq, readyToClose, message }` — decision precedes prose cleanly per *Bridge* + *Tam et al.* |
| **Bookkeeping & Takeaways** (`checks`, `evaluation`, `development`, `revisits`, `exercise`) | Coupled inside every conversational turn; hidden revisit typo stalled Turn 7 (`254.8s`) | **Async / Post-Turn `NL-to-Format` Extractor:** Reads the delivered reply + conversation to maintain [`checks` / `evaluation` / `development`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-development.ts#L90-L104) strictly and validate citations without blocking chat |

**Expected impact:** Eliminates the per-turn 30–92s `question-review` tax, trims token bloat, frees prose from template walls, and prevents hidden-ledger rejections from delaying or breaking live chat.

---

### Pillar 2 — Expertise-, KLI-, & Affect-Adaptive 4-Rung Ladder (+ Refutation Pivots)

Replace our unqualified `"ONE concrete leading question on a tiny example"` mandate across [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts), [`lib/reflection-development.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-development.ts), and [`buildReflectionConversationGuide`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts#L2506) with a **contingent 4-rung algorithmic ladder** tuned by **Expertise Reversal** (*Kalyuga et al.*), **KLI Dependency** (*Koedinger et al.*), **Graesser's `Pump → Hint → Prompt → Assertion`**, and **Schwartz & Bransford's Contrasting Cases**:

1. **Adaptive Entry Altitude (Expertise + KLI Calibration):**
   - Use `priorFamiliarity`, DuoLeetCode's recorded skill baseline, and attempt verdict/problem stage (*Loksa / Schoenfeld*) to pick entry rung:
     - **Intermediate / TLE / Suboptimal Heuristic:** Start at **Rung 1** (Control/Strategy).
     - **Novice / Blocked on Correctness (`WA`/Incomplete):** Start at **Rung 2** (with 2–3 named subgoals per *Margulieux & Catrambone*) or a **faded concrete example** (*Renkl & Atkinson*) only when mechanics are genuinely unclear.
     - **Syntax / Minor API Slip (`KLI` Fluency):** Brief clarification + Outer-Loop note; skip Socratic interrogation.

2. **The 4 Algorithmic Coaching Rungs (`Pump → Hint → Prompt → Assertion`):**
   - **Rung 1 — Constraint-Framed Strategy *(Default Entry on TLE / Optimization)*:** Light Reiser **structuring** + **problematizing** (*"Without extra data structures, is there a strategy that lowers this to $O(n)$?"*). High *ICAP Constructive* ceiling.
   - **Rung 2 — Invariant / Subgoal Focus *(Hint)*:** Anchor on the learner's own attempt (*"You already start from the widest pair—what bounds every narrower partner of the shorter wall?"*).
   - **Rung 3 — Concrete Micro-Example *(Prompt — Fallback Only)*:** Minimal trace (`[2, ?, ?, 5]`) **only** on stall/miss at Rung 1–2, explicit hint request, or localized bug.
   - **Rung 4 — Contrasting-Case Refutation & Direct Consolidation *(Assertion)*:** When facing a sticky misconception (e.g., `"y_1 is a floor"`) or 2 failed Rung-3 probes, use one concise **contrasting case + 3-beat refutation** (*acknowledge intuition → show anomaly → state replacement model*), creating a *Schwartz & Bransford "time for telling"*, then pivot up or close cleanly.

3. **Explicit Transition, Affect, & Feedback Rules:**
   - **Wood's Shift Rule + Anti-Loop Cap:** Every success at Rung 3 **must fade upward** to Rung 2/1 within 1–2 turns (*"Now put that together—what's the full $O(n)$ pass?"*). Hard cap: **$\le 2$ consecutive turns** at Rung 3.
   - **Affect / Autonomy De-escalation (`learnerAffect`):** Monitor `engaged | productive-confusion | frustrated-impatient` (*D'Mello & Graesser*; *Ryan & Deci*). On `frustrated-impatient` (e.g., learner already states the loop or says they had it 5 turns ago), skip all remaining micro-probes, give Process-level validation (*Hattie & Timperley*), offer at most one brief conceptual note, and close (`readyToClose: true`).
   - **Inner-Loop vs. Outer-Loop Separation (`VanLehn`; `Roediger & Karpicke`; `Bastani`):** Once conceptual procedure + complexity are articulated in chat, save *"reconstruct the formal inequality / code the repair from memory"* as delayed **Outer-Loop** retrieval practice (`revisits` / exercise) rather than holding `approach` hostage for formal proofs.

---

### Pillar 3 — Remove Surface Formatting Mandates & Narrow the Synchronous Auditor

1. **Retire the rigid `**Question:**` formatting rule:** Drop *"and a distinct **Question** paragraph"* from [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts#L40). Aim for natural *INSPIRE*-aligned mentor prose (2–4 sentences, Process/Control feedback, no filler Self-praise).
2. **Narrow synchronous [`evidenceAuditPolicy`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agent-evidence.ts#L130-L135):**
   - Keep schema, citation, and ledger invariants strictly on the **Bookkeeping Extractor** (`validateReflection`).
   - Limit synchronous live-reply verification purely to **factual / code-recording accuracy** (or skip synchronous LLM audit when no unverified technical/recording claims are made), **never** letting an auditor enforce conversational style or override `ready` closure.

---

### Pillar 4 — Enforce an Explicit Instruction Budget (`~24 KB → ~4 KB`, $\le 10$ Core Rules)

Guided by **Curse of Instructions** ($\approx p^N$, *Harada et al., 2025*), **Lost in the Middle** (*Liu et al., 2024*), and **Same Task, More Tokens** (*Levy et al., 2024*):
- Compress Live Tutor system instructions from `23.8 KB` down to **`~4–5 KB`** containing **$\le 8\text{–}10$ non-overlapping core rules** organized in 4 *LearnLM*-style blocks: *(1) Role & Process Feedback Tone*, *(2) 4-Rung Ladder + Wood's Shift Rule*, *(3) Grounding & Affect/Closure Respect*, *(4) Dynamic Turn Brief*.
- **Trim context payload bloat:** Remove stale `25.8 KB` `previousEvaluation` dumps and repetitive full histories from the live tutor context, placing current attempt summary + `latestUserMessage` at the high-attention prompt boundaries (`beginning` and `end`).
- Keep all ledger/development rules (`developmentPolicy`) inside the separate **Bookkeeping Extractor**.

---

### Pillar 5 — Offline Pedagogical Eval Harness & Future Alignment Readiness

1. **Multi-Turn Pedagogical Eval Rubric (LearnLM + MRBench + MathTutorBench aligned, scored 1–5 + failure flags):**
   1. *ICAP Depth:* Does the turn elicit Constructive/Interactive explanation rather than 1-word Active compliance?
   2. *Altitude & Contingency Calibration:* Appropriate entry rung + prompt upward fading after success (or rapid refutation + de-escalation on frustration)?
   3. *Feedback Quality (Hattie & Timperley / Shute):* Process/Control-targeted, concise, nonevaluative, low extraneous load?
   4. *No Premature Answer Leak:* Preserves genuine learner generation without creating an unassisted "crutch".
   5. *Technical & Recording Accuracy:* Zero contradicted attempt/language facts.
   6. *Autonomy & Clean Closure:* Honors readiness, partial manual exits, and wrap-up without contradicting itself.
2. **Golden Replay Cases:** Replay `79bd617b` (`Container With Most Water` TLE + cutoff) and `160326da` (`Ransom Note`) end-to-end in `tools/` asserting `turns_to_insight <= 3`, `consecutive_micro_turns <= 2`, `0` post-`ready` forced questions, and reduced turn latency.
3. **Zero-Waste Path to Future Fine-Tuning (Deferred Execution):** Logging `{ compact_state, bridge_decision (state, knowledgeType, affect, rung, move), message, rubric_scores, learner_outcome }` builds a native *Bridge* + *MathDial* + *Scarlatos LLMKT* preference dataset cleanly whenever DuoLeetCode moves to training specialized tutor models.

---

## Part III — Phased Rollout Roadmap

| Phase | Scope | Risk / Effort | Primary Expected Win |
| --- | --- | --- | --- |
| **Phase 0 *(Done)*** | Fix stale `conversationGuide` vs. `status="ready"` audit override (`conversational-reflection-13`) | Shipped & verified (`258/258` + `24/24`) | Stops Turn-9-style forced questions on `ready` turns |
| **Phase 1 — Ladder, Prompt Budget & Reuse Win *(Done — `conversational-reflection-14`)*** | Implement Expertise/Affect 4-Rung Ladder + Wood's Shift Rule + Contrasting-Case Refutations; drop `**Question:**` mandate; enforce compact live rules; narrow auditor to factual checks; cache `questionReview` across normal debrief turns | Shipped & verified | Eliminates 6-turn micro-grilling; cuts `30–92s` per-turn `question-review` tax |
| **Phase 2 — Decoupled Tutor vs. Bookkeeper** | Split `reflect` into fast Live Tutor (*Bridge* header + natural prose, streamable) and Async `NL-to-Format` Bookkeeping Extractor (`checks` / `evaluation` / `development`) | Medium effort (touches [`lib/agents.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/agents.ts) & [`lib/reflection-service.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-service.ts)) | Eliminates `20.8 KB` schema reasoning tax and Turn-7 hidden-metadata blocking |
| **Phase 3 — Pedagogical Eval Harness** | Add 6-dimension multi-turn eval harness in `tools/` replaying `79bd617b` & `160326da` | Medium effort | Objective quality, turn-count, and latency gating across models/prompts |
