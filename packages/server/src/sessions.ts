import { randomId, randomToken, sha256, type AuditEntry, type Session, type Store, type User } from "@symbolon/core";

/** A session ends after this long without use. */
export const SESSION_IDLE_SECONDS = 7 * 86_400;
/** A session ends this long after it started, however much it is used. */
export const SESSION_ABSOLUTE_SECONDS = 30 * 86_400;
/** A session's last use is written at most this often, so most requests write nothing. */
export const SESSION_TOUCH_SECONDS = 300;

const MAX_USER_AGENT = 256;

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
  const session: Session = {
    id: randomId(),
    userId: user.id,
    level: "full",
    authTime: now,
    amr,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + SESSION_ABSOLUTE_SECONDS,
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
 * Finds the session a cookie value names, when it is still valid: not past its absolute end, used within the
 * idle timeout, and of a user who is still active. Records the use, at most every few minutes.
 *
 * @param store - The store.
 * @param token - The cookie value.
 * @param now - The current time in seconds.
 * @returns The session and its user, or `undefined`.
 */
export async function findSession(store: Store, token: string, now: number): Promise<SignedIn | undefined> {
  const session = await store.sessions.findByTokenHash(await sha256(token));
  if (session === undefined || session.expiresAt <= now || session.lastSeenAt + SESSION_IDLE_SECONDS <= now) {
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
