import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "server",
    include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts", "tests/security/**/*.test.ts"],
  },
});
