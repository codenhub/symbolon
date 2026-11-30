import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

describe("styles.generated.ts", () => {
  it("shouldMatchWhatThePageTemplatesUse", () => {
    const script = fileURLToPath(new URL("../../scripts/build-styles.mjs", import.meta.url));

    // Fails, naming the command that fixes it, when a template uses a class the stylesheet lacks.
    expect(() => execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" })).not.toThrow();
  }, 30_000);
});
