import { randomId } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { ROUTES } from "../../src/routes";
import type { AppRoute } from "../../src/web/context";
import { addUser, Browser, csrfOf, ISSUER, instance, signIn, START, type Instance } from "../browser";

// Each test walks the route table and sends every route a request the route must refuse, so a route added
// without its protection fails here, whatever it declares (docs/specs/tests.md, "Security suite").

/** A route's path with each parameter filled in. Nothing has the id, so a route that gets past its check 404s. */
function pathOf(route: AppRoute): string {
  return route.path.replaceAll(/:[a-zA-Z]+/g, "missing");
}

const name = (route: AppRoute): string => `${route.method} ${route.path}`;

const guarded = ROUTES.filter((route) => route.access !== "public" && route.access !== "client");
const withPermission = ROUTES.filter((route) => typeof route.access === "object");
const checksCsrf = ROUTES.filter(
  (route) => route.method === "POST" && route.access !== "client" && route.csrf !== false,
);

async function signedInAs(app: Instance, email: string, roleIds: readonly string[]): Promise<Browser> {
  const user = await addUser(app, { email });
  await app.store.users.setRoles(user.id, roleIds, {
    id: randomId(),
    at: START,
    action: "user.roles_changed",
    actor: { type: "system" },
  });
  const browser = new Browser(app.handler);
  await signIn(browser, email);
  return browser;
}

/** The token the forms of a signed-in browser's pages carry. */
async function tokenOf(browser: Browser): Promise<string> {
  return csrfOf(await (await browser.get("/")).text());
}

/** Sends each route its request, one after the other, and returns what each answered. */
async function answers(
  routes: readonly AppRoute[],
  send: (route: AppRoute) => Promise<Response>,
): Promise<Map<string, Response>> {
  const answered = new Map<string, Response>();
  for (const route of routes) {
    // oxlint-disable-next-line no-await-in-loop -- one instance answers them, each in turn.
    answered.set(name(route), await send(route));
  }
  return answered;
}

function refusedOtherwise(answered: Map<string, Response>, isRefused: (response: Response) => boolean): string[] {
  return [...answered].filter(([, response]) => !isRefused(response)).map(([route]) => route);
}

describe("every route that needs a session", () => {
  it("shouldSendSomeoneSignedOutToTheLoginPage_I6", async () => {
    const app = await instance();
    const browser = new Browser(app.handler);

    const answered = await answers(guarded, (route) =>
      route.method === "GET" ? browser.get(pathOf(route)) : browser.post(pathOf(route), {}),
    );

    expect(guarded.length).toBeGreaterThan(50);
    expect(
      refusedOtherwise(
        answered,
        (response) => response.status === 303 && response.headers.get("Location")?.startsWith("/login?") === true,
      ),
    ).toEqual([]);
  });
});

describe("every route that needs a permission", () => {
  it("shouldRefuseAUserWithoutIt_I6", async () => {
    const app = await instance();
    await signedInAs(app, "owner@example.com", ["owner"]);
    const member = await signedInAs(app, "member@example.com", []);
    const csrf = await tokenOf(member);

    const answered = await answers(withPermission, (route) =>
      route.method === "GET" ? member.get(pathOf(route)) : member.post(pathOf(route), { csrf }),
    );

    expect(withPermission.length).toBeGreaterThan(30);
    expect(refusedOtherwise(answered, (response) => response.status === 403)).toEqual([]);
  });
});

describe("every form", () => {
  it("shouldRefuseAPostWithoutTheCsrfToken_I5", async () => {
    const app = await instance();
    const owner = await signedInAs(app, "owner@example.com", ["owner"]);

    const answered = await answers(checksCsrf, (route) => owner.post(pathOf(route), {}));

    expect(refusedOtherwise(answered, (response) => response.status === 403)).toEqual([]);
  });

  it("shouldRefuseAPostFromAnotherOriginEvenWithTheToken_I5", async () => {
    const app = await instance();
    const owner = await signedInAs(app, "owner@example.com", ["owner"]);
    const csrf = await tokenOf(owner);

    const answered = await answers(checksCsrf, (route) =>
      owner.post(pathOf(route), { csrf }, { Origin: "https://attacker.example", "Sec-Fetch-Site": "cross-site" }),
    );

    expect(refusedOtherwise(answered, (response) => response.status === 403)).toEqual([]);
  });
});

describe("every response", () => {
  it("shouldForbidFramingAndSniffing_I5", async () => {
    const app = await instance();
    const owner = await signedInAs(app, "owner@example.com", ["owner"]);

    const answered = await answers(ROUTES, (route) => {
      if (route.access === "client") {
        return app.handler(new Request(`${ISSUER}${pathOf(route)}`, { method: route.method }));
      }
      return route.method === "GET" ? owner.get(pathOf(route)) : owner.post(pathOf(route), {});
    });

    expect(
      refusedOtherwise(
        answered,
        (response) =>
          response.headers.get("Content-Security-Policy")?.includes("frame-ancestors 'none'") === true &&
          response.headers.get("X-Content-Type-Options") === "nosniff" &&
          response.headers.get("Referrer-Policy") === "no-referrer",
      ),
    ).toEqual([]);
  });
});
