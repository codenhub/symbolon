import type { Context } from "./web/context";
import { cookieHeader, DEVICE_COOKIE, readCookie } from "./web/cookies";

/*
 * Device cookies, after OWASP's: a browser that signed in to an address carries a cookie signed for that address,
 * and is exempt from the address's wrong-password counter, so failures from anyone else cannot lock it out; its own
 * wrong passwords count against the cookie instead, so a copied cookie gets few guesses wherever it is used. The
 * cookie holds an expiry and an HMAC of the address and that expiry, under a key derived from the master secret:
 * it names no address, and the store keeps nothing.
 */

/** How long a browser stays known to an address after its last sign-in, in seconds. */
export const DEVICE_SECONDS = 400 * 86_400;

// The expiry, in base 36, which has no `_`, then the signature, which may.
const SEPARATOR = "_";
const EXPIRY = /^[0-9a-z]{1,11}$/;

function signed(email: string, expiresAt: number): string {
  return `${email.toLowerCase()}\n${expiresAt}`;
}

/**
 * Makes the browser known to the address it just signed in with, for {@link DEVICE_SECONDS} from now.
 *
 * @param context - The request that completed a sign-in, every factor included.
 * @param email - The address the user signed in with.
 */
export async function rememberBrowser(context: Context, email: string): Promise<void> {
  const expiresAt = context.now + DEVICE_SECONDS;
  const signature = await context.services.devices.sign(signed(email, expiresAt));
  context.cookies.push(
    cookieHeader(DEVICE_COOKIE, `${expiresAt.toString(36)}${SEPARATOR}${signature}`, DEVICE_SECONDS),
  );
}

/**
 * The cookie of a browser that signed in to this address before, if it has not expired. It looks up no account, so
 * the answer takes the same time whether or not the address has one (invariant 3).
 *
 * @returns The cookie's signature, which names this browser's sign-in, or `undefined` for an unknown browser.
 */
export async function knownBrowser(context: Context, email: string): Promise<string | undefined> {
  const cookie = readCookie(context.request, DEVICE_COOKIE);
  const separator = cookie?.indexOf(SEPARATOR) ?? -1;
  if (cookie === undefined || separator === -1) {
    return undefined;
  }
  const expiry = cookie.slice(0, separator);
  const expiresAt = EXPIRY.test(expiry) ? Number.parseInt(expiry, 36) : 0;
  const signature = cookie.slice(separator + 1);
  return expiresAt > context.now && (await context.services.devices.verify(signed(email, expiresAt), signature))
    ? signature
    : undefined;
}
