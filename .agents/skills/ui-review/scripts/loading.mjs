// Run inside a guarded context. Install before navigating or triggering an in-page action.
// One probe per page. Keep repeated reads pending together so a retry cannot mask the delay.
export async function observeLoading(page, {
  base, endpoint, trigger, ready, anchor, output, delay = 1000, fail = false,
}) {
  const matches = (url) => url.origin === base && url.pathname === endpoint;
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const intercept = async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    started.resolve();
    await gate.promise;
    if (fail) return route.fulfill({ status: 503, json: { error: "Fixture unavailable" } });
    return route.fallback();
  };
  const frames = [];
  async function capture(phase) {
    const box = anchor && await anchor.count() ? await anchor.boundingBox() : null;
    frames.push({ phase, box });
    await page.screenshot({ path: output + "-" + phase + ".png" });
  }
  let timer;
  await page.route(matches, intercept);
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("No GET observed for " + endpoint)), 15000);
    });
    // Trigger must return before the held read completes, e.g. goto with waitUntil: "commit".
    await Promise.race([Promise.all([trigger(), started.promise]), timeout]);
    clearTimeout(timer);
    if (delay) {
      await page.waitForTimeout(delay);
      await capture("pending");
    }
    const response = page.waitForResponse((r) =>
      matches(new URL(r.url())) && r.request().method() === "GET", { timeout: 15000 });
    gate.resolve();
    const result = await response;
    if (fail ? result.status() !== 503 : !result.ok())
      throw new Error("Unexpected response " + result.status() + " for " + endpoint);
    await capture("arrival");
    await ready();
    await capture(fail ? "error" : "ready");
    return frames;
  } finally {
    clearTimeout(timer);
    gate.resolve();
    await page.unroute(matches, intercept);
  }
}
