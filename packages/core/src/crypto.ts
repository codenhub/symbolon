// Cryptography on Web Crypto alone, so it runs on every runtime. The rules it follows are in
// docs/guidelines/security.md: digests for high-entropy tokens, AES-GCM for secrets the server must read back,
// constant-time comparison for anything secret.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Encodes bytes as base64url, without padding.
 *
 * @param bytes - The bytes.
 * @returns The text.
 */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * Decodes base64url, with or without padding.
 *
 * @param text - The text.
 * @returns The bytes.
 * @throws {Error} When the text is not base64url.
 */
export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text)) {
    throw new Error("Not base64url.");
  }
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/**
 * Generates random bytes from the platform's CSPRNG.
 *
 * @param length - How many bytes.
 * @returns The bytes.
 */
export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

/**
 * Generates an unguessable token, such as a session cookie or a one-time link's token.
 *
 * @param bytes - Its entropy in bytes.
 * @returns 256 bits by default, as base64url.
 */
export function randomToken(bytes = 32): string {
  return toBase64Url(randomBytes(bytes));
}

/**
 * Generates a UUID, for record ids.
 *
 * @returns A random (version 4) UUID.
 */
export function randomId(): string {
  return crypto.randomUUID();
}

/**
 * Digests a high-entropy token for storage: the stored digest is useless to whoever reads the database.
 *
 * @param token - The token.
 * @returns The SHA-256 digest, as base64url.
 */
export async function sha256(token: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}

/**
 * Compares two strings in time that depends only on their lengths, never on where they differ.
 *
 * @param a - One string.
 * @param b - The other.
 * @returns Whether they are equal.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let difference = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
}

const HKDF_SALT = encoder.encode("symbolon");

async function hkdfParameters(secret: string, info: string): Promise<[HkdfParams, CryptoKey]> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
    "deriveKey",
    "deriveBits",
  ]);
  return [{ name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: encoder.encode(info) }, material];
}

// Derives a non-extractable key for one purpose from the master secret with HKDF-SHA256.
async function deriveKey(
  secret: string,
  info: string,
  algorithm: AesKeyGenParams | HmacKeyGenParams,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const [parameters, material] = await hkdfParameters(secret, info);
  return crypto.subtle.deriveKey(parameters, material, algorithm, false, usages);
}

async function deriveBits(secret: string, info: string): Promise<Uint8Array> {
  const [parameters, material] = await hkdfParameters(secret, info);
  return new Uint8Array(await crypto.subtle.deriveBits(parameters, material, 256));
}

/** Encrypts secrets the server must read back, such as signing keys, TOTP secrets and the SMTP password. */
export interface SecretBox {
  /**
   * Encrypts a value.
   *
   * @param plaintext - The secret.
   * @param context - What the value is, such as `signing_key:<kid>`; opening it under another context fails, so
   * a sealed value cannot be moved to another column or row.
   * @returns `v1.<key id>.<iv>.<ciphertext>`, all base64url.
   */
  seal(plaintext: string, context: string): Promise<string>;
  /**
   * Decrypts a value {@link SecretBox.seal} produced under the same master secret and context.
   *
   * @param sealed - The sealed value.
   * @param context - The context it was sealed under.
   * @returns The secret.
   * @throws {Error} When the value was sealed under another master secret or context, or was altered.
   */
  open(sealed: string, context: string): Promise<string>;
}

/**
 * Derives the {@link SecretBox} of a master secret.
 *
 * @remarks
 * The AES-256-GCM key is derived from `SYMBOLON_SECRET` with HKDF-SHA256. Each sealed value carries the id of the
 * key that sealed it, a digest of the key derived for that purpose, so a value sealed under another secret is
 * recognized as such instead of failing as tampered.
 *
 * @param secret - The master secret.
 * @returns The box.
 */
export async function createSecretBox(secret: string): Promise<SecretBox> {
  const key = await deriveKey(secret, "symbolon/seal/v1", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]);
  const keyId = toBase64Url(await deriveBits(secret, "symbolon/seal/v1/key-id")).slice(0, 8);
  return {
    async seal(plaintext, context) {
      const iv = randomBytes(12);
      const ciphertext = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: encoder.encode(context) },
        key,
        encoder.encode(plaintext),
      );
      return `v1.${keyId}.${toBase64Url(iv)}.${toBase64Url(new Uint8Array(ciphertext))}`;
    },
    async open(sealed, context) {
      const [version, sealedKeyId, iv, ciphertext] = sealed.split(".");
      if (version !== "v1" || iv === undefined || ciphertext === undefined) {
        throw new Error("The sealed value is malformed.");
      }
      if (sealedKeyId !== keyId) {
        throw new Error("The value was sealed under another master secret: SYMBOLON_SECRET changed.");
      }
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64Url(iv), additionalData: encoder.encode(context) },
        key,
        fromBase64Url(ciphertext),
      );
      return decoder.decode(plaintext);
    },
  };
}

/** Signs and checks short values bound to the instance, such as CSRF tokens. */
export interface Signer {
  /**
   * Signs a value.
   *
   * @param value - What to sign.
   * @returns The HMAC-SHA256 of the value, as base64url.
   */
  sign(value: string): Promise<string>;
  /**
   * Checks a signature in constant time.
   *
   * @param value - The value.
   * @param signature - The signature to check.
   * @returns Whether `signature` is `value`'s.
   */
  verify(value: string, signature: string): Promise<boolean>;
}

/**
 * Derives a {@link Signer} for one purpose from the master secret, so a signature made for one purpose is never
 * accepted for another.
 *
 * @param secret - The master secret.
 * @param purpose - Such as `csrf`.
 * @returns The signer.
 */
export async function createSigner(secret: string, purpose: string): Promise<Signer> {
  const key = await deriveKey(secret, `symbolon/mac/${purpose}`, { name: "HMAC", hash: "SHA-256", length: 256 }, [
    "sign",
    "verify",
  ]);
  const sign = async (value: string): Promise<string> =>
    toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
  return {
    sign,
    async verify(value, signature) {
      return constantTimeEqual(await sign(value), signature);
    },
  };
}
