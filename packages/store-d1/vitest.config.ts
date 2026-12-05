import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "store-d1",
    include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts"],
    // Each case starts its own workerd and migrates a fresh database, about 1.4 s, so on a loaded machine
    // running the whole suite in parallel a case can pass 5 s without hanging.
    testTimeout: 15_000,
  },
});
