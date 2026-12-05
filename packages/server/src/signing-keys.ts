import {
  exportPrivateJwk,
  exportPublicJwk,
  generateKeyPair,
  importKeyPair,
  importPublicKey,
  type KeyPair,
  type PublicKey,
} from "@codenhub/jwt";
import {
  randomId,
  randomToken,
  StoreError,
  type AuditActor,
  type AuditEntry,
  type SecretBox,
  type SigningKey,
  type Store,
} from "@symbolon/core";

/** How long the keys an instance holds may be stale: every instance re-reads them this often. */
export const KEY_REFRESH_SECONDS = 60;

/**
 * How long a new key is published before it signs, so relying parties that cache the JWKS learn it first. The
 * provider's JWKS response allows five minutes of caching and every instance re-reads keys each minute; a day
 * leaves room for libraries that cache longer.
 */
export const KEY_PREPUBLISH_SECONDS = 86_400;

/**
 * How long a retired key stays published. It must outlive every ID token it signed: 86400 seconds is the longest
 * ID token lifetime `@codenhub/oidc` accepts, for the provider or any app, and another instance may go on signing
 * with the key for up to {@link KEY_REFRESH_SECONDS} after it retires, until it reads the keys again. Five more
 * minutes cover what that exact bound does not: instance clocks that disagree, and a token signed a moment after
 * its instance read the keys, such as one waiting on a slow store write. A key published a little longer costs
 * nothing; one removed early fails every app verifying a token still valid.
 */
export const RETIRED_KEY_SECONDS = 86_400 + KEY_REFRESH_SECONDS + 300;

// RS256 is the algorithm OpenID Connect requires every provider to support and every relying party to accept.
const ALG = "RS256";

/** The keys the provider is built with: `signingKeys` and `verificationKeys` of its options. */
export interface ProviderKeys {
  /** The active key, which signs. */
  readonly signingKeys: readonly KeyPair[];
  /** Published but never signing: the next key, while it waits, and retired keys, until their tokens expire. */
  readonly verificationKeys: readonly PublicKey[];
}

/** Options for {@link createSigningKeys}. */
export interface SigningKeysOptions {
  /** Where keys are kept. */
  readonly store: Store;
  /** Encrypts private keys at rest. */
  readonly box: SecretBox;
  /** The current time in seconds. Tests pass a clock. */
  readonly now?: () => number;
}

/** The instance's signing keys, read from the store and kept on their rotation schedule. */
export interface SigningKeys {
  /**
   * The keys to build the provider with, at most {@link KEY_REFRESH_SECONDS} stale.
   *
   * @remarks
   * Each refresh also moves the schedule forward: it creates the first key when there is none, makes the next
   * key active once it has been published for {@link KEY_PREPUBLISH_SECONDS}, and deletes retired keys after
   * {@link RETIRED_KEY_SECONDS}. Several instances may do this at once; the store lets one of them win each step.
   */
  current(): Promise<ProviderKeys>;
  /**
   * Starts a rotation: generates the next key, which is published at once and starts signing after
   * {@link KEY_PREPUBLISH_SECONDS}.
   *
   * @param actor - Who asked, for the audit log.
   * @param ip - Where the request came from.
   * @returns The new key's `kid`.
   * @throws {StoreError} `key_state_taken` when a rotation is already under way.
   */
  rotate(actor: AuditActor, ip?: string): Promise<string>;
}

/**
 * Manages the instance's signing keys.
 *
 * @param options - The store, the secret box and a clock.
 * @returns The keys.
 */
