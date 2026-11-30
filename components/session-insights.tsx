"use client";
import { Clock, MessageSquareCheck, ShieldCheck } from "lucide-react";
import { Panel } from "./ui";
import type { PracticeInsightsDto } from "@/lib/practice-metrics";

function formatMinutesSeconds(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}m ${secs}s`;
}

function pct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((num / den) * 100);
}

export function SessionInsightsGrid({
  insights,
}: {
  insights: PracticeInsightsDto;
}) {
  const { pacing, independence, reflectionAlignment } = insights;
  const diffRows = pacing.byDifficulty.filter((d) => d.total > 0);
  const utilPct = Math.round(pacing.avgBudgetUtilization * 100);
  const refFreePct = pct(
    independence.referenceFreeCount,
    independence.totalAttempts,
  );
  const cleanCompilePct = pct(
    independence.cleanCompileCount,
    independence.totalAttempts,
  );
  const firstSubmitPct = pct(
    independence.firstSubmitAcceptedCount,
    independence.submittedCount,
  );

  const checkRows = [
    { label: "Approach", stat: reflectionAlignment.checks.approach },
    {
      label: "Time complexity",
      stat: reflectionAlignment.checks.timeComplexity,
    },
    {
      label: "Space complexity",
      stat: reflectionAlignment.checks.spaceComplexity,
    },
  ];

  return (
    <div className="insights-grid" aria-label="Practice session insights">
      <Panel className="panel insight-card">
        <div className="section-heading">
          <h3>
            <Clock size={15} /> Time-to-solve &amp; pacing
          </h3>
          {pacing.finishedCount > 0 && (
            <span className="pill">{utilPct}% of budget</span>
          )}
        </div>

        {pacing.finishedCount === 0 ? (
          <p className="small text-muted">
            Finish a timed session to see active solve duration and budget
            pacing.
          </p>
        ) : (
          <>
            <div className="insight-headline">
              <strong>{formatMinutesSeconds(pacing.avgSolvingMs)}</strong>
              <span className="insight-sub">
                avg active · median {formatMinutesSeconds(pacing.medianSolvingMs)}{" "}
                · avg budget {Math.round(pacing.avgBudgetMs / 60_000)}m
              </span>
            </div>

            <div className="insight-pills">
              <span className="pill">
                Within budget: {pacing.withinBudgetCount} /{" "}
                {pacing.finishedCount}
              </span>
              <span
                className={`pill${pacing.timedOutCount > 0 ? " warn" : ""}`}
              >
                Timed out: {pacing.timedOutCount}
              </span>
            </div>

            <div className="insight-rows">
              {diffRows.map((d) => {
                const diffUtil =
                  d.avgBudgetMs > 0
                    ? Math.min(100, Math.round((d.avgSolvingMs / d.avgBudgetMs) * 100))
                    : 0;
                return (
                  <div key={d.difficulty} className="insight-row">
                    <div className="insight-row-head">
                      <span>{d.difficulty}</span>
                      <small>
                        {d.accepted}/{d.total} accepted ·{" "}
                        {formatMinutesSeconds(d.avgSolvingMs)} avg
                      </small>
                    </div>
                    <div className="insight-meter">
                      <span
                        className="insight-meter-fill"
                        style={{ width: `${diffUtil}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Panel>

      <Panel className="panel insight-card">
        <div className="section-heading">
          <h3>
            <ShieldCheck size={15} /> Independence &amp; hygiene
          </h3>
          {independence.totalAttempts > 0 && (
            <span className="pill">{independence.totalAttempts} finished</span>
          )}
        </div>

        {independence.totalAttempts === 0 ? (
          <p className="small text-muted">
            Finish a timed session to track reference independence and execution
            hygiene.
          </p>
        ) : (
          <>
            <div className="insight-headline">
              <strong>{refFreePct}%</strong>
              <span className="insight-sub">
                reference-free ({independence.referenceFreeCount}/
                {independence.totalAttempts}) · {independence.avgLookups} avg
                lookups
              </span>
            </div>

            <div className="insight-rows">
              <div className="insight-row">
                <div className="insight-row-head">
                  <span>Clean compile &amp; runtime</span>
                  <small>
                    {independence.cleanCompileCount}/
                    {independence.totalAttempts} ({cleanCompilePct}%)
                  </small>
                </div>
                <div className="insight-meter">
                  <span
                    className="insight-meter-fill"
                    style={{ width: `${cleanCompilePct}%` }}
                  />
                </div>
              </div>

              <div className="insight-row">
                <div className="insight-row-head">
                  <span>First-submit accept</span>
                  <small>
                    {independence.submittedCount > 0
                      ? `${independence.firstSubmitAcceptedCount}/${independence.submittedCount} (${firstSubmitPct}%)`
                      : "No submissions yet"}
                  </small>
                </div>
                <div className="insight-meter">
                  <span
                    className="insight-meter-fill"
                    style={{
                      width: `${independence.submittedCount > 0 ? firstSubmitPct : 0}%`,
                    }}
                  />
                </div>
              </div>

              <div className="insight-row">
                <div className="insight-row-head">
                  <span>Test runs per session</span>
                  <small>{independence.avgRunsPerAttempt} avg runs</small>
                </div>
              </div>
            </div>
          </>
        )}
      </Panel>

      <Panel className="panel insight-card">
        <div className="section-heading">
          <h3>
            <MessageSquareCheck size={15} /> Reflection vs. code
          </h3>
          {reflectionAlignment.reflectedCount > 0 && (
            <span className="pill">
              {reflectionAlignment.reflectedCount} reflected
            </span>
          )}
        </div>

        {reflectionAlignment.reflectedCount === 0 ? (
          <p className="small text-muted">
            Complete a reflection debrief to compare accepted code with your
            conceptual checks.
          </p>
        ) : (
          <>
            <div className="insight-headline">
              <strong>
                {reflectionAlignment.allCoveredCount} /{" "}
                {reflectionAlignment.reflectedCount}
              </strong>
              <span className="insight-sub">
                all 3 checks covered without remaining gaps
              </span>
            </div>

            <div className="insight-rows">
              {checkRows.map((row) => {
                const coveragePct = pct(
                  row.stat.covered,
                  reflectionAlignment.reflectedCount,
                );
                return (
                  <div key={row.label} className="insight-row">
                    <div className="insight-row-head">
                      <span>{row.label}</span>
                      <small>
                        {row.stat.covered}/{reflectionAlignment.reflectedCount}{" "}
                        ({row.stat.explained} explained, {row.stat.inferred}{" "}
                        inferred)
                      </small>
                    </div>
                    <div className="insight-meter">
                      <span
                        className="insight-meter-fill"
                        style={{ width: `${coveragePct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="insight-pills">
              <span className="pill mint">
                Solid (code + concepts): {reflectionAlignment.buckets.solid}
              </span>
              <span
                className={`pill${reflectionAlignment.buckets.codeAheadOfConcept > 0 ? " warn" : ""}`}
              >
                Code passed, concept gap:{" "}
                {reflectionAlignment.buckets.codeAheadOfConcept}
              </span>
              <span className="pill">
                Clarified in reflection:{" "}
                {reflectionAlignment.buckets.conceptClarifiedAfterStruggle}
              </span>
              <span className="pill">
                Still building: {reflectionAlignment.buckets.stillBuilding}
              </span>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
