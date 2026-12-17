import { defineConfig } from "@playwright/test";

// Takes the product screenshots the website shows (screenshots/www.screenshots.ts), apart from the journeys.
// `pnpm --filter @symbolon/e2e run screenshots` builds the Node.js app first, which each language starts with
// support/instance.ts. Chromium only, since the shots are pictures, not checks.
export default defineConfig({
  testDir: "screenshots",
  testMatch: "*.screenshots.ts",
  // Each language seeds an instance of its own, an owner, six users, three roles and five apps, each password
  // hashed with Argon2id, then takes two dozen shots.
  timeout: 300_000,
  reporter: "list",
  use: { browserName: "chromium", ignoreHTTPSErrors: true },
});
