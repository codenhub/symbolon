import { createPasswordHasher as createArgon2id, type CryptoResult } from "@codenhub/crypto";
import type { PasswordHasher } from "@symbolon/core";

/**
 * Returns a result's value, or throws an Error naming its first issue's code. An issue never holds the
 * password or the hash, so the error is safe to log (invariant 2).
 */
function unwrap<T>(result: CryptoResult<T>, action: string): T {
  if (result.ok) {
    return result.value;
  }
  throw new Error(`Password ${action} failed: ${result.error.issues[0].code}`);
}

/**
 * Creates the password hasher every runtime uses: `@codenhub/crypto`'s Argon2id, at OWASP's first configuration
 * (19 MiB, two passes, one lane), whose hashes are the same bytes on Node.js and Workers.
 *
 * `hash` never fails for a password `checkNewPassword` accepts: 256 code points after NFKC are at most
 * 1024 UTF-8 bytes, the package's limit. `verify` throws on a stored hash it cannot read, as the port says.
 *
 * @returns The hasher.
 */
export function createArgon2idHasher(): PasswordHasher {
  const argon2id = createArgon2id();
  return {
    async hash(password) {
      return unwrap(await argon2id.hash(password), "hashing");
    },
    async verify(password, encoded) {
      return unwrap(await argon2id.verify(password, encoded), "check");
    },
  };
}
