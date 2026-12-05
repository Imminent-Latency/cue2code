import type { LanguageId } from "../../languages";
import { reflectionPolicyFor } from "../../reflection-policy";

export function buildReflectionTurnPolicy(
  language: LanguageId,
  opts: {
    reviewedCoachingPolicy: string;
    notebookPolicy?: string;
    useSdk?: boolean;
    useNotebook?: boolean;
  },
): string {
  const base = reflectionPolicyFor(language);
  if (opts.useSdk) {
    return `${base}\n${opts.reviewedCoachingPolicy}`;
  }
  if (opts.useNotebook && opts.notebookPolicy) {
    return `${base}\n${opts.reviewedCoachingPolicy}\n\n${opts.notebookPolicy}`;
  }
  return `${base}\n${opts.reviewedCoachingPolicy}`;
}
