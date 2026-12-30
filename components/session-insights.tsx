"use client";
import { Clock, MessageSquareCheck, ShieldCheck } from "lucide-react";
import { Panel } from "./ui";
import type { PracticeInsightsDto } from "@/lib/practice-metrics";
import { formatTimecode } from "@/lib/timecode";

function pct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((num / den) * 100);
}

export function SessionInsightsGrid({
  insights,
  onViewTimedOut,
}: {
  insights: PracticeInsightsDto;
  onViewTimedOut?: () => void;
}) {
  const { pacing, independence, reflectionAlignment } = insights;
  const diffRows = pacing.byDifficulty.filter((d) => d.total > 0);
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
            <Clock size={16} /> Solve time
          </h3>
          {pacing.finishedCount > 0 && (
            <span className="pill">
              {pacing.solvedCount} of {pacing.finishedCount} solved
            </span>
          )}
        </div>

        {pacing.finishedCount === 0 ? (
          <p className="small text-muted">
            Finish a timed session to see how long your solutions take.
          </p>
        ) : (
          <>
            <div className="insight-headline">
              <strong>
                {pacing.solvedCount > 0
                  ? formatTimecode(pacing.avgToAcceptedMs)
                  : formatTimecode(pacing.avgActiveMs)}
              </strong>
              <span className="insight-sub">
                {pacing.solvedCount > 0
                  ? `avg to accepted · median ${formatTimecode(pacing.medianToAcceptedMs)} · ${pacing.solvedCount} solved`
                  : "avg active time · none solved yet"}
              </span>
            </div>

            <div className="insight-rows">
              {diffRows.map((d) => {
                const diffUtil =
                  d.accepted > 0 && d.avgTargetMs > 0
                    ? Math.min(
                        100,
                        Math.round((d.avgToAcceptedMs / d.avgTargetMs) * 100),
                      )
                    : 0;
                return (
                  <div key={d.difficulty} className="insight-row">
                    <div className="insight-row-head">
                      <span>{d.difficulty}</span>
                      <small>
                        {d.accepted}/{d.total} solved
                        {d.accepted > 0 &&
                          ` · ${formatTimecode(d.avgToAcceptedMs)} to accepted`}
                        {d.accepted < d.total &&
                          ` · ${formatTimecode(d.avgActiveMs)} active`}
                        {d.timedOut > 0 && (
                          <>
                            {" "}
                            · <span className="pill warn">{d.timedOut} timed out</span>
                          </>
                        )}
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

            <div className="insight-pills">
              <span className="pill">
                Within target: {pacing.solvedInTargetCount}
              </span>
              {pacing.solvedInOvertimeCount > 0 && (
                <span className="pill">
                  In overtime: {pacing.solvedInOvertimeCount}
                </span>
              )}
              {pacing.stoppedEarlyCount > 0 && (
                <span className="pill">
                  Stopped early: {pacing.stoppedEarlyCount}
                </span>
              )}
              {pacing.timedOutCount > 0 && onViewTimedOut ? (
                <button
                  type="button"
                  className="pill warn insight-timeout-link"
                  aria-label={`View ${pacing.timedOutCount} timed-out sessions`}
                  onClick={onViewTimedOut}
                >
                  Timed out: {pacing.timedOutCount}
                </button>
              ) : (
                <span className={pacing.timedOutCount > 0 ? "pill warn" : "pill"}>
                  Timed out: {pacing.timedOutCount}
                </span>
              )}
              {pacing.redos.count > 0 && (
                <span className="pill">
                  Redos: {pacing.redos.solvedCount} of {pacing.redos.count}{" "}
                  solved
                </span>
              )}
            </div>
          </>
        )}
      </Panel>

      <Panel className="panel insight-card">
        <div className="section-heading">
          <h3>
            <ShieldCheck size={16} /> Independence &amp; hygiene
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
            </div>

            <div className="insight-pills">
              <span className="pill">
                Test runs per session: {independence.avgRunsPerAttempt} avg
              </span>
            </div>
          </>
        )}
      </Panel>

      <Panel className="panel insight-card">
        <div className="section-heading">
          <h3>
            <MessageSquareCheck size={16} /> Reflection vs. code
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

            <p className="insight-buckets">
              <span className="is-ok">
                Solid (code + concepts): {reflectionAlignment.buckets.solid}
              </span>
              <span
                className={
                  reflectionAlignment.buckets.codeAheadOfConcept > 0
                    ? "is-warn"
                    : undefined
                }
              >
                Code passed, concept gap:{" "}
                {reflectionAlignment.buckets.codeAheadOfConcept}
              </span>
              <span>
                Clarified in reflection:{" "}
                {reflectionAlignment.buckets.conceptClarifiedAfterStruggle}
              </span>
              <span>
                Still building: {reflectionAlignment.buckets.stillBuilding}
              </span>
            </p>
          </>
        )}
      </Panel>
    </div>
  );
}
