import type { Store } from "@symbolon/core";

import { REFRESH_TOKEN_MAX_SECONDS } from "./oidc/provider";

/** How often an instance purges what has expired, in seconds. */
export const PURGE_INTERVAL_SECONDS = 3600;

/**
 * Deletes what has expired: sessions, links, flows, counters and the OIDC provider's records. A revoked grant's
 * marker is kept as long as a refresh token of the grant can live, since a token outliving its marker would work
 * again. Safe to run from several instances at once.
 *
 * @param store - The store.
 * @param now - The current time, in seconds.
 */
export async function purgeExpired(store: Store, now: number): Promise<void> {
  await store.purge({ now, revokedGrantRetention: REFRESH_TOKEN_MAX_SECONDS });
}
