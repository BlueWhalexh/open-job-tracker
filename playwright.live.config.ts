import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/live",
  testMatch: "extension-lark.live.spec.ts",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: "list",
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  }
});
