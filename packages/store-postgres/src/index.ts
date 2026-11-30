import type { Store } from "@symbolon/core";
import {
  createSqlStore,
  MIGRATIONS_TABLE,
  numberPlaceholders,
  pendingMigrations,
  type SqlRow,
  type SqlStatement,
} from "@symbolon/store";
import postgres from "postgres";

/** Options for {@link createPostgresStore}. */
export interface PostgresStoreOptions {
  /** A connection URL, `postgres://user:password@host:5432/database`. */
  readonly url: string;
  /**
   * The schema Symbolon's tables live in, set as the connection's `search_path`.
   *
   * @defaultValue the server's default, normally `public`
   */
  readonly schema?: string;
}

// An arbitrary constant: the key of the advisory lock that serializes migrations and write batches.
const WRITE_LOCK_KEY = 0x5359_4d42;

/**
 * Opens a store on a PostgreSQL database.
 *
 * @param options - Where the database is.
 * @returns The store. Call `migrate()` before using it. Connections open lazily, on the first query.
 */
export function createPostgresStore(options: PostgresStoreOptions): Store {
  const sql = postgres(options.url, {
    // `CREATE TABLE IF NOT EXISTS` raises a notice that the driver would print to the console.
    onnotice: () => {},
    ...(options.schema === undefined ? {} : { connection: { search_path: options.schema } }),
  });

  type Runner = Pick<typeof sql, "unsafe">;
  const run = async (runner: Runner, statement: SqlStatement): Promise<readonly SqlRow[]> =>
    runner.unsafe<SqlRow[]>(numberPlaceholders(statement.sql), [...statement.params]);

  return createSqlStore(
    {
      async all(statement) {
        return run(sql, statement);
      },
      async batch(statements) {
        // The advisory lock makes write batches run one at a time across every connection and process, so the
        // conditions a batch checks still hold when its writes land, as they do on SQLite and D1.
        return sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(${WRITE_LOCK_KEY})`;
          const results: (readonly SqlRow[])[] = [];
          for (const statement of statements) {
            // oxlint-disable-next-line no-await-in-loop -- statements apply in order, inside one transaction.
            results.push(await run(tx, statement));
          }
          return results;
        });
      },
    },
    {
      async migrate() {
        await sql.begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(${WRITE_LOCK_KEY})`;
          await tx.unsafe(
            `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (id TEXT PRIMARY KEY, applied_at BIGINT NOT NULL)`,
          );
          const applied = await tx.unsafe<{ id: string }[]>(`SELECT id FROM ${MIGRATIONS_TABLE}`);
          for (const migration of pendingMigrations(applied.map((row) => row.id))) {
            for (const statement of migration.postgres) {
              // oxlint-disable-next-line no-await-in-loop -- statements apply in order, inside one transaction.
              await tx.unsafe(statement);
            }
            // oxlint-disable-next-line no-await-in-loop -- recorded in the same transaction as its statements.
            await tx.unsafe(`INSERT INTO ${MIGRATIONS_TABLE} (id, applied_at) VALUES ($1, $2)`, [
              migration.id,
              Math.floor(Date.now() / 1000),
            ]);
          }
        });
      },
      async ping() {
        await sql`SELECT 1`;
      },
      async close() {
        await sql.end();
      },
    },
  );
}
