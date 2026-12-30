import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/build-server.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { viewport: { width: 1200, height: 800 }, timezoneId: "UTC", trace: "retain-on-failure" },
});
