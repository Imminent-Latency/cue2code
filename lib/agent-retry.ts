const NON_RETRYABLE_REFLECT_PATTERNS = [
  /answer the three reflection questions/i,
  /already running/i,
  /sign in|not signed in|authentication|unauthorized/i,
  /cannot be replaced|retry the pending reflection/i,
  /finish and save the assessment/i,
  /abort/i,
  /stopped by user/i,
];

const RETRYABLE_REFLECT_PATTERNS = [
  /took too long|timed out|timeout/i,
  /inconsistent response|could not verify|did not complete|did not finish|unreadable response|interrupted|temporarily unavailable|failed to fetch|network|econnreset|socket/i,
  /cited missing learner evidence|invalid recording range|unknown recording event|unanswered explanation checks/i,
];

/** Returns whether a failed reflection reply call qualifies for one automatic retry. */
export function shouldAutoRetryReflectError(message: string): boolean {
  if (NON_RETRYABLE_REFLECT_PATTERNS.some((pattern) => pattern.test(message)))
    return false;
  return RETRYABLE_REFLECT_PATTERNS.some((pattern) => pattern.test(message));
}
