// Ports: what the core needs from the runtime, implemented by the adapters. They live here, with their
// consumer, so that the core depends on no adapter and every adapter depends on the core.

import type { OidcStore } from "@codenhub/oidc/provider";

import type {
  Appearance,
  App,
  AppSecret,
  AuditEntry,
  Consent,
  OneTimeToken,
  OneTimeTokenPurpose,
  Role,
  Session,
  SigningKey,
  TotpFactor,
  User,
  UserCredentials,
  UserStatus,
} from "./model";

/** Instance settings, kept as JSON values under string keys. */
export interface SettingsStore {
  /**
   * Reads a setting.
   *
   * @param key - The setting's name.
   * @returns The stored value, or `undefined` when the setting was never written.
   */
  get(key: string): Promise<unknown>;
  /**
   * Writes a setting, replacing any earlier value.
   *
   * @param key - The setting's name.
   * @param value - Any value `JSON.stringify` can write.
   * @param audit - Recorded in the same transaction, when the change is an administrator's.
   */
  set(key: string, value: unknown, audit?: AuditEntry): Promise<void>;
}

/** A page of a listing. */
export interface Page<T> {
  /** The items on this page. */
  readonly items: readonly T[];
  /** How many items match, across every page. */
  readonly total: number;
}

/** Which users to list. */
export interface UserQuery {
  /**
   * Matches a part of the email or the name, ignoring case. SQLite and D1 fold only the ASCII letters of a stored
   * value, so there a capital in the term finds its lowercase letter ("JOSÉ" finds "José") but a lowercase letter
   * does not find a non-ASCII capital ("élodie" does not find "Élodie"); PostgreSQL folds every letter its locale knows.
   */
  readonly search?: string | undefined;
  /** Only members of this role. */
  readonly roleId?: string | undefined;
  /** At most this many. */
  readonly limit: number;
  /** Skips this many, for the next page. */
  readonly offset: number;
}

/** The changes {@link UserStore.update} can make. A missing field keeps its value. */
export interface UserPatch {
  /** Already normalized to lowercase. */
  readonly email?: string | undefined;
  readonly isEmailVerified?: boolean | undefined;
  readonly name?: string | undefined;
  readonly status?: UserStatus | undefined;
  /** `null` clears the preference. */
  readonly locale?: string | null | undefined;
  /** Replaces the user's appearance choices. `null` clears them. */
  readonly appearance?: Appearance | null | undefined;
}

/** Users and their role memberships. */
export interface UserStore {
  /**
   * Creates a user.
   *
   * @throws {StoreError} `email_taken` when another user has the email.
   */
  create(user: User, passwordHash: string | undefined, roleIds: readonly string[], audit: AuditEntry): Promise<void>;
  /** The user with this id, with their password hash. */
  findById(id: string): Promise<UserCredentials | undefined>;
  /** The user with this normalized email, with their password hash. */
  findByEmail(email: string): Promise<UserCredentials | undefined>;
  /** Users in creation order. */
  list(query: UserQuery): Promise<Page<User>>;
  /**
   * Changes a user's profile or status. Disabling a user also ends their sessions and revokes their tokens.
   *
   * @throws {StoreError} `not_found`, `email_taken`, or `last_owner` when it would disable the last active owner.
   */
  update(id: string, patch: UserPatch, at: number, audit: AuditEntry): Promise<void>;
  /**
   * Replaces a user's password hash, ends every other session of theirs, and revokes the tokens apps got in those
   * sessions, so that whoever knew the old password loses what they took with it.
   *
   * @param keepSessionId - The session to keep, the one that changed the password; `undefined` ends them all.
   * @throws {StoreError} `not_found`.
   */
  setPassword(
    id: string,
    passwordHash: string,
    keepSessionId: string | undefined,
    audit: AuditEntry | undefined,
  ): Promise<void>;
  /**
   * Replaces a hash with a stronger hash of the same password, after a sign-in proved the password. Sessions
   * are kept: the password did not change.
   *
   * @param previousHash - The hash the sign-in checked. Nothing changes when the stored hash is no longer it, so a
   *   password changed in the meantime is never overwritten with a hash of the old one.
   */
  rehashPassword(id: string, passwordHash: string, previousHash: string): Promise<void>;
  /**
   * Replaces a user's role memberships.
   *
   * @throws {StoreError} `not_found`, or `last_owner` when no active owner would remain.
   */
  setRoles(id: string, roleIds: readonly string[], audit: AuditEntry): Promise<void>;
  /** The roles a user is a member of. */
  rolesOf(id: string): Promise<readonly Role[]>;
  /** Whether any active user holds the built-in owner role. */
  hasOwner(): Promise<boolean>;
  /**
   * Deletes a user and everything that is theirs: sessions, consents, factors, one-time tokens, memberships, and
   * every OIDC record of theirs, whose grants are revoked. Audit entries keep the user's id.
   *
   * @throws {StoreError} `not_found`, or `last_owner` when they are the last active owner.
   */
  delete(id: string, audit: AuditEntry): Promise<void>;
}

