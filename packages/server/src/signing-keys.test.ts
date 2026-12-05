import { createSecretBox, StoreError, type Store } from "@symbolon/core";
import { createSqliteStore } from "@symbolon/store-sqlite";
import { describe, expect, it } from "vitest";

import {
  createSigningKeys,
  KEY_PREPUBLISH_SECONDS,
  KEY_REFRESH_SECONDS,
  RETIRED_KEY_SECONDS,
  type SigningKeys,
} from "./signing-keys";

const SECRET = "s".repeat(44);
const START = 1_800_000_000;

async function setup(): Promise<{ store: Store; clock: { now: number }; keys: SigningKeys }> {
  const store = createSqliteStore({ path: ":memory:" });
  await store.migrate();
  const clock = { now: START };
  const keys = createSigningKeys({ store, box: await createSecretBox(SECRET), now: () => clock.now });
  return { store, clock, keys };
}

describe("createSigningKeys", () => {
  it("shouldCreateTheFirstKeyAndKeepItsPrivateHalfEncrypted", async () => {
    const { store, keys } = await setup();

    const current = await keys.current();

    expect(current.signingKeys).toHaveLength(1);
    expect(current.verificationKeys).toEqual([]);
    const [stored] = await store.signingKeys.list();
    expect(stored?.state).toBe("active");
    expect(stored?.kid).toBe(current.signingKeys[0]?.publicKey.kid);
    expect(stored?.encryptedPrivateJwk).toMatch(/^v1\./);
    expect(JSON.parse(stored?.publicJwk ?? "{}")).not.toHaveProperty("d");
    const audit = await store.audit.list({ limit: 10, offset: 0 });
    expect(audit.items.map((entry) => entry.action)).toEqual(["signing_key.created"]);
  });

  it("shouldReadTheKeysAgainOnlyAfterTheRefreshInterval", async () => {
    const { store, clock, keys } = await setup();
    const first = await keys.current();
    await store.signingKeys.deleteRetired(Number.MAX_SAFE_INTEGER, undefined);

    expect(await keys.current()).toBe(first);
    clock.now += KEY_REFRESH_SECONDS;
    expect(await keys.current()).not.toBe(first);
  });

  it("shouldPublishTheNextKeyBeforeItSignsAndKeepTheOldOneUntilItsTokensExpire", async () => {
    const { store, clock, keys } = await setup();
    const oldKid = (await keys.current()).signingKeys[0]?.publicKey.kid;
    // Audit entries of the same second are ordered by their random ids.
    clock.now += 1;

    const nextKid = await keys.rotate({ type: "user", id: "admin-1" }, "203.0.113.7");
    const published = await keys.current();
    expect(published.signingKeys[0]?.publicKey.kid).toBe(oldKid);
    expect(published.verificationKeys.map((key) => key.kid)).toEqual([nextKid]);

    clock.now += KEY_PREPUBLISH_SECONDS - 1;
    expect((await keys.current()).signingKeys[0]?.publicKey.kid).toBe(oldKid);

    // The keys read a second early are kept for a refresh interval; the next read after the deadline swaps.
    clock.now += KEY_REFRESH_SECONDS;
    const swapped = await keys.current();
    expect(swapped.signingKeys[0]?.publicKey.kid).toBe(nextKid);
    expect(swapped.verificationKeys.map((key) => key.kid)).toEqual([oldKid]);

    clock.now += RETIRED_KEY_SECONDS;
    expect((await keys.current()).verificationKeys.map((key) => key.kid)).toEqual([oldKid]);

    clock.now += KEY_REFRESH_SECONDS;
    expect((await keys.current()).verificationKeys).toEqual([]);
    expect((await store.signingKeys.list()).map((key) => key.kid)).toEqual([nextKid]);
    const audit = await store.audit.list({ limit: 10, offset: 0 });
    expect(audit.items.map((entry) => entry.action)).toEqual([
      "signing_key.deleted",
      "signing_key.promoted",
      "signing_key.rotation_started",
      "signing_key.created",
    ]);
    expect(audit.items[2]).toMatchObject({ actor: { type: "user", id: "admin-1" }, ip: "203.0.113.7" });
  });

  it("shouldKeepTheOldKeyUntilATokenAnotherInstanceSignedWithItExpires", async () => {
    const { store, clock, keys } = await setup();
    const other = createSigningKeys({ store, box: await createSecretBox(SECRET), now: () => clock.now });
    const oldKid = (await keys.current()).signingKeys[0]?.publicKey.kid;
    await keys.rotate({ type: "system" });

    // The other instance reads the keys a second before the promotion and keeps them for a refresh interval.
    clock.now += KEY_PREPUBLISH_SECONDS - 1;
    await other.current();
    clock.now += 1;
    await keys.current();
    clock.now += KEY_REFRESH_SECONDS - 2;
    expect((await other.current()).signingKeys[0]?.publicKey.kid).toBe(oldKid);

    // An ID token it signs now lives for up to a day, the longest lifetime the provider accepts, and its
    // instance's clock may run a few minutes behind this one.
    clock.now += 86_400 + 240;
    expect((await keys.current()).verificationKeys.map((key) => key.kid)).toContain(oldKid);
  });

  it("shouldRefuseASecondRotationWhileOneIsUnderWay", async () => {
    const { keys } = await setup();
    await keys.current();
    await keys.rotate({ type: "system" });

    await expect(keys.rotate({ type: "system" })).rejects.toEqual(new StoreError("key_state_taken"));
  });

  it("shouldLeaveOneActiveKeyWhenInstancesStartTogether", async () => {
    const { store } = await setup();
    const box = await createSecretBox(SECRET);
    const instances = Array.from({ length: 3 }, () => createSigningKeys({ store, box, now: () => START }));

    const results = await Promise.all(instances.map(async (instance) => instance.current()));

    const kids = new Set(results.map((result) => result.signingKeys[0]?.publicKey.kid));
    expect(kids.size).toBe(1);
    expect(await store.signingKeys.list()).toHaveLength(1);
  });

  it("shouldFailAndTryAgainWhenTheMasterSecretChanged", async () => {
    const { store, keys } = await setup();
    await keys.current();
    const wrong = createSigningKeys({ store, box: await createSecretBox("t".repeat(44)), now: () => START });

    await expect(wrong.current()).rejects.toThrow("SYMBOLON_SECRET changed");
    await expect(wrong.current()).rejects.toThrow("SYMBOLON_SECRET changed");
  });
});
