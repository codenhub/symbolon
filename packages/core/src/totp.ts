// Time-based one-time passwords (RFC 6238) as every authenticator app makes them: HMAC-SHA1, six digits, 30-second
// steps. SHA-1 is what the apps support; its collision weakness does not apply to HMAC.

import { constantTimeEqual, randomBytes, type Signer } from "./crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The length of a step, in seconds. */
export const TOTP_PERIOD = 30;
/** The digits of a code. */
export const TOTP_DIGITS = 6;
/** How many recovery codes a user gets at a time. */
export const RECOVERY_CODE_COUNT = 10;

/**
 * Encodes bytes as RFC 4648 base32, without padding, as authenticator apps take a key.
 *
 * @param bytes - The bytes.
 * @returns The text, in capitals.
 */
export function toBase32(bytes: Uint8Array): string {
  let text = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += BASE32.charAt((buffer >> bits) & 31);
    }
  }
  if (bits > 0) {
    text += BASE32.charAt((buffer << (5 - bits)) & 31);
  }
  return text;
}

/**
 * Decodes RFC 4648 base32, ignoring case, spaces and padding.
 *
 * @param text - The text.
 * @returns The bytes.
 * @throws {Error} When the text has a character outside base32.
 */
export function fromBase32(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replaceAll(/[\s=]/g, "").toUpperCase();
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const character of clean) {
    const value = BASE32.indexOf(character);
    if (value === -1) {
      throw new Error("Not base32.");
    }
    buffer = ((buffer << 5) | value) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 255);
    }
  }
  return Uint8Array.from(bytes);
}

/**
 * Generates an authenticator's shared secret: 160 bits, the HMAC-SHA1 key length RFC 4226 recommends.
 *
 * @returns The secret, as base32.
 */
export function generateTotpSecret(): string {
  return toBase32(randomBytes(20));
}

/**
 * The step a time falls in.
 *
 * @param now - The time, in seconds.
 * @returns The step.
 */
export function totpStep(now: number): number {
  return Math.floor(now / TOTP_PERIOD);
}

/**
 * The code an authenticator shows for a step (RFC 4226 §5.3).
 *
 * @param secret - The shared secret, as base32.
 * @param step - The step.
 * @param digits - The code's length.
 * @returns The code, with its leading zeros.
 */
export async function totpCode(secret: string, step: number, digits = TOTP_DIGITS): Promise<string> {
  const key = await crypto.subtle.importKey("raw", fromBase32(secret), { name: "HMAC", hash: "SHA-1" }, false, [
    "sign",
  ]);
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(step));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counter));
  const offset = (mac[mac.length - 1] ?? 0) & 15;
  const binary = new DataView(mac.buffer).getUint32(offset) & 0x7fffffff;
  return (binary % 10 ** digits).toString().padStart(digits, "0");
}

/**
 * Finds the step a code was made for, among the current one and its neighbours, so a clock a step off still works.
 *
 * @param secret - The shared secret, as base32.
 * @param code - The code typed, spaces allowed.
 * @param now - The current time, in seconds.
 * @param lastStep - The last step a code was accepted for: an older or equal step is never accepted again.
 * @returns The step, or `undefined` when the code matches none that may be used.
 */
export async function matchTotp(
  secret: string,
  code: string,
  now: number,
  lastStep: number,
): Promise<number | undefined> {
  const typed = code.replaceAll(/\s/g, "");
  if (!/^\d{6}$/.test(typed)) {
    return undefined;
  }
  const current = totpStep(now);
  let matched: number | undefined;
  // Every candidate is computed and compared, so the time taken says nothing about which one matched.
  for (const step of [current - 1, current, current + 1]) {
    // oxlint-disable-next-line no-await-in-loop -- three steps, in order.
    const isMatch = constantTimeEqual(await totpCode(secret, step), typed);
    if (isMatch && step > lastStep && matched === undefined) {
      matched = step;
    }
  }
  return matched;
}

/**
 * The `otpauth://` URI an authenticator app reads from a QR code.
 *
 * @param options - The issuer shown in the app, the account (the user's email) and the secret.
 * @returns The URI.
 */
export function totpUri(options: {
  readonly issuer: string;
  readonly account: string;
  readonly secret: string;
}): string {
  const label = `${encodeURIComponent(options.issuer)}:${encodeURIComponent(options.account)}`;
  const query = new URLSearchParams({
    secret: options.secret,
    issuer: options.issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

/**
 * Generates a set of recovery codes: ten characters of base32 each, 50 bits, shown as two groups of five.
 *
 * @returns The codes, as shown to the user.
 */
export function generateRecoveryCodes(): readonly string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const code = toBase32(randomBytes(7)).slice(0, 10).toLowerCase();
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
}

/**
 * Digests a recovery code for storage or lookup, whatever case or separators it was typed with.
 *
 * @remarks
 * A code carries 50 bits, few enough to try them all against a plain digest, so the digest is an HMAC under a key
 * derived from the master secret: a leaked database alone does not reveal a code. The user's id goes into the
 * HMAC, so a digest copied to another user's row does not match, and should the master secret leak as well, each
 * user's codes must still be searched apart.
 *
 * @param signer - The signer derived from the master secret for recovery codes.
 * @param userId - The user the code belongs to.
 * @param code - The code as shown or typed.
 * @returns Its HMAC-SHA256, as base64url, or `undefined` when it cannot be a recovery code.
 */
export async function hashRecoveryCode(signer: Signer, userId: string, code: string): Promise<string | undefined> {
  const clean = code.toLowerCase().replaceAll(/[\s-]/g, "");
  // The code has a fixed length and no `:`, so the message reads back as one user and one code.
  return /^[a-z2-7]{10}$/.test(clean) ? signer.sign(`${userId}:${clean}`) : undefined;
}
