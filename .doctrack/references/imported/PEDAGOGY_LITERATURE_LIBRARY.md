---
type: reference
original_path: "docs/PEDAGOGY_LITERATURE_LIBRARY.md"
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/claude
---
# Pedagogy & AI-Tutoring Literature Library

A categorized primary-source reference library grounding DuoLeetCode's coaching, assessment debriefs, spaced follow-ups, and prompt/system engineering in peer-reviewed learning sciences, cognitive psychology, computer science education (CSEd), and LLM-tutoring research.

Companion documents:
- Session findings post-mortem: [`docs/COACHING_SESSION_FINDINGS_2026-11-29.md`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/COACHING_SESSION_FINDINGS_2026-11-29.md)
- Research synthesis & redesign proposal: [`docs/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/docs/PEDAGOGY_RESEARCH_AND_DESIGN_PROPOSAL.md)

---

## Top-Level Category Map & Coverage Table

| # | Category | Core Question Answered for DuoLeetCode | Primary Systems Governed |
| --- | --- | --- | --- |
| **1** | Human Tutoring, Dialogue Mechanics & ITS | How do expert human tutors structure multi-turn dialogues, moves, and granularity? | Live reflection dialogue loop, inner/outer loop boundary |
| **2** | Cognitive Load, Expertise & Memory Science | Why does heavy scaffolding backfire for non-novices, and how should retrieval practice work? | Entry altitude, fading worked examples, delayed implementation practice |
| **3** | Scaffolding, Engagement & Formative Feedback | When to step in vs. pull back, and what level of feedback shifts reasoning? | 4-rung altitude ladder, Wood's shift rule, process/self-regulation feedback |
| **4** | Conceptual Change, Misconceptions & Productive Failure | How do we dismantle wrong mental models built during timed attempts? | Contrasting-case refutations, TLE/WA consolidation phase |
| **5** | Motivation, Affect & Skill Acquisition Modeling | How do autonomy, competence, and confusion vs. frustration govern exit and skill tracking? | Affect/frustration de-escalation, `ready` closure, skill rating & revisits |
| **6** | Algorithmic Problem Solving & CSEd | How do programmers reason, form subgoals, and avoid GenAI illusions of competence? | Control/heuristic prompts, subgoal naming, guardrails against passive crunches |
| **7** | Empirical LLM Tutors, Dialogue Policies & Benchmarks | Which multi-agent tutor architectures and training/eval rubrics actually improve learning? | *Bridge* decision-before-reply, verify-then-generate, eval & future DPO readiness |
| **8** | LLM Prompting, Context Length & Format Constraints | Why do bloated system instructions, long contexts, and strict JSON hurt tutoring quality? | Instruction rule budget ($\le 8\text{–}10$), decoupled bookkeeping, U-curve ordering |

---

## Category 1 — Human Tutoring, Dialogue Mechanics & Intelligent Tutoring Systems (ITS)

1. **Bloom, B. S. (1984).** *The 2 Sigma Problem: The Search for Methods of Group Instruction as Effective as One-to-One Tutoring.* **Educational Researcher**, 13(6), 4–16.
   - **Core Finding:** Students receiving 1:1 human tutoring paired with mastery learning outperformed conventional classroom controls by roughly two standard deviations, posing the foundational scalability challenge for automated tutors.
   - **DuoLeetCode Application:** Frames DuoLeetCode's goal: approximate 1:1 expert algorithmic coaching via structured problem-solving cycles rather than generic Q&A chat.

2. **Merrill, D. C., Reiser, B. J., Ranney, M., & Trafton, J. (1992)** *(and Merrill, Reiser, Merrill, & Landes, 1995).* *Effective Tutoring Techniques: A Comparison of Human Tutors and Intelligent Tutoring Systems.* **Journal of the Learning Sciences**.
   - **Core Finding:** Observational studies of human tutors teaching LISP programming showed experts preserve learner control and avoid micromanaging every line, intervening gently only at conceptual impasses.
   - **DuoLeetCode Application:** Directly warns against micromanaging competent learners line-by-line (e.g., Turns 3–8 in `79bd617b`) when a lighter strategic nudge preserves agency.

3. **Graesser, A. C., Person, N. K., & Magliano, J. P. (1995).** *Collaborative Dialogue Patterns in Naturalistic One-to-One Tutoring.* **Applied Cognitive Psychology**. *(Formalized in AutoTutor Expectation & Misconception Tailored [EMT] dialogue.)*
   - **Core Finding:** Identified the recurring **5-step tutoring frame** (pose question → learner attempts → brief feedback → multi-turn EMT dialogue → verify understanding) and the canonical graduated sequence of conversational moves: **Pump → Hint → Prompt → Assertion**.
   - **DuoLeetCode Application:** Gives the live tutor an explicit fallback escalation grammar (`Pump` open recall first → `Hint` directional clue → constrained `Prompt` only if stuck → concise `Assertion` + check) instead of jumping straight to fill-in-the-blank prompts.

4. **Chi, M. T. H., Siler, S. A., Jeong, H., Yamauchi, T., & Hausmann, R. G. (2001).** *Learning from Human Tutoring.* **Cognitive Science**, 25(4), 471–533.
   - **Core Finding:** Learning gains in human tutoring come chiefly from interactive prompting that elicits learner knowledge construction and self-explanation, not from extended tutor lecturing—even when content coverage is held equal.
   - **DuoLeetCode Application:** Keeps reflection replies crisp (2–4 sentences) and centers questions on getting the learner to articulate invariants and trade-offs.

5. **Lepper, M. R., & Woolverton, M. (2002).** *The Wisdom of Practice: Lessons Learned from the Study of Highly Effective Tutors.* In J. Aronson (Ed.), *Improving Academic Achievement* (pp. 135–158), Academic Press.
   - **Core Finding:** Distilled expert human tutor behavior into the **INSPIRE** framework: **I**ntelligent, **N**urturant (rapport/empathy), **S**ocratic, **P**rogressive (calibrated difficulty progression), **I**ndirect (non-punitive error handling), **R**eflective, **E**ncouraging.
   - **DuoLeetCode Application:** Balances Socratic inquiry with warmth (`Nurturant` + `Indirect`) so failed submissions (`TLE`/`WA`) feel analytical rather than adversarial.

6. **VanLehn, K. (2006).** *The Behavior of Tutoring Systems.* **International Journal of Artificial Intelligence in Education (IJAIED)**, 16(3), 227–265.
   - **Core Finding:** Defined the two-loop ITS architecture: the **Outer Loop** selects the next task/problem from global student modeling, while the **Inner Loop** provides step-level hints, error feedback, and local competence updates inside a single task.
   - **DuoLeetCode Application:** Clarifies boundaries cleanly: reflection chat is the **Inner Loop** for conceptual consolidation, whereas [`revisits`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-development.ts#L150-L181), exercises, prescriptions, and skill ratings belong in the **Outer Loop**.

7. **VanLehn, K. (2011).** *The Relative Effectiveness of Human Tutoring, Intelligent Tutoring Systems, and Other Tutoring Systems.* **Educational Psychologist**.
   - **Core Finding:** Meta-analysis across interaction granularities (answer-based, step-based, substep/dialogue-based) found step-based ITS ($d \approx 0.76$) and human tutoring ($d \approx 0.79$) nearly equal—and finer substep conversational granularity did not systematically beat well-calibrated step-level guidance.
   - **DuoLeetCode Application:** Empirical caution against over-fragmenting coaching into substep arithmetic drills when plan/step-level strategic coaching is cleaner and just as effective.

---

## Category 2 — Cognitive Load, Expertise Adaptation & Memory / Retrieval Science

8. **Sweller, J., van Merriënboer, J. J. G., & Paas, F. (1998; retrospective 2019).** *Cognitive Architecture and Instructional Design* & *20 Years Later.* **Educational Psychology Review**.
   - **Core Finding:** Established **Cognitive Load Theory (CLT)** dividing working-memory demand into *intrinsic* load (task complexity), *extraneous* load (poor formatting, redundant/bloated text), and *germane* load (schema construction).
   - **DuoLeetCode Application:** Long multi-paragraph explanations or repetitive worksheet probes increase extraneous load rather than germane learning.

9. **Kalyuga, S., Ayres, P., Chandler, P., & Sweller, J. (2003).** *The Expertise Reversal Effect.* **Educational Psychologist**, 38(1), 23–31.
   - **Core Finding:** Scaffolds, worked steps, and detailed guidance that boost novice learning lose effectiveness—and **actively degrade** outcomes—for more experienced learners because processing already-mastered schemas consumes working memory via the *redundancy effect*.
   - **DuoLeetCode Application:** Directly explains the Turn 2–8 friction in `79bd617b` and justifies adapting initial coaching altitude to `priorFamiliarity`, skill ratings, and verdict signals (`TLE` optimization vs. complete conceptual impasse).

10. **Renkl, A., & Atkinson, R. K. (e.g., Renkl et al., 2002; Atkinson, Renkl, & Merrill, 2003).** *Faded Worked Examples.*
    - **Core Finding:** Systematically fading steps out of worked examples (full example → partially faded → independent problem solving) smooths the transition from observation to independent generation without spiking extraneous load.
    - **DuoLeetCode Application:** Guides how Rung-3 fallback examples should fade upward into learner-completed synthesis rather than trapping the learner at micro-blank filling.

11. **Slamecka, N. J., & Graf, P. (1978).** *The Generation Effect: Delineation of a Phenomenon.* **Journal of Experimental Psychology: Human Learning and Memory**.
    - **Core Finding:** Learners remember and understand target concepts significantly better when they actively generate an answer or rule themselves rather than reading a pre-supplied statement.
    - **DuoLeetCode Application:** Supports letting the learner formulate the $O(n)$ strategy at Rung 1/2 before explaining edge cases or formalizing notation.

12. **Bjork, R. A. (1994).** *Desirable Difficulties in Learning.* *(Spacing, interleaving, and active generation).*
    - **Core Finding:** Introducing bounded cognitive friction—spacing practice over time, interleaving approaches, and requiring active generation—slows immediate ease but strongly improves durable retention and transfer.
    - **DuoLeetCode Application:** Separates easy conversational insight (chat) from desirable-difficulty verification later (re-implementing an optimal loop from memory on an Outer-Loop revisit).

13. **Roediger, H. L., III, & Karpicke, J. D. (2006).** *Test-Enhanced Learning: Taking Memory Tests Improves Long-Term Retention* (**Psychological Science**) & *The Power of Testing Memory* (**Perspectives on Psychological Science**).
    - **Core Finding:** Delayed active retrieval practice produces far stronger long-term retention than repeated restudying, even without immediate corrective elaboration.
    - **DuoLeetCode Application:** Validates saving conceptual invariants and unimplemented repairs (`endpoint-bound`, `implement-inward-pass`) as delayed **Outer-Loop** retrieval exercises instead of over-drilling them immediately in chat.

---

## Category 3 — Scaffolding, Active Cognitive Engagement & Formative Feedback

14. **Wood, D., Bruner, J. S., & Ross, G. (1976) / Wood, D., & Wood, H. (1996).** *Contingent Tutoring & The Shift Rule.*
    - **Core Finding:** Operationalized effective tutoring via bidirectional contingency: **increase control/help when the learner struggles; fade help (reduce control) immediately after learner success.**
    - **DuoLeetCode Application:** Core state-transition rule for moving up and down our 4-rung altitude ladder.

15. **Collins, A., Brown, J. S., & Newman, S. E. (1989).** *Cognitive Apprenticeship: Teaching the Crafts of Reading, Mathematics, and Writing.* In L. B. Resnick (Ed.), *Knowing, Learning, and Instruction* (pp. 453–494), Lawrence Erlbaum Associates.
    - **Core Finding:** Framed six mechanisms for making expert cognitive workflows visible: **Modeling, Coaching, Scaffolding, Fading, Articulation, and Reflection**.
    - **DuoLeetCode Application:** Directly matches DuoLeetCode's replay-grounded reflection workspace (`Articulation` + `Reflection` over recorded solving episodes, backed by `Coaching`, `Scaffolding`, and `Fading`).

16. **Chi, M. T. H., De Leeuw, N., Chiu, M. H., & LaVancher, C. (1994).** *Eliciting Self-Explanation Improves Understanding.* **Cognitive Science**, 18(3), 439–477.
    - **Core Finding:** Prompting learners to explain *why* steps work yields superior mental-model construction and far transfer (**Self-Explanation Effect**).
    - **DuoLeetCode Application:** Explains why asking *"why is it safe to discard that wall?"* teaches more than *"how much water does (100, 5) hold?"*

17. **Reiser, B. J. (2004).** *Scaffolding Complex Learning: The Mechanisms of Structuring and Problematizing Student Work.* **Journal of the Learning Sciences**.
    - **Core Finding:** Scaffolds operate through **Structuring** (constraining problem space/load—which causes "lock-in" when overdone) and **Problematizing** (foregrounding the crucial conceptual tension so learners engage deeply with it).
    - **DuoLeetCode Application:** Explains why constraint-framed strategic questions (`no extra data structures` + `O(n) target`) outperform prescriptive sub-step chains.

18. **Koedinger, K. R., & Aleven, V. (2007).** *Exploring the Assistance Dilemma in Experiments with Cognitive Tutors.* **Educational Psychology Review**.
    - **Core Finding:** Formulated the trade-off between **assistance giving** (reducing frustration and wheel-spinning) and **assistance withholding** (preserving deep generation and independent transfer).
    - **DuoLeetCode Application:** Frames when the coach should withhold details (Rung 1/2 open optimization) vs. provide a concrete example or explanation (Rung 3/4).

19. **Hattie, J., & Timperley, H. (2007).** *The Power of Feedback.* **Review of Educational Research**, 77(1), 81–112.
    - **Core Finding:** Effective feedback answers **Feed Up** (goal), **Feed Back** (current progress), and **Feed Forward** (next step) at the **Process** and **Self-Regulation** levels—whereas generic **Self** praise is weak.
    - **DuoLeetCode Application:** Shapes every coach turn: validate what is sound in the learner's **process** (*"starting from widest pairs gives a saved area to beat"*), clarify where a guard breaks, and feed forward cleanly.

20. **Shute, V. J. (2008).** *Focus on Formative Feedback.* **Review of Educational Research**, 78(1), 153–189.
    - **Core Finding:** Formative feedback works best when **nonevaluative, supportive, timely, and specific**, adapting directive explanations (for novices/high load) vs. facilitative hints (for higher-knowledge learners).
    - **DuoLeetCode Application:** Guards tone (`nonevaluative`, concise) and validates calibration of facilitative vs. directive responses.

21. **Chi, M. T. H., & Wylie, R. (2014).** *The ICAP Framework: Linking Cognitive Engagement to Active Learning Outcomes.* **Educational Psychologist**.
    - **Core Finding:** Ranks cognitive engagement modes by depth of learning: **Interactive > Constructive > Active > Passive**.
    - **DuoLeetCode Application:** Evaluates prompt quality: questions yielding 1-word arithmetic answers (`"4"`, `"left"`) keep learners at **Active**, whereas constraint-based design questions move them into **Constructive** and **Interactive**.

---

## Category 4 — Conceptual Change, Misconception Remediation & Productive Failure

22. **Posner, G. J., Strike, K. A., Hewson, P. W., & Gertzog, W. A. (1982).** *Accommodation of a Scientific Conception: Toward a Theory of Conceptual Change.* **Science Education**.
    - **Core Finding:** Replacing an entrenched naive intuition (*accommodation*) requires first surfacing an anomaly where the old model fails, then making the replacement concept **Intelligible**, **Plausible**, and **Fruitful**.
    - **DuoLeetCode Application:** Directly shapes how the coach treats flawed invariants (like stopping a scan when `width < leftHeight` or believing `y_1` is always the container ceiling).

23. **Schwartz, D. L., & Bransford, J. D. (1998).** *A Time for Telling.* **Cognition and Instruction**.
    - **Core Finding:** Exploring **Contrasting Cases** prior to instruction builds differentiated perception (**Preparation for Future Learning / PFL**), making a concise expert explanation deeply meaningful—often far better than either premature lecturing or endless unguided guessing.
    - **DuoLeetCode Application:** Justifies showing a compact contrasting pair (e.g., where a heuristic breaks vs. holds) as a fast pivot into brief explanation rather than spending 5 turns extracting one fact by brute Socratic force.

24. **Kapur, M. (2008).** *Productive Failure.* **Cognition and Instruction**.
    - **Core Finding:** Un-scaffolded initial generation—even when resulting in wrong or timed-out solutions—primes prior knowledge so that subsequent **consolidation built on the learner's own representations** produces superior transfer.
    - **DuoLeetCode Application:** Frames DuoLeetCode's two-phase loop: the timed IDE attempt is **Productive Failure**, and reflection coaching is **Consolidation** anchored in the learner's recorded code/scans.

25. **Refutation Text Research (Conceptual Change Literature).**
    - **Core Finding:** Directly dismantling misconceptions works best via three explicit beats: (1) acknowledge the intuitive belief, (2) explicitly refute where it fails, and (3) explain the sound replacement model clearly.
    - **DuoLeetCode Application:** Gives a concise, respectful template for Rung-4 corrections without lecturing.

---

## Category 5 — Motivation, Affective Dynamics & Skill Acquisition Modeling

26. **Ryan, R. M., & Deci, E. L. (2000).** *Self-Determination Theory and the Facilitation of Intrinsic Motivation, Social Development, and Well-Being.* **American Psychologist**, 55(1), 68–78.
    - **Core Finding:** Sustained intrinsic motivation requires satisfying **Autonomy** (volitional choice), **Competence** (optimal challenge and mastery feedback), and **Relatedness** (supportive alliance).
    - **DuoLeetCode Application:** Directly explains why Turn 9's forced post-`ready` question and Turn 2–8 baby-stepping harmed motivation: they stripped **Autonomy** and signaled low perceived **Competence**.

27. **D'Mello, S., & Graesser, A. (2012).** *Dynamics of Affective States During Complex Learning.* **Learning and Instruction**, 22(2), 145–157.
    - **Core Finding:** Mapped the affective cycle of deep learning: **Engagement/Flow → Cognitive Disequilibrium (Confusion) → Frustration → Boredom**. Confusion helps learning when productively resolved, whereas prolonged impasses or condescending repetition push learners into frustration and disengagement.
    - **DuoLeetCode Application:** Supports tracking `learnerAffect` (`engaged | productive-confusion | frustrated-impatient`) before choosing the next move, enabling immediate shift-up/consolidation when frustration or impatience surfaces (as on message `[16]` of `79bd617b`).

28. **Ericsson, K. A., Krampe, R. T., & Tesch-Römer, C. (1993).** *The Role of Deliberate Practice in the Acquisition of Expert Performance.* **Psychological Review**, 100(3), 363–406.
    - **Core Finding:** Expertise is built through **Deliberate Practice**: targeted tasks stretching just past current capability, informative feedback, reflection, and focused re-execution.
    - **DuoLeetCode Application:** Aligns problem selection, post-attempt debriefing, and targeted revisit exercises.

29. **Corbett, A. T., & Anderson, J. R. (1995).** *Knowledge Tracing: Modeling the Acquisition of Procedural Knowledge.* **User Modeling and User-Adapted Interaction (UMUAI)**, 4(4), 253–278.
    - **Core Finding:** Formulated **Bayesian Knowledge Tracing (BKT)** in the ACT Programming Tutor, treating mastery of each procedural rule/skill as a latent variable updated from noisy performance evidence.
    - **DuoLeetCode Application:** Theoretical ancestor of DuoLeetCode's skill-rating + revisit-tracking Outer Loop ([`lib/rating-worker.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/rating-worker.ts)), reinforcing why unverified verbal walkthroughs should update Outer-Loop implementation revisits separately from verified submissions.

