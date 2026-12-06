import { storeConformanceCases as oidcConformanceCases } from "@codenhub/oidc/testing";
import type { Store } from "@symbolon/core";
import { isOidcRecordCase, oidcStoreFor, storeConformanceCases, storeUpgradeCases } from "@symbolon/store/testing";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { afterEach, describe, it } from "vitest";

import { createD1Store, type D1DatabaseLike, type D1PreparedStatementLike } from "../../src/index";

// Workaround for cloudflare/workers-sdk#16230 (codenhub/symbolon#124): Miniflare frees the workerd object behind
// a proxy about 100 ms after the proxy is garbage collected here, even while a call that uses it, such as a batch
// of its statements, is still queued. That call then fails in workerd with "AssertionError: false == true", in
// the proxy's `Native` reviver. Keeping every statement until the instance is disposed keeps them alive for their
// calls.
function keepingStatements(db: D1DatabaseLike, kept: D1PreparedStatementLike[]): D1DatabaseLike {
  const inner = new WeakMap<D1PreparedStatementLike, D1PreparedStatementLike>();
  const keep = (statement: D1PreparedStatementLike): D1PreparedStatementLike => {
    kept.push(statement);
    const wrapper: D1PreparedStatementLike = {
      bind: (...values) => keep(statement.bind(...values)),
      first: <Row>() => statement.first<Row>(),
      all: <Row>() => statement.all<Row>(),
      run: () => statement.run(),
    };
    inner.set(wrapper, statement);
    return wrapper;
  };
  return {
    prepare: (query) => keep(db.prepare(query)),
    batch: <Row>(statements: D1PreparedStatementLike[]) =>
      db.batch<Row>(statements.map((statement) => inner.get(statement) ?? statement)),
  };
}

// A real D1 database, in workerd, through Miniflare. Each case gets a Miniflare instance of its own, whose
// in-memory database starts empty.
describe("createD1Store", () => {
  let worker: Miniflare | undefined;
  let kept: D1PreparedStatementLike[] = [];

  afterEach(async () => {
    await worker?.dispose();
    worker = undefined;
    kept = [];
  });

  async function freshDatabase(): Promise<D1DatabaseLike> {
    worker = new Miniflare(
      convertV4MiniflareOptions({ modules: true, script: "export default {}", d1Databases: ["DB"] }),
    );
    return keepingStatements((await worker.getD1Database("DB")) as unknown as D1DatabaseLike, kept);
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
