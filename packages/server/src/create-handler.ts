import {
  createPbkdf2Hasher,
  createSigner,
  permissionsOf,
  randomToken,
  sha256,
  type Config,
  type Logger,
  type PasswordHasher,
  type Permission,
  type Store,
} from "@symbolon/core";

import { createTranslator, parseAcceptLanguage } from "./i18n";
import { errorPage } from "./pages/layout";
import { BodyTooLargeError, readBody } from "./read-body";
import { issuerUrl } from "./request-url";
import { ROUTES } from "./routes";
import { withSecurityHeaders } from "./security-headers";
import { findSession, type SignedIn } from "./sessions";
import type { AppRoute, Context, Services } from "./web/context";
import { cookieHeader, CSRF_COOKIE, readCookie, SESSION_COOKIE } from "./web/cookies";
import { checkCsrfToken, CSRF_FIELD, csrfToken, isCrossOrigin } from "./web/csrf";
import { redirect } from "./web/responses";
import { matchRoute } from "./web/router";
import { STYLES } from "./web/styles.generated";

/** What {@link createHandler} needs from the runtime. */
export interface HandlerOptions {
  /** The instance configuration. */
  readonly config: Config;
  /** The migrated store. */
  readonly store: Store;
  /** Where unexpected errors go. */
  readonly logger: Logger;
  /**
   * Shows the operator a message meant for whoever runs the instance and no one else, such as a setup token:
   * the runtime's console.
   */
  readonly announce: (message: string) => void;
  /** Hashes passwords. Defaults to PBKDF2, which every runtime runs; Node.js passes Argon2id. */
  readonly hasher?: PasswordHasher | undefined;
  /** The current time in seconds. Defaults to the system clock. */
  readonly now?: (() => number) | undefined;
}

/** What the runtime knows about a request's client that the request itself does not carry. */
export interface ClientInfo {
  /** The client's IP address, as the runtime determined it. */
  readonly ip?: string | undefined;
}

/** A Fetch-API request handler, the shape every runtime adapter serves. */
export type Handler = (request: Request, client?: ClientInfo) => Promise<Response>;

/** The largest form body a page accepts. */
export const FORM_LIMIT = 16 * 1024;
// The CSRF cookie outlives sessions: it only binds tokens to the browser.
const CSRF_COOKIE_SECONDS = 400 * 86_400;

/** A response that skips the handler, for a request the pipeline refuses. */
class Refusal extends Error {
  readonly response: Response;

  constructor(response: Response) {
    super("refused");
    this.response = response;
  }
}

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status: number): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

async function readForm(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") {
    throw new Refusal(new Response(null, { status: 415, headers: NO_STORE }));
  }
  let body: Uint8Array;
  try {
    body = await readBody(request, FORM_LIMIT);
  } catch (error) {
    throw error instanceof BodyTooLargeError
      ? new Refusal(new Response(null, { status: 413, headers: NO_STORE }))
      : error;
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new Refusal(new Response(null, { status: 400, headers: NO_STORE }));
  }
  return new URLSearchParams(text);
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/**
 * Creates the handler for every request Symbolon serves.
 *
 * @param options - The configuration, the store, and what the runtime provides.
 * @returns A handler that never rejects: an unexpected error becomes a 500 response that names no detail.
 */
