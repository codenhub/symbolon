import type { Server } from "node:http";
import { request as httpRequest } from "node:http";

import type { Handler } from "@symbolon/server";
import { afterEach, describe, expect, it } from "vitest";

import { clientIp, serve } from "../../src/serve";

let server: Server | undefined;

afterEach(async () => {
  await new Promise((resolve) => server?.close(resolve) ?? resolve(undefined));
  server = undefined;
});

async function start(handler: Handler, trustedProxies = 0): Promise<number> {
  const started = await serve(handler, {
    origin: "https://id.example.com",
    port: 0,
    host: "127.0.0.1",
    trustedProxies,
  });
  server = started.server;
  return started.port;
}

describe("clientIp", () => {
  it("shouldIgnoreForwardedForWithoutTrustedProxies", () => {
    expect(clientIp("192.0.2.1", "203.0.113.9", 0)).toBe("192.0.2.1");
  });

  it("shouldTakeTheAddressTheOutermostTrustedProxySaw", () => {
    // The client wrote 198.51.100.66 itself; the first proxy appended 203.0.113.9, the second is the peer.
    expect(clientIp("192.0.2.1", "198.51.100.66, 203.0.113.9", 1)).toBe("203.0.113.9");
    expect(clientIp("192.0.2.1", "198.51.100.66, 203.0.113.9, 10.0.0.2", 2)).toBe("203.0.113.9");
  });

  it("shouldKnowNoAddressWhenTheChainIsShortOrNotAnAddress", () => {
    expect(clientIp("192.0.2.1", undefined, 1)).toBeUndefined();
    expect(clientIp("192.0.2.1", "not-an-ip", 1)).toBeUndefined();
  });
});

describe("serve", () => {
  it("shouldPassTheClientAddressFromTheTrustedProxy", async () => {
    let seen: string | undefined;
    const port = await start(async (_request, client) => {
      seen = client?.ip;
      return new Response("ok");
    }, 1);

    await fetch(`http://127.0.0.1:${port}/`, { headers: { "X-Forwarded-For": "203.0.113.9" } });

    expect(seen).toBe("203.0.113.9");
  });

  it("shouldBuildTheRequestUrlOnTheConfiguredOriginNotTheHostHeader", async () => {
    let seen = "";
    const port = await start(async (request) => {
      seen = request.url;
      return new Response("ok");
    });

    await fetch(`http://127.0.0.1:${port}/healthz?a=1`, { headers: { Host: "evil.example" } });

    expect(seen).toBe("https://id.example.com/healthz?a=1");
  });

  it("shouldKeepADoubleSlashTargetOnTheConfiguredOrigin", async () => {
    let seen = "";
    const port = await start(async (request) => {
      seen = request.url;
      return new Response("ok");
    });

    await new Promise<void>((resolve, reject) => {
      httpRequest({ host: "127.0.0.1", port, path: "//evil.example/x" }, (response) => {
        response.resume();
        response.on("end", resolve);
      })
        .on("error", reject)
        .end();
    });

    expect(new URL(seen).origin).toBe("https://id.example.com");
  });

  it("shouldPassTheBodyAndReturnTheResponse", async () => {
    const port = await start(async (request) => new Response(await request.text(), { status: 201 }));

    const response = await fetch(`http://127.0.0.1:${port}/echo`, { method: "POST", body: "hello" });

    expect(response.status).toBe(201);
    expect(await response.text()).toBe("hello");
  });

  it("shouldSendEveryCookieAsItsOwnHeader", async () => {
    const port = await start(async () => {
      const headers = new Headers();
      headers.append("Set-Cookie", "a=1");
      headers.append("Set-Cookie", "b=2");
      return new Response(null, { headers });
    });

    const response = await fetch(`http://127.0.0.1:${port}/`);

    expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  });

  it("shouldAnswer500WhenTheHandlerThrows", async () => {
    const port = await start(async () => {
      throw new Error("secret detail");
    });

    const response = await fetch(`http://127.0.0.1:${port}/`);

    expect(response.status).toBe(500);
    expect(await response.text()).toBe("");
  });

  it("shouldRefuseAnAbsoluteFormRequestTarget", async () => {
    const port = await start(async () => new Response("reached"));

    const status = await new Promise<number | undefined>((resolve, reject) => {
      httpRequest({ host: "127.0.0.1", port, path: "http://evil.example/" }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on("error", reject)
        .end();
    });

    expect(status).toBe(400);
  });
});