30. **Koedinger, K. R., Corbett, A. T., & Perfetti, C. (2012).** *The Knowledge-Learning-Instruction (KLI) Framework: Bridging the Science-Practice Chasm to Enhance Robust Student Learning.* **Cognitive Science**, 36(5), 757–798.
    - **Core Finding:** Established the **KLI Dependency**: memory/fluency facts, induction/refinement skills, and conceptual understanding/sense-making require distinct instructional techniques—there is no single universal tutoring style.
    - **DuoLeetCode Application:** Distinguishes gap types cleanly: a **syntax/API slip** gets brief clarity/outer-loop practice, a **complexity reasoning gap** gets a prediction question, and an **algorithmic bottleneck (`TLE`)** gets strategic reframing.

---

## Category 6 — Algorithmic Problem Solving & Computer Science Education (CSEd)

31. **Pólya, G. (1945).** *How to Solve It: A New Aspect of Mathematical Method.* Princeton University Press.
    - **Core Finding:** Classic 4-phase heuristic cycle: (1) Understand the problem, (2) Devise a plan, (3) Carry out the plan, (4) **Look back** (verify invariants, reflect on efficiency and alternative paths).
    - **DuoLeetCode Application:** Intellectual backbone of DuoLeetCode's post-submission "Look back" reflection phase.

