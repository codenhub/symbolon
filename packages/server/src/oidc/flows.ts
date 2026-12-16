import type { AuthorizationInteraction } from "@codenhub/oidc/provider";
import { constantTimeEqual, randomToken, sha256 } from "@symbolon/core";

import type { Context } from "../web/context";

/** An authorization request between `/authorize` and the response to the app. */
export interface AuthorizeFlow {
  readonly kind: "authorize";
  readonly interaction: AuthorizationInteraction;
  /** The session a sign-in during this flow started or renewed, which satisfies `prompt=login`. */
  readonly signedInSession?: string | undefined;
  /**
   * The session of the account the flow goes on as, of those signed in in the browser: chosen on the account
   * chooser, picked by a hint, the only one signed in, or started by a sign-in during the flow. Every later step
   * applies to it.
   */
  readonly chosenSession?: string | undefined;
  /** Whether the user answered the consent page during this flow, which satisfies `prompt=consent`. */
  readonly hasConsented?: boolean | undefined;
}

/** An app's logout request waiting for the user to confirm it. */
export interface LogoutFlow {
  readonly kind: "logout";
  /** Where to send the browser afterwards: the app's registered `post_logout_redirect_uri`, with its `state`. */
  readonly location?: string | undefined;
  /** The app that asked, to name it on the page. */
  readonly clientId?: string | undefined;
}

/**
 * A sign-in between the password and the second factor: the user proved the password, and either enters a code
 * or, when a second factor is required of them and they have none, sets one up. No session exists for it yet.
 */
export interface SignInFlow {
  readonly kind: "sign_in";
  /** Whose password was proved. */
  readonly userId: string;
  /** The digest of the password hash proved, so a new password ends the sign-in; never the hash itself. */
  readonly passwordDigest: string;
  /** `verify` asks for a code; `enroll` sets up an authenticator first. */
  readonly stage: "verify" | "enroll";
  /** Where to go afterwards, a local path. */
  readonly next: string;
  /** The authorization flow the sign-in is for, if any. */
  readonly authorizeFlow?: string | undefined;
  /** At the `enroll` stage, the sealed secret of the authenticator being set up, once the page has shown one. */
  readonly totpSecret?: string | undefined;
}

/**
 * An authenticator being set up from the account page, until a code from it confirms it. Its id comes from the
 * browser and the user ({@link totpSetupId}), so a reload in this browser shows the same key and no other does.
 */
export interface TotpSetupFlow {
  readonly kind: "totp_setup";
  /** Whose authenticator it is. */
  readonly userId: string;
  /** Its sealed secret. */
  readonly totpSecret: string;
}

/** A browser flow's state, kept in the store under the digest of its id. */
export type Flow = AuthorizeFlow | LogoutFlow | SignInFlow | TotpSetupFlow;

interface StoredFlow {
  /** The digest of the CSRF cookie of the browser that started the flow. */
  readonly browser: string;
  readonly expiresAt: number;
  readonly flow: Flow;
}

/** How long a flow lasts: the provider's default interaction lifetime. */
export const FLOW_SECONDS = 1800;

// Flow ids are randomToken() values; anything else is not looked up.
const FLOW_ID = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * Saves a flow, bound to the browser that started it, so its id is worth nothing in another browser.
 *
 * @param context - The request.
 * @param flow - The state.
 * @param expiresAt - When it ends, in seconds.
 * @returns The flow's id, for the URLs and forms of its pages.
 */
export async function createFlow(context: Context, flow: Flow, expiresAt: number): Promise<string> {
  const id = randomToken();
  await saveFlow(context, id, flow, expiresAt);
  return id;
}

/**
 * Replaces a flow's state, keeping its id and its end.
 *
 * @param context - The request.
 * @param id - The flow's id.
 * @param flow - The new state.
 * @param expiresAt - The end it had.
 */
export async function saveFlow(context: Context, id: string, flow: Flow, expiresAt: number): Promise<void> {
  const stored: StoredFlow = { browser: await sha256(context.browser), expiresAt, flow };
  await context.services.store.flows.save(await sha256(id), JSON.stringify(stored), expiresAt);
}

/**
 * Finds a flow this browser started.
 *
 * @param context - The request.
 * @param id - The id from the URL or the form, unchecked.
 * @returns The flow and its end, or `undefined` when the id is malformed, unknown, expired, or another browser's.
 */
export async function findFlow(
  context: Context,
  id: string | null,
): Promise<{ readonly flow: Flow; readonly expiresAt: number } | undefined> {
  if (id === null || !FLOW_ID.test(id)) {
    return undefined;
  }
  const data = await context.services.store.flows.find(await sha256(id), context.now);
  if (data === undefined) {
    return undefined;
  }
  const stored = JSON.parse(data) as StoredFlow;
  if (!constantTimeEqual(stored.browser, await sha256(context.browser))) {
    return undefined;
  }
  return { flow: stored.flow, expiresAt: stored.expiresAt };
}

/**
 * The id of the account page's authenticator setup for a user in this browser.
 *
 * @param context - The request.
 * @param userId - The signed-in user.
 * @returns The id, which only this browser can derive: it comes from the browser's secret cookie.
 */
export async function totpSetupId(context: Context, userId: string): Promise<string> {
  return sha256(`totp_setup:${userId}:${context.browser}`);
}

/**
 * Ends a flow.
 *
 * @param context - The request.
 * @param id - The flow's id.
 */
export async function deleteFlow(context: Context, id: string): Promise<void> {
  await context.services.store.flows.delete(await sha256(id));
}
