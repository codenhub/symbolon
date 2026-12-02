import type { Store } from "@symbolon/core";
import { createSqlStore, MIGRATIONS_TABLE, pendingMigrations, type SqlRow, type SqlStatement } from "@symbolon/store";

/** The part of a D1 prepared statement this adapter uses. Structural, so no Workers types are needed. */
export interface D1PreparedStatementLike {
  /** Binds the statement's `?` parameters. */
  bind(...values: unknown[]): D1PreparedStatementLike;
  /** Runs the statement and returns its first row, or `null`. */
  first<Row = Record<string, unknown>>(): Promise<Row | null>;
  /** Runs the statement and returns every row. */
  all<Row = Record<string, unknown>>(): Promise<{ results: Row[] }>;
  /** Runs the statement for its effect. */
  run(): Promise<unknown>;
}

/** The part of a D1 binding this adapter uses: a Worker's `env.DB` satisfies it. */
export interface D1DatabaseLike {
  /** Prepares one statement. */
  prepare(query: string): D1PreparedStatementLike;
  /** Runs statements in one implicit transaction: all of them apply, or none does. */
  batch<Row = Record<string, unknown>>(statements: D1PreparedStatementLike[]): Promise<{ results: Row[] }[]>;
}

/**
 * Opens a store on a Cloudflare D1 database.
 *
 * @param db - The D1 binding, such as `env.DB`.
 * @returns The store. Call `migrate()` before using it.
 */
export function createD1Store(db: D1DatabaseLike): Store {
  const prepare = (statement: SqlStatement): D1PreparedStatementLike =>
    db.prepare(statement.sql).bind(...statement.params);

  // D1 runs one statement or one batch at a time per database, and a batch is a transaction, so batches never
  // interleave.
  return createSqlStore(
    {
      async all(statement) {
        return (await prepare(statement).all<SqlRow>()).results;
      },
      async batch(statements) {
        if (statements.length === 0) {
          return [];
        }
        const results = await db.batch<SqlRow>(statements.map(prepare));
        return results.map((result) => result.results);
      },
    },
    {
      async migrate() {
        await db
          .prepare(`CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`)
          .run();
        const applied = await db.prepare(`SELECT id FROM ${MIGRATIONS_TABLE}`).all<{ id: string }>();
        // D1 has no interactive transactions, so each migration is one batch: its statements and the row that
        // records it apply together. When two isolates migrate at once, the second batch fails, on a statement
        // or on the primary key of the row, and rolls back whole; that isolate's request fails and the Worker
        // migrates again on its next one, finding nothing left to apply.
        const batches = pendingMigrations(applied.results.map((row) => row.id)).map((migration) => [
          ...migration.sqlite.map((statement) => db.prepare(statement)),
          db
            .prepare(`INSERT INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES (?, ?)`)
            .bind(migration.id, Math.floor(Date.now() / 1000)),
        ]);
        for (const batch of batches) {
          // oxlint-disable-next-line no-await-in-loop -- migrations apply in order.
          await db.batch(batch);
        }
      },
      async ping() {
        await db.prepare("SELECT 1").first();
      },
      async close() {
        // A D1 binding has no connection to release.
      },
    },
  );
}
