import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "workers",
    include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts"],
    // Each case starts its own workerd and migrates a fresh D1 database, as the store-d1 cases do, so a loaded
    // machine running the whole suite in parallel can take a case past 5 s without it hanging.
    testTimeout: 15_000,
  },
});
