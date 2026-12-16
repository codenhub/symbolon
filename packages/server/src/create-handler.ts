import {
  createSecretBox,
  createSigner,
  permissionsOf,
  randomToken,
  sha256,
  type Config,
  type Logger,
  type PasswordHasher,
  type Permission,
  type SendSmtp,
  type Store,
} from "@symbolon/core";

import { keepAccount, sessionTokens, setAccounts, splitAccountPath, type Account } from "./accounts";
import { readAppearance } from "./appearance";
import { DEFAULT_BRANDING, MAX_LOGO_BYTES, readBranding } from "./branding";
import { createTranslator, parseAcceptLanguage } from "./i18n";
import { createOidcProvider } from "./oidc/provider";
import { errorPage } from "./pages/layout";
import { createArgon2idHasher } from "./passwords";
import { BodyTooLargeError, readBody } from "./read-body";
import { issuerUrl } from "./request-url";
import { ROUTES } from "./routes";
import { withSecurityHeaders } from "./security-headers";
import { findSession, RECENT_AUTH_SECONDS } from "./sessions";
import { createSigningKeys } from "./signing-keys";
import type { AppRoute, Context, Services } from "./web/context";
import { cookieHeader, CSRF_COOKIE, readCookie } from "./web/cookies";
import { checkCsrfToken, CSRF_FIELD, csrfToken, isCrossOrigin } from "./web/csrf";
import { redirect } from "./web/responses";
import { matchRoute, type RouteMatch } from "./web/router";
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
  /** Hashes passwords. Defaults to Argon2id through `@codenhub/crypto`, the same hashes on every runtime. */
  readonly hasher?: PasswordHasher | undefined;
  /** The current time in seconds. Defaults to the system clock. */
  readonly now?: (() => number) | undefined;
  /**
   * Sends the requests Symbolon makes itself, which are only back-channel logouts to the URIs admins register.
   * Defaults to the runtime's `fetch`; tests pass their own.
   */
  readonly fetch?: typeof fetch | undefined;
  /** Sends mail through an SMTP server. Node.js passes one; without it, mail goes only through an HTTP API. */
  readonly smtp?: SendSmtp | undefined;
}

/** What the runtime knows about a request that the request itself does not carry. */
export interface ClientInfo {
  /** The client's IP address, as the runtime determined it. */
  readonly ip?: string | undefined;
  /**
   * Keeps the runtime running until work started for the request ends, after the response is sent: Workers'
   * `ExecutionContext.waitUntil`. A runtime that keeps running anyway, such as Node.js, passes nothing.
   */
  readonly waitUntil?: ((work: Promise<unknown>) => void) | undefined;
}

/** A Fetch-API request handler, the shape every runtime adapter serves. */
export type Handler = (request: Request, client?: ClientInfo) => Promise<Response>;

/** The largest form body a page accepts. */
export const FORM_LIMIT = 16 * 1024;
/** The largest form body a route that takes a file accepts: the largest file, and room for the other fields. */
export const UPLOAD_LIMIT = MAX_LOGO_BYTES + FORM_LIMIT;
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

interface ReadForm {
  readonly form: URLSearchParams;
  readonly files: ReadonlyMap<string, File>;
}

const NO_FILES: ReadonlyMap<string, File> = new Map();

/**
 * Reads a form: URL-encoded up to {@link FORM_LIMIT}, or, for a route that takes a file, also multipart up to
 * {@link UPLOAD_LIMIT}.
 */
async function readForm(request: Request, takesFile: boolean): Promise<ReadForm> {
  const contentType = request.headers.get("Content-Type") ?? "";
  const type = contentType.split(";")[0]?.trim().toLowerCase();
  const isMultipart = takesFile && type === "multipart/form-data";
  if (type !== "application/x-www-form-urlencoded" && !isMultipart) {
    throw new Refusal(new Response(null, { status: 415, headers: NO_STORE }));
  }
  let body: Uint8Array<ArrayBuffer>;
  try {
    body = await readBody(request, isMultipart ? UPLOAD_LIMIT : FORM_LIMIT);
  } catch (error) {
    throw error instanceof BodyTooLargeError
      ? new Refusal(new Response(null, { status: 413, headers: NO_STORE }))
      : error;
  }
  try {
    if (isMultipart) {
      // The body is already bounded, so the runtime's parser sees at most UPLOAD_LIMIT bytes.
      const parsed = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
      const form = new URLSearchParams();
      const files = new Map<string, File>();
      for (const [name, value] of parsed) {
        if (typeof value === "string") {
          form.append(name, value);
        } else if (!files.has(name)) {
          files.set(name, value);
        }
      }
      return { form, files };
    }
    return { form: new URLSearchParams(new TextDecoder("utf-8", { fatal: true }).decode(body)), files: NO_FILES };
  } catch {
    throw new Refusal(new Response(null, { status: 400, headers: NO_STORE }));
  }
}

