---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - components/progress-view.tsx
  - components/skill-profile.tsx
  - components/domain-tridecagon.tsx
  - components/rating-trajectory.tsx
  - components/practice-heatmap.tsx
  - components/session-insights.tsx
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
depends_on:
  - "[[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
aliases:
  - "Progress and Skill Visuals"
summary: "Renders the multi-tab Progress workspace (ProgressView), Today rating calibration & failed-job retry card (TodayRatingCard), 13-domain SVG tridecagon radar (DomainTridecagonChart), global rating & ±1σ SVG trajectory + Track B recall queue (RatingTrajectoryCard, RecallAttentionSection), 53-week activity heatmap (PracticeHeatmap), and 3-card session analytics grid (SessionInsightsGrid)."
---

# Progress and Skill Visuals

## Responsibility
Renders the multi-tab Progress workspace (`ProgressView`), Today rating calibration & failed-job retry card (`TodayRatingCard`), 13-domain SVG tridecagon radar (`DomainTridecagonChart`), global rating & `±1σ` SVG trajectory + Track B recall queue (`RatingTrajectoryCard`, `RecallAttentionSection`), 53-week activity heatmap (`PracticeHeatmap`), and 3-card session analytics grid (`SessionInsightsGrid`).

## Architecture & Component Hierarchy

```mermaid
flowchart TD
    PV[ProgressView] -->|Overview| HM[PracticeHeatmap]
    PV -->|Overview| INS[SessionInsightsGrid]
    PV -->|Overview| SUM[ProgressSkillSummary]
    PV -->|Skills: Ratings/Recall| PROF[ProgressSkillProfile]
    PV -->|Sessions| LIB[PracticeLibrary]
    PROF --> TRAJ[RatingTrajectoryCard]
    PROF --> TRI[DomainTridecagonChart]
    PROF --> REC[RecallAttentionSection]
    HM & INS & TRAJ & TRI & REC --> MET[skill-ratings-and-worker]
    TODAY[TodayRatingCard] -->|retry-drain| API["/api/ratings"]
    class MET internal-link;
```

## Internal Logic

### Progress Shell & Earlier Practice (`components/progress-view.tsx`)
- **`ProgressView`**: Hosts `PageTabs` for `overview`, `skills`, `sessions` (`PracticeLibrary`), and `earlier` (`EarlierPractice`), keeping `evidence` as a deep-link alias routed into `Skills > Evidence`.
- **Overview Tab**: Displays `StatTile` counts (Assessments, Accepted, Days practiced via `buildPracticeHeatmap`, Reflections), `PracticeHeatmap`, `SessionInsightsGrid`, and `ProgressSkillSummary`.
- **Skills Tab**: Uses `SectionSwitch` between `ratings` (`ProgressSkillProfile`), `recall` (`ProgressSkillProfile` in recall mode), and `evidence` (paginated `followups` list with `EVIDENCE_BATCH = 8` and `evidenceText()`). Renders per-view expectation copy (`SKILLS_VIEW_INTRO` inside `.progress-skills-toolbar .progress-intro`) explaining early rating dips/calibration on `ratings`, natural between-session decay on `recall`, and observation-only notes on `evidence`.
- **`EarlierPractice`**: Renders imported historical notes (`FIRST_BATCH = 8` pagination, `SegmentedControl` provenance filter, expandable `<CoachText>` details, external source links).

