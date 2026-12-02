import { argon2, randomBytes, timingSafeEqual } from "node:crypto";

import { createPbkdf2Hasher, fromPhcBase64, normalizePassword, toPhcBase64, type PasswordHasher } from "@symbolon/core";

/**
 * The Argon2id parameters new hashes use: OWASP's first recommended configuration, 19 MiB of memory, two passes,
 * one lane. About 20 ms of CPU and 19 MiB per hash, so a few concurrent sign-ins fit in a small container.
 */
export const ARGON2_PARAMETERS = { memory: 19_456, passes: 2, parallelism: 1 } as const;

const TAG_LENGTH = 32;
const PATTERN = /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]{16,64})\$([A-Za-z0-9+/]{43})$/;

async function derive(
  password: string,
  nonce: Uint8Array,
  parameters: { memory: number; passes: number; parallelism: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      "argon2id",
      { message: normalizePassword(password), nonce, tagLength: TAG_LENGTH, ...parameters },
      (error, key) => {
        if (error === null) {
          resolve(key);
        } else {
          reject(error);
        }
      },
    );
  });
}

/**
 * Creates the Node.js hasher: Argon2id through `node:crypto`, in the PHC string format other tools read. It
 * also checks PBKDF2 hashes, such as those of a database moved from Workers, and asks to replace them.
 *
 * @returns The hasher.
 */
export function createArgon2Hasher(): PasswordHasher {
  const pbkdf2 = createPbkdf2Hasher();
  const { memory, passes, parallelism } = ARGON2_PARAMETERS;
  return {
    async hash(password) {
      const salt = randomBytes(16);
      const key = await derive(password, salt, ARGON2_PARAMETERS);
      return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${toPhcBase64(salt)}$${toPhcBase64(key)}`;
    },
    async verify(password, encoded) {
      if (encoded.startsWith("$pbkdf2-sha256$")) {
        const check = await pbkdf2.verify(password, encoded);
        return { isMatch: check.isMatch, needsRehash: true };
      }
      const match = PATTERN.exec(encoded);
      if (match === null) {
        throw new Error("The password hash is not in a format this runtime can check.");
      }
      const [, m = "", t = "", p = "", salt = "", hash = ""] = match;
      const stored = { memory: Number(m), passes: Number(t), parallelism: Number(p) };
      const key = await derive(password, fromPhcBase64(salt), stored);
      const expected = fromPhcBase64(hash);
      return {
        isMatch: key.length === expected.length && timingSafeEqual(key, expected),
        needsRehash: stored.memory < memory || stored.passes < passes,
      };
    },
  };
}
