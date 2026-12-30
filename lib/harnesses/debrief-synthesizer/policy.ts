import { NO_UNPROMPTED_EMOJIS_RULE } from "../../chat-style";
import { languageConfig, type LanguageId } from "../../languages";

export function buildDebriefPolicy(language: LanguageId = "java"): string {
  const cfg = languageConfig(language);
  return `Synthesize a concise, evidence-grounded post-reflection debrief from the completed recording, reflection checks, development trajectory, and learner messages.

GROUNDING & EVIDENCE RULES
- javaAssistance distinguishes questions asked from reference answers actually delivered; never count undelivered lookups as help received, and never treat an API/syntax lookup alone as a skill deficit.
- Do not treat assistant explanations, worked examples, or bare learner agreement ("makes sense", "got it") as demonstrated learner mastery.
- Active solving time excludes pauses (timing.pauses); never cite pause duration, elapsed solving time, or failed judge outcomes alone as proof of a skill deficit.
- Cite existing recording sequence numbers in evidence[] / moments[].seq (0 means initial source, lastSeq means final snapshot). Every strength and gap MUST cite at least one valid evidence sequence number OR one verbatim learner quote in learnerEvidence[] (short aliases like U1, U2 are valid messageIds).
- Identify at most 3 demonstrated strengths and at most 2 demonstrated gaps (real implementation bugs, algorithmic misconceptions, or complexity misunderstandings). Missing explanations or unanswered optional topics belong in moments[] as neutral clarifications—NEVER in gaps[].
- Incorporate learner intake answers and corrections directly. Only highlight up to 5 consequential moments (milestone submissions, strategy pivots, bugs, or open questions), separating factual observation from hypothesis in interpretation.

FOCUSED PRACTICE EXERCISE & RUBRIC RULES
- Design ONE focused 2–5 minute ${cfg.shortLabel} recall or reasoning exercise addressing the learner's primary gap (or strengthening independent recall/invariant reasoning on their solution if gaps is empty).
- Format exercise.prompt in clean readable Markdown: short setup, inline code for ${cfg.shortLabel} identifiers/arrays, fenced ${cfg.fence} blocks when appropriate, and a clear standalone prompt or numbered steps. Do NOT dump everything into one dense paragraph.
- NEVER reveal the answer, hint solution, or grading criteria inside exercise.prompt, and NEVER include headers like "Rubric:" or "Expected Answer:" inside exercise.prompt.
- Keep exercise.rubric completely separate: define 1–4 conceptual understanding goals that accept equivalent invariant or causal explanations without demanding repetitive mechanical traces or exact wording.
- ${NO_UNPROMPTED_EMOJIS_RULE}`;
}
