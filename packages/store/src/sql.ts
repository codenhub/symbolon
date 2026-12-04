import { StoreError, type StoreErrorCode } from "@symbolon/core";

/** A value a statement binds. Booleans are bound as 0 or 1, and lists and records as JSON text. */
export type SqlValue = string | number | null;

/** One SQL statement with `?` placeholders, and the values they bind, in order. */
export interface SqlStatement {
  /** The SQL, in the subset both dialects share, with `?` placeholders and no `?` inside string literals. */
  readonly sql: string;
  /** One value per placeholder. */
  readonly params: readonly SqlValue[];
}

/** A row as the database returns it. PostgreSQL returns `BIGINT` and `COUNT` as strings; read numbers with {@link num}. */
export type SqlRow = Readonly<Record<string, unknown>>;

/** What each database adapter provides: the shared store is written once, over this. */
export interface SqlDriver {
  /** Runs one statement on its own and returns its rows. */
  all(statement: SqlStatement): Promise<readonly SqlRow[]>;
  /**
   * Runs statements in one transaction, in order: all of them apply, or none does. Two batches never interleave,
   * so a statement sees what every earlier batch wrote.
   *
   * @returns Each statement's rows, in order.
   */
  batch(statements: readonly SqlStatement[]): Promise<readonly (readonly SqlRow[])[]>;
}

/** A piece of SQL to interpolate into {@link sql}, rather than a value to bind. */
class Fragment {
  /**
   * @param statement - The SQL and the values it binds.
   */
  constructor(readonly statement: SqlStatement) {}
}

type Interpolation = SqlValue | Fragment | readonly SqlValue[];

/**
 * Builds a statement from a template: each interpolated value becomes a `?` placeholder, a list becomes one
 * placeholder per item (or `NULL` when empty, so `IN (...)` matches nothing), and a {@link raw} or {@link frag}
 * piece is inlined.
 *
 * @param strings - The template's text.
 * @param values - The interpolated values.
 * @returns The statement.
 */
export function sql(strings: TemplateStringsArray, ...values: readonly Interpolation[]): SqlStatement {
  let text = strings[0] ?? "";
  const params: SqlValue[] = [];
  values.forEach((value, index) => {
    if (value instanceof Fragment) {
      text += value.statement.sql;
      params.push(...value.statement.params);
    } else if (Array.isArray(value)) {
      text += value.length === 0 ? "NULL" : value.map(() => "?").join(", ");
      params.push(...value);
    } else {
      text += "?";
      params.push(value as SqlValue);
    }
    text += strings[index + 1] ?? "";
  });
  return { sql: text, params };
}

/**
 * Wraps a statement to interpolate it into {@link sql} as SQL.
 *
 * @param statement - A piece built with {@link sql}.
 * @returns The piece.
 */
export function frag(statement: SqlStatement): Fragment {
  return new Fragment(statement);
}

/**
 * Wraps trusted SQL text, such as a table name from a constant, to interpolate into {@link sql}.
 *
 * @param text - SQL from the code, never from input.
 * @returns The piece.
 */
export function raw(text: string): Fragment {
  return new Fragment({ sql: text, params: [] });
}

/**
 * Joins conditions with `AND`; `TRUE` when there are none.
 *
 * @param conditions - Pieces built with {@link sql}.
 * @returns The joined piece.
 */
export function and(conditions: readonly SqlStatement[]): Fragment {
  if (conditions.length === 0) {
    return raw("1 = 1");
  }
  return new Fragment({
    sql: conditions.map((condition) => `(${condition.sql})`).join(" AND "),
    params: conditions.flatMap((condition) => condition.params),
  });
}

/**
 * A statement that fails the whole batch with a {@link StoreError} of `code` unless `condition` holds. The
 * `symbolon_assertions` table explains how.
 *
 * @param code - The error the batch fails with.
 * @param condition - A boolean SQL expression, evaluated where the statement sits in the batch.
 * @returns The statement.
 */
export function assertThat(code: StoreErrorCode, condition: SqlStatement): SqlStatement {
  return sql`INSERT INTO symbolon_assertions (name) SELECT ${raw(`'${code}'`)} WHERE NOT (${frag(condition)})`;
}

const ASSERTION_FAILURE = /(?:CHECK constraint failed: |check constraint ")symbolon_assert_([a-z_]+)/;

/**
 * Turns the error of a failed assertion into its {@link StoreError}, and leaves any other error as it is.
 *
 * @param error - What the driver threw.
 * @returns The error to throw.
 */
export function storeErrorFrom(error: unknown): unknown {
  const match = error instanceof Error ? ASSERTION_FAILURE.exec(error.message) : null;
  return match?.[1] === undefined ? error : new StoreError(match[1] as StoreErrorCode);
}

/**
 * Reads a number from a row.
 *
 * @param value - A column value, a number from SQLite or a string from PostgreSQL's `BIGINT`.
 * @returns The number.
 */
export function num(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

/**
 * Reads an optional number from a row.
 *
 * @param value - A column value.
 * @returns The number, or `undefined` for `NULL`.
 */
export function optNum(value: unknown): number | undefined {
  return value === null || value === undefined ? undefined : num(value);
}

/**
 * Reads an optional string from a row.
 *
 * @param value - A column value.
 * @returns The string, or `undefined` for `NULL`.
 */
export function optStr(value: unknown): string | undefined {
  return value === null || value === undefined ? undefined : String(value);
}

/**
 * Reads a JSON column.
 *
 * @param value - A column value holding JSON text.
 * @returns The parsed value.
 */
export function json<T>(value: unknown): T {
  return JSON.parse(String(value)) as T;
}

/**
 * Binds a boolean.
 *
 * @param value - The boolean.
 * @returns 1 or 0.
 */
export function bool(value: boolean): number {
  return value ? 1 : 0;
}

/**
 * Escapes a search term for `LIKE ... ESCAPE '\'`, and wraps it to match anywhere. The case is kept: the query
 * folds the pattern with the database's `LOWER()`, the same function that folds the column, because SQLite's
 * folds only ASCII letters and JavaScript's folds them all.
 *
 * @param term - What the user typed.
 * @returns The pattern.
 */
export function containsPattern(term: string): string {
  return `%${term.replaceAll(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/**
 * Rewrites `?` placeholders as PostgreSQL's `$1`, `$2`... Placeholders inside string literals are left alone.
 *
 * @param text - SQL with `?` placeholders.
 * @returns The same SQL with numbered placeholders.
 */
export function numberPlaceholders(text: string): string {
  let result = "";
  let index = 0;
  let inString = false;
  for (const character of text) {
    if (character === "'") {
      inString = !inString;
    }
    if (character === "?" && !inString) {
      index += 1;
      result += `$${index}`;
    } else {
      result += character;
    }
  }
  return result;
}
