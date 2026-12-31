import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.C2C_E2E_PORT || 4392);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node e2e/helpers/start-e2e-server.mjs",
    url: `${baseURL}/api/state`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  projects: [
    {
      name: "app-chromium",
      testMatch: /app\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], channel: "chromium" },
    },
    {
      name: "app-firefox",
      testMatch: /app\.spec\.ts/,
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "extension-chromium",
      testMatch: /extension-chromium\.spec\.ts/,
    },
    {
      name: "page-tools-chromium",
      testMatch: /page-tools-chromium\.spec\.ts/,
    },
    {
      name: "extension-firefox",
      testMatch: /extension-firefox\.spec\.ts/,
    },
  ],
});