export function createHandler(options: HandlerOptions): Handler {
  const issuer = new URL(options.config.issuer);
  const isHttps = issuer.protocol === "https:";
  const hasher = options.hasher ?? createPbkdf2Hasher();
  const now = options.now ?? nowSeconds;
  let services: Promise<Services> | undefined;

  const makeServices = async (): Promise<Services> => {
    const stylesheet = `/assets/styles-${(await sha256(STYLES)).slice(0, 16)}.css`;
    return {
      config: options.config,
      store: options.store,
      logger: options.logger,
      hasher,
      csrf: await createSigner(options.config.secret, "csrf"),
      announce: options.announce,
      // Made before the first sign-in, by the same hasher, so even the first missing account costs what a real
      // one does.
      dummyHash: await hasher.hash(randomToken()),
      now,
      stylesheet,
    };
  };

  const authorize = (route: AppRoute, context: Context): void => {
    if (route.access === "public") {
      return;
    }
    if (context.signedIn === undefined) {
      const next = `${context.url.pathname}${context.url.search}`;
      throw new Refusal(redirect(`/login?next=${encodeURIComponent(next)}`));
    }
    if (route.access !== "signed-in" && !context.permissions.has(route.access.permission)) {
      throw new Refusal(errorPage(context, 403, context.t("error.forbidden")));
    }
  };

  const route = async (request: Request, client: ClientInfo | undefined): Promise<Response> => {
    const url = issuerUrl(request, issuer.origin);
    const shared = await (services ??= makeServices());
    const at = shared.now();
    const translator = await createTranslator(parseAcceptLanguage(request.headers.get("Accept-Language")));
    const base = {
      services: shared,
      request,
      url,
      params: {},
      now: at,
      ip: client?.ip,
      ...translator,
      signedIn: undefined,
      permissions: new Set<Permission>(),
      csrfToken: "",
      form: new URLSearchParams(),
      cookies: [],
    } satisfies Context;

    const match = matchRoute(ROUTES, request.method, url.pathname);
    if (match === undefined) {
      return errorPage(base, 404, translator.t("error.notFound"));
    }
    if (!("route" in match)) {
      return new Response(null, { status: 405, headers: { Allow: match.allowed.join(", "), ...NO_STORE } });
    }

    const sessionToken = readCookie(request, SESSION_COOKIE);
    const signedIn: SignedIn | undefined =
      sessionToken === undefined ? undefined : await findSession(shared.store, sessionToken, at);
    const cookies: string[] = [];
    let csrfCookie = readCookie(request, CSRF_COOKIE);
    if (csrfCookie === undefined) {
      csrfCookie = randomToken();
      cookies.push(cookieHeader(CSRF_COOKIE, csrfCookie, CSRF_COOKIE_SECONDS));
    }
    if (sessionToken !== undefined && signedIn === undefined) {
      // The session ended or never existed: the browser need not send its cookie again.
      cookies.push(cookieHeader(SESSION_COOKIE, "", 0));
    }
    const permissions =
      signedIn === undefined
        ? new Set<Permission>()
        : permissionsOf(await shared.store.users.rolesOf(signedIn.user.id));
    const expectedToken = await csrfToken(shared.csrf, csrfCookie, signedIn?.session.id);
    const context: Context = {
      ...base,
      params: match.params,
      signedIn,
      permissions,
      csrfToken: expectedToken,
      cookies,
    };

    let response: Response;
    try {
      authorize(match.route, context);
      if (match.route.method === "POST") {
        const form = await readForm(request);
        if (match.route.csrf !== false) {
          // Checked against the token a page of this browser and session would carry (invariant 5).
          const isValid =
            !isCrossOrigin(request, issuer.origin) &&
            (await checkCsrfToken(shared.csrf, csrfCookie, signedIn?.session.id, form.get(CSRF_FIELD)));
          if (!isValid) {
            throw new Refusal(errorPage(context, 403, context.t("error.formExpired")));
          }
        }
        response = await match.route.handle({ ...context, form });
      } else {
        response = await match.route.handle(context);
      }
    } catch (error) {
      if (!(error instanceof Refusal)) {
        throw error;
      }
      response = error.response;
    }
    const isPage = response.headers.get("Content-Type")?.startsWith("text/html") === true;
    for (const cookie of cookies) {
      // The CSRF cookie only matters to a page with a form; the session cookies to any answer.
      if (isPage || !cookie.startsWith(`${CSRF_COOKIE}=`)) {
        response.headers.append("Set-Cookie", cookie);
      }
    }
    return response;
  };

  return async (request, client) => {
    let response: Response;
    try {
      response = await route(request, client);
    } catch (error) {
      if (error instanceof Refusal) {
        response = error.response;
      } else {
        // The error may hold a secret (invariant 2), so the client gets none of it. The log gets the path, not
        // the query, which can carry codes and tokens.
        try {
          options.logger.error("request_failed", {
            method: request.method,
            path: new URL(request.url).pathname,
            error,
          });
        } catch {
          // A failing logger must not cost the client its response, or the response its security headers.
        }
        response = json({ error: "server_error" }, 500);
      }
    }
    return withSecurityHeaders(response, isHttps);
  };
}
