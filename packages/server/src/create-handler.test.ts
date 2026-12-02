import { type Config, createLogger, type Store } from "@symbolon/core";
import { createSqliteStore } from "@symbolon/store-sqlite";
import { describe, expect, it } from "vitest";

import { createHandler } from "./create-handler";

const CONFIG: Config = { issuer: "https://id.example.com", secret: "s".repeat(44), isDevMode: false };

const SILENT = createLogger(() => {});

// A real store, in memory, unmigrated: the health check needs only the connection.
function memoryStore(): Store {
  return createSqliteStore({ path: ":memory:" });
}

function handlerWith(store: Store = memoryStore(), logger = SILENT) {
  return createHandler({ config: CONFIG, store, logger, announce: () => {} });
}

describe("createHandler", () => {
  it("shouldAnswerTheHealthCheck", async () => {
    const response = await handlerWith()(new Request("https://id.example.com/healthz"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("shouldAnswerUnknownPathsWith404", async () => {
    // The page shows the instance's branding, which a migrated store holds.
    const store = memoryStore();
    await store.migrate();
    const response = await handlerWith(store)(new Request("https://id.example.com/nope"));

    expect(response.status).toBe(404);
  });

  it("shouldFailTheHealthCheckWhenTheStoreIsDown", async () => {
    const store = memoryStore();
    await store.close();

    const response = await handlerWith(store)(new Request("https://id.example.com/healthz"));

    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("closed");
  });

  it("shouldStillAnswer500WhenTheLoggerThrows", async () => {
    const store = memoryStore();
    await store.close();
    const throwing = {
      error() {
        throw new Error("logger down");
      },
    };

    const response = await handlerWith(store, throwing)(new Request("https://id.example.com/healthz"));

    expect(response.status).toBe(500);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("shouldLogAnUnexpectedErrorWithThePathButNotTheQuery", async () => {
    const store = memoryStore();
    await store.close();
    const lines: string[] = [];

    await handlerWith(
      store,
      createLogger((line) => lines.push(line)),
    )(new Request("https://id.example.com/healthz?code=query-under-test"));

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ event: "request_failed", method: "GET", path: "/healthz" });
    expect(lines[0]).not.toContain("query-under-test");
  });

  it.each(["/healthz", "/nope"])("shouldSendSecurityHeadersOn%s", async (path) => {
    const response = await handlerWith()(new Request(`https://id.example.com${path}`));

    expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("Strict-Transport-Security")).toBe("max-age=63072000");
  });

  it("shouldLeaveCrossOriginOpenerPolicyToThePagesThatNeedIt", async () => {
    const response = await handlerWith()(new Request("https://id.example.com/healthz"));

    expect(response.headers.has("Cross-Origin-Opener-Policy")).toBe(false);
  });

  it("shouldOmitHstsOnPlainHttp", async () => {
    const handler = createHandler({
      config: { ...CONFIG, issuer: "http://localhost:3000", isDevMode: true },
      store: memoryStore(),
      logger: SILENT,
      announce: () => {},
    });

    const response = await handler(new Request("http://localhost:3000/healthz"));

    expect(response.headers.has("Strict-Transport-Security")).toBe(false);
  });
});
