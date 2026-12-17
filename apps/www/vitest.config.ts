import { defineConfig } from "vitest/config";

// Unit tests for the site's text and screenshots. The pages themselves are checked by building them.
export default defineConfig({
  test: {
    name: "www",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
