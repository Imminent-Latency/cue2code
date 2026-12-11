import Link from "next/link";
import {
  ArrowRight,
  FlaskConical,
  SlidersHorizontal,
  Trophy,
} from "lucide-react";
import { getPublishedEvalSnapshot } from "@/lib/eval-benchmarks";
import styles from "@/components/docs/docs.module.css";

export default function DocsOverviewPage() {
  const snapshot = getPublishedEvalSnapshot();

  return (
    <>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Documentation</h1>
        <p className={styles.lead}>
          How the Cue2Code practice loop works, how to route each AI role to
          your own models (BYOK), and the published benchmarks behind the model
          suggestions.
        </p>
      </header>

      <section
        className={styles.statGrid}
        aria-label="Published benchmark snapshot summary"
      >
        <div className={styles.statCard}>
          <span className={styles.statLabel}>Benchmarked models</span>
          <span className={styles.statValue}>
            {snapshot.summary.totalBenchmarkedModels}
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statLabel}>Agent roles and eval modes</span>
          <span className={styles.statValue}>
            {snapshot.summary.totalModes}
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statLabel}>Benchmark fixtures</span>
          <span className={styles.statValue}>
            {snapshot.summary.totalFixtureCases}
          </span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statLabel}>Benchmark runs aggregated</span>
          <span className={styles.statValue}>
            {snapshot.summary.totalAggregatedRuns}
          </span>
        </div>
      </section>

      <section className={styles.cardGrid} aria-label="Documentation guides">
        <Link
          href="/docs/leaderboards"
          className={`${styles.card} ${styles.cardLink}`}
        >
          <h2 className={styles.cardTitle}>
            <span>Model leaderboards</span>
            <Trophy size={16} />
          </h2>
          <p className={styles.cardBody}>
            Compare {snapshot.summary.totalBenchmarkedModels} open-weight and
            frontier models across all {snapshot.summary.totalModes} agent
            roles. Filter by provider, sort by speed or quality gates, and
            choose a model for each role.
          </p>
          <span className={styles.cardAction}>
            Open leaderboards <ArrowRight size={14} />
          </span>
        </Link>

        <Link
          href="/docs/evals"
          className={`${styles.card} ${styles.cardLink}`}
        >
          <h2 className={styles.cardTitle}>
            <span>Eval methodology</span>
            <FlaskConical size={16} />
          </h2>
          <p className={styles.cardBody}>
            How Evidence Auditor, Question Review, Reference Help, Debrief,
            Skill Rating and Socratic Reflection are benchmarked, gated and
            judged.
          </p>
          <span className={styles.cardAction}>
            Read methodology <ArrowRight size={14} />
          </span>
        </Link>

        <Link
          href="/docs/usage"
          className={`${styles.card} ${styles.cardLink}`}
        >
          <h2 className={styles.cardTitle}>
            <span>Platform usage and BYOK</span>
            <SlidersHorizontal size={16} />
          </h2>
          <p className={styles.cardBody}>
            How timed practice sessions, the Cue2Code Bridge browser extension,
            BYOK provider routing, background usage toggles and skill ratings
            work.
          </p>
          <span className={styles.cardAction}>
            Read usage guide <ArrowRight size={14} />
          </span>
        </Link>
      </section>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Using benchmarks in Settings</h2>
        <p className={styles.cardBody}>
          Every published benchmark in{" "}
          <Link href="/docs/leaderboards" className={styles.inlineLink}>
            Model leaderboards
          </Link>{" "}
          also feeds the quality and latency hints beside each model in{" "}
          <strong>Settings → General</strong>, so you can pair fast open-weight
          models for deterministic checks (such as the auditor and rating) with
          deeper reasoning models for reflection.
        </p>
        <p className={styles.cardBody}>
          Contributors running Cue2Code from source can also turn on the
          interactive Eval suite with{" "}
          <code className={styles.codeInline}>npm run dev:evals</code> (or{" "}
          <code className={styles.codeInline}>C2C_ENABLE_EVAL_SUITE=1</code>).
        </p>
      </section>
    </>
  );
}
