import { once } from "node:events";
import { createServer, type Server } from "node:http";

import { createClient, discover, type PendingAuthorization } from "@codenhub/oidc/client";
import * as openid from "openid-client";

/** The OpenID Connect libraries a journey's app signs users in with. */
export const LIBRARIES = ["@codenhub/oidc", "openid-client"] as const;
export type Library = (typeof LIBRARIES)[number];

/** What the app learned about the user from one sign-in. */
interface SignedIn {
  /** The ID token, which the library verified, for the logout request. */
  readonly idToken: string;
  /**
   * The email the userinfo endpoint returned for the access token, about the ID token's `sub`, which the library
   * checks. The ID token need not carry it: with an access token, OpenID Connect Core §5.4 puts the `profile`
   * and `email` claims at userinfo.
   */
  readonly email: unknown;
}

/** One library's way through a sign-in: the authorization URL, the callback, and the logout URL. */
interface Relying {
  start(): Promise<string>;
  finish(callback: URL): Promise<SignedIn>;
  logoutUrl(idToken: string): string;
}

interface Registration {
  readonly issuer: string;
  readonly clientId: string;
  readonly secret: string;
  readonly redirectUri: string;
  readonly postLogoutRedirectUri: string;
}

const SCOPE = ["openid", "profile", "email"];

async function withCodenhub(app: Registration): Promise<Relying> {
  const metadata = await discover(app.issuer);
  if (!metadata.ok) {
    throw new Error(`Discovery failed: ${JSON.stringify(metadata.error)}`);
  }
  const client = createClient({
    metadata: metadata.value,
    clientId: app.clientId,
    redirectUri: app.redirectUri,
    auth: { method: "client_secret_basic", secret: app.secret },
  });
  let pending: PendingAuthorization | undefined;
  return {
    async start() {
      const authorization = await client.authorize({ scope: SCOPE });
      pending = authorization.pending;
      return authorization.url;
    },
    async finish(callback) {
      if (pending === undefined) {
        throw new Error("No sign-in was started");
      }
      const signIn = await client.callback(callback, pending);
      if (!signIn.ok) {
        throw new Error(`The callback failed: ${JSON.stringify(signIn.error)}`);
      }
      const { claims, tokens } = signIn.value;
      const userinfo = await client.userinfo({ accessToken: tokens.accessToken, subject: claims.sub });
      if (!userinfo.ok) {
        throw new Error(`Userinfo failed: ${JSON.stringify(userinfo.error)}`);
      }
      return { idToken: tokens.idToken, email: userinfo.value.email };
    },
    logoutUrl(idToken) {
      return client.endSessionUrl({ idTokenHint: idToken, postLogoutRedirectUri: app.postLogoutRedirectUri });
    },
  };
}

async function withOpenidClient(app: Registration): Promise<Relying> {
  const config = await openid.discovery(
    new URL(app.issuer),
    app.clientId,
    undefined,
    openid.ClientSecretBasic(app.secret),
  );
  let checks: { verifier: string; state: string } | undefined;
  return {
    async start() {
      checks = { verifier: openid.randomPKCECodeVerifier(), state: openid.randomState() };
      return openid.buildAuthorizationUrl(config, {
        redirect_uri: app.redirectUri,
        scope: SCOPE.join(" "),
        code_challenge: await openid.calculatePKCECodeChallenge(checks.verifier),
        code_challenge_method: "S256",
        state: checks.state,
      }).href;
    },
    async finish(callback) {
      if (checks === undefined) {
        throw new Error("No sign-in was started");
      }
      const tokens = await openid.authorizationCodeGrant(config, callback, {
        pkceCodeVerifier: checks.verifier,
        expectedState: checks.state,
      });
      const claims = tokens.claims();
      if (claims === undefined || tokens.id_token === undefined) {
        throw new Error("The token response has no ID token");
      }
      const userinfo = await openid.fetchUserInfo(config, tokens.access_token, claims.sub);
      return { idToken: tokens.id_token, email: userinfo.email };
    },
    logoutUrl(idToken) {
      return openid.buildEndSessionUrl(config, {
        id_token_hint: idToken,
        post_logout_redirect_uri: app.postLogoutRedirectUri,
      }).href;
    },
  };
}