export function createSigningKeys(options: SigningKeysOptions): SigningKeys {
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  let cached: { keys: Promise<ProviderKeys>; until: number } | undefined;
  // Counts reads, so a failed read clears the cache only when no newer read replaced it.
  let generation = 0;

  const audit = (action: string, actor: AuditActor, kid: string | undefined, ip?: string): AuditEntry => ({
    id: randomId(),
    at: now(),
    action,
    actor,
    targetType: "signing_key",
    targetId: kid,
    ip,
  });

  const generate = async (state: "active" | "next", at: number): Promise<SigningKey> => {
    // A random `kid`, not a thumbprint: it says nothing about the key, and two keys can never share it.
    const kid = randomToken(12);
    const pair = await generateKeyPair({ alg: ALG, kid, extractable: true });
    return {
      kid,
      alg: ALG,
      publicJwk: JSON.stringify(await exportPublicJwk(pair.publicKey)),
      encryptedPrivateJwk: await options.box.seal(
        JSON.stringify(await exportPrivateJwk(pair.privateKey)),
        `signing_key:${kid}`,
      ),
      state,
      createdAt: at,
      stateChangedAt: at,
    };
  };

  // Another instance may take the same step first: that is the outcome this one wanted.
  const tolerate = async (step: Promise<void>, code: StoreError["code"]): Promise<void> => {
    try {
      await step;
    } catch (error) {
      if (!(error instanceof StoreError && error.code === code)) {
        throw error;
      }
    }
  };

  const advance = async (keys: readonly SigningKey[], at: number): Promise<boolean> => {
    const system: AuditActor = { type: "system" };
    if (!keys.some((key) => key.state === "active")) {
      const key = await generate("active", at);
      await tolerate(
        options.store.signingKeys.create(key, audit("signing_key.created", system, key.kid)),
        "key_state_taken",
      );
      return true;
    }
    const next = keys.find((key) => key.state === "next");
    if (next !== undefined && next.stateChangedAt <= at - KEY_PREPUBLISH_SECONDS) {
      await tolerate(
        options.store.signingKeys.promoteNext(at, audit("signing_key.promoted", system, next.kid)),
        "not_found",
      );
      return true;
    }
    const expired = keys.filter((key) => key.state === "retired" && key.stateChangedAt < at - RETIRED_KEY_SECONDS);
    if (expired.length > 0) {
      await options.store.signingKeys.deleteRetired(
        at - RETIRED_KEY_SECONDS,
        audit("signing_key.deleted", system, expired.length === 1 ? expired[0]?.kid : undefined),
      );
      return true;
    }
    return false;
  };

  const load = async (): Promise<ProviderKeys> => {
    const at = now();
    let keys = await options.store.signingKeys.list();
    // Each step changes the keys, so the next one reads them again. Three steps at most: create, promote, delete.
    for (let step = 0; step < 3; step += 1) {
      // oxlint-disable-next-line no-await-in-loop -- each step depends on the keys the previous one left.
      if (!(await advance(keys, at))) {
        break;
      }
      // oxlint-disable-next-line no-await-in-loop -- as above.
      keys = await options.store.signingKeys.list();
    }
    return toProviderKeys(keys, options.box);
  };

  // A failed read is not kept: the next call tries again.
  const refresh = async (mine: number): Promise<ProviderKeys> => {
    try {
      return await load();
    } catch (error) {
      if (generation === mine) {
        cached = undefined;
      }
      throw error;
    }
  };

  return {
    current() {
      const at = now();
      if (cached === undefined || at >= cached.until) {
        generation += 1;
        cached = { keys: refresh(generation), until: at + KEY_REFRESH_SECONDS };
      }
      return cached.keys;
    },
    async rotate(actor, ip) {
      const key = await generate("next", now());
      await options.store.signingKeys.create(key, audit("signing_key.rotation_started", actor, key.kid, ip));
      cached = undefined;
      return key.kid;
    },
  };
}

async function toProviderKeys(keys: readonly SigningKey[], box: SecretBox): Promise<ProviderKeys> {
  const signingKeys: KeyPair[] = [];
  const verificationKeys: PublicKey[] = [];
  for (const key of keys) {
    if (key.alg !== ALG) {
      throw new Error(`Signing key ${key.kid} has an unsupported algorithm.`);
    }
    if (key.state === "active") {
      // oxlint-disable-next-line no-await-in-loop -- one active key.
      const jwk: unknown = JSON.parse(await box.open(key.encryptedPrivateJwk, `signing_key:${key.kid}`));
      // oxlint-disable-next-line no-await-in-loop -- as above.
      const pair = await importKeyPair(jwk, { alg: ALG, kid: key.kid });
      if (!pair.ok) {
        throw new Error(`Signing key ${key.kid} could not be imported.`);
      }
      signingKeys.push(pair.value);
    } else {
      // oxlint-disable-next-line no-await-in-loop -- a handful of keys, read once a minute.
      const publicKey = await importPublicKey(JSON.parse(key.publicJwk) as unknown, { alg: ALG, kid: key.kid });
      if (!publicKey.ok) {
        throw new Error(`Signing key ${key.kid} could not be imported.`);
      }
      verificationKeys.push(publicKey.value);
    }
  }
  if (signingKeys.length !== 1) {
    throw new Error("There must be exactly one active signing key.");
  }
  return { signingKeys, verificationKeys };
}
