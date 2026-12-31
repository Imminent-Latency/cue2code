import { expect, test } from "@playwright/test";
import { dismissOnboardingIfPresent } from "./helpers/extension-fixtures";

test("onboarding skip, demo exercise run, Finish & review reflection, and Progress sessions", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await dismissOnboardingIfPresent(page);

  await expect(page.getByRole("heading", { name: "Cue" })).toBeVisible();
  await page.getByRole("button", { name: "Try demo exercise" }).click();

  await expect(page.getByText("First repeated reading")).toBeVisible();
  const startAssessmentBtn = page.getByRole("button", {
    name: "Start assessment",
  });
  await expect(startAssessmentBtn).toBeEnabled({ timeout: 30_000 });
  await startAssessmentBtn.click();

  await expect(page.locator(".monaco-editor").first()).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("button", { name: /Run tests/i }).click();
  await expect(page.getByText("Browser judge")).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByText(/Wrong Answer|Compile Error|Runtime Error|Accepted/i).first(),
  ).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "More assessment options" }).click();
  await page.getByRole("menuitem", { name: /Finish & review/i }).click();

  await expect(
    page.getByRole("region", { name: "Attempt reflection" }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByRole("heading", { name: "Quick check-in" }),
  ).toBeVisible();

  await page.goto("/progress/sessions", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Progress" })).toBeVisible();
  await expect(
    page.getByRole("tab", { name: /Sessions/i }),
  ).toHaveAttribute("aria-selected", "true");

  expect(pageErrors).toEqual([]);
});

test.describe("browser language and time zone differ from the server", () => {
  test.use({ locale: "de-DE", timezoneId: "Asia/Tokyo" });

  test("Today shows the date in the browser's language and time zone", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await dismissOnboardingIfPresent(page);

    const now = new Date();
    const inTokyo = (options: Intl.DateTimeFormatOptions) =>
      now.toLocaleDateString("de-DE", { ...options, timeZone: "Asia/Tokyo" });
    await expect(page.locator(".date-chip span")).toHaveText(
      inTokyo({ weekday: "long" }),
    );
    await expect(page.locator(".date-chip strong")).toHaveText(
      inTokyo({ month: "long", day: "numeric" }),
    );
    expect(pageErrors).toEqual([]);
  });
});

test("Cue chat loads its thread over a slow connection without reloading it", async ({
  page,
}) => {
  let loads = 0;
  await page.route("**/api/today-chat?*", async (route) => {
    loads += 1;
    const dayKey = new URL(route.request().url()).searchParams.get("day");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route
      .fulfill({
        json: {
          dayKey,
          messages: [
            {
              id: "slow-1",
              dayKey,
              seq: 1,
              role: "assistant",
              text: "Saved reply from a slow server",
              blocks: [],
              createdAt: Date.now(),
            },
          ],
        },
      })
      .catch(() => {});
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await dismissOnboardingIfPresent(page);
  await expect(page.getByText("Saved reply from a slow server")).toBeVisible();

  // The page clock ticks every 250 ms and must not load the thread again. One more load
  // is fine: the thread reloads when a slow AI sign-in check finishes.
  const settled = loads;
  await page.waitForTimeout(1_500);
  expect(loads - settled).toBeLessThanOrEqual(1);
});

test("a stored classic view never shows the chat first, and switching back shows it", async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("c2c:today-mode"))
      localStorage.setItem("c2c:today-mode", "classic");
    const seen = new Set<string>();
    const sample = () => {
      const chat = document.querySelector(".today-chat-shell");
      if (chat && getComputedStyle(chat).visibility !== "hidden") seen.add("chat");
      if (document.querySelector(".today-grid")) seen.add("classic");
      document.documentElement.dataset.seenViews = [...seen].join(",");
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await dismissOnboardingIfPresent(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".today-grid")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-seen-views", "classic");

  await page.getByText("Chat", { exact: true }).click();
  await expect(page.locator(".today-chat-composer")).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator(".today-chat-composer")).toBeVisible();
});

test("Settings Connections tabs, /extension wizard, and /settings/ide preferences", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("/settings/connections", { waitUntil: "domcontentloaded" });
  await dismissOnboardingIfPresent(page);

  await expect(
    page.getByRole("heading", { name: "Browser extension" }),
  ).toBeVisible();
  await page.getByText("Local AI & agents", { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Local Ollama & localhost AI/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Local coding agents (ACP)" }),
  ).toBeVisible();

  await page.getByText("Companion host setup (macOS & Linux)").click();
  await expect(
    page.getByText("node tools/setup-acp-companion.mjs --force"),
  ).toBeVisible();

  await page.getByText("Connected sites", { exact: true }).click();
  await expect(
    page.getByText(/Allowed practice sites|No practice sites are allowed/),
  ).toBeVisible();

  await page.goto("/extension", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("button", { name: /Install/i }).first(),
  ).toBeVisible();
  await expect(page.getByText("Site & AI access")).toBeVisible();
  await expect(page.getByText("Sign in", { exact: true })).toBeVisible();

  await page.goto("/settings/ide", { waitUntil: "domcontentloaded" });
  await expect(
    page.getByRole("heading", { name: "Editor preferences" }),
  ).toBeVisible();

  expect(pageErrors).toEqual([]);
});

test("Topbar Updates popover marks seen and Feedback feature suggestion persists to Reports", async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await dismissOnboardingIfPresent(page);

  const updatesBtn = page.locator("button.whats-new-btn");
  await expect(updatesBtn).toBeVisible();
  await updatesBtn.click();
  await expect(page.getByText("What's new", { exact: true })).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("button.whats-new-btn .whats-new-dot")).toHaveCount(
    0,
  );

  const suggestion = `E2E feature suggestion (${testInfo.project.name}) ${Date.now()}`;
  await page.locator("button.report-problem-btn").click();
  await page.getByRole("menuitem", { name: /Suggest a feature/i }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.locator("textarea").fill(suggestion);
  await dialog.getByRole("button", { name: "Submit suggestion" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });

  await page.goto("/settings/reports", { waitUntil: "domcontentloaded" });
  await expect(page.getByText(suggestion)).toBeVisible({ timeout: 15_000 });

  expect(pageErrors).toEqual([]);
});

test("standalone /ide workbench boots Monaco and runs QuickJS JavaScript starter", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("/ide", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".wb-workbench")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".monaco-editor").first()).toBeVisible({
    timeout: 20_000,
  });

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect
    .poll(() => page.locator("body").innerText(), { timeout: 20_000 })
    .toContain("Hello from Cue2Code IDE (JS)");

  expect(pageErrors).toEqual([]);
});