// The page a refused form came from, for the sign-in to return to: the path itself when it is a page, or the
// nearest page above it, such as `/admin/users/:id` for `/admin/users/:id/disable`.
function pageOf(pathname: string): string {
  for (let path = pathname; path.length > 1; path = path.slice(0, path.lastIndexOf("/"))) {
    const match = matchRoute(ROUTES, "GET", path);
    if (match !== undefined && "route" in match) {
      return path;
    }
  }
  return "/";
}

// The pages of an app's sign-in act as the account its flow chose, and RP-initiated logout as the one its ID token
// names, whatever the path: they have no `/u/<n>` form.
const FLOW_PATHS: ReadonlySet<string> = new Set([
  "/authorize",
  "/authorize/continue",
  "/authorize/choose",
  "/consent",
  "/logout",
]);

function actsAsAccount(match: RouteMatch<Context>, path: string): boolean {
  return (
    match !== undefined &&
    "route" in match &&
    match.route.access !== "client" &&
    match.route.isPlain !== true &&
    !FLOW_PATHS.has(path)
  );
}

// Whether a local path is of a page that acts as an account, for the links of a page that acts as one.
function isAccountPage(path: string): boolean {
  // A path only posted to, such as /signout, matches GET as a method not allowed, so each method is asked.
  return path === "/" || ["GET", "POST"].some((method) => actsAsAccount(matchRoute(ROUTES, method, path), path));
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
  const hasher = options.hasher ?? createArgon2idHasher();
  const now = options.now ?? nowSeconds;
  let services: Promise<Services> | undefined;

  const makeServices = async (): Promise<Services> => {
    const stylesheet = `/assets/styles-${(await sha256(STYLES)).slice(0, 16)}.css`;
    const box = await createSecretBox(options.config.secret);
    const keys = createSigningKeys({ store: options.store, box, now });
    return {
      config: options.config,
      store: options.store,
      logger: options.logger,
      hasher,
      csrf: await createSigner(options.config.secret, "csrf"),
      devices: await createSigner(options.config.secret, "device"),
      recoveryCodes: await createSigner(options.config.secret, "recovery_code"),
      box,
      announce: options.announce,
      // Made before the first sign-in, by the same hasher, so even the first missing account costs what a real
      // one does.
      dummyHash: await hasher.hash(randomToken()),
      now,
      stylesheet,
      keys,
      provider: createOidcProvider({ config: options.config, store: options.store, keys, now }),
      // Bound, since some runtimes refuse a `fetch` called on another object.
      fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
      smtp: options.smtp,
    };
  };

  const authorize = (route: AppRoute, context: Context): void => {
    if (route.access === "public" || route.access === "client") {
      return;
    }
    if (context.signedIn === undefined) {
      const next = `${context.url.pathname}${context.url.search}`;
      throw new Refusal(redirect(`/login?next=${encodeURIComponent(next)}`));
    }
    if (route.access !== "signed-in" && !context.permissions.has(route.access.permission)) {
      throw new Refusal(errorPage(context, 403, context.t("error.forbidden")));
    }
    if (route.recent === true && context.now - context.signedIn.session.authTime > RECENT_AUTH_SECONDS) {
      // A form's fields are not kept: the sign-in returns to the page the form was on.
      const next =
        route.method === "GET" ? `${context.url.pathname}${context.url.search}` : pageOf(context.url.pathname);
      throw new Refusal(redirect(`/login?reauth=1&next=${encodeURIComponent(next)}`));
    }
  };

  const route = async (received: Request, client: ClientInfo | undefined): Promise<Response> => {
    const url = issuerUrl(received, issuer.origin);
    // A page acting as another account than the first has its position before its path: `/u/1/account`.
    // Handlers see the path without it.
    const split = splitAccountPath(url.pathname);
    const position = split?.position ?? 0;
    url.pathname = split?.path ?? url.pathname;
    // Handlers, and the provider, see the request on the issuer's URL, whichever host it arrived on.
    const request = new Request(url, received);
    const shared = await (services ??= makeServices());
    const at = shared.now();
    const translator = await createTranslator(parseAcceptLanguage(request.headers.get("Accept-Language")));
    const matched = split === undefined ? undefined : matchRoute(ROUTES, request.method, url.pathname);
    // A prefix only goes before a page that acts as an account.
    const match = position === 0 || actsAsAccount(matched, url.pathname) ? matched : undefined;
    // Only pages show the branding and appearance settings.
    const isPage =
      match === undefined || !("route" in match) || (match.route.access !== "client" && match.route.isPlain !== true);
    const [branding, instanceAppearance] = isPage
      ? await Promise.all([readBranding(shared.store), readAppearance(shared.store)])
      : [DEFAULT_BRANDING, {}];
    const base = {
      services: shared,
      request,
      url,
      params: {},
      now: at,
      ip: client?.ip,
      ...translator,
      signedIn: undefined,
      accounts: [],
      position,
      permissions: new Set<Permission>(),
      csrfToken: "",
      browser: "",
      form: new URLSearchParams(),
      files: NO_FILES,
      branding,
      instanceAppearance,
      cookies: [],
      defer: (work) => {
        const running = work();
        client?.waitUntil?.(running);
      },
    } satisfies Context;

    if (match !== undefined && !("route" in match)) {
      return new Response(null, { status: 405, headers: { Allow: match.allowed.join(", "), ...NO_STORE } });
    }
    if (match?.route.access === "client") {
      // The OAuth endpoints answer with the request's own credentials: no cookie is read or set.
      return match.route.handle({ ...base, params: match.params });
    }

    const tokens = sessionTokens(request);
    const found = await Promise.all(tokens.map((token) => findSession(shared.store, token, at)));
    const accounts: Account[] = found.flatMap((each, index) =>
      each === undefined ? [] : [{ ...each, token: tokens[index] ?? "" }],
    );
    const signedIn = accounts[position];
    if (match === undefined) {
      return keepAccount(
        errorPage({ ...base, signedIn, accounts }, 404, translator.t("error.notFound")),
        position,
        isAccountPage,
      );
    }
    if (position > 0 && signedIn === undefined && request.method !== "POST") {
      // No account there any more: the same page as the first.
      return redirect(`${url.pathname}${url.search}`);
    }
    const cookies: string[] = [];
    let csrfCookie = readCookie(request, CSRF_COOKIE);
    if (csrfCookie === undefined) {
      csrfCookie = randomToken();
      cookies.push(cookieHeader(CSRF_COOKIE, csrfCookie, CSRF_COOKIE_SECONDS));
    }
    if (accounts.length < tokens.length) {
      // A session ended or never existed: the browser need not send its token again. The accounts after it move up
      // a position, which a form made before refuses through its CSRF token.
      setAccounts({ ...base, cookies }, accounts);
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
      accounts,
      permissions,
      csrfToken: expectedToken,
      browser: csrfCookie,
      cookies,
    };

    let response: Response;
    try {
      authorize(match.route, context);
      if (match.route.method === "POST") {
        const { form, files } = await readForm(request, match.route.takesFile === true);
        if (match.route.csrf !== false) {
          // Checked against the token a page of this browser and session would carry (invariant 5).
          const isValid =
            !isCrossOrigin(request, issuer.origin) &&
            (await checkCsrfToken(shared.csrf, csrfCookie, signedIn?.session.id, form.get(CSRF_FIELD)));
          if (!isValid) {
            throw new Refusal(
              errorPage(context, 403, context.t("error.formExpired"), context.t("error.formExpiredTitle")),
            );
          }
        }
        response = await match.route.handle({ ...context, form, files });
      } else {
        response = await match.route.handle(context);
      }
    } catch (error) {
      if (!(error instanceof Refusal)) {
        throw error;
      }
      response = error.response;
    }
    // A page acting as an account links to the pages of that account, whatever the handler wrote.
    response = await keepAccount(response, position, isAccountPage);
    if (cookies.length === 0) {
      return response;
    }
    // A response the provider made may have immutable headers, so the cookies go on a copy.
    const answer = new Response(response.body, response);
    // The CSRF cookie matters to a page with a form, and to a redirect into one: an authorization request that
    // sends the browser to sign in binds its flow to this cookie. The session cookies matter to any answer.
    const keepsBrowser = answer.status === 303 || answer.headers.get("Content-Type")?.startsWith("text/html") === true;
    for (const cookie of cookies) {
      if (keepsBrowser || !cookie.startsWith(`${CSRF_COOKIE}=`)) {
        answer.headers.append("Set-Cookie", cookie);
      }
    }
    return answer;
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
