// Call before navigation. Record changes from the first painted shell through
// the last observation, including gaps before a dependent request can start.
export async function watchRegions(page, root, selectors) {
  function install({ root, selectors }) {
    if (window !== window.top) return;
    const samples = [];
    let last;
    let active = true;
    function sample() {
      if (!active) return;
      const shell = document.querySelector(root);
      if (shell?.getClientRects().length || samples.length) {
        const boxes = {};
        for (const [name, selector] of Object.entries(selectors)) {
          const el = document.querySelector(selector);
          const rect = el?.getBoundingClientRect();
          boxes[name] = rect?.width && rect.height && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            ? [rect.x, rect.y, rect.width, rect.height].map(Math.round) : null;
        }
        const key = JSON.stringify(boxes);
        if (last !== key) samples.push({ ms: Math.round(performance.now()), boxes });
        last = key;
      }
      requestAnimationFrame(sample);
    }
    window.__uiPolishRegions = () => {
      active = false;
      return samples;
    };
    requestAnimationFrame(sample);
  }
  await page.addInitScript(install, { root, selectors });
  if (page.url() !== "about:blank") await page.evaluate(install, { root, selectors });
  return () => page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return window.__uiPolishRegions();
  });
}

// Only apply to regions whose geometry is expected to persist in this fixture.
export function assertStable(samples, name, tolerance = 1) {
  if (!samples.length) throw new Error("No rendered shell observed for " + name);
  const initial = samples[0].boxes[name];
  for (const { ms, boxes } of samples) {
    const box = boxes[name];
    if (!box) throw new Error(`${name} missing at ${ms}ms`);
    if (box.some((n, i) => Math.abs(n - initial[i]) > tolerance))
      throw new Error(`${name} moved or resized at ${ms}ms: ${initial} → ${box}`);
  }
}
