import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { storeConformanceCases as oidcConformanceCases } from "@codenhub/oidc/testing";
import type { Store } from "@symbolon/core";
import { MIGRATIONS, MIGRATIONS_TABLE } from "@symbolon/store";
import { isOidcRecordCase, oidcStoreFor, storeConformanceCases } from "@symbolon/store/testing";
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

    it("shouldMoveAnInvitationsSenderToItsTokenWhenUpgrading", async () => {
      const path = join(directory, "upgrade.db");
      const before = MIGRATIONS.slice(
        0,
        MIGRATIONS.findIndex((migration) => migration.id === "0005_one_time_token_creator"),
      );
      const db = new DatabaseSync(path);
      db.exec(`CREATE TABLE ${MIGRATIONS_TABLE} (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`);
      for (const migration of before) {
        for (const statement of migration.sqlite) {
          db.exec(statement);
        }
        db.prepare(`INSERT INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, 0)`).run(migration.id);
      }
      db.exec(`INSERT INTO users (id, email, is_email_verified, name, status, created_at, updated_at)
               VALUES ('sender', 'sender@example.com', 1, '', 'active', 0, 0)`);
      const invite = db.prepare(
        "INSERT INTO one_time_tokens (hash, purpose, data, created_at, expires_at) VALUES (?, 'invitation', ?, ?, ?)",
      );
      const data = (id: string, invitedBy?: string): string =>
        JSON.stringify({ id, email: `${id}@example.com`, roles: [], invitedBy });
      invite.run("sent", data("sent", "sender"), 1, 4_000_000_000);
      invite.run("orphaned", data("orphaned", "gone"), 2, 4_000_000_000);
      invite.run("sign-up", data("sign-up"), 3, 4_000_000_000);
      db.close();

      store = createSqliteStore({ path });
      await store.migrate();
      const page = await store.oneTimeTokens.listCreated({ purpose: "invitation", limit: 10, offset: 0 }, 0);
      const found = {
        orphaned: await store.oneTimeTokens.find("orphaned", "invitation", 0),
        signUp: await store.oneTimeTokens.find("sign-up", "invitation", 0),
      };

      expect(page.items.map((token) => [token.hash, token.createdBy])).toEqual([["sent", "sender"]]);
      expect(found.orphaned).toBeUndefined();
      expect(found.signUp?.createdBy).toBeUndefined();
    });
  });
});
