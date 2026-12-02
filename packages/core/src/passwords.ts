/** Hashes passwords. Every hash names its algorithm and parameters, so they can be upgraded at sign-in. */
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
