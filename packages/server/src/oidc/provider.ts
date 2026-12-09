import { createProvider, type ClientRecord, type ClientTtl, type Provider } from "@codenhub/oidc/provider";
import { randomId, type App, type AppAuthMethod, type Config, type Role, type Store } from "@symbolon/core";

import type { ProviderKeys, SigningKeys } from "../signing-keys";

/** The scope that releases the `roles` claim, offered to the apps an admin allows it (decision 9 of the 0.1 plan). */
export const ROLES_SCOPE = "roles";

/** The scopes an app may be allowed to request, and all discovery advertises. `openid` is always allowed. */
export const APP_SCOPES = ["openid", "profile", "email", "offline_access", ROLES_SCOPE] as const;

/** How an app may authenticate at the token endpoint, and all discovery advertises. */
export const APP_AUTH_METHODS: readonly AppAuthMethod[] = ["client_secret_basic", "client_secret_post", "none"];

/** The longest refresh-token lifetime an app may have, in seconds: `@codenhub/oidc`'s own maximum. */
export const REFRESH_TOKEN_MAX_SECONDS = 365 * 86_400;

/**
 * The client address of each request handed to the provider, which the provider's callbacks receive without it:
 * the route that calls the provider sets it.
 */
export const CLIENT_IPS = new WeakMap<Request, string>();

/** Options for {@link createOidcProvider}. */
export interface OidcProviderOptions {
  readonly config: Config;
  readonly store: Store;
  readonly keys: SigningKeys;
  /** The current time in seconds. */
  readonly now: () => number;
}

/**
 * Whether a user may sign in to an app: every user of an app open to all, and otherwise only the users and the
 * members of the roles the app lists.
 *
 * @param app - The app.
 * @param userId - The user.
 * @param roles - The user's roles.
 * @returns Whether the user may use the app.
 */
export function mayUseApp(app: App, userId: string, roles: readonly Role[]): boolean {
  return (
    app.access === "all" ||
    app.allowedUserIds.includes(userId) ||
    roles.some((role) => app.allowedRoleIds.includes(role.id))
  );
}

/**
 * The client record `@codenhub/oidc` reads for an app.
 *
 * @param app - The app.
 * @returns The record, or `undefined` for an app that cannot sign anyone in: a disabled one, or a confidential
 *   one with no secret yet.
 */
export function toClientRecord(app: App): ClientRecord | undefined {
  if (!app.isEnabled) {
    return undefined;
  }
  let auth: ClientRecord["auth"];
  if (app.authMethod === "none") {
    auth = { method: "none" };
  } else if (app.secrets.length === 0) {
    return undefined;
  } else {
    auth = { method: app.authMethod, secretHashes: app.secrets.map((secret) => secret.hash) };
  }
  // The provider refuses a member it does not know, and reads an `undefined` one as malformed, so only the
  // lifetimes the app sets are given.
  const ttl: { -readonly [K in keyof ClientTtl]: ClientTtl[K] } = {};
  if (app.ttl.accessToken !== undefined) {
    ttl.accessToken = app.ttl.accessToken;
  }
  if (app.ttl.idToken !== undefined) {
    ttl.idToken = app.ttl.idToken;
  }
  if (app.ttl.refreshToken !== undefined) {
    ttl.refreshToken = app.ttl.refreshToken;
  }
  return {
    clientId: app.clientId,
    redirectUris: app.redirectUris,
    scopes: app.scopes,
    auth,
    postLogoutRedirectUris: app.postLogoutRedirectUris,
    ttl,
    // A public app has nothing but PKCE to prove a code is its own; the provider refuses `false` for it.
    requirePkce: app.authMethod === "none" || app.requirePkce,
    ...(app.backchannelLogoutUri === undefined ? {} : { backchannelLogout: { uri: app.backchannelLogoutUri } }),
  };
}

/**
 * Creates the OpenID Provider over the store, rebuilt whenever the signing keys change.
 *
 * @param options - The configuration, the store, the keys and a clock.
 * @returns A function that returns the provider for the current keys.
 */
export function createOidcProvider(options: OidcProviderOptions): () => Promise<Provider> {
  const { store } = options;
  let built: { keys: ProviderKeys; provider: Provider } | undefined;

  const build = (keys: ProviderKeys): Provider =>
    createProvider({
      issuer: options.config.issuer,
      // Lets dev mode's `http://localhost` issuer serve the OpenID routes; the provider still refuses `http` on
      // any host other than a loopback one, and loadConfig refuses `http` outside dev mode.
      allowInsecureLoopback: options.config.isDevMode,
      signingKeys: keys.signingKeys,
      verificationKeys: keys.verificationKeys,
      store: {
        ...store.oidc,
        findClient: async (clientId) => {
          const app = await store.apps.find(clientId);
          return app === undefined ? undefined : toClientRecord(app);
        },
      },
      scopes: { [ROLES_SCOPE]: ["roles"] },
      // The provider would also advertise the `address` and `phone` scopes, the `client_credentials` grant and JWT
      // client authentication, which no app registered in the dashboard can be allowed. A library or test that
      // trusted the document would request them and be refused. `prompt_values_supported` is left as computed:
      // narrowing it would refuse the values it drops, not only stop advertising them.
      metadata: {
        scopes_supported: [...APP_SCOPES],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: [...APP_AUTH_METHODS],
      },
      now: () => options.now() * 1000,
      claims: async ({ subject, claims }) => {
        const found = await store.users.findById(subject);
        if (found === undefined || found.user.status !== "active") {
          // A user disabled or deleted since the token was issued: nothing but `sub`.
          return {};
        }
        const { user } = found;
        const released: Record<string, unknown> = {
          email: user.email,
          email_verified: user.isEmailVerified,
          updated_at: user.updatedAt,
        };
        if (user.name !== "") {
          released["name"] = user.name;
        }
        if (user.locale !== undefined) {
          released["locale"] = user.locale;
        }
        if (claims.includes("roles")) {
          released["roles"] = (await store.users.rolesOf(user.id)).map((role) => role.name);
        }
        return released;
      },
      // A refresh keeps a user signed in to an app for weeks, so it checks again what a sign-in checked. A
      // revoked consent and a disabled user already revoke the grant in the store; access to the app does not.
      onRefresh: async ({ subject, clientId }) => {
        const [found, app] = await Promise.all([store.users.findById(subject), store.apps.find(clientId)]);
        if (found === undefined || found.user.status !== "active" || app === undefined || !app.isEnabled) {
          return false;
        }
        return mayUseApp(app, subject, await store.users.rolesOf(subject));
      },
      onDiagnostic: (diagnostic, request) => {
        // A replayed code or refresh token means one leaked: the provider revoked its grant, and the audit log
        // says so. Other refusals are a client's mistakes, which the client is told.
        if (diagnostic.reason !== "code_replayed" && diagnostic.reason !== "refresh_token_replayed") {
          return;
        }
        return store.audit.record({
          id: randomId(),
          at: options.now(),
          action: "oidc.token_replayed",
          actor: { type: "anonymous" },
          targetType: "app",
          targetId: diagnostic.clientId,
          ip: CLIENT_IPS.get(request),
          details: {
            reason: diagnostic.reason,
            ...(diagnostic.grantId === undefined ? {} : { grantId: diagnostic.grantId }),
          },
        });
      },
    });

  return async () => {
    const keys = await options.keys.current();
    if (built?.keys !== keys) {
      built = { keys, provider: build(keys) };
    }
    return built.provider;
  };
}
