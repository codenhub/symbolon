import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

/*
 * Runs the Worker in workerd, Cloudflare's runtime, against a real D1 database, through Miniflare. The
 * Worker is bundled here with esbuild rather than read from a wrangler build, so the test needs no build
 * step first; wrangler bundles with esbuild too.
 */

const ENTRY = fileURLToPath(new URL("../../src/index.ts", import.meta.url));
const SECRET = "s".repeat(44);

let script = "";
let worker: Miniflare | undefined;

beforeAll(async () => {
  const result = await esbuild.build({
    entryPoints: [ENTRY],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2024",
    conditions: ["workerd", "worker", "browser"],
    write: false,
  });
  script = result.outputFiles[0]?.text ?? "";
});

afterEach(async () => {
  await worker?.dispose();
  worker = undefined;
});

function start(bindings: Record<string, string>): Miniflare {
  worker = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script,
      compatibilityDate: "2026-07-01",
      d1Databases: ["DB"],
      bindings,
    }),
  );
  return worker;
}

describe("the Worker", () => {
  it("shouldMigrateD1AndAnswerTheHealthCheck", async () => {
    const mf = start({ SYMBOLON_ISSUER: "https://id.example.com", SYMBOLON_SECRET: SECRET });

    const response = await mf.dispatchFetch("https://id.example.com/healthz");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("Strict-Transport-Security")).toContain("max-age=");
  });

  // workerd generates the first signing key, and hands a form body through the request the handler rebuilds on
  // the issuer's URL: `client_id` is only in the body, so a 401 means the provider read it.
  it("shouldServeTheProtocolEndpoints", async () => {
    const mf = start({ SYMBOLON_ISSUER: "https://id.example.com", SYMBOLON_SECRET: SECRET });

    const discovery = await mf.dispatchFetch("https://worker.example.workers.dev/.well-known/openid-configuration");
    const jwks = await mf.dispatchFetch("https://id.example.com/jwks");
    const token = await mf.dispatchFetch("https://id.example.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=authorization_code&code=x&client_id=nobody&client_secret=wrong",
    });

    expect(await discovery.json()).toMatchObject({ issuer: "https://id.example.com" });
    expect(((await jwks.json()) as { keys: unknown[] }).keys).toHaveLength(1);
    expect(token.status).toBe(401);
    expect(await token.json()).toMatchObject({ error: "invalid_client" });
  });

  it("shouldRefuseToServeWithAnInvalidConfiguration", async () => {
    const mf = start({ SYMBOLON_ISSUER: "http://id.example.com", SYMBOLON_SECRET: SECRET });

    const response = await mf.dispatchFetch("http://id.example.com/healthz");

    expect(response.status).toBe(500);
    expect(await response.text()).toBe("");
  });
});
