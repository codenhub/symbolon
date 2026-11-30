import { describe, expect, it } from "vitest";

import { ROUTES } from "./routes";
import { matchRoute } from "./web/router";

describe("ROUTES", () => {
  // Invariant 6: an admin route cannot be added without the permission it needs.
  it("shouldRequireAPermissionOnEveryAdminRoute", () => {
    const unguarded = ROUTES.filter((route) => route.path.startsWith("/admin") && typeof route.access === "string").map(
      (route) => `${route.method} ${route.path}`,
    );

    expect(unguarded).toEqual([]);
  });

  // An admin action on other users takes a recent sign-in (security guidelines), so every dashboard route does.
  it("shouldRequireARecentSignInOnEveryAdminRoute", () => {
    const stale = ROUTES.filter((route) => route.path.startsWith("/admin") && route.recent !== true).map(
      (route) => `${route.method} ${route.path}`,
    );

    expect(ROUTES.some((route) => route.path.startsWith("/admin"))).toBe(true);
    expect(stale).toEqual([]);
  });

  // Invariant 5: only an endpoint another site posts to by design may skip the CSRF check. Both only repeat
  // the request as a GET, which starts a flow, or signs out only with an ID token of the session.
  it("shouldCheckTheCsrfTokenOnEveryPost", () => {
    const exempt = ROUTES.filter((route) => route.csrf === false).map((route) => `${route.method} ${route.path}`);

    expect(exempt).toEqual(["POST /logout", "POST /authorize"]);
  });

  // Routes that read no cookie are the endpoints `@codenhub/oidc` answers, which authenticate their callers.
  it("shouldReadNoCookieOnlyOnTheProtocolEndpoints", () => {
    const paths = new Set(ROUTES.filter((route) => route.access === "client").map((route) => route.path));

    expect([...paths]).toEqual(["/.well-known/openid-configuration", "/jwks", "/token", "/userinfo", "/revoke"]);
  });

  it("shouldHaveOneRoutePerMethodAndPath", () => {
    const keys = ROUTES.map((route) => `${route.method} ${route.path}`);

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("matchRoute", () => {
  const routes = [
    { method: "GET", path: "/users/:id", access: "public", handle: async () => new Response() },
    { method: "POST", path: "/users/:id", access: "public", handle: async () => new Response() },
  ] as const;

  it("shouldMatchParametersAndHeadAsGet", () => {
    expect(matchRoute(routes, "HEAD", "/users/42")).toEqual({ route: routes[0], params: { id: "42" } });
  });

  it("shouldListTheAllowedMethodsOrNothing", () => {
    expect(matchRoute(routes, "DELETE", "/users/42")).toEqual({ allowed: ["GET", "HEAD", "POST"] });
    expect(matchRoute(routes, "GET", "/users/")).toBeUndefined();
    expect(matchRoute(routes, "GET", "/users/42/x")).toBeUndefined();
  });
});
