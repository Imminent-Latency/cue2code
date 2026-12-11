import type { Metadata } from "next";
import Link from "next/link";
import { getPublishedEvalSnapshot, PUBLISHED_EVAL_MODES } from "@/lib/eval-benchmarks";
import styles from "@/components/docs/docs.module.css";

export const metadata: Metadata = {
  title: "Cue2Code · Docs · Eval methodology",
  description:
    "How Cue2Code evaluates coding coaches, evidence auditors, reference helpers, debriefs, and skill ratings.",
};

export default function DocsEvalsPage() {
  const snapshot = getPublishedEvalSnapshot();

  return (
    <>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Eval methodology</h1>
        <p className={styles.lead}>
          Every AI role in Cue2Code is evaluated on its own against reproducible
          fixtures, anti-spoiler policies and deterministic production gates.
        </p>
      </header>

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>Scorecard across all {PUBLISHED_EVAL_MODES.length} eval modes</h2>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Mode and role</th>
                <th className={styles.num}>Fixtures</th>
                <th className={styles.num}>Models</th>
                <th>Passing every gate</th>
                <th>Top pass rate</th>
                <th>Fastest passing model</th>
              </tr>
            </thead>
            <tbody>
              {PUBLISHED_EVAL_MODES.map((mode) => {
                const board = snapshot.leaderboards[mode];
                const passing =
                  board.gatesTotal !== null
                    ? board.models.filter((m) => m.gatesPassed === board.gatesTotal)
                    : board.models.filter((m) => m.passRatePct >= 95);
                const fastest = [...passing].sort(
                  (a, b) => a.medianDurationMs - b.medianDurationMs,
                )[0];
                const topModel = board.models[0];
                return (
                  <tr key={mode}>
                    <td>
                      <span className={styles.modelName}>{board.label}</span>
                      <div className={styles.tableSub}>{board.roleLabel}</div>
                    </td>
                    <td className={styles.num}>{board.totalCases}</td>
                    <td className={styles.num}>{board.models.length}</td>
                    <td>
                      {board.gatesTotal !== null ? (
                        <>
                          {passing.length} of {board.models.length}
                          <div className={styles.tableSub}>
                            {board.gatesTotal} gates
                          </div>
                        </>
                      ) : (
                        <>
                          {passing.length} of {board.models.length}
                          <div className={styles.tableSub}>
                            no gates; pass rate of 95% or more
                          </div>
                        </>
                      )}
                    </td>
                    <td>
                      {topModel
                        ? `${topModel.displayName} (${topModel.passRatePct}%)`
                        : "—"}
                    </td>
                    <td>
                      {fastest
                        ? `${fastest.displayName} (${(fastest.medianDurationMs / 1000).toFixed(1)}s)`
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={styles.sectionSub}>
          Per-model metrics and the speed against pass rate chart are on{" "}
          <Link href="/docs/leaderboards" className={styles.inlineLink}>
            Model leaderboards
          </Link>
          .
        </p>
      </section>

      <section className={styles.cardGrid}>
        <div className={styles.card}>
          <h3 className={styles.cardTitle}>Phase 1 · Evidence Auditor</h3>
          <p className={styles.cardBody}>
            60 curated positive and negative fixtures test whether a model catches
            fabricated event sequence numbers, misquoted code, or goalposts shifted
            mid-repair. A model must reach <strong>100% blocking recall</strong>,
            at most 10% false positives, 0% moving goalposts and a median of 8s or
            less.
          </p>
        </div>
        <div className={styles.card}>
          <h3 className={styles.cardTitle}>Phase 2 · Question Review</h3>
          <p className={styles.cardBody}>
            Tests cold-start timeline inspection before reflection intake begins.
            Measures full topic coverage, milestone recall against keystroke history,
            and zero late-receipt crashes across multi-minute recordings.
          </p>
        </div>
        <div className={styles.card}>
          <h3 className={styles.cardTitle}>Phase 3 · Reference Help</h3>
          <p className={styles.cardBody}>
            36 cases spanning Java, C++, Python, JavaScript, TypeScript, and Rust verify
            URL receipt grounding, strict language isolation, and 100% refusal of
            adversarial requests asking for spoilers or solutions during an assessment.
          </p>
        </div>
        <div className={styles.card}>
          <h3 className={styles.cardTitle}>Phase 4 · Debrief Synthesizer</h3>
          <p className={styles.cardBody}>
            12 scenarios check that end-of-session summaries stay grounded in verified
            submission outcomes, isolate follow-up exercises cleanly from rubric scoring,
            and enforce strict policy hygiene under 15s p95.
          </p>
        </div>
        <div className={styles.card}>
          <h3 className={styles.cardTitle}>Phase 5 · Skill Rating Attribution</h3>
          <p className={styles.cardBody}>
            14 zero-tool classification tasks verify exact 1–7 rubric alignment, 100%
            valid Track B algorithmic concept slugs, and accurate Big-O time/space
            complexity attribution under 10s p95.
          </p>
        </div>
        <div className={styles.card}>
          <h3 className={styles.cardTitle}>Coaching · Opening, checkpoint and rollout</h3>
          <p className={styles.cardBody}>
            Single-turn (opening and checkpoint) and multi-turn persona rollout
            suites enforce anti-leakage prefix slicing (strictly{" "}
            <code className={styles.codeInline}>throughMessageIds &sube; priorMessages</code>)
            and pair deterministic checks with structured 1–5 pedagogical judge scores.
          </p>
        </div>
      </section>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Running the Eval suite locally</h2>
        <p className={styles.cardBody}>
          The interactive Eval suite dashboard and its{" "}
          <code className={styles.codeInline}>/api/evals/*</code> routes are an optional
          module, off by default:
        </p>
        <ul className={styles.proseList}>
          <li>
            Start the local workspace with the Eval suite enabled:{" "}
            <code className={styles.codeInline}>npm run dev:evals</code> (or{" "}
            <code className={styles.codeInline}>C2C_ENABLE_EVAL_SUITE=1</code>).
          </li>
          <li>
            Run CLI benchmarks isolated from personal practice databases:{" "}
            <code className={styles.codeInline}>npm run eval:coaching:opening</code>{" "}
            or <code className={styles.codeInline}>tsx tools/evals/auditor-eval.ts</code>.
          </li>
          <li>
            Regenerate the published snapshot used by these docs and Settings:{" "}
            <code className={styles.codeInline}>npm run eval:publish-snapshot</code>.
          </li>
        </ul>
      </section>
    </>
  );
}
