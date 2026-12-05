import { randomUUID } from "node:crypto";

import { storeConformanceCases as oidcConformanceCases } from "@codenhub/oidc/testing";
import type { Store } from "@symbolon/core";
import { numberPlaceholders } from "@symbolon/store";
import {
  isOidcRecordCase,
  oidcStoreFor,
  storeConformanceCases,
  storeUpgradeCases,
  type UpgradeDatabase,
} from "@symbolon/store/testing";
import postgres from "postgres";
import { describe, it } from "vitest";

import { createPostgresStore } from "../../src/index";

// Runs only against a real server. CI provides one; locally, start one and set the variable, as
// docs/tooling.md, "PostgreSQL tests", describes. Skipped rather than failed, so `pnpm test` works without
// Docker, except in CI, where a missing variable would otherwise pass the job with the adapter untested.
const url = process.env["SYMBOLON_TEST_POSTGRES_URL"];
if (url === undefined && process.env["CI"] !== undefined) {
  throw new Error("SYMBOLON_TEST_POSTGRES_URL is not set; CI must run the PostgreSQL tests.");
}

/** Runs `work` against an empty schema of its own, so cases never see each other's rows. */
async function withDatabase(work: (database: UpgradeDatabase) => Promise<void>): Promise<void> {
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = postgres(url ?? "", { onnotice: () => {}, connection: { search_path: schema } });
  await admin.unsafe(`CREATE SCHEMA ${schema}`);
  let store: Store | undefined;
  try {
    await work({
      dialect: "postgres",
      async exec(statement, params = []) {
        await admin.unsafe(numberPlaceholders(statement), [...params]);
      },
      async open() {
        store = createPostgresStore({ url: url ?? "", schema });
        return store;
      },
    });
  } finally {
    await store?.close();
    await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
}

/** Runs `work` against a migrated store in a schema of its own. */
async function withStore(work: (store: Store) => Promise<void>): Promise<void> {
  await withDatabase(async (database) => {
    const store = await database.open();
    await store.migrate();
    await work(store);
  });
}

describe.skipIf(url === undefined)("createPostgresStore", () => {
  for (const conformanceCase of storeConformanceCases) {
    it(conformanceCase.name, async () => {
      await withStore((store) => conformanceCase.run(store));
    });
  }

  describe("as an OidcStore", () => {
    for (const conformanceCase of oidcConformanceCases.filter((c) => isOidcRecordCase(c.name))) {
      it(conformanceCase.name, async () => {
        await withStore((store) => conformanceCase.run(({ clients }) => oidcStoreFor(store, clients)));
      });
    }
  });

  describe("when upgrading", () => {
    for (const upgradeCase of storeUpgradeCases) {
      it(upgradeCase.name, async () => {
        await withDatabase((database) => upgradeCase.run(database));
      });
    }
  });
});
