import { describe, expect, it } from "vitest";

import { MIGRATIONS, type Migration, pendingMigrations } from "./migrations";

describe("pendingMigrations", () => {
  it("shouldReturnEveryMigrationForAnEmptyDatabase", () => {
    expect(pendingMigrations([])).toEqual(MIGRATIONS);
  });

  it("shouldReturnNothingWhenAllAreApplied", () => {
    expect(pendingMigrations(MIGRATIONS.map((migration) => migration.id))).toEqual([]);
  });

  it("shouldRefuseADatabaseNewerThanTheBuild", () => {
    expect(() => pendingMigrations(["9999_from_the_future"])).toThrow(/Upgrade Symbolon/);
  });
});

// The SHA-256 of each migration's SQL, as `digest` computes it. Migrations are append-only
// (docs/architecture.md, Storage): an existing entry never changes. A new migration fails the test below
// until its id and digest, which the failure prints, are added at the end.
const RELEASED_DIGESTS: Readonly<Record<string, string>> = {
  "0001_settings": "73aaf349c1bbedf389e86532d6a397cdef0f18f40c0ce4026a788accf5b6111b",
  "0002_domain": "7df1658b7ba85e0f2ac003ce0731eca9fd4f199b5a97e884dcb8d526ca0f961f",
  "0003_app_require_pkce": "a90a4104038d1fd9a56df7fd960ac2d975064705a04083a26df899cf7ede2b0d",
  "0004_role_require_mfa": "26f8c519b26c6ab68388344035c793612279ebe35819e210b525539f9ab47eea",
  "0005_purge_indexes": "9c0bd01ba61c13d0129135c63bf1e69825d24a1556b0e1ae362af8a886205e98",
  "0006_one_time_token_creator": "22d70b9b40841e1e0849db9db82d49a18d41a8350b48f4f22010266817abc14c",
  "0007_one_time_token_created_index": "93456176110ed0b072143505c7067d9a3570a1829c3fb12bca75f2482e383958",
  "0008_user_appearance": "eb5544d1aaf06a67860067b09b629e8e8fdd505c043e652758ca5bb5c9daa9e6",
};

async function digest(migration: Migration): Promise<string> {
  const sql = JSON.stringify({ sqlite: migration.sqlite, postgres: migration.postgres });
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sql));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("MIGRATIONS", () => {
  it("shouldHaveUniqueIdsInSortedOrder", () => {
    const ids = MIGRATIONS.map((migration) => migration.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });

  it("shouldNeverChangeAReleasedMigration", async () => {
    const digests = Object.fromEntries(
      await Promise.all(MIGRATIONS.map(async (migration) => [migration.id, await digest(migration)] as const)),
    );

    expect(digests, "A released migration changed, or a new one needs its digest in RELEASED_DIGESTS").toEqual(
      RELEASED_DIGESTS,
    );
  });
});
