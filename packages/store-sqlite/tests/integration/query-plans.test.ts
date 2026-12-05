import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterAll, describe, expect, it } from "vitest";

import { createSqliteStore } from "../../src/index";

// SQLite picks an index without statistics, since nothing runs `ANALYZE`, so an index can exist and go unused.
describe("query plans", () => {
  const directory = mkdtempSync(join(tmpdir(), "symbolon-plans-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  async function plan(sql: string): Promise<string> {
    const path = join(directory, `${crypto.randomUUID()}.db`);
    const store = createSqliteStore({ path });
    await store.migrate();
    await store.close();
    const db = new DatabaseSync(path);
    try {
      const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[];
      return rows.map((row) => row.detail).join("\n");
    } finally {
      db.close();
    }
  }

  // Open sign-up links share the invitation purpose with no sender; the dashboard must not read them (#107).
  it("shouldListAndCountSentInvitationsWithoutReadingSignUpLinks", async () => {
    const where = "purpose = 'invitation' AND expires_at > 0 AND created_by IS NOT NULL";

    expect(await plan(`SELECT * FROM one_time_tokens WHERE ${where} ORDER BY created_at DESC, hash LIMIT 50`)).toMatch(
      /USING INDEX one_time_tokens_created\b/,
    );
    expect(await plan(`SELECT COUNT(*) AS n FROM one_time_tokens WHERE ${where}`)).toMatch(
      /USING (COVERING )?INDEX one_time_tokens_created\b/,
    );
  });
});
