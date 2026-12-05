import { createSqliteStore } from "@symbolon/store-sqlite";
import { describe, expect, it } from "vitest";

import { REFRESH_TOKEN_MAX_SECONDS } from "./oidc/provider";
import { purgeExpired } from "./purge";

describe("purgeExpired", () => {
  it("shouldKeepARevokedGrantRevokedForAsLongAsItsLongestRefreshTokenLives", async () => {
    const store = createSqliteStore({ path: ":memory:" });
    await store.migrate();
    // The store stamps a revocation with the real time.
    const revokedAt = Math.floor(Date.now() / 1000);
    const token = {
      grantId: "grant",
      clientId: "app",
      subject: "user",
      scopes: ["openid", "offline_access"],
      authTime: revokedAt,
      expiresAt: revokedAt + REFRESH_TOKEN_MAX_SECONDS,
    };
    await store.oidc.saveRefreshToken("refresh", token);
    await store.oidc.revokeGrant("grant");

    await purgeExpired(store, revokedAt + REFRESH_TOKEN_MAX_SECONDS - 1);

    expect(await store.oidc.consumeRefreshToken("refresh")).toBeUndefined();
    await store.close();
  });

  it("shouldDeleteWhatExpired", async () => {
    const store = createSqliteStore({ path: ":memory:" });
    await store.migrate();
    await store.flows.save("flow", "data", 100);

    await purgeExpired(store, 100);

    expect(await store.flows.find("flow", 99)).toBeUndefined();
    await store.close();
  });
});
