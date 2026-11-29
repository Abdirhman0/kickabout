import { defineConfig, devices } from "@playwright/test";

/** E2E against the full stack. Default target: Caddy edge on :8080 (docker compose --profile apps). */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8080",
    trace: "retain-on-failure",
    viewport: { width: 1440, height: 900 },
  },
  // E2E_CHANNEL=chrome uses the locally installed Google Chrome instead of the downloaded Playwright Chromium.
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}) },
    },
  ],
});