function escape(value: unknown): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function page(title: string, body: string): string {
  return `<!doctype html><title>${escape(title)}</title><h1>${escape(title)}</h1>${body}`;
}

/**
 * A small web app that signs its users in with Symbolon through one library, the way an app would: `/login`
 * sends the browser to the provider, `/callback` exchanges the code and reads userinfo, `/logout` sends the
 * browser to the provider's logout. It keeps one sign-in in memory, which is all a journey needs.
 */
export class TestApp {
  readonly origin: string;
  readonly #server: Server;
  #relying: Relying | undefined;
  #signedIn: SignedIn | undefined;

  private constructor(server: Server, origin: string) {
    this.#server = server;
    this.origin = origin;
  }

  /**
   * Starts the app on a free port; {@link register} tells it the client it was registered as.
   *
   * @param host - The loopback address it listens at, which its URLs name. Not localhost: the instance sends
   *   Strict-Transport-Security, and WebKit applies it to every port of localhost, so it would ask this plain
   *   HTTP app for HTTPS. Seen in CI's WebKit job on 2026-12-05.
   */
  static async start(host: "127.0.0.1" | "::1" = "127.0.0.1"): Promise<TestApp> {
    const server = createServer();
    server.listen(0, host);
    await once(server, "listening");
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("The app is not listening");
    }
    const app = new TestApp(server, `http://${host === "::1" ? "[::1]" : host}:${address.port}`);
    server.on("request", async (request, response) => {
      try {
        const { status, headers, body } = await app.#handle(new URL(request.url ?? "/", app.origin));
        response.writeHead(status, headers).end(body);
      } catch (error) {
        response
          .writeHead(500, { "content-type": "text/html" })
          .end(page("The app failed", `<pre>${escape(error)}</pre>`));
      }
    });
    return app;
  }

  get redirectUri(): string {
    return `${this.origin}/callback`;
  }

  get postLogoutRedirectUri(): string {
    return `${this.origin}/signed-out`;
  }

  async register(library: Library, issuer: string, clientId: string, secret: string): Promise<void> {
    const registration = {
      issuer,
      clientId,
      secret,
      redirectUri: this.redirectUri,
      postLogoutRedirectUri: this.postLogoutRedirectUri,
    };
    this.#relying =
      library === "openid-client" ? await withOpenidClient(registration) : await withCodenhub(registration);
  }

  async stop(): Promise<void> {
    this.#server.closeAllConnections();
    this.#server.close();
    await once(this.#server, "close");
  }

  async #handle(url: URL): Promise<{ status: number; headers: Record<string, string>; body?: string }> {
    const relying = this.#relying;
    if (relying === undefined) {
      throw new Error("The app is not registered");
    }
    const html = { "content-type": "text/html; charset=utf-8" };
    switch (url.pathname) {
      case "/login":
        return { status: 302, headers: { location: await relying.start() } };
      case "/callback": {
        this.#signedIn = await relying.finish(url);
        return {
          status: 200,
          headers: html,
          body: page(
            "Welcome to the app",
            `<p>Signed in as ${escape(this.#signedIn.email)}</p><a href="/logout">Sign out of the app</a>`,
          ),
        };
      }
      case "/logout": {
        const idToken = this.#signedIn?.idToken;
        this.#signedIn = undefined;
        return idToken === undefined
          ? { status: 302, headers: { location: "/signed-out" } }
          : { status: 302, headers: { location: relying.logoutUrl(idToken) } };
      }
      case "/signed-out":
        return { status: 200, headers: html, body: page("Signed out of the app", "") };
      default:
        return { status: 404, headers: html, body: page("Not found", "") };
    }
  }
}