32. **Schoenfeld, A. H. (1985).** *Mathematical Problem Solving.* Academic Press.
    - **Core Finding:** Problem-solving success depends on **Resources**, **Heuristics**, **Control** (metacognitive monitoring—knowing when to abandon a fruitless tactical direction), and **Beliefs**.
    - **DuoLeetCode Application:** Explains why coaching `TLE` + broken `y_1` pruning is a **Control/Heuristic** moment (*step back from optimizing an $O(n^2)$ loop to ask what $O(n)$ pattern works*), not a syntax bug.

33. **Soloway, E. (1986).** *Learning to Program = Learning to Construct Mechanisms and Explanations.* **Communications of the ACM (CACM)**.
    - **Core Finding:** Novices struggle mainly with composing and coordinating **programming plans** and explaining program mechanisms, rather than raw syntax.
    - **DuoLeetCode Application:** Guides coaching focus toward algorithmic plans/invariants rather than line-by-line trivialities.

34. **Robins, A., Rountree, J., & Rountree, N. (2003).** *Learning and Teaching Programming: A Review and Discussion.* **Computer Science Education**.
    - **Core Finding:** Comprehensive three-decade synthesis distinguishing effective vs. ineffective novice mental models, fragile knowledge, and planning gaps.
    - **DuoLeetCode Application:** Grounds realistic expectations about novice debugging vs. intermediate algorithmic refactoring.

