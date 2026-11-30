import { constantTimeEqual, randomBytes } from "./crypto";

/** Hashes passwords. Each runtime provides the strongest one it can run; every hash names its algorithm and parameters. */
export interface PasswordHasher {
  /**
   * Hashes a password with a fresh salt.
   *
   * @param password - The password, as the user typed it.
   * @returns The encoded hash, such as `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`.
   */
  hash(password: string): Promise<string>;
  /**
   * Checks a password against a hash this hasher, or one it supersedes, produced.
   *
   * @param password - The password to check.
   * @param encoded - The stored hash.
   * @returns Whether it matches, and whether the hash should be replaced with a fresh {@link PasswordHasher.hash},
   *   because its algorithm or parameters are weaker than the current ones.
   * @throws {Error} When the hash is in a format this hasher cannot read.
   */
  verify(password: string, encoded: string): Promise<PasswordCheck>;
}

/** The outcome of {@link PasswordHasher.verify}. */
export interface PasswordCheck {
  /** Whether the password matches. */
  readonly isMatch: boolean;
  /** Whether to store a new hash of the password, which is only worth doing when it matches. */
  readonly needsRehash: boolean;
}

/** The shortest password accepted, in characters. */
export const MIN_PASSWORD_LENGTH = 12;
/** The longest password accepted, in characters: long passphrases fit, and hashing stays bounded. */
export const MAX_PASSWORD_LENGTH = 256;

/**
 * Prepares a password for hashing: Unicode NFKC, so the same password typed on two keyboards that encode it
 * differently, such as a composed and a decomposed "é", hashes the same.
 *
 * @param password - As typed.
 * @returns The normalized password.
 */
export function normalizePassword(password: string): string {
  return password.normalize("NFKC");
}

/**
 * Whether a password is acceptable as a new password.
 *
 * @param password - As typed.
 * @returns `too_short`, `too_long`, or `undefined` when acceptable.
 */
export function checkNewPassword(password: string): "too_short" | "too_long" | undefined {
  // Code points, not UTF-16 units, so an emoji counts as one character.
  const length = [...normalizePassword(password)].length;
  if (length < MIN_PASSWORD_LENGTH) {
    return "too_short";
  }
  return length > MAX_PASSWORD_LENGTH ? "too_long" : undefined;
}

const encoder = new TextEncoder();

/** PHC strings use standard base64 without padding. */
export function toPhcBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/=+$/, "");
}

/**
 * Decodes PHC base64.
 *
 * @param text - Standard base64, with or without padding.
 * @returns The bytes.
 */
export function fromPhcBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

/** The PBKDF2 iteration count new hashes use, as OWASP recommends for PBKDF2-HMAC-SHA256. */
export const PBKDF2_ITERATIONS = 600_000;
/** The most iterations Cloudflare Workers' Web Crypto accepts; it refuses more. */
export const PBKDF2_WORKERS_ITERATIONS = 100_000;

const PBKDF2_PATTERN = /^\$pbkdf2-sha256\$i=(\d{1,7})\$([A-Za-z0-9+/]{16,64})\$([A-Za-z0-9+/]{43})$/;

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(normalizePassword(password)), "PBKDF2", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256),
  );
}

/**
 * Creates the PBKDF2-HMAC-SHA256 hasher, which runs on Web Crypto everywhere. It is the hasher on Workers;
 * Node.js uses Argon2id and reads these hashes only to replace them.
 *
 * @remarks
 * New hashes use {@link PBKDF2_ITERATIONS}. Workers refuses more than {@link PBKDF2_WORKERS_ITERATIONS}, so
 * there the first hash falls back to that count and keeps it; the count is stored in each hash, so a hash is
 * always checked with the count it was made with.
 *
 * @returns The hasher.
 */
export function createPbkdf2Hasher(): PasswordHasher {
  let iterations = PBKDF2_ITERATIONS;
  const derive = async (password: string, salt: Uint8Array<ArrayBuffer>): Promise<Uint8Array> => {
    try {
      return await pbkdf2(password, salt, iterations);
    } catch (error) {
      if (iterations <= PBKDF2_WORKERS_ITERATIONS) {
        throw error;
      }
      iterations = PBKDF2_WORKERS_ITERATIONS;
      return pbkdf2(password, salt, iterations);
    }
  };
  return {
    async hash(password) {
      const salt = randomBytes(16);
      const hash = await derive(password, salt);
      return `$pbkdf2-sha256$i=${iterations}$${toPhcBase64(salt)}$${toPhcBase64(hash)}`;
    },
    async verify(password, encoded) {
      const match = PBKDF2_PATTERN.exec(encoded);
      if (match === null) {
        throw new Error("The password hash is not in a format this runtime can check.");
      }
      const [, count = "", salt = "", hash = ""] = match;
      const stored = Number(count);
      const actual = await pbkdf2(password, fromPhcBase64(salt), stored);
      return { isMatch: constantTimeEqual(toPhcBase64(actual), hash), needsRehash: stored < iterations };
    },
  };
}