/** Roles. The built-in `owner` and `admin` roles exist from the first migration. */
export interface RoleStore {
  /** Every role, built-in ones first, then by name. */
  list(): Promise<readonly Role[]>;
  /** The role with this id. */
  find(id: string): Promise<Role | undefined>;
  /** How many users each role has, by role id. Roles without members are missing. */
  memberCounts(): Promise<ReadonlyMap<string, number>>;
  /**
   * Creates a role.
   *
   * @throws {StoreError} `name_taken`.
   */
  create(role: Role, audit: AuditEntry): Promise<void>;
  /**
   * Changes a custom role. Built-in roles are never changed.
   *
   * @throws {StoreError} `not_found`, including for a built-in role, or `name_taken`.
   */
  update(
    id: string,
    patch: { readonly name: string; readonly description: string; readonly permissions: readonly string[] },
    at: number,
    audit: AuditEntry,
  ): Promise<void>;
  /**
   * Sets whether a role's members must sign in with a second factor. Built-in roles may require it too.
   *
   * @throws {StoreError} `not_found`.
   */
  setRequiresMfa(id: string, requiresMfa: boolean, at: number, audit: AuditEntry): Promise<void>;
  /**
   * Deletes a custom role and its memberships.
   *
   * @throws {StoreError} `not_found`, including for a built-in role.
   */
  delete(id: string, audit: AuditEntry): Promise<void>;
}

/** Server-side sessions. */
export interface SessionStore {
  /** Creates a session under the digest of its cookie value. A `full` session also records the user's last login. */
  create(session: Session, tokenHash: string, audit: AuditEntry | undefined): Promise<void>;
  /** The session whose cookie value has this digest, whatever its expiry. */
  findByTokenHash(tokenHash: string): Promise<Session | undefined>;
  /** Every session of a user, newest first. */
  listForUser(userId: string): Promise<readonly Session[]>;
  /** Records that a session was used. */
  touch(id: string, at: number): Promise<void>;
  /**
   * Completes or refreshes the authentication of a session, under a new cookie value. A `full` session also
   * records the user's last login.
   *
   * @throws {StoreError} `not_found`.
   */
  authenticate(
    id: string,
    change: {
      readonly tokenHash: string;
      readonly level: Session["level"];
      readonly authTime: number;
      readonly amr: readonly string[];
    },
    audit: AuditEntry | undefined,
  ): Promise<void>;
  /** Ends a session. Nothing happens, and nothing is recorded, when it does not exist. */
  delete(id: string, audit: AuditEntry | undefined): Promise<void>;
  /**
   * Ends every session of a user except one, and revokes the tokens apps got in them. Ending them all revokes every
   * token the user holds, so an account taken over is cut off every app. Either way, the user's password reset and
   * address confirmation links are deleted, as a new password deletes them, so an email change asked for from an
   * ended session cannot be confirmed.
   *
   * @param exceptId - The session to keep; `undefined` ends them all.
   */
  deleteForUser(userId: string, exceptId: string | undefined, audit: AuditEntry | undefined): Promise<void>;
}

/** The changes {@link AppStore.update} can make. Secrets change through their own methods. */
export type AppPatch = Partial<Omit<App, "clientId" | "type" | "authMethod" | "secrets" | "createdAt" | "updatedAt">>;

/** Registered apps, the OIDC clients. */
export interface AppStore {
  /** Every app, by name. */
  list(): Promise<readonly App[]>;
  /** The app with this client id, matched byte for byte, enabled or not. */
  find(clientId: string): Promise<App | undefined>;
  /**
   * Registers an app.
   *
   * @throws {StoreError} `client_id_taken`.
   */
  create(app: App, audit: AuditEntry): Promise<void>;
  /**
   * Changes an app. Disabling it also revokes every token it holds.
   *
   * @throws {StoreError} `not_found`.
   */
  update(clientId: string, patch: AppPatch, at: number, audit: AuditEntry): Promise<void>;
  /**
   * Adds a client secret.
   *
   * @throws {StoreError} `not_found`.
   */
  addSecret(clientId: string, secret: AppSecret, audit: AuditEntry): Promise<void>;
  /** Removes a client secret. Nothing happens, and nothing is recorded, when it does not exist. */
  removeSecret(clientId: string, secretId: string, audit: AuditEntry): Promise<void>;
  /**
   * Deletes an app, its consents, and its OIDC records, whose grants are revoked.
   *
   * @throws {StoreError} `not_found`.
   */
  delete(clientId: string, audit: AuditEntry): Promise<void>;
}

