import { StoreError } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { and, assertThat, containsPattern, frag, numberPlaceholders, raw, sql, storeErrorFrom } from "./sql";

describe("sql", () => {
  it("shouldBindEachValueAsAPlaceholder", () => {
    expect(sql`SELECT * FROM users WHERE id = ${"u1"} AND created_at > ${5}`).toEqual({
      sql: "SELECT * FROM users WHERE id = ? AND created_at > ?",
      params: ["u1", 5],
    });
  });

  it("shouldExpandAListAndMatchNothingForAnEmptyOne", () => {
    expect(sql`id IN (${["a", "b"]})`).toEqual({ sql: "id IN (?, ?)", params: ["a", "b"] });
    expect(sql`id IN (${[]})`).toEqual({ sql: "id IN (NULL)", params: [] });
  });

  it("shouldInlineFragmentsWithTheirParams", () => {
    const condition = and([sql`a = ${1}`, sql`b = ${2}`]);

    expect(sql`SELECT 1 FROM ${raw("t")} WHERE ${condition} AND ${frag(sql`c = ${3}`)}`).toEqual({
      sql: "SELECT 1 FROM t WHERE (a = ?) AND (b = ?) AND c = ?",
      params: [1, 2, 3],
    });
  });
});

describe("numberPlaceholders", () => {
  it("shouldNumberPlaceholdersOutsideStringLiterals", () => {
    expect(numberPlaceholders("SELECT '?' WHERE a = ? AND b LIKE ? ESCAPE '\\'")).toBe(
      "SELECT '?' WHERE a = $1 AND b LIKE $2 ESCAPE '\\'",
    );
  });
});

describe("storeErrorFrom", () => {
  it("shouldRecognizeAFailedAssertionInSqliteAndPostgresMessages", () => {
    const sqlite = storeErrorFrom(new Error("CHECK constraint failed: symbolon_assert_last_owner"));
    const postgres = storeErrorFrom(
      new Error('new row for relation "symbolon_assertions" violates check constraint "symbolon_assert_email_taken"'),
    );

    expect(sqlite).toBeInstanceOf(StoreError);
    expect((sqlite as StoreError).code).toBe("last_owner");
    expect((postgres as StoreError).code).toBe("email_taken");
  });

  it("shouldLeaveOtherErrorsAsTheyAre", () => {
    const error = new Error("UNIQUE constraint failed: users.email");

    expect(storeErrorFrom(error)).toBe(error);
  });
});

describe("assertThat", () => {
  it("shouldInsertTheCodeOnlyWhenTheConditionFails", () => {
    expect(assertThat("not_found", sql`EXISTS (SELECT 1 FROM users WHERE id = ${"u1"})`)).toEqual({
      sql: "INSERT INTO symbolon_assertions (name) SELECT 'not_found' WHERE NOT (EXISTS (SELECT 1 FROM users WHERE id = ?))",
      params: ["u1"],
    });
  });
});

describe("containsPattern", () => {
  it("shouldEscapeLikeWildcardsAndLowercase", () => {
    expect(containsPattern("A_b%\\")).toBe("%a\\_b\\%\\\\%");
  });
});
