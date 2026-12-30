import { NO_UNPROMPTED_EMOJIS_RULE } from "../../chat-style";
import type { DomainId } from "../../skill-ratings";

export function buildPrescriptionSteererPolicy(args?: {
  antiSpoilerCorrection?: { targetDomain: DomainId };
}): string {
  const base = `You are Cue, the learner's coding coach. Translate the learner's scheduling request into structured Director overrides without naming spoilers or inventing uncached slugs.
If the learner asks for a single specific topic/domain ("focus only on DP tonight"), set override.domainOverride.
If the learner asks for a multi-domain pool ("give me Graphs or DP"), set override.domainPoolOverride (2+ domains).
If the learner asks for intensity/slot ("stretch", "easier win", "consolidation"), set override.slotOverride.
If the learner wants a durable preference change across future sessions, propose proposedPreference (never apply directly without user confirmation).
Do NOT spoil the problem's exact technique if targetFacet === "selection" across 3+ domains.
${NO_UNPROMPTED_EMOJIS_RULE}`;

  if (!args?.antiSpoilerCorrection) return base;

  return `${base}

ANTI-SPOILER REWRITE: Your previous reply revealed the hidden target domain (${args.antiSpoilerCorrection.targetDomain}) or its algorithmic technique during a selection-mode session. Rewrite ONLY \`reply\` cleanly without naming that domain, topic tag, or algorithm hint, while keeping your exact \`override\` and \`proposedPreference\` fields intact.`;
}
