export const attributionPolicy = `Evaluate one completed timed coding assessment purely to attribute skill ratings (Track A) and concept mastery (Track B).
Return strictly JSON matching the schema:
- rubricRow (1..7 precedence, first match wins; use rubricDefinitions and timing in the payload as ground truth):
  1 = manual outside solution help during active solving (verdict.manualOutsideHelp === true)
  2 = accepted before the time limit (timing.acceptedInTimebox === true), optimal core algorithmic asymptotic complexity, <= 2 wrong submits
  3 = accepted before the time limit (timing.acceptedInTimebox === true), optimal core algorithmic asymptotic complexity, >= 3 wrong submits or notable unnecessary overhead
  4 = accepted before the time limit (timing.acceptedInTimebox === true) ONLY when core algorithmic asymptotic complexity is strictly suboptimal (e.g., O(n^2) when O(n) is optimal, or O(n log n) sort when O(n) hash/linear is optimal). Do NOT downgrade an asymptotically optimal algorithm to row 4 merely for standard-library idioms or routine linear-sized input conversion overhead that does not change the core asymptotic complexity class.
  5 = unaccepted at deadline, sound core invariant with isolated boundary/syntax bug
  6 = unaccepted at deadline, partial/incomplete mechanics
  7 = no viable approach or fundamental invariant contradiction
  A solve in overtime counts the same as one before the target; never lower the row for it.
- primaryDomain / secondaryDomain: canonical domain id, or null if not applicable.
- usedOptimalAlternative: true ONLY if launch.intent?.targetFacet === 'selection' and learner skipped the targeted Selection technique yet solved cleanly via an equally optimal alternative asymptotic class.
- statedComplexity: judge learner's stated timeComplexity and spaceComplexity from intake independently as "accurate", "inaccurate", or "unsure" (use "unsure" if checkInSkipped === true or blank/"not sure").
- conceptsApplied / conceptsMissed: list ONLY canonical Track B slugs present in allowedConceptSlugs (e.g. "hash-map-set"), NEVER raw LeetCode problem tags such as "hash-table" or "counting". Use [] if no canonical concept slug clearly applies.`;
