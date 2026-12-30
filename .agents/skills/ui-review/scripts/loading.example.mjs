// The home page's classic view in the contributor sandbox. Adapt the endpoint and assertions to the affected component.
import { loadChromium, newGuardedContext, parseArgs, resolveBase, rewriteJson, stubJson } from "./lib.mjs";
import { watchRegions, assertStable } from "./regions.mjs";
import { observeLoading } from "./loading.mjs";

const { flags } = parseArgs();
const base = resolveBase(flags);
const browser = await (await loadChromium()).launch();
try {
  for (const width of [760, 1440]) {
    for (const mode of ["fast", "slow", "reduced", "failure"]) {
      const { context } = await newGuardedContext(browser, base, width);
      await context.addInitScript(() => localStorage.setItem("c2c:today-mode", "classic"));
      const page = await context.newPage();
      if (mode === "reduced") await page.emulateMedia({ reducedMotion: "reduce" });
      const fail = mode === "failure";
      const finish = await watchRegions(page, ".sidebar-footer", {
        usage: ".sidebar-footer .ai-usage", profile: ".profile-switcher-sidebar",
      });
      const frames = await observeLoading(page, {
        base, endpoint: "/api/state", fail, delay: mode === "fast" ? 0 : 1000,
        trigger: () => page.goto(base + "/", { waitUntil: "commit" }),
        anchor: page.locator(".progress-preview"),
        output: `.local/ui-qa/loading/${mode}-${width}`,
        ready: async () => {
          await page.locator(".today-grid").waitFor({ timeout: 5000 });
          const target = fail ? page.getByText(/Fixture unavailable/).first()
            : page.locator(".mini-stats strong").first().filter({ hasText: /\d/ });
          await target.waitFor({ timeout: 5000 });
          if (page.url() !== base + "/") throw new Error("Unexpected navigation");
        },
      });
      const samples = await finish();
      assertStable(samples, "profile");
      if (samples.some(s => s.boxes.usage)) throw new Error("Unexpected local meter");
      console.log(width, mode, JSON.stringify(frames));
      await context.close();
    }
    // A late panel can change height without moving its own top edge.
    const { context } = await newGuardedContext(browser, base, width);
    await rewriteJson(context, base + "/api/state", (state) => ({
      ...state, aiConfiguration: { label: "Cue2Code AI", mode: "managed", allowManagedFallback: true },
    }));
    await stubJson(context, base + "/api/agent/allowance", 200, {
      allowance: { preview: true, meters: [
        { id: "sessions", unit: "practice sessions", used: 2, limit: 5 },
        { id: "credits", unit: "AI credits", used: 12, limit: 100 },
      ] },
    });
    const page = await context.newPage();
    // This fixture injects policy after first paint. It covers only the second read.
    const card = ".general-settings .settings-card";
    const finish = await watchRegions(page, card, { settings: card, usage: ".sidebar-footer .ai-usage" });
    const frames = await observeLoading(page, {
      base, endpoint: "/api/agent/allowance",
      trigger: () => page.goto(base + "/settings/ai", { waitUntil: "commit" }),
      anchor: page.locator(".general-settings .settings-card").first(),
      output: `.local/ui-qa/loading/usage-${width}`,
      ready: () => page.locator(".ai-usage-row-value:not(.loading-shape)").first().waitFor({ timeout: 5000 }),
    });
    const samples = await finish();
    assertStable(samples, "usage");
    assertStable(samples, "settings");
    await page.locator('a.ai-usage[aria-label^="AI usage preview"]').waitFor({ timeout: 5000 });
    console.log(width, "usage", JSON.stringify(frames));
    await context.close();
  }
} finally {
  await browser.close();
}
