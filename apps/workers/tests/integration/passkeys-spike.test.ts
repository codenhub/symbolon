import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { describe, expect, it } from "vitest";

import { runSpike, type SpikeDb, type Step } from "../spike/passkeys";

// SPIKE, not for main: the passkey scenario on Node.js (node:sqlite) and in workerd (D1).

function report(steps: Step[]): string {
  return steps.map((s) => `${s.ok ? "ok  " : "FAIL"} ${s.name}${s.detail ? ` (${s.detail})` : ""}`).join("\n");
}

describe("passkeys spike", () => {
  it("runs on Node.js with SQLite", async () => {
    const sqlite = new DatabaseSync(":memory:");
    const db: SpikeDb = {
      run: async (sql, ...params) => void sqlite.prepare(sql).run(...(params as never[])),
      first: async (sql, ...params) => sqlite.prepare(sql).get(...(params as never[])) as never,
      all: async (sql, ...params) => sqlite.prepare(sql).all(...(params as never[])) as never,
    };
    const steps = await runSpike(db);
    console.log(`node:\n${report(steps)}`);
    expect(steps.filter((s) => !s.ok)).toEqual([]);
  });

  it("runs in workerd with D1", async () => {
    const built = await esbuild.build({
      entryPoints: [fileURLToPath(new URL("../spike/worker.ts", import.meta.url))],
      bundle: true,
      format: "esm",
      platform: "neutral",
      target: "es2024",
      conditions: ["workerd", "worker", "browser"],
      write: false,
    });
    const mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: [{ type: "ESModule", path: "worker.js", contents: built.outputFiles[0]?.text ?? "" }],
        compatibilityDate: "2026-07-01",
        d1Databases: ["DB"],
      }),
    );
    try {
      const steps = (await (await mf.dispatchFetch("https://id.example.com/")).json()) as Step[];
      console.log(`workerd:\n${report(steps)}`);
      expect(steps.filter((s) => !s.ok)).toEqual([]);
    } finally {
      await mf.dispose();
    }
  }, 60_000);
});
