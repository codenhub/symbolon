import { accountLimit, MAX_ACCOUNTS } from "./accounts";
import type { Context } from "./web/context";
import { cookieHeader, DEVICE_COOKIE, readCookieList } from "./web/cookies";

/*
 * Device cookies, after OWASP's: a browser that signed in to an address carries a cookie signed for that address,
 * and is exempt from the address's wrong-password counter, so failures from anyone else cannot lock it out; its own
 * wrong passwords count against the cookie instead, so a copied cookie gets few guesses wherever it is used. The
 * cookie holds an expiry and an HMAC of the address and that expiry, under a key derived from the master secret:
 * it names no address, and the store keeps nothing. A browser holding several accounts holds one entry per address,
 * separated by `.`, up to the instance's account limit, so signing in to one keeps the others' exemptions.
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
  const entry = `${expiresAt.toString(36)}${SEPARATOR}${signature}`;
  // The address's earlier entry and the expired ones go; the newest come last, and the oldest go past the limit.
  const entries = readCookieList(context.request, DEVICE_COOKIE, MAX_ACCOUNTS);
  const isOther = await Promise.all(
    entries.map(async (each) => {
      const read = parse(each);
      return read !== undefined && read.expiresAt > context.now && (await verify(context, email, read)) === undefined;
    }),
  );
  const others = entries.filter((_, index) => isOther[index]);
  const kept = [...others, entry].slice(-(await accountLimit(context.services.store)));
  context.cookies.push(cookieHeader(DEVICE_COOKIE, kept.join("."), DEVICE_SECONDS));
}

function parse(entry: string): { readonly expiresAt: number; readonly signature: string } | undefined {
  const separator = entry.indexOf(SEPARATOR);
  if (separator === -1) {
    return undefined;
  }
  const expiry = entry.slice(0, separator);
  return { expiresAt: EXPIRY.test(expiry) ? Number.parseInt(expiry, 36) : 0, signature: entry.slice(separator + 1) };
}

async function verify(
  context: Context,
  email: string,
  entry: { readonly expiresAt: number; readonly signature: string },
): Promise<string | undefined> {
  return entry.expiresAt > context.now &&
    (await context.services.devices.verify(signed(email, entry.expiresAt), entry.signature))
    ? entry.signature
    : undefined;
}

/**
 * The cookie entry of a browser that signed in to this address before, if it has not expired. It looks up no
 * account, and checks every entry, so the answer takes the same time whether or not the address has one
 * (invariant 3).
 *
 * @returns The entry's signature, which names this browser's sign-in, or `undefined` for an unknown browser.
 */
export async function knownBrowser(context: Context, email: string): Promise<string | undefined> {
  const signatures = await Promise.all(
    readCookieList(context.request, DEVICE_COOKIE, MAX_ACCOUNTS).map((each) => {
      const read = parse(each);
      return read === undefined ? undefined : verify(context, email, read);
    }),
  );
  return signatures.find((signature) => signature !== undefined);
}
