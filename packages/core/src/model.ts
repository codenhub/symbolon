// The records Symbolon keeps. Times are whole seconds since the Unix epoch, as in `@codenhub/oidc`'s records,
// so one clock unit runs through the whole store.

/** Whether a user can sign in. `pending` waits on an email verification or an invitation being accepted. */
export type UserStatus = "active" | "disabled" | "pending";

/** Appearance preferences. An omitted preference inherits the instance default. */
export interface Appearance {
  readonly theme?: "system" | "light" | "dark" | undefined;
  readonly contrast?: "system" | "standard" | "more" | undefined;
  readonly motion?: "system" | "full" | "reduce" | "none" | undefined;
}

/** A person's account. The `id` is the OIDC subject, stable for the life of the account. */
export interface User {
  /** A UUID; the `sub` every app sees. Never reused. */
  readonly id: string;
  /** Normalized to lowercase, unique across the instance. */
  readonly email: string;
  /** Whether the user proved they receive mail at {@link User.email}. */
  readonly isEmailVerified: boolean;
  /** The display name. May be empty. */
  readonly name: string;
  /** Whether the user can sign in. */
  readonly status: UserStatus;
  /** The user's preferred language, a BCP 47 tag, or `undefined` to follow the browser. */
  readonly locale?: string | undefined;
  /** The user's appearance choices, shared across their sessions. */
  readonly appearance?: Appearance | undefined;
  /** When the account was created. */
  readonly createdAt: number;
  /** When the profile last changed. */
  readonly updatedAt: number;
  /** When the user last completed a sign-in, if ever. */
  readonly lastLoginAt?: number | undefined;
}

/** A user together with what only the server reads about them. */
export interface UserCredentials {
  /** The user. */
  readonly user: User;
  /** The encoded password hash, or `undefined` for a user who has not set a password yet. */
  readonly passwordHash?: string | undefined;
}

/** A role, which grants dashboard permissions and can be used to restrict which apps a user can sign in to. */
export interface Role {
  /** A UUID, or `owner` and `admin` for the built-in roles. */
  readonly id: string;
  /** Unique, shown in the dashboard and in the `roles` claim. */
  readonly name: string;
  /** What the role is for. May be empty. */
  readonly description: string;
  /** The dashboard permissions the role grants. */
  readonly permissions: readonly string[];
  /** Built-in roles cannot be renamed or deleted, and their permissions cannot be edited. */
  readonly isBuiltin: boolean;
  /** Whether its members must sign in with a second factor. Any role may require it, built-in ones included. */
  readonly requiresMfa: boolean;
  /** When the role was created. */
  readonly createdAt: number;
  /** When the role last changed. */
  readonly updatedAt: number;
}

/**
 * A server-side session, behind an opaque cookie. Only the SHA-256 digest of the cookie value is stored, and it is
 * not part of this record: the store looks a session up by it and never returns it.
 */
export interface Session {
  /** A UUID. Public: it is the `sid` apps see in ID tokens and logout tokens, and names the session in the account page. */
  readonly id: string;
  /** Whose session it is. */
  readonly userId: string;
  /**
   * Always `full` for now: a sign-in that still owes a second factor is a flow, not a session
   * (docs/architecture.md, "Second factor"). `partial` is kept for a later factor that may need one.
   */
  readonly level: "partial" | "full";
  /** When the user last authenticated, which the ID token's `auth_time` reports. */
  readonly authTime: number;
  /** The authentication methods used, as RFC 8176 values such as `pwd` and `otp`. */
  readonly amr: readonly string[];
  /** When the session was created. */
  readonly createdAt: number;
  /** When the session was last used; the idle timeout counts from here. */
  readonly lastSeenAt: number;
  /** The absolute end of the session, whatever its use. */
  readonly expiresAt: number;
  /** The client's IP address when the session was created, if known. */
  readonly ip?: string | undefined;
  /** The browser's `User-Agent` when the session was created, truncated. */
  readonly userAgent?: string | undefined;
}

/** How a registered app authenticates at the token endpoint. */
export type AppAuthMethod = "client_secret_basic" | "client_secret_post" | "none";

/** One client secret of an app. The secret itself is shown once and never stored. */
export interface AppSecret {
  /** A UUID, to name the secret in the dashboard. */
  readonly id: string;
  /** `hashClientSecret` of the secret. */
  readonly hash: string;
  /** The last characters of the secret, to tell secrets apart; never enough to use it. */
  readonly hint: string;
  /** When the secret was created. */
  readonly createdAt: number;
}

