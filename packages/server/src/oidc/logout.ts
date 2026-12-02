import { randomId } from "@symbolon/core";

import type { SignedIn } from "../sessions";
import type { Context, Services } from "../web/context";

/** How long an app has to answer its back-channel logout request, so a slow app cannot hold up a sign-out. */
export const BACKCHANNEL_TIMEOUT_MS = 5000;

/**
 * Tells apps that a user's session ended, by back-channel logout (OpenID Connect Back-Channel Logout 1.0), to
 * each app that has a logout URI. A failure is logged and does not stop the others.
 *
 * @param services - The handler's services.
 * @param clientIds - The apps to tell.
 * @param subject - The user.
 * @param sessionId - The session that ended, the `sid` the apps hold; `undefined` when every session of the
 *   user ended.
 */
export async function notifyLogout(
  services: Services,
  clientIds: readonly string[],
  subject: string,
  sessionId: string | undefined,
): Promise<void> {
  if (clientIds.length === 0) {
    return;
  }
  const provider = await services.provider();
  await Promise.all(
    clientIds.map(async (clientId) => {
      try {
        const request = await provider.backchannelLogout({
          clientId,
          subject,
          ...(sessionId === undefined ? {} : { sessionId }),
        });
        if (request === null) {
          return;
        }
        const response = await services.fetch(request, { signal: AbortSignal.timeout(BACKCHANNEL_TIMEOUT_MS) });
        await response.body?.cancel();
        if (!response.ok) {
          services.logger.error("backchannel_logout_failed", { clientId, status: response.status });
        }
      } catch (error) {
        // The request carries a logout token in its body, never in the error.
        services.logger.error("backchannel_logout_failed", { clientId, error });
      }
    }),
  );
}

/**
 * Ends the request's session and tells the apps that were signed in during it.
 *
 * @param context - The request.
 * @param signedIn - The session to end.
 * @param action - The audit action, such as `user.signed_out`.
 */
export async function endSession(context: Context, signedIn: SignedIn, action: string): Promise<void> {
  const { store } = context.services;
  const { session, user } = signedIn;
  const clientIds = await store.oidc.clientsForSession(session.id);
  await store.sessions.delete(session.id, {
    id: randomId(),
    at: context.now,
    action,
    actor: { type: "user", id: user.id },
    targetType: "session",
    targetId: session.id,
    ip: context.ip,
  });
  await notifyLogout(context.services, clientIds, user.id, session.id);
}

/**
 * Makes a change that ends some sessions of a user, such as signing out their other devices, and then tells each
 * app signed in during one of them, with a logout token for that session.
 *
 * @param context - The request.
 * @param userId - The user.
 * @param sessionIds - The sessions the change ends.
 * @param change - The store call that ends them, in one transaction with its audit entry.
 */
export async function endingSessions(
  context: Context,
  userId: string,
  sessionIds: readonly string[],
  change: () => Promise<void>,
): Promise<void> {
  const { store } = context.services;
  // Read first: ending a session deletes the records that name its apps.
  const ended = await Promise.all(
    sessionIds.map(async (id) => ({ id, clientIds: await store.oidc.clientsForSession(id) })),
  );
  await change();
  await Promise.all(ended.map(({ id, clientIds }) => notifyLogout(context.services, clientIds, userId, id)));
}

/**
 * Makes a change that ends every session of a user, such as disabling them, and then tells each app the user
 * signed in to, with a logout token for the user rather than for one session.
 *
 * @param context - The request.
 * @param userId - The user.
 * @param change - The store call that ends the sessions, in one transaction with its audit entry.
 */
export async function endingEverySession(context: Context, userId: string, change: () => Promise<void>): Promise<void> {
  // Read first: deleting the user deletes the records that name the apps.
  const clientIds = await context.services.store.oidc.clientsForSubject(userId);
  await change();
  await notifyLogout(context.services, clientIds, userId, undefined);
}