### Rating Summary & Curriculum Preferences (`components/skill-profile.tsx`)
- **`RatingsProfileDto`**: Client type matching `buildRatingProfile()`.
- **`TodayRatingCard`**: Shows calibration progress bar (`prescribedGradedCount / calibrationTarget`) before reveal, or `globalMu ± globalSigma` + time/space complexity accuracy once revealed (`>= 4`). Displays `deferredReflections` quick-resume links and mounts a persistent `useManagedToast("skill-rating-retry")` warning when `failedJobCount > 0` with a retry button and an expandable list linking to the affected sessions.
- **`ProgressSkillSummary`**: Compact 4-column Overview strip summarizing global rating, time/space complexity accuracy, and `buildRecallQueue()` attention count, plus a subtle `.skill-summary-note` caption reminding learners that early ratings swing and often dip during calibration.
- **`ProgressSkillProfile`**:
  - **Ratings View**: Global/Time/Space tiles, `RatingTrajectoryCard`, `DomainTridecagonChart` synchronized with a 13-row `domain-ratings-table` (`activeDomainId` hover state, amber `Rusty` labels, and neutral `Provisional` flags), a `Practice focus & time cap` editor (`MultiSelect` up to 3 `focusDomains`, `mutedDomains`, `NumberInput` `maxMinutes` 10–45) posting `action: "set-preferences"` to `/api/ratings`, and a collapsed `"About these ratings"` `<details className="ratings-about">` footer disclosure explaining the `1000 ± 220` starting prior, `Provisional` (`σ > 80`), targeted edge difficulty, and idle `Rusty` deductions. The editor's compact "Save curriculum preferences" button sits in the card heading (right), so the three fields keep one row down to 1024px; the domain table rows use `--space-1` vertical padding.
  - **Recall View**: Mounts `RecallAttentionSection` and an expandable 24-concept stability grid (`state`, `stabilityDays`, `retrievability %`).

### Interactive SVG Charts & Heatmap
- **`DomainTridecagonChart` (`components/domain-tridecagon.tsx`)**:
  - Measures container width via `useMeasuredWidth()` (`ResizeObserver`) so SVG viewBox coordinates stay 1:1 with CSS pixels (`LABEL_SPACE = 112`, `LABEL_OFFSET = 14`, `VERTICAL_ROOM = 38`, `MIN_RADIUS = 72`).
  - Toggles between `overlay` (both Implementation solid and Selection dashed polygons on one radar) and `split` (two side-by-side radars), and between `auto` (zoomed around `globalMu`) and `full` (`[600..1800+]`) scales via `buildTridecagonGeometry()`.
  - Blurs/locks behind an unlock pill until `ratings.revealed` is true; hovering/focusing any vertex or spoke label updates the live `domain-radar-inspector`.
- **`RatingTrajectoryCard` & `RecallAttentionSection` (`components/rating-trajectory.tsx`)**:
  - Uses `buildTrajectoryChartGeometry()` to draw the SVG `linePath`, `±1σ` `bandPath`, `1000` baseline, adaptive x-axis labels (`MIN_X_LABEL_GAP = 40`), and clickable/hoverable session nodes (`onOpen(attemptId)`).
  - `RecallAttentionSection` renders a proportional stacked bar (`applied`, `coached`, `probed`, `unseen`), rusty-domain warning pills, and ranked concepts from `buildRecallQueue()`. All counted concepts are visible and their urgency labels share the Overview count’s amber color. Fresh concepts fill any remaining preview slots up to six.
- **`PracticeHeatmap` (`components/practice-heatmap.tsx`)**:
  - Renders `buildPracticeHeatmap(attempts, now)` as a 53-column scrollable grid (`scrollLeft = scrollWidth` on mount), with month-span headers (a month that starts in the final week spans one column, so its label is right-aligned to the grid edge instead of overflowing it), `level-0..4` day cells, current/longest streak pills, and an interactive day inspector listing sessions (including `(cont.)` continuation days) clickable via `onOpen`.
- **`SessionInsightsGrid` (`components/session-insights.tsx`)**:
  - Renders 3 analytics cards from `PracticeInsightsDto`:
    1. **Time-to-solve & pacing**: avg/median active solving time, avg budget, difficulty-level meters, and within-budget and timeout totals. Difficulty rows show timeout counts, and the timeout total opens Sessions with the matching attempts filtered in.
    2. **Independence & hygiene**: reference-free solve %, avg lookups, clean compile/runtime %, first-submit accept %, avg test runs.
    3. **Reflection vs. code**: coverage meters for `Approach`, `Time complexity`, `Space complexity` (`explained` + `inferred`) and 4 alignment buckets (`Solid`, `Code passed, concept gap`, `Clarified in reflection`, `Still building`).

## Relationships
- **Depends on**: [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`skill-ratings`, `practice-metrics`, `/api/ratings`), [[features/coaching-and-reflection|Coaching and Reflection]] (`CoachText`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`useManagedToast`), [[features/storage-and-profiles|Storage and Profiles]] (`PracticeLibrary`, `AttemptSummary`)
