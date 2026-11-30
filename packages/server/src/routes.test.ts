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

  // Invariant 5: only an endpoint another site posts to by design may skip the CSRF check, and none does yet.
  it("shouldCheckTheCsrfTokenOnEveryPost", () => {
    expect(ROUTES.filter((route) => route.csrf === false)).toEqual([]);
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