/** What users agreed apps may access. */
export interface ConsentStore {
  /** A user's consent to an app. */
  find(userId: string, clientId: string): Promise<Consent | undefined>;
  /** Every consent a user gave, by app. */
  listForUser(userId: string): Promise<readonly Consent[]>;
  /** The consents an app holds, most recently changed first. */
  listForApp(clientId: string, query: { readonly limit: number; readonly offset: number }): Promise<Page<Consent>>;
  /** Saves what a user granted an app: every scope, replacing the earlier list. */
  save(userId: string, clientId: string, scopes: readonly string[], at: number, audit: AuditEntry): Promise<void>;
  /** Withdraws a consent, and revokes every token the app holds for the user. Recorded only when there was either. */
  revoke(userId: string, clientId: string, audit: AuditEntry): Promise<void>;
}

/** The keys that sign ID tokens. */
export interface SigningKeyStore {
  /** Every key, newest first. */
  list(): Promise<readonly SigningKey[]>;
  /**
   * Adds a key. At most one key is `active` and one is `next` at any time.
   *
   * @throws {StoreError} `key_state_taken` when a key already has that state.
   */
  create(key: SigningKey, audit: AuditEntry): Promise<void>;
  /**
   * Makes the `next` key `active` and retires the `active` one, in one step.
   *
   * @throws {StoreError} `not_found` when there is no `next` key.
   */
  promoteNext(at: number, audit: AuditEntry): Promise<void>;
  /** Deletes retired keys whose state changed before `before`, which then leave the JWKS. Recorded only when one is deleted. */
  deleteRetired(before: number, audit: AuditEntry | undefined): Promise<void>;
}

/** Single-use tokens, by the digest of their value. */
export interface OneTimeTokenStore {
  /** Saves a token. Any earlier token of the same purpose for the same user is deleted, so only the latest works. */
  create(token: OneTimeToken, audit: AuditEntry | undefined): Promise<void>;
  /**
   * Deletes and returns the token with this digest and purpose, when it has not expired. Atomic.
   *
   * @param audit - Written with the deletion, and only when a token is deleted, such as for revoking an invitation.
   */
  consume(
    hash: string,
    purpose: OneTimeTokenPurpose,
    now: number,
    audit?: AuditEntry,
  ): Promise<OneTimeToken | undefined>;
  /** Whether an unexpired token of this purpose exists. */
  hasLive(purpose: OneTimeTokenPurpose, now: number): Promise<boolean>;
  /** The unexpired token with this digest and purpose, without spending it. */
  find(hash: string, purpose: OneTimeTokenPurpose, now: number): Promise<OneTimeToken | undefined>;
  /** Every unexpired token of this purpose, newest first. Unbounded: for a purpose that has one token at a time. */
  listLive(purpose: OneTimeTokenPurpose, now: number): Promise<readonly OneTimeToken[]>;
  /**
   * The unexpired tokens of a purpose that a user created, such as the invitations waiting, newest first, a page at
   * a time. Those nobody signed in created, such as sign-ups, are left out.
   */
  listCreated(query: CreatedTokenQuery, now: number): Promise<Page<OneTimeToken>>;
  /** Deletes the tokens of this purpose, or of every purpose, held for a user. */
  deleteForUser(userId: string, purpose: OneTimeTokenPurpose | undefined): Promise<void>;
}

/** Which created one-time tokens to list. */
export interface CreatedTokenQuery {
  /** Their purpose. */
  readonly purpose: OneTimeTokenPurpose;
  /** Only those this user created. */
  readonly createdBy?: string | undefined;
  /** At most this many. */
  readonly limit: number;
  /** Skips this many, for the next page. */
  readonly offset: number;
}

/** Second factors. */
export interface MfaStore {
  /** A user's authenticator. */
  findTotp(userId: string): Promise<TotpFactor | undefined>;
  /**
   * Adds a user's authenticator once a code from it confirmed it, recording the step of that code, and replaces the
   * recovery codes. Atomic: of concurrent enrollments, one succeeds. An unconfirmed authenticator an earlier version
   * kept is replaced.
   *
   * @throws {StoreError} `already_enrolled` when the user has a confirmed authenticator.
   */
  enrollTotp(
    factor: Omit<TotpFactor, "isConfirmed">,
    recoveryCodeHashes: readonly string[],
    audit: AuditEntry,
  ): Promise<void>;
  /** Records that a code of this step was accepted. `false`, and nothing recorded, when the step is not newer than the last one. Atomic. */
  useTotpStep(userId: string, step: number): Promise<boolean>;
  /** Removes a user's authenticator and recovery codes. Recorded only when there was either. */
  removeTotp(userId: string, audit: AuditEntry): Promise<void>;
  /** Replaces a user's recovery codes. */
  replaceRecoveryCodes(userId: string, hashes: readonly string[], audit: AuditEntry): Promise<void>;
  /** Deletes a recovery code. `false` when the user has no such code. Atomic. */
  useRecoveryCode(userId: string, hash: string, audit: AuditEntry): Promise<boolean>;
  /** How many unused recovery codes a user has. */
  countRecoveryCodes(userId: string): Promise<number>;
}