/** An app (an OIDC client) registered with the instance. */
export interface App {
  /** The OAuth `client_id`. */
  readonly clientId: string;
  /** Shown on the consent screen and in the dashboard. */
  readonly name: string;
  /** An `https` URL of the app's logo, or `undefined`. */
  readonly logoUrl?: string | undefined;
  /** `public` apps (SPAs, native apps) hold no secret and rely on PKCE. */
  readonly type: "confidential" | "public";
  /** How the app authenticates at the token endpoint; `none` for public apps. */
  readonly authMethod: AppAuthMethod;
  /** Where users may be sent back after sign-in, compared byte for byte. */
  readonly redirectUris: readonly string[];
  /** Where users may be sent back after sign-out, compared byte for byte. */
  readonly postLogoutRedirectUris: readonly string[];
  /** The scopes the app may request. Always includes `openid`. */
  readonly scopes: readonly string[];
  /** `https` URL for back-channel logout, or `undefined`. */
  readonly backchannelLogoutUri?: string | undefined;
  /** Lifetimes that override the instance's, in seconds. */
  readonly ttl: AppTtl;
  /** A disabled app cannot sign anyone in, and its tokens stop working. */
  readonly isEnabled: boolean;
  /** First-party apps are pre-consented: users are not asked. */
  readonly isFirstParty: boolean;
  /**
   * Whether a sign-in request must carry a PKCE challenge. Always `true` for a public app. A confidential app may
   * turn it off for a library that sends none, which must then send a `nonce`; a challenge that is sent is checked
   * either way.
   */
  readonly requirePkce: boolean;
  /** `all` lets every active user sign in; `restricted` only the roles and users listed. */
  readonly access: "all" | "restricted";
  /** With `restricted` access, the roles whose members may sign in. */
  readonly allowedRoleIds: readonly string[];
  /** With `restricted` access, the users who may sign in. */
  readonly allowedUserIds: readonly string[];
  /** The app's client secrets: one usually, two while one is being rotated. */
  readonly secrets: readonly AppSecret[];
  /** When the app was registered. */
  readonly createdAt: number;
  /** When the app last changed. */
  readonly updatedAt: number;
}

/** Per-app token lifetimes, in seconds. A missing one is the instance's. */
export interface AppTtl {
  /** Access tokens. */
  readonly accessToken?: number | undefined;
  /** ID tokens. */
  readonly idToken?: number | undefined;
  /** Refresh token families. */
  readonly refreshToken?: number | undefined;
}

/** What a user agreed an app may access. */
export interface Consent {
  /** The user. */
  readonly userId: string;
  /** The app. */
  readonly clientId: string;
  /** Every scope the user granted the app, across sign-ins. */
  readonly scopes: readonly string[];
  /** When the user first granted access. */
  readonly createdAt: number;
  /** When the grant last widened. */
  readonly updatedAt: number;
}

/** Where a signing key is in its rotation. */
export type SigningKeyState = "next" | "active" | "retired";

/** A key that signs ID tokens. The private half is stored encrypted with the master secret. */
export interface SigningKey {
  /** The key id, published in the JWKS. */
  readonly kid: string;
  /** The JWS algorithm, such as `RS256`. */
  readonly alg: string;
  /** The public JWK, as JSON. */
  readonly publicJwk: string;
  /** The private JWK, encrypted with the master secret. */
  readonly encryptedPrivateJwk: string;
  /** `next` is published but does not sign yet; `active` signs; `retired` is published until its tokens expire. */
  readonly state: SigningKeyState;
  /** When the key was generated. */
  readonly createdAt: number;
  /** When the key moved to its current state. */
  readonly stateChangedAt: number;
}

/** What a one-time token is for. */
export type OneTimeTokenPurpose = "setup" | "password_reset" | "email_verification" | "invitation";

/** A single-use token sent by mail or printed to the log. Only its digest is stored. */
export interface OneTimeToken {
  /** The SHA-256 digest of the token. */
  readonly hash: string;
  /** What the token is for; a token is only accepted for its purpose. */
  readonly purpose: OneTimeTokenPurpose;
  /** The user it acts on, if any. */
  readonly userId?: string | undefined;
  /** Non-secret data the purpose needs, as JSON, such as the role ids an invitation grants. */
  readonly data?: string | undefined;
  /** The user who created it, such as an invitation's sender; `undefined` for one nobody signed in created. */
  readonly createdBy?: string | undefined;
  /** When it was created. */
  readonly createdAt: number;
  /** When it stops working. */
  readonly expiresAt: number;
}

/** A user's TOTP authenticator. */
export interface TotpFactor {
  /** Whose authenticator it is. */
  readonly userId: string;
  /** The shared secret, encrypted with the master secret. */
  readonly encryptedSecret: string;
  /** `false` while the user has not yet entered a first code from it. */
  readonly isConfirmed: boolean;
  /** The last time step a code was accepted for; a code is never accepted twice. */
  readonly lastStep: number;
  /** When the authenticator was added. */
  readonly createdAt: number;
}

/** Who did something. */
export type AuditActor = { readonly type: "user"; readonly id: string } | { readonly type: "system" | "anonymous" };

/**
 * One security-relevant event. Entries are never deleted by the application, and changed only when a user is
 * deleted: the addresses that may be theirs are cleared (docs/architecture.md, "Account data").
 */
export interface AuditEntry {
  /** A UUID. */
  readonly id: string;
  /** When it happened. */
  readonly at: number;
  /** A stable `snake_case.dotted` name, such as `user.login` or `app.secret_created`. */
  readonly action: string;
  /** Who did it. */
  readonly actor: AuditActor;
  /** What it acted on, such as `user`, `app` or `role`. */
  readonly targetType?: string | undefined;
  /** The id of what it acted on. Never a secret, an email or a name. */
  readonly targetId?: string | undefined;
  /** Where the request came from. */
  readonly ip?: string | undefined;
  /** Non-secret detail, such as the permission names of a role or the reason a login failed. */
  readonly details?: Readonly<Record<string, string | number | boolean | readonly string[]>> | undefined;
}