35. **Margulieux, L., & Catrambone, R.** *(Subgoal Learning in Programming).*
    - **Core Finding:** Labeling meaningful **functional subgoals** paired with targeted self-explanation accelerates procedural transfer—whereas stacking excessive simultaneous hints and feedback can reduce deep cognitive processing.
    - **DuoLeetCode Application:** Encourages decomposing repairs into 2–3 high-level algorithmic subgoals (e.g., *measure ends → discard bottleneck wall → update before pointers meet*) without stacking redundant micro-hints.

36. **Loksa, D., Ko, A. J., Jernigan, W., Oleson, A., Mendez, C. J., & Burnett, M. M. (2016).** *Programming, Problem Solving, and Self-Awareness: Effects of Explicit Guidance.* **ACM CHI 2016**.
    - **Core Finding:** Modeled programming as **6 metacognitive stages** (reinterpret prompt → search analogous problems → search solutions → evaluate potential solution → implement → evaluate implementation); explicit stage awareness raised independence and self-efficacy.
    - **DuoLeetCode Application:** Helps the coach diagnose *which stage* broke in the recording (e.g., stuck evaluating/repairing an $O(n^2)$ plan instead of returning to *search solutions* for an $O(n)$ pattern).

37. **Marwan, S., Price, T. W., & Barnes, T.** *(ICER / Computing Education research on iSnap & programming hints).*
    - **Core Finding:** Adding brief **textual rationales and self-explanation prompts** to automated code hints improves conceptual understanding over raw code-level hints alone.
    - **DuoLeetCode Application:** Pairs any concrete Rung-3 trace or Rung-4 repair with a concise causal explanation and optional synthesis check.

