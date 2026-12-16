import type { Metadata } from "next";
import Link from "next/link";
import styles from "@/components/docs/docs.module.css";

export const metadata: Metadata = {
  title: "Cue2Code · Docs · Platform usage and BYOK",
  description:
    "How to practice on Cue2Code, connect the browser bridge extension, configure BYOK models, and understand skill ratings.",
};

export default function DocsUsagePage() {
  return (
    <>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Platform usage and BYOK</h1>
        <p className={styles.lead}>
          How the practice workflow, the browser extension, skill ratings and
          bring-your-own-key (BYOK) model routing work together.
        </p>
      </header>

      <section id="practice-loop" className={styles.card}>
        <h2 className={styles.sectionTitle}>1. The practice loop</h2>
        <ul className={styles.proseList}>
          <li>
            <strong>Timed assessment:</strong> Start a prescribed challenge from{" "}
            <strong>Today</strong> and solve it in the browser IDE while keystrokes,
            edits, runs and pauses are recorded on a timeline. You can also inspect
            available problems in <strong>Settings → Problem library</strong> for
            diagnostics, or work through <strong>Puzzles</strong>{" "}
            (Advent of Code and Systems Check).
          </li>
          <li>
            <strong>Three-question intake and Question Review:</strong> After
            finishing or pausing, answer a short reflection check-in. An optional
            background pass ties follow-up questions to exact moments in your recording.
          </li>
          <li>
            <strong>Evidence-audited reflection and debrief:</strong> The coach cites
            exact events from your recording, each checked by the Evidence Auditor, then
            sums up strengths, blind spots and one focused drill.
          </li>
        </ul>
      </section>

      <section id="extension" className={styles.card}>
        <h2 className={styles.sectionTitle}>2. Browser extension (Cue2Code Bridge)</h2>
        <p className={styles.cardBody}>
          Cue2Code Bridge keeps your LeetCode, Advent of Code, and Systems Check
          credentials inside your browser and connects local AI endpoints such as
          Local Ollama. It never uploads session cookies and never stores third-party
          problem statements on Cue2Code servers:
        </p>
        <ul className={styles.proseList}>
          <li>
            <Link href="/extension" className={styles.inlineLink}>
              Extension setup
            </Link>{" "}
            walks through installing it, allowing a site or Local Ollama access, and
            signing in, and shows whether the connection is working.
          </li>
          <li>
            Problem descriptions and starter code are fetched directly by your browser
            session and cached locally in browser storage (<code className={styles.codeInline}>IndexedDB</code>).
          </li>
          <li>
            Access to <code className={styles.codeInline}>adventofcode.com</code> and{" "}
            <code className={styles.codeInline}>systemscheck.dev</code> is pre-granted
            on Chromium for browsing public puzzles (and opt-in on Firefox), while{" "}
            <code className={styles.codeInline}>leetcode.com</code> and{" "}
            <code className={styles.codeInline}>127.0.0.1 / localhost</code> (Local Ollama)
            are optional and granted explicitly via{" "}
            <strong>Chrome Extensions → Details → Extension options</strong>.
          </li>
          <li>
            Submission requests use an idempotent browser journal so network drops never
            double-submit a solution.
          </li>
        </ul>
      </section>

      <section id="byok" className={styles.card}>
        <h2 className={styles.sectionTitle}>3. BYOK and model customization</h2>
        <p className={styles.cardBody}>
          Every Cue2Code AI role can run on your own API provider, or on a mix of
          providers.
        </p>
        <ul className={styles.proseList}>
          <li>
            <strong>Add a provider:</strong> Open{" "}
            <strong>Settings → AI → Providers</strong> and enable or add an
            OpenAI-compatible endpoint. Remote endpoints (such as OpenAI, OpenRouter,
            and Ollama Cloud) connect directly without the browser extension; Local
            Ollama (<code className={styles.codeInline}>127.0.0.1:11434</code>) and
            other localhost endpoints require <strong>Cue2Code Bridge</strong> in both
            local and hosted sessions.
          </li>
          <li>
            <strong>Customize per feature:</strong> Open{" "}
            <strong>Settings → AI → Feature configuration</strong> and switch to{" "}
            <strong>Custom</strong> (or start from a team profile). You can give fast,
            inexpensive models to the frequent checks (<strong>Evidence verification</strong>{" "}
            and <strong>Cue</strong>) and stronger models to{" "}
            <strong>Reflection</strong> and <strong>Focused coaching</strong>.
          </li>
          <li>
            <strong>Compare benchmarks first:</strong> Check{" "}
            <Link href="/docs/leaderboards" className={styles.inlineLink}>
              Model leaderboards
            </Link>{" "}
            before picking models; the same benchmark data appears beside each model
            picker in Settings.
          </li>
          <li>
            <strong>Control background API spend:</strong> Inside{" "}
            <strong>Settings → AI → Background &amp; usage controls</strong>, turn
            off <strong>Background analysis while solving</strong> or{" "}
            <strong>Prepare review during intake</strong> if you want no speculative
            calls while coding.
          </li>
        </ul>
      </section>

      <section id="ratings" className={styles.card}>
        <h2 className={styles.sectionTitle}>4. Skill ratings and problem prescription</h2>
        <p className={styles.cardBody}>
          Cue2Code rates your skill across{" "}
          <strong>13 algorithmic domains</strong> with a hierarchical Glicko /
          Bradley-Terry rating model and an FSRS concept-retention ledger:
        </p>
        <ul className={styles.proseList}>
          <li>
            Every completed session scores clean execution, complexity accuracy, and how
            thoroughly you explained your approach during reflection (a 7-row rubric from
            stuck to optimal clean intuition).
          </li>
          <li>
            Domain ratings and the concepts under them track uncertainty (RD) and
            spaced-repetition decay, so <strong>Today</strong> recommends the problems
            where practice will help most, without naming the pattern up front.
          </li>
        </ul>
      </section>

      <section id="languages" className={styles.card}>
        <h2 className={styles.sectionTitle}>5. Seven browser WASM runtimes</h2>
        <p className={styles.cardBody}>
          Write and type-check solutions directly in your browser across{" "}
          <strong>Java 25</strong>, <strong>C++23</strong>, <strong>Python 3.14</strong>,{" "}
          <strong>JavaScript (ES2024)</strong>, <strong>TypeScript 7</strong>,{" "}
          <strong>Rust</strong>, and <strong>C# (.NET 8)</strong>. In{" "}
          <strong>Settings → IDE</strong>, you can{" "}
          <strong>install</strong> any toolchain into offline browser storage so it
          persists across reloads, or <strong>warm up</strong> its editor worker in
          memory before starting a session.
        </p>
      </section>
    </>
  );
}
