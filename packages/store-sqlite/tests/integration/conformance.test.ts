import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { storeConformanceCases as oidcConformanceCases } from "@codenhub/oidc/testing";
import type { Store } from "@symbolon/core";
import { isOidcRecordCase, oidcStoreFor, storeConformanceCases, storeUpgradeCases } from "@symbolon/store/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { createSqliteStore } from "../../src/index";

describe("createSqliteStore", () => {
  let store: Store | undefined;

  afterEach(async () => {
    await store?.close();
    store = undefined;
  });

  async function freshStore(): Promise<Store> {
    store = createSqliteStore({ path: ":memory:" });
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
        const migrated = await freshStore();
        await conformanceCase.run(({ clients }) => oidcStoreFor(migrated, clients));
      });
    }
  });

  describe("on a file", () => {
    const directory = mkdtempSync(join(tmpdir(), "symbolon-sqlite-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));

    it("shouldKeepSettingsAcrossReopening", async () => {
      const path = join(directory, "symbolon.db");
      const first = createSqliteStore({ path });
      await first.migrate();
      await first.settings.set("name", "Acme");
      await first.close();

      const second = createSqliteStore({ path });
      await second.migrate();

      expect(await second.settings.get("name")).toBe("Acme");
      await second.close();
    });

    describe("when upgrading", () => {
      for (const [index, upgradeCase] of storeUpgradeCases.entries()) {
        it(upgradeCase.name, async () => {
          const path = join(directory, `upgrade-${index}.db`);
          const db = new DatabaseSync(path);
          try {
            await upgradeCase.run({
              dialect: "sqlite",
              async exec(statement, params = []) {
                db.prepare(statement).run(...params);
              },
              async open() {
                db.close();
                store = createSqliteStore({ path });
                return store;
              },
            });
          } finally {
            if (db.isOpen) {
              db.close();
            }
          }
        });
      }
    });
  });
});
