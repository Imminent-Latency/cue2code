/** Apps draw a page some time after its address changed. */
const PAGE_DRAWN_MS = [500, 2000];

/**
 * Calls back when another page may be on screen, and again once the app had time to draw it.
 * Only then is it known whether the address ends with the name of a section.
 */
export function watchPage(onChange: () => void): () => void {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const stop = () => timers.forEach(clearTimeout);
  const checkLater = () => {
    stop();
    timers = PAGE_DRAWN_MS.map((ms) => setTimeout(onChange, ms));
  };
  const onNavigate = () => {
    onChange();
    checkLater();
  };
  checkLater();
  // `navigation` also reports the history calls that frameworks make.
  const { navigation } = window as { navigation?: EventTarget };
  navigation?.addEventListener("currententrychange", onNavigate);
  return () => {
    stop();
    navigation?.removeEventListener("currententrychange", onNavigate);
  };
}

/** Page scripts can dispatch events to window and document outside the shadow root. */
export function trustedListener<E extends Event>(listener: (event: E) => void) {
  return (event: E) => {
    if (event.isTrusted) listener(event);
  };
}
