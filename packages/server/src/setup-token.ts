import { randomId, randomToken, sha256, type Store } from "@symbolon/core";

/** How long a setup token works. */
export const SETUP_TOKEN_SECONDS = 3600;

/**
 * Creates the setup token that claims a fresh instance, when one is needed: while no owner exists and no
 * unexpired token does. Only its digest is stored, so the value returned here is the only copy.
 *
 * @param store - The migrated store.
 * @param now - The current time in seconds.
 * @returns The new token, to show the operator, or `undefined` when none was needed.
 */
export async function ensureSetupToken(store: Store, now: number): Promise<string | undefined> {
  if ((await store.users.hasOwner()) || (await store.oneTimeTokens.hasLive("setup", now))) {
    return undefined;
  }
  const token = randomToken();
  await store.oneTimeTokens.create(
    { hash: await sha256(token), purpose: "setup", createdAt: now, expiresAt: now + SETUP_TOKEN_SECONDS },
    { id: randomId(), at: now, action: "setup.token_created", actor: { type: "system" } },
  );
  return token;
}

/**
 * The message that hands the setup token to the operator, printed to the instance's console: the token is
 * meant for whoever can read it, and for no one else (docs/specs/invariants.md, invariants 1 and 2).
 *
 * @param issuer - The instance's issuer.
 * @param token - The token {@link ensureSetupToken} returned.
 * @returns One line.
 */
export function setupTokenNotice(issuer: string, token: string): string {
  // The token goes in the form, never in the URL, where it would stay in browser history and proxy logs.
  return `Symbolon has no owner yet. Open ${issuer}/setup within ${SETUP_TOKEN_SECONDS / 60} minutes and enter this setup token: ${token}`;
}
