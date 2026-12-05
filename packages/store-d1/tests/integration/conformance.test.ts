import { storeConformanceCases as oidcConformanceCases } from "@codenhub/oidc/testing";
import type { Store } from "@symbolon/core";
import { isOidcRecordCase, oidcStoreFor, storeConformanceCases, storeUpgradeCases } from "@symbolon/store/testing";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterEach, describe, it } from "vitest";

import { createD1Store, type D1DatabaseLike } from "../../src/index";

// A real D1 database, in workerd, through Miniflare. Each case gets a Miniflare instance of its own, whose
// in-memory database starts empty.
describe("createD1Store", () => {
  let worker: Miniflare | undefined;

  afterEach(async () => {
    await worker?.dispose();
    worker = undefined;
  });

  async function freshDatabase(): Promise<D1DatabaseLike> {
    worker = new Miniflare(
      convertV4MiniflareOptions({ modules: true, script: "export default {}", d1Databases: ["DB"] }),
    );
    return (await worker.getD1Database("DB")) as unknown as D1DatabaseLike;
  }

  async function freshStore(): Promise<Store> {
    const store = createD1Store(await freshDatabase());
    await store.migrate();
    return store;
  }

  for (const conformanceCase of storeConformanceCases) {
    it(conformanceCase.name, async () => {
      await conformanceCase.run(await freshStore());
    });
  }

  describe("as an OidcStore", () => {
    for (const conformanceCase of oidcConformanceCases.filter((c) => isOidcRecordCase(c.name))) {
      it(conformanceCase.name, async () => {
        const store = await freshStore();
        await conformanceCase.run(({ clients }) => oidcStoreFor(store, clients));
      });
    }
  });

  describe("when upgrading", () => {
    for (const upgradeCase of storeUpgradeCases) {
      it(upgradeCase.name, async () => {
        const db = await freshDatabase();
        await upgradeCase.run({
          dialect: "sqlite",
          async exec(statement, params = []) {
            await db
              .prepare(statement)
              .bind(...params)
              .run();
          },
          async open() {
            return createD1Store(db);
          },
        });
      });
    }
  });
});
