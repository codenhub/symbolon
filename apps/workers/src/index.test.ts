import { ConfigError } from "@symbolon/core";
import type { D1DatabaseLike } from "@symbolon/store-d1";
import { afterEach, describe, expect, it, vi } from "vitest";

import worker from "./index";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("scheduled", () => {
  it("shouldLogAStartupFailureAsTheFetchPathDoes", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => {
      lines.push(line);
    });
    // An issuer without https fails the configuration before the database is touched.
    const env = { DB: {} as D1DatabaseLike, SYMBOLON_ISSUER: "http://id.example.com" };

    await expect(worker.scheduled({ scheduledTime: 0 }, env)).rejects.toBeInstanceOf(ConfigError);

    expect(lines.map((line) => (JSON.parse(line) as { event: string }).event)).toEqual(["startup_failed"]);
  });
});
