import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startPurging } from "./purge-timer";

describe("startPurging", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shouldPurgeAtOnceAndThenOnEveryInterval", async () => {
    const times: number[] = [];
    const stop = startPurging({ purge: async (now) => void times.push(now), logger: { error: vi.fn() }, every: 60 });

    await vi.advanceTimersByTimeAsync(120_000);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);

    expect(times).toEqual([1_800_000_000, 1_800_000_060, 1_800_000_120]);
  });

  it("shouldLogAFailedPurgeAndTryAgainNextTime", async () => {
    const error = vi.fn();
    let calls = 0;
    const stop = startPurging({
      purge: async () => {
        calls += 1;
        throw new Error("database is locked");
      },
      logger: { error },
      every: 60,
    });

    await vi.advanceTimersByTimeAsync(60_000);
    stop();

    expect(calls).toBe(2);
    expect(error).toHaveBeenCalledWith("purge_failed", { error: expect.any(Error) });
  });
});
