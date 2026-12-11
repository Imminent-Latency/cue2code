import Link from "next/link";
import { ArrowRight, FlaskConical, SlidersHorizontal, Trophy } from "lucide-react";
import { getPublishedEvalSnapshot } from "@/lib/eval-benchmarks";
import styles from "@/components/docs/docs.module.css";

export default function DocsOverviewPage() {
  const snapshot = getPublishedEvalSnapshot();

  return (
    <>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Cue2Code Documentation</h1>
        <p className={styles.lead}>
          Reference guides for Cue2Code&apos;s coding practice loop, BYOK model
          customization, and published multi-model evaluation benchmarks.
        </p>
      </header>

      <section className={styles.statGrid} aria-label="Published benchmark snapshot summary">
        <div className={styles.statCard}>
          <span className={styles.statValue}>
            {snapshot.summary.totalBenchmarkedModels}
          </span>
          <span className={styles.statLabel}>Benchmarked models</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>{snapshot.summary.totalModes}</span>
          <span className={styles.statLabel}>Agent roles &amp; eval modes</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>
            {snapshot.summary.totalFixtureCases}
          </span>
          <span className={styles.statLabel}>Golden benchmark fixtures</span>
        </div>
        <div className={styles.statCard}>
          <span className={styles.statValue}>
            {snapshot.summary.totalAggregatedRuns}
          </span>
          <span className={styles.statLabel}>Aggregated benchmark runs</span>
        </div>
      </section>

      <section className={styles.cardGrid} aria-label="Documentation guides">
        <Link href="/docs/leaderboards" className={`${styles.card} ${styles.cardLink}`}>
          <h2 className={styles.cardTitle}>
            <span>Model Leaderboards</span>
            <Trophy size={16} />
          </h2>
          <p className={styles.cardBody}>
            Compare {snapshot.summary.totalBenchmarkedModels} open-weight and frontier
            models across all {snapshot.summary.totalModes} agent roles — filter by
            provider, sort by speed or quality gates, and pick the best BYOK routing.
          </p>
          <span className={styles.pill} style={{ alignSelf: "flex-start" }}>
            Open leaderboards <ArrowRight size={12} style={{ marginLeft: 4 }} />
          </span>
        </Link>

        <Link href="/docs/evals" className={`${styles.card} ${styles.cardLink}`}>
          <h2 className={styles.cardTitle}>
            <span>Eval Methodology &amp; Results</span>
            <FlaskConical size={16} />
          </h2>
          <p className={styles.cardBody}>
            Understand how Evidence Auditor, Question Review, Reference Help, Debrief,
            Skill Rating, and Socratic Reflection are benchmarked, gated, and judged.
          </p>
          <span className={styles.pill} style={{ alignSelf: "flex-start" }}>
            Read methodology <ArrowRight size={12} style={{ marginLeft: 4 }} />
          </span>
        </Link>

        <Link href="/docs/usage" className={`${styles.card} ${styles.cardLink}`}>
          <h2 className={styles.cardTitle}>
            <span>Platform Usage &amp; BYOK</span>
            <SlidersHorizontal size={16} />
          </h2>
          <p className={styles.cardBody}>
            Learn how timed practice sessions, the Cue2Code Bridge browser extension,
            BYOK provider routing, background usage toggles, and skill ratings work.
          </p>
          <span className={styles.pill} style={{ alignSelf: "flex-start" }}>
            Read usage guide <ArrowRight size={12} style={{ marginLeft: 4 }} />
          </span>
        </Link>
      </section>

      <section className={styles.card}>
        <h2 className={styles.cardTitle}>Using benchmarks in Settings</h2>
        <p className={styles.cardBody}>
          Every published benchmark in{" "}
          <Link href="/docs/leaderboards" className={styles.inlineLink}>
            Model Leaderboards
          </Link>{" "}
          also powers the inline quality and latency hints inside{" "}
          <strong>Settings → General</strong>, helping you mix fast open-weight models
          for deterministic checks (like Auditor and Rating) with deep reasoning models
          for Socratic reflection.
        </p>
        <p className={styles.cardBody}>
          Local contributors running Cue2Code from source can also enable the
          interactive Eval Suite module via{" "}
          <code className={styles.codeInline}>npm run dev:evals</code> (or{" "}
          <code className={styles.codeInline}>C2C_ENABLE_EVAL_SUITE=1</code>).
        </p>
      </section>
    </>
  );
}
