import styles from "./page-load-error.module.css";

function goBack() {
  // History length can include a blank page from a newly opened tab.
  const canGoBack =
    window.navigation?.canGoBack ||
    (window.history.length > 1 && document.referrer !== "");

  if (canGoBack) {
    window.history.back();
  } else {
    window.location.assign("/");
  }
}

export default function PageLoadError() {
  return (
    <main className={styles.page}>
      <title>Cue2Code · This page couldn’t load</title>
      <section className={styles.panel} aria-labelledby="page-load-error">
        <h1 id="page-load-error">This page couldn’t load</h1>
        <p>Reload to try again, or go back.</p>
        <div className={styles.actions}>
          <button className={styles.primary} type="button" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button className={styles.secondary} type="button" onClick={goBack}>
            Go back
          </button>
        </div>
      </section>
    </main>
  );
}