/** Which audit entries to list. */
export interface AuditQuery {
  /** Entries whose actor or target is this id. */
  readonly subjectId?: string | undefined;
  /** Entries with this action. */
  readonly action?: string | undefined;
  /** At most this many, newest first. */
  readonly limit: number;
  /** Skips this many, for the next page. */
  readonly offset: number;
}

/** The audit log. Most entries are written by the store method that does what they record. */
export interface AuditStore {
  /** Records an event that changes nothing else, such as a failed sign-in. */
  record(entry: AuditEntry): Promise<void>;
  /** Entries, newest first. */
  list(query: AuditQuery): Promise<Page<AuditEntry>>;
}

/** Fixed-window counters for brute-force protection. */
export interface RateLimitStore {
  /**
   * Counts one attempt against a key. Atomic.
   *
   * @param key - What is counted, such as a digest of an IP address or an account.
   * @param window - The window's length in seconds; a window that ended starts a new one at 1.
   * @returns The attempts in the current window, this one included, and when the window ends.
   */
  hit(key: string, window: number, now: number): Promise<{ readonly count: number; readonly resetAt: number }>;
  /**
   * Takes back one attempt, such as one counted before it was checked and that turned out not to count. Atomic;
   * does nothing once another window has started or the count is zero, so a release never takes from a window
   * the attempt was not counted in.
   *
   * @param resetAt - The `resetAt` that {@link RateLimitStore.hit} returned for the attempt.
   */
  release(key: string, resetAt: number): Promise<void>;
  /** The attempts in the current window, without counting one. */
  peek(key: string, now: number): Promise<number>;
  /** Forgets a key, such as after a successful sign-in. */
  reset(key: string): Promise<void>;
}

/** Short-lived state of a browser flow, such as a pending authorization request, under the digest of its cookie value. */
export interface FlowStore {
  /** Saves or replaces a flow. */
  save(hash: string, data: string, expiresAt: number): Promise<void>;
  /** A flow's data, when it has not expired. */
  find(hash: string, now: number): Promise<string | undefined>;
  /** Deletes a flow. */
  delete(hash: string): Promise<void>;
}

/** The OIDC provider's records, without clients, which come from {@link AppStore}. */
export interface OidcRecordStore extends Omit<OidcStore, "findClient"> {
  /** The apps that hold a code or token issued in a session, for back-channel logout. */
  clientsForSession(sessionId: string): Promise<readonly string[]>;
  /** The apps that hold a code or token issued to a user, for back-channel logout. */
  clientsForSubject(subject: string): Promise<readonly string[]>;
}

/** Deletes what has expired. */
export interface PurgeOptions {
  /** The current time. */
  readonly now: number;
  /** How long to keep a revoked grant's marker after the revocation, in seconds. */
  readonly revokedGrantRetention: number;
  /** The most rows one statement deletes, so a backlog stays within a database's limits on one query. 500 when omitted. */
  readonly batchSize?: number | undefined;
}

/** Everything Symbolon keeps. Each database has an adapter that implements it. */
export interface Store {
  /** Applies every migration not yet applied, in order. Running it again applies nothing. */
  migrate(): Promise<void>;
  /** Resolves when the database answers a trivial query, and rejects otherwise. Used by the health check. */
  ping(): Promise<void>;
  /** Instance settings. */
  readonly settings: SettingsStore;
  /** Users. */
  readonly users: UserStore;
  /** Roles. */
  readonly roles: RoleStore;
  /** Sessions. */
  readonly sessions: SessionStore;
  /** Apps. */
  readonly apps: AppStore;
  /** Consents. */
  readonly consents: ConsentStore;
  /** Signing keys. */
  readonly signingKeys: SigningKeyStore;
  /** One-time tokens. */
  readonly oneTimeTokens: OneTimeTokenStore;
  /** Second factors. */
  readonly mfa: MfaStore;
  /** The audit log. */
  readonly audit: AuditStore;
  /** Rate-limit counters. */
  readonly rateLimits: RateLimitStore;
  /** Browser flows. */
  readonly flows: FlowStore;
  /** The OIDC provider's records. */
  readonly oidc: OidcRecordStore;
  /**
   * Deletes expired sessions, tokens, flows, OIDC records and counters, and revoked grants' markers past their
   * retention, a batch at a time until none is left. Not atomic: a purge that fails midway leaves what it had not
   * reached yet for the next one. Safe to run from several instances at once.
   */
  purge(options: PurgeOptions): Promise<void>;
  /** Releases the connection. The store is unusable afterwards. */
  close(): Promise<void>;
}
