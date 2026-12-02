import { randomId, randomToken, sha256, type AuditEntry, type Session, type Store, type User } from "@symbolon/core";

/** By default, a session ends after this long without use. */
export const SESSION_IDLE_SECONDS = 7 * 86_400;
/** By default, a session ends this long after it started, however much it is used. */
export const SESSION_ABSOLUTE_SECONDS = 30 * 86_400;
/** The instance setting that holds the session lifetimes, as {@link SessionLifetimes}. */
export const SESSION_SETTING = "sessions";
/** The bounds an administrator may set each lifetime within, in seconds. */
export const SESSION_LIFETIME_BOUNDS = {
  idle: { min: 15 * 60, max: 30 * 86_400 },
  absolute: { min: 3600, max: 90 * 86_400 },
} as const;
/**
 * How long a sign-in counts as recent, for the routes that need one: every dashboard route. After it, the user
 * confirms their password, so a session left open on a shared computer cannot change other accounts.
 */
export const RECENT_AUTH_SECONDS = 3600;
/** A session's last use is written at most this often, so most requests write nothing. */
export const SESSION_TOUCH_SECONDS = 300;

const MAX_USER_AGENT = 256;

/** How long the instance's sessions last. */
export interface SessionLifetimes {
  /** A session ends after this many seconds without use. */
  readonly idleSeconds: number;
  /** A session ends this many seconds after it started, however much it is used; never less than the idle time. */
  readonly absoluteSeconds: number;
}

function isWithin(value: unknown, bounds: { readonly min: number; readonly max: number }): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= bounds.min && value <= bounds.max;
}

/**
 * Reads the session lifetimes an administrator set, or the defaults.
 *
 * @param store - The store.
 * @returns The lifetimes.
 */
export async function sessionLifetimes(store: Store): Promise<SessionLifetimes> {
  const stored = await store.settings.get(SESSION_SETTING);
  if (typeof stored === "object" && stored !== null && "idleSeconds" in stored && "absoluteSeconds" in stored) {
    const { idleSeconds, absoluteSeconds } = stored;
    if (
      isWithin(idleSeconds, SESSION_LIFETIME_BOUNDS.idle) &&
      isWithin(absoluteSeconds, SESSION_LIFETIME_BOUNDS.absolute) &&
      absoluteSeconds >= idleSeconds
    ) {
      return { idleSeconds, absoluteSeconds };
    }
  }
  return { idleSeconds: SESSION_IDLE_SECONDS, absoluteSeconds: SESSION_ABSOLUTE_SECONDS };
}

/**
 * Whether a session is still valid under the lifetimes in force now: not past the end it was given at sign-in,
 * nor the one a shorter total length gives it, and used within the time without use.
 *
 * @param session - The session.
 * @param lifetimes - The lifetimes in force.
 * @param now - The current time in seconds.
 * @returns Whether it is valid.
 */
export function isSessionLive(session: Session, lifetimes: SessionLifetimes, now: number): boolean {
  return (
    session.expiresAt > now &&
    session.createdAt + lifetimes.absoluteSeconds > now &&
    session.lastSeenAt + lifetimes.idleSeconds > now
  );
}

/** A session and the user it belongs to, as a request found them. */
export interface SignedIn {
  /** The session. */
  readonly session: Session;
  /** Its user, active. */
  readonly user: User;
}

/** Where a new session comes from. */
export interface SessionOrigin {
  /** The client's IP address, if known. */
  readonly ip: string | undefined;
  /** The browser's `User-Agent`, if sent. */
  readonly userAgent: string | null;
}

/**
 * Starts a full session for a user who just authenticated, under a fresh cookie value.
 *
 * @param store - The store.
 * @param user - The user.
 * @param amr - The authentication methods used, such as `["pwd"]`.
 * @param now - The current time in seconds.
 * @param origin - Where the request came from.
 * @param audit - The action to record, such as `user.signed_in`.
 * @returns The session and the cookie value, the only copy: the store keeps its digest.
 */
export async function startSession(
  store: Store,
  user: User,
  amr: readonly string[],
  now: number,
  origin: SessionOrigin,
  audit: Pick<AuditEntry, "action">,
): Promise<{ readonly session: Session; readonly token: string }> {
  const token = randomToken();
  const { absoluteSeconds } = await sessionLifetimes(store);
  const session: Session = {
    id: randomId(),
    userId: user.id,
    level: "full",
    authTime: now,
    amr,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + absoluteSeconds,
    ip: origin.ip,
    userAgent: origin.userAgent?.slice(0, MAX_USER_AGENT) ?? undefined,
  };
  await store.sessions.create(session, await sha256(token), {
    id: randomId(),
    at: now,
    action: audit.action,
    actor: { type: "user", id: user.id },
    targetType: "session",
    targetId: session.id,
    ip: origin.ip,
  });
  return { session, token };
}

/**
 * Finds the session a cookie value names, when it is still valid under the lifetimes in force now (see
 * {@link isSessionLive}) and of a user who is still active. Records the use, at most every few minutes.
 *
 * @param store - The store.
 * @param token - The cookie value.
 * @param now - The current time in seconds.
 * @returns The session and its user, or `undefined`.
 */
export async function findSession(store: Store, token: string, now: number): Promise<SignedIn | undefined> {
  const session = await store.sessions.findByTokenHash(await sha256(token));
  if (session === undefined || !isSessionLive(session, await sessionLifetimes(store), now)) {
    return undefined;
  }
  const found = await store.users.findById(session.userId);
  if (found === undefined || found.user.status !== "active") {
    return undefined;
  }
  if (now - session.lastSeenAt >= SESSION_TOUCH_SECONDS) {
    await store.sessions.touch(session.id, now);
  }
  return { session, user: found.user };
}

/**
 * Records that the user of a session just authenticated again, under a fresh cookie value. The session keeps its
 * id, which apps hold as `sid`, so a sign-in to confirm who is there does not cut the apps off from logout.
 *
 * @param store - The store.
 * @param session - The session, of the user who authenticated.
 * @param amr - The authentication methods used.
 * @param now - The current time in seconds.
 * @param ip - The client's IP address, if known.
 * @returns The session as it now is, and the new cookie value: the old one no longer works.
 */
export async function renewSession(
  store: Store,
  session: Session,
  amr: readonly string[],
  now: number,
  ip: string | undefined,
): Promise<{ readonly session: Session; readonly token: string }> {
  const token = randomToken();
  await store.sessions.authenticate(
    session.id,
    { tokenHash: await sha256(token), level: "full", authTime: now, amr },
    {
      id: randomId(),
      at: now,
      action: "user.signed_in",
      actor: { type: "user", id: session.userId },
      targetType: "session",
      targetId: session.id,
      ip,
    },
  );
  return { session: { ...session, level: "full", authTime: now, amr }, token };
}
