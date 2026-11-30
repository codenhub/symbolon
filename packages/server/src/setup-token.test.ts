import { sha256, type Store } from "@symbolon/core";
import { createSqliteStore } from "@symbolon/store-sqlite";
import { describe, expect, it } from "vitest";

import { ensureSetupToken, SETUP_TOKEN_SECONDS, setupTokenNotice } from "./setup-token";

const NOW = 1_800_000_000;

async function freshStore(): Promise<Store> {
  const store = createSqliteStore({ path: ":memory:" });
  await store.migrate();
  return store;
}

describe("ensureSetupToken", () => {
  it("shouldCreateATokenStoredOnlyAsItsDigest", async () => {
    const store = await freshStore();

    const token = await ensureSetupToken(store, NOW);

    expect(token).toMatch(/^[\w-]{43}$/);
    const [stored] = await store.oneTimeTokens.listLive("setup", NOW);
    expect(stored).toMatchObject({ hash: await sha256(token ?? ""), expiresAt: NOW + SETUP_TOKEN_SECONDS });
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it("shouldNotCreateAnotherWhileOneIsLive", async () => {
    const store = await freshStore();
    await ensureSetupToken(store, NOW);

    expect(await ensureSetupToken(store, NOW + SETUP_TOKEN_SECONDS - 1)).toBeUndefined();
    expect(await ensureSetupToken(store, NOW + SETUP_TOKEN_SECONDS)).toBeDefined();
  });

  it("shouldNotCreateOneOnceAnOwnerExists", async () => {
    const store = await freshStore();
    await store.users.create(
      {
        id: "u1",
        email: "owner@example.com",
        isEmailVerified: true,
        name: "Owner",
        status: "active",
        createdAt: NOW,
        updatedAt: NOW,
      },
      undefined,
      ["owner"],
      { id: "a1", at: NOW, action: "user.created", actor: { type: "system" } },
    );

    expect(await ensureSetupToken(store, NOW)).toBeUndefined();
  });
});

describe("setupTokenNotice", () => {
  it("shouldPointToTheSetupPageWithoutPuttingTheTokenInTheUrl", () => {
    const notice = setupTokenNotice("https://id.example.com", "TOKEN");

    expect(notice).toContain("https://id.example.com/setup ");
    expect(notice).toMatch(/: TOKEN$/);
  });
});
