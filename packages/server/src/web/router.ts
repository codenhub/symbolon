import type { Permission } from "@symbolon/core";

/**
 * Who may reach a route, checked before its handler runs (docs/guidelines/security.md, "Authorization and
 * audit"): anyone, any signed-in user, or a signed-in user whose roles grant a permission.
 *
 * `client` is for the OAuth endpoints a client calls from its server or another origin, which `@codenhub/oidc`
 * answers: the request carries its own credentials, such as a client secret or a bearer token, so the handler
 * reads no cookie, sets none, and gets the request with its body unread.
 */
export type Access = "public" | "signed-in" | "client" | { readonly permission: Permission };

/** One entry of the route table. */
export interface Route<TContext> {
  /** `GET` routes also answer `HEAD`. `OPTIONS` is for the CORS preflights of `client` routes. */
  readonly method: "GET" | "POST" | "OPTIONS";
  /** The path, with `:name` for a parameter that matches one segment, such as `/admin/users/:id`. */
  readonly path: string;
  /** Who may reach it. */
  readonly access: Access;
  /**
   * `false` only for a protocol endpoint another site sends the browser to by design, such as RP-initiated
   * logout, which protects itself another way. Every other `POST` checks the CSRF token and the request's origin.
   */
  readonly csrf?: false;
  /**
   * `true` when the route needs a recent sign-in, as every dashboard route does (docs/guidelines/security.md,
   * "Sessions"): a user who signed in longer ago confirms their password first.
   */
  readonly recent?: true;
  /**
   * `true` when the route's form may also come as `multipart/form-data`, with a file, up to a larger limit than
   * other forms. Only the logo upload.
   */
  readonly takesFile?: true;
  /**
   * `true` for a route that never answers with a page, such as the health check or a stylesheet, so the handler
   * reads nothing for it, not even the branding pages show.
   */
  readonly isPlain?: true;
  /** Answers the request. */
  readonly handle: (context: TContext) => Promise<Response>;
}

/** What {@link matchRoute} found. */
export type RouteMatch<TContext> =
  | { readonly route: Route<TContext>; readonly params: Readonly<Record<string, string>> }
  | { readonly allowed: readonly string[] }
  | undefined;

function matchPath(pattern: string, pathname: string): Record<string, string> | undefined {
  const expected = pattern.split("/");
  const actual = pathname.split("/");
  if (expected.length !== actual.length) {
    return undefined;
  }
  const params: Record<string, string> = {};
  for (const [index, segment] of expected.entries()) {
    const value = actual[index] ?? "";
    if (segment.startsWith(":")) {
      if (value === "") {
        return undefined;
      }
      params[segment.slice(1)] = value;
    } else if (segment !== value) {
      return undefined;
    }
  }
  return params;
}

/**
 * Finds the route for a request.
 *
 * @param routes - The route table.
 * @param method - The request's method; `HEAD` matches `GET` routes.
 * @param pathname - The request's path, not decoded.
 * @returns The route and its parameters; the methods the path allows, when it exists for none of them; or
 *   `undefined` when no route has the path.
 */
export function matchRoute<TContext>(
  routes: readonly Route<TContext>[],
  method: string,
  pathname: string,
): RouteMatch<TContext> {
  const wanted = method === "HEAD" ? "GET" : method;
  const allowed: string[] = [];
  for (const route of routes) {
    const params = matchPath(route.path, pathname);
    if (params !== undefined) {
      if (route.method === wanted) {
        return { route, params };
      }
      allowed.push(...(route.method === "GET" ? ["GET", "HEAD"] : [route.method]));
    }
  }
  return allowed.length === 0 ? undefined : { allowed };
}
