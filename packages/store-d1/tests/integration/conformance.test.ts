import { storeConformanceCases as oidcConformanceCases } from "@codenhub/oidc/testing";
import type { Store } from "@symbolon/core";
import { isOidcRecordCase, oidcStoreFor, storeConformanceCases } from "@symbolon/store/testing";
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

  async function freshStore(): Promise<Store> {
    worker = new Miniflare(
      convertV4MiniflareOptions({ modules: true, script: "export default {}", d1Databases: ["DB"] }),
    );
    const db = (await worker.getD1Database("DB")) as unknown as D1DatabaseLike;
    const store = createD1Store(db);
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
});
