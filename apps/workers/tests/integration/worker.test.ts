import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createPasswordHasher } from "@codenhub/crypto";
import { createSecretBox } from "@symbolon/core";
import * as esbuild from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/*
 * Runs the Worker in workerd, Cloudflare's runtime, against a real D1 database, through Miniflare. The
 * Worker is bundled here with esbuild rather than read from a wrangler build, so the test needs no build
 * step first; wrangler bundles with esbuild too. Like wrangler, it leaves `@codenhub/crypto`'s `argon2.wasm`
 * out of the bundle and uploads it as a compiled module, since workerd compiles no WebAssembly at run time.
 */

const ENTRY = fileURLToPath(new URL("../../src/index.ts", import.meta.url));
const SECRET = "s".repeat(44);
// A test value, never a real key.
const RESEND_KEY = "re_test_value_for_symbolon";

// The package exports no path to the file, only its package.json, next to which it sits in `dist`.
const WASM = join(
  dirname(createRequire(import.meta.url).resolve("@codenhub/crypto/package.json")),
  "dist",
  "argon2.wasm",
);

let script = "";
let wasm: Uint8Array | undefined;
let worker: Miniflare | undefined;

beforeAll(async () => {
  const result = await esbuild.build({
    entryPoints: [ENTRY],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2024",
    conditions: ["workerd", "worker", "browser"],
    external: ["*.wasm"],
    write: false,
  });
  script = result.outputFiles[0]?.text ?? "";
  wasm = await readFile(WASM);
});

afterEach(async () => {
  await worker?.dispose();
  worker = undefined;
});

function start(bindings: Record<string, string>, outbound?: (request: Request) => Promise<Response>): Miniflare {
  worker = new Miniflare(
    convertV4MiniflareOptions({
      modules: [
        { type: "ESModule", path: "worker.js", contents: script },
        { type: "CompiledWasm", path: "argon2.wasm", contents: wasm },
      ],
      compatibilityDate: "2026-07-01",
      d1Databases: ["DB"],
      bindings,
      // Lets a test send the Worker a cron event, as Cloudflare does.
      unsafeTriggerHandlers: true,
      ...(outbound === undefined ? {} : { outboundService: outbound }),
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

  // The reset email is sent after the response, through `waitUntil`: without it, workerd would cancel the send.
  it("shouldMailAPasswordResetAfterTheResponse", async () => {
    const sent: { url: string; body: unknown }[] = [];
    const mf = start({ SYMBOLON_ISSUER: "https://id.example.com", SYMBOLON_SECRET: SECRET }, async (request) => {
      sent.push({ url: request.url, body: await request.json() });
      return Response.json({ id: "sent" });
    });
    await mf.dispatchFetch("https://id.example.com/healthz");
    const db = await mf.getD1Database("DB");
    const box = await createSecretBox(SECRET);
    const mail = { provider: "resend", from: "id@example.com", secret: await box.seal(RESEND_KEY, "mail_secret") };
    await db
      .prepare(
        "INSERT INTO users (id, email, is_email_verified, name, status, created_at, updated_at) VALUES (?, ?, 1, ?, ?, 0, 0)",
      )
      .bind("user-1", "member@example.com", "Member", "active")
      .run();
    await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").bind("mail", JSON.stringify(mail)).run();

    const form = await mf.dispatchFetch("https://id.example.com/password/forgot");
    const csrf = /name="csrf" value="([^"]+)"/.exec(await form.text())?.[1] ?? "";
    const response = await mf.dispatchFetch("https://id.example.com/password/forgot", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Sec-Fetch-Site": "same-origin",
        Cookie: form.headers
          .getSetCookie()
          .map((cookie) => cookie.split(";")[0])
          .join("; "),
      },
      body: new URLSearchParams({ csrf, email: "member@example.com" }).toString(),
    });

    expect(response.status).toBe(200);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      url: "https://api.resend.com/emails",
      body: { from: "id@example.com", to: ["member@example.com"], subject: "Reset your password" },
    });
  });

  // A database moved from the Docker image to Workers keeps its users' passwords: a hash made on Node.js, here by
  // the package's Node.js build, signs in through the Worker's WebAssembly one.
  it("shouldSignInWithAPasswordHashedOnNodeJs", async () => {
    // A test password, never a real one.
    const password = "correct horse battery staple";
    const created = await createPasswordHasher().hash(password);
    if (!created.ok) {
      throw new Error(created.error.issues[0].code);
    }
    const mf = start({ SYMBOLON_ISSUER: "https://id.example.com", SYMBOLON_SECRET: SECRET });
    await mf.dispatchFetch("https://id.example.com/healthz");
    const db = await mf.getD1Database("DB");
    await db
      .prepare(
        "INSERT INTO users (id, email, is_email_verified, name, status, password_hash, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?, 0, 0)",
      )
      .bind("user-1", "member@example.com", "Member", "active", created.value)
      .run();
    const signIn = async (typed: string) => {
      const form = await mf.dispatchFetch("https://id.example.com/login");
      const csrf = /name="csrf" value="([^"]+)"/.exec(await form.text())?.[1] ?? "";
      return mf.dispatchFetch("https://id.example.com/login", {
        method: "POST",
        redirect: "manual",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Sec-Fetch-Site": "same-origin",
          Cookie: form.headers
            .getSetCookie()
            .map((cookie) => cookie.split(";")[0])
            .join("; "),
        },
        body: new URLSearchParams({ csrf, email: "member@example.com", password: typed }).toString(),
      });
    };

    const wrong = await signIn(`${password}!`);
    const right = await signIn(password);

    expect(wrong.status).toBe(401);
    expect(right.status).toBe(303);
    expect(right.headers.getSetCookie().some((cookie) => cookie.startsWith("__Host-symbolon="))).toBe(true);
  });

  it("shouldPurgeWhatExpiredOnItsSchedule", async () => {
    const mf = start({ SYMBOLON_ISSUER: "https://id.example.com", SYMBOLON_SECRET: SECRET });
    await mf.dispatchFetch("https://id.example.com/healthz");
    const db = await mf.getD1Database("DB");
    const insert = db.prepare("INSERT INTO flows (hash, data, expires_at) VALUES (?, ?, ?)");
    await db.batch([insert.bind("expired", "x", 1), insert.bind("live", "x", 4_000_000_000)]);

    const response = await mf.dispatchFetch("https://id.example.com/cdn-cgi/local/scheduled?cron=17+*+*+*+*");

    expect(response.status).toBe(200);
    const left = await db.prepare("SELECT hash FROM flows ORDER BY hash").all();
    expect(left.results.map(({ hash }: { hash: string }) => hash)).toEqual(["live"]);
  });

  it("shouldRefuseToServeWithAnInvalidConfiguration", async () => {
    const mf = start({ SYMBOLON_ISSUER: "http://id.example.com", SYMBOLON_SECRET: SECRET });

    const response = await mf.dispatchFetch("http://id.example.com/healthz");

    expect(response.status).toBe(500);
    expect(await response.text()).toBe("");
  });
});
