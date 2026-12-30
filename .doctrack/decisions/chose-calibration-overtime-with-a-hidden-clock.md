---
type: decision
status: accepted
date: 2026-12-30
related_features:
  - "[[features/assessment-and-recording]]"
  - "[[features/ratings-memory-and-prescription]]"
last_updated: 2026-12-30
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Calibration Overtime with a Hidden Clock"
summary: "Calibration sessions get up to 20 minutes after the target; later sessions lock at the target."
---

# Decision: Chose Calibration Overtime with a Hidden Clock

> [!abstract] At a glance
> Rated sessions before the rating is revealed get up to 20 minutes after the target. The clock shows overtime only once the target passes. After calibration an attempt locks at its target, and a near miss does not lower the rating.

## Status
**Accepted** (2026-12-30)

## Context
Every attempt used to lock at its target time. A solve a few minutes late was graded as a miss, and the app never learned how long the learner needed. Calibration measures ability, so cutting it off at the target hides it.

## Decision
1. **Only calibration gets overtime.** The server sets `overtimeMs` at launch for rated sessions while `isRatingRevealed` is false. The saved maximum session length caps the total.
2. **The clock hides it until the target passes.** `visibleClock` decides what a screen shows. The start dialog and the Finish menu say that work can continue past the target, so nobody quits because they expect a lock. Neither gives a length or says how overtime is graded.
3. **A solve in overtime is graded like one before the target.** It gets no difficulty discount.
4. **A near miss does not lower the rating.** This applies when an attempt without overtime runs out of time at rubric Row 5. It still counts as a miss when the next problem is chosen.
5. **A judge failure is not evidence.** Without a usable verdict, the attempt is not graded and does not count toward calibration.

## Alternatives considered
- **An hour or no limit on every problem.** Rejected because it cuts the number of problems a learner sees and lets a stuck learner lose an hour.
- **Smaller overtime on every session after calibration.** Astra and Gemini Carbon both preferred this. The owner chose a hard stop, and the near-miss rule covers their main objection.
- **Keeping overtime a complete secret.** Rejected because it only surprises a learner once, and someone who rushes or quits before the target would be graded on a rule they could not see.
- **Lower scores for overtime solves.** Rejected because the same solve would score differently depending on the overtime length.

## Consequences
- Calibration is still 4 problems. Changing the count or the difficulty steps means changing the prescriber, which is deferred.
- Solve speed does not change later time limits. Personal time limits are deferred to [issue #106](https://github.com/Imminent-Latency/cue2code/issues/106).
- Solve times after calibration are cut off at the target, so any later pace model has to treat a timeout as "needed longer than this".
