import type { Metadata } from "next";
import Link from "next/link";
import styles from "@/components/docs/docs.module.css";

export const metadata: Metadata = {
  title: "Platform Usage & BYOK · Cue2Code Docs",
  description:
    "How to practice on Cue2Code, connect the browser bridge extension, configure BYOK models, and understand skill ratings.",
};

export default function DocsUsagePage() {
  return (
    <>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Platform Usage &amp; BYOK Guide</h1>
        <p className={styles.lead}>
          How Cue2Code&apos;s practice workflow, browser extension, skill rating engine,
          and Bring-Your-Own-Key (BYOK) model routing work together.
        </p>
      </header>

      <section id="practice-loop" className={styles.card}>
        <h2 className={styles.cardTitle}>1. The Practice Loop</h2>
        <ul className={styles.proseList}>
          <li>
            <strong>Timed Assessment:</strong> Pick a problem from{" "}
            <strong>Today</strong> or <strong>Problem Library</strong> (or import one by
            slug) and solve inside the multi-language browser IDE while keystrokes, edits,
            runs, and pauses are recorded on a lossless UTF-16 timeline.
          </li>
          <li>
            <strong>3-Question Intake &amp; Question Review:</strong> After finishing
            or pausing, complete a brief reflection check-in. An optional background pass
            anchors targeted follow-up questions to exact moments in your coding timeline.
          </li>
          <li>
            <strong>Evidence-Audited Socratic Reflection &amp; Debrief:</strong> Instead
            of giving generic feedback, the coach cites exact event sequences verified by
            the Evidence Auditor, then synthesizes strengths, blind spots, and a focused
            drill.
          </li>
        </ul>
      </section>

      <section id="extension" className={styles.card}>
        <h2 className={styles.cardTitle}>2. Browser Extension (Cue2Code Bridge)</h2>
        <p className={styles.cardBody}>
          Cue2Code Bridge keeps your LeetCode and Advent of Code credentials strictly
          inside your browser without ever uploading session cookies or persisting
          third-party problem statements on Cue2Code servers:
        </p>
        <ul className={styles.proseList}>
          <li>
            Problem descriptions and starter code are fetched directly by your browser
            session and cached locally in browser storage (<code className={styles.codeInline}>IndexedDB</code>).
          </li>
          <li>
            Site permissions for <code className={styles.codeInline}>leetcode.com</code>{" "}
            and <code className={styles.codeInline}>adventofcode.com</code> are optional
            and granted explicitly via{" "}
            <strong>Chrome Extensions → Details → Extension options</strong>.
          </li>
          <li>
            Submission requests use an idempotent browser journal so network drops never
            double-submit a solution.
          </li>
        </ul>
      </section>

      <section id="byok" className={styles.card}>
        <h2 className={styles.cardTitle}>3. BYOK &amp; Model Customization</h2>
        <p className={styles.cardBody}>
          Every Cue2Code AI role can run on your own API provider or mixed team of
          providers.
        </p>
        <ul className={styles.proseList}>
          <li>
            <strong>Add a provider:</strong> Open{" "}
            <strong>Settings → Connections</strong> and add an OpenAI-compatible
            endpoint (such as OpenAI, OpenRouter, Ollama Cloud, or any local OpenAI-compatible
            gateway) with your own API key.
          </li>
          <li>
            <strong>Customize per feature:</strong> Open{" "}
            <strong>Settings → General → Feature configuration</strong> and switch to{" "}
            <strong>Custom</strong> (or start from a team profile). You can assign fast,
            inexpensive models to high-frequency checks (<strong>Evidence Auditor</strong>{" "}
            and <strong>Reference Help</strong>) and flagship models to{" "}
            <strong>Socratic Reflection</strong> and <strong>Focused Coaching</strong>.
          </li>
          <li>
            <strong>Compare real benchmarks first:</strong> Check{" "}
            <Link href="/docs/leaderboards" className={styles.inlineLink}>
              Model Leaderboards
            </Link>{" "}
            before picking models; the same benchmark data automatically annotates each
            model dropdown in Settings.
          </li>
          <li>
            <strong>Control background API spend:</strong> Inside{" "}
            <strong>Settings → General → Background &amp; usage controls</strong>, toggle
            off <em>Background analysis while solving</em> or{" "}
            <em>Prepare review during intake</em> if you want zero speculative calls while
            coding.
          </li>
        </ul>
      </section>

      <section id="ratings" className={styles.card}>
        <h2 className={styles.cardTitle}>4. Skill Ratings &amp; Problem Prescription</h2>
        <p className={styles.cardBody}>
          Cue2Code models your coding mastery across{" "}
          <strong>13 algorithmic domains</strong> using a hierarchical Glicko /
          Bradley-Terry rating model paired with an FSRS concept-retention ledger:
        </p>
        <ul className={styles.proseList}>
          <li>
            Every completed session scores clean execution, complexity accuracy, and how
            thoroughly you explained your approach during reflection (a 7-row rubric from
            stuck to optimal clean intuition).
          </li>
          <li>
            Both domain ratings and underlying algorithmic concepts track uncertainty (RD)
            and spaced-repetition decay so <strong>Today</strong> recommends problems at
            your highest-leverage growth frontier without spoiling pattern names upfront.
          </li>
        </ul>
      </section>

      <section id="languages" className={styles.card}>
        <h2 className={styles.cardTitle}>5. Six Browser WASM Runtimes</h2>
        <p className={styles.cardBody}>
          Write and type-check solutions directly in your browser across{" "}
          <strong>Java 25</strong>, <strong>C++23</strong>, <strong>Python 3.14</strong>,{" "}
          <strong>JavaScript (ES2024)</strong>, <strong>TypeScript 7</strong>, and{" "}
          <strong>Rust</strong> — using open-source browser WASM toolchains cached
          locally after warm-up in <strong>Settings → Connections</strong>.
        </p>
      </section>
    </>
  );
}