38. **Denny, P., Prather, J., Becker, B. A., et al. (2024).** *Computing Education in the Era of Generative AI.* **Communications of the ACM (CACM)**, Feb 2024.
    - **Core Finding:** Synthesizes how generative AI transforms CS curricula, shifting emphasis toward problem decomposition, reading/critiquing code, and guardrailed assistance.
    - **DuoLeetCode Application:** Aligns with DuoLeetCode's replay-based critique and reflection workflow.

39. **Prather, J., Leinonen, J., Reeves, B., MacNeil, S., Becker, B. A., et al. (2024).** *The Widening Gap: The Benefits and Harms of Generative AI for Novice Programmers.* **ACM ICER 2024**.
    - **Core Finding:** Applying Loksa's stages showed that stronger students leverage GenAI productively while struggling learners develop an **"illusion of competence"** and deeper metacognitive blind spots when AI replaces problem solving.
    - **DuoLeetCode Application:** Strongly reinforces keeping solved/unsolved understanding verification strict in [`lib/reflection.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts) (never equating bare learner agreement or coach-supplied explanations to independent mastery).

---

## Category 7 — Empirical LLM Tutoring Systems, Dialogue Policies & Benchmarks (2022–2025)

40. **Tack, A., & Piech, C. (2022).** *The AI Teacher Test: Measuring the Pedagogical Ability of Blender and GPT-3 in Educational Dialogues.* **EDM 2022**.
    - **Core Finding:** Showed generative LLMs excel at sounding teacher-like ("speaking like a teacher") while lagging real educators in pedagogical helpfulness.
    - **DuoLeetCode Application:** Reminds us not to mistake polite formatting (`Yes—that's right!`) for actual pedagogical effectiveness.

41. **Macina, J., et al. (2023).** *MathDial: A Dialogue Tutoring Dataset with Rich Pedagogical Properties Grounded in Math Reasoning Problems.* **EMNLP 2023**.
    - **Core Finding:** Annotated 3,000 dialogues with Reiser-grounded **teacher moves** (`Focus`, `Probing`, `Telling`, `Generic`), requiring tutors to commit to an explicit move prior to composing dialogue.
    - **DuoLeetCode Application:** Provides a clean, lightweight pedagogical move taxonomy for our decoupled live tutor.

42. **Sonkar, S., Liu, N., Mallick, D. B., & Baraniuk, R. G. (2023).** *CLASS: A Design Framework for Building Intelligent Tutoring Systems Based on Learning Science Principles.* **EMNLP 2023**.
    - **Core Finding:** Demonstrated decomposing problems into scaffolding sub-steps paired with dynamic dialogue modeling improves structured ITS behavior.
    - **DuoLeetCode Application:** Precedent for pairing structured problem analysis with natural dialogue generation.

43. **Wang, R. E., & Demszky, D. (2024).** *Bridging the Novice-Expert Gap via Models of Decision-Making: A Case Study on Remediating Math Mistakes (Bridge).* **NAACL 2024**.
    - **Core Finding:** Inferring a compact 3-part latent pedagogical decision before generating prose—`(A) learner error/state`, `(B) remediation strategy`, `(C) pedagogical intention`—raised GPT-4 preference by **+76%**, whereas context-insensitive decisions *dropped* quality by **-97%**.
    - **DuoLeetCode Application:** Blueprint for replacing stale pre-turn `conversationGuide` strings with a fresh, lightweight in-turn decision header emitted immediately before the natural reply.

44. **Kazemitabaar, M., et al. (2024).** *CodeAid: Evaluating a Classroom Deployment of an LLM-based Programming Assistant that Balances Student and Educator Needs.* **ACM CHI 2024**.
    - **Core Finding:** 700-student semester deployment (~8,000 interactions) withholding direct code solutions in favor of conceptual answers, annotated pseudocode, and bug localization; synthesized four principles balancing immediate helpfulness, cognitive effort, and student control.
    - **DuoLeetCode Application:** Validates keeping coaching conceptual/pseudocode-first while honoring user control over closure.

45. **Liu, R., et al. (2024).** *Teaching CS50 with AI: Leveraging Generative Artificial Intelligence in Computer Science Education (CS50 Duck).* **ACM SIGCSE 2024**.
    - **Core Finding:** Deployed curriculum-grounded Socratic "rubber-duck" tutoring at scale with staff oversight to guard accuracy.
    - **DuoLeetCode Application:** Reinforces grounding every reply in problem/recording context while reserving strict checks for factual accuracy.

46. **Pardos, Z. A., & Bhandari, S. (2024).** *ChatGPT-generated help produces learning gains equivalent to human tutor-authored help on mathematics skills.* **PLoS ONE**, May 2024.
    - **Core Finding:** LLM hints matched human-authored hints on skill acquisition when filtered against hallucinations/inconsistency.
    - **DuoLeetCode Application:** Supports targeted, lightweight factual verification without heavy conversational micromanagement.

47. **Daheim, N., et al. (2024).** *Stepwise Verification and Remediation of Student Reasoning Errors.* **EMNLP 2024**.
    - **Core Finding:** A **"verify-then-generate"** pipeline—localizing the exact error step in learner reasoning prior to generating remediation—significantly reduces misaligned or hallucinated tutor feedback.
    - **DuoLeetCode Application:** Validates isolating preparation-time `questionReview` / error localization (`y_1` ceiling bug) **once before** the debrief, rather than re-running full 3-stage `question-review` synchronously on every short follow-up turn.

48. **Liu, J., Huang, Z., Liu, Q., Chen, E., et al. (2024).** *SocraticLM: Exploring Socratic Personalized Teaching with Large Language Models.* **NeurIPS 2024 Spotlight**.
    - **Core Finding:** Multi-agent Dean-Teacher-Student pipeline (35k *SocraTeach* dialogues) adapting Socratic turns to simulated student cognitive and emotional states.
    - **DuoLeetCode Application:** Precedent for simulated-learner multi-turn evaluation of our coaching policies.

49. **Al-Hossami, E., et al. (2023–2026).** *Socratic Debugging Benchmark & Reasoning Trajectories for Novice Programmers.* **ACL / arXiv**.
    - **Core Finding:** Benchmarked Socratic code debugging and explicit reasoning trajectories mapping code bugs to logical contradictions.
    - **DuoLeetCode Application:** Useful reference pattern for diagnosing logic/invariant errors in `WA` and broken-pruning `TLE` submissions.

50. **Sonkar, S., et al. (2024).** *Pedagogical Alignment of Large Language Models.* **EMNLP 2024**.
    - **Core Finding:** Preference alignment (DPO) over chosen/rejected tutoring moves outperforms standard SFT at enforcing scaffolding and preventing premature answer leaks.
    - **DuoLeetCode Application:** Informs future fine-tuning data schemas (logging `(state, decision, chosen/rejected reply, rubric score)`).

51. **LearnLM Team / Jurenka, I., et al. (2024–2025).** *LearnLM: Pedagogical Instruction Following & Evaluation.* **Google DeepMind**.
    - **Core Finding:** Grounded educational instruction following in five learning-science principles (*Inspire Active Learning, Manage Cognitive Load, Adapt to the Learner, Stimulate Curiosity, Deepen Metacognition*), modular system instructions, and conversation-level pedagogical rubrics.
    - **DuoLeetCode Application:** Direct template for compressing and restructuring [`lib/reflection-policy.ts`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection-policy.ts).

52. **Bastani, H., Bastani, O., Sungu, A., Ge, H., Kabakcı, Ö., & Mariman, R. (2025).** *Generative AI without guardrails can harm learning: Evidence from high school mathematics.* **PNAS 2025** *(~1,000-student RCT).*
    - **Core Finding:** Unfettered GPT-4 lifted assisted practice (+48%) but caused a **-17% drop on unassisted exams** ("crutch effect"); a guarded **GPT Tutor** (+127% practice) prevented that unassisted learning loss.
    - **DuoLeetCode Application:** Strongest empirical defense of why DuoLeetCode separates assisted reflection/hinting from unassisted timed attempts and `from-memory` revisit verification.

53. **Kestin, G., Miller, K., et al. (2025).** *AI tutoring outperforms in-class active learning: an RCT introducing a novel research-based design in an authentic educational setting.* **Scientific Reports**, June 2025 *(194-student Harvard RCT).*
    - **Core Finding:** Custom pedagogy-guided AI tutor produced **>2× median learning gains** in less time (median ~49 vs. 75 min) by combining Socratic cognitive-load management with structured workflows anchored on worked solutions.
    - **DuoLeetCode Application:** Confirms that prompt pedagogy + structured context anchoring yields major efficiency and learning gains when scaffolding is properly calibrated.

54. **Maurya, K., et al. (2025).** *Unifying AI Tutor Evaluation: An Evaluation Taxonomy for Pedagogical Ability Assessment of LLM-Powered AI Tutors (MRBench).* **NAACL 2025**.
    - **Core Finding:** Proposed an 8-dimension pedagogical evaluation taxonomy grounded in learning sciences across 192 conversations (~1,600 annotated responses).
    - **DuoLeetCode Application:** Guides dimensions in our Phase-3 offline pedagogical eval rubric.

55. **Macina, J., et al. (2025).** *MathTutorBench.* **ACL/EMNLP 2025**.
    - **Core Finding:** Quantified that raw domain accuracy/problem solving **does not guarantee** teaching quality, introducing open-ended scaffolding evaluation and preference reward models.
    - **DuoLeetCode Application:** Explains why choosing a stronger coding model alone (`gpt-6.2-astra` / `sol`) isn't enough—we must evaluate pedagogical moves explicitly.

56. **Scarlatos, A., Liu, N., Lee, J., Baraniuk, R. G., & Lan, A. S. (2025).** *Training LLM-Based Tutors to Improve Student Learning Outcomes in Dialogues.* **AIED 2025**.
    - **Core Finding:** Combined DPO with an LLM knowledge-tracing reward (`LLMKT`) to train open tutors that both follow pedagogical rubrics and raise elicited student correctness.
    - **DuoLeetCode Application:** Reference methodology for future fine-tuning once DuoLeetCode accumulates rubric-scored session logs.

57. **SHARP / AskCodey, SocraticAI, & Graduated Hint-Ladder Research** *(Phung et al.; Rooein et al.; Price et al.).*
    - **Core Finding:** Paired milestone progress tracking with explicit 4-level graduated hint ladders (*Conceptual → Strategic → Tactical → Concrete*) and support fading.
    - **DuoLeetCode Application:** Direct structural template for our 4-rung algorithmic coaching ladder.

---

## Category 8 — LLM Prompting, Context Length & Format-Constraint Engineering

58. **Liu, N. F., Lin, K., Hewitt, J., Paranjape, A., Bevilacqua, M., Petroni, F., & Liang, P. (2024).** *Lost in the Middle: How Language Models Use Long Contexts.* **TACL**, Vol. 12, 2024.
    - **Core Finding:** Models display a strong U-shaped attention curve—attending reliably to tokens at the beginning and end of context while missing facts or directives buried in the middle.
    - **DuoLeetCode Application:** Motivates trimming stale mid-context payloads (`previousEvaluation` `25.8 KB`, bulky raw trace blobs) and placing live coaching priorities + latest learner context cleanly at prompt edges.

59. **Levy, M., Jacoby, A., & Goldberg, Y. (2024).** *Same Task, More Tokens: The Impact of Input Length on the Reasoning Performance of Large Language Models.* **ACL 2024 (Outstanding Paper Award)**.
    - **Core Finding:** Multi-step reasoning degrades noticeably as input token counts grow—well before context limits—when irrelevant or repetitive distractor tokens bloat the prompt.
    - **DuoLeetCode Application:** Warns against stuffing `56.7k` input tokens (at `effort="low"`!) into a live pedagogical turn when only compact summaries of the recording, intake, and recent conversation are needed.

60. **Tam, Z. R., et al. (2024).** *Let Me Speak Freely? A Study on the Impact of Format Restrictions on Performance of Large Language Models.* **EMNLP 2024**.
    - **Core Finding:** Strict JSON schemas/constrained decoding degrade multi-step reasoning vs. natural language; schema key order matters (putting classification/verdict fields before reasoning lowers accuracy), and two-step **`NL-to-Format` decoupling** restores reasoning quality.
    - **DuoLeetCode Application:** Directly motivates decoupling the Live Tutor (small Bridge decision → free natural prose) from a separate `NL-to-Format` Bookkeeping Extractor outputting the strict [`reflectionOutputSchema`](file:///Users/ldev/workspaces/personal/duoleetcode-poc/lib/reflection.ts#L105-L122).

61. **Harada, K., Yamazaki, Y., Taniguchi, M., Kojima, T., Iwasawa, Y., & Matsuo, Y. (2025).** *Curse of Instructions: Large Language Models Cannot Follow Multiple Instructions at Once (ManyIFEval).* **ICLR 2025**.
    - **Core Finding:** Simultaneous compliance across $N$ instructions drops exponentially ($\approx p^N$) even in frontier models.
    - **DuoLeetCode Application:** Explains why layering dozens of accumulated edge-case rules into our `23.8 KB` reflection prompt causes the model to miss nuance or over-index on the loudest repeated literal clause (`"ONE concrete leading question on a tiny example"`). Sets a hard design target: **$\le 8\text{–}10$ core rules** in the live tutor prompt.

62. **Wen, B., et al. (2024)** (*ComplexBench*, **NeurIPS 2024**) & **Jaroslawicz, D., et al. (2025)** (*How Many Instructions Can LLMs Follow at Once? / IFScale*, **NeurIPS 2025 Workshop**).
    - **Core Finding:** Confirmed sharp performance drops under composed constraints and high instruction density across frontier and reasoning models alike.
    - **DuoLeetCode Application:** Reinforces separating policy concerns across small single-purpose agents (Live Tutor vs. Bookkeeping Extractor vs. Factual Verifier) rather than piling every behavioral, schema, and ledger constraint into one call.

---

## Coverage Audit: Cross-Mapping Research Bases to DuoLeetCode Subsystems

| DuoLeetCode Subsystem | Primary Research Backing | Key Gap / Failure Mode Closed |
| --- | --- | --- |
| **Timed Assessment (IDE + Judge)** | Kapur (2008) Productive Failure; Bastani et al. (2025) Unfettered AI crutch risk; Prather et al. (2024) | Preserves genuine initial struggle before any coaching intervention |
| **Preparation & Error Localization** | Daheim et al. (2024) *Verify-then-Generate*; Loksa et al. (2016); Schoenfeld (1985) | Run full localization (`question-review`) once up front instead of `30–92s` per turn |
| **Live Reflection Coach (Inner Loop)** | Graesser et al. (1995); Lepper & Woolverton (2002); Wood & Wood (1996); Kalyuga et al. (2003); Chi & Wylie (2014); Schwartz & Bransford (1998); D'Mello & Graesser (2012); LearnLM; Bridge (2024); MathDial (2023) | Contingent 4-rung ladder adapted to expertise & affect; `Pump → Hint → Prompt → Assertion`; contrasting-case refutation; no forced post-`ready` probing |
| **Prompt & Output Engineering** | Tam et al. (2024); Harada et al. (2025); Liu et al. (2024); Levy et al. (2024) | Decouples Live Tutor from `20.8 KB` schema; enforces $\le 8\text{–}10$ core rules and trims stale `56.7k`-token bloat |
| **Bookkeeping, Readiness & Factual Checks** | Chi et al. (1994, 2001); Prather et al. (2024); Pardos & Bhandari (2024) | Preserves strict evidence gating without letting hidden revisit wording stall live chat |
| **Skill Ratings & Spaced Revisits (Outer Loop)** | VanLehn (2006); Corbett & Anderson (1995); Ericsson et al. (1993); Roediger & Karpicke (2006); Bjork (1994); Koedinger et al. (2012) | Separates conceptual chat closure from delayed, unassisted retrieval & implementation practice |
| **Offline Eval & Future Alignment** | Tack & Piech (2022); Maurya et al. (2025); Macina et al. (2025); Sonkar et al. (2024); Scarlatos et al. (2025); SocraticLM (2024) | 6-dimension multi-turn eval rubric + native logging schema ready for future DPO/SFT |
