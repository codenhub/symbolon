import { describe, expect, it } from "vitest";

import { nextIndex } from "./tabs";

describe("nextIndex", () => {
  it.each([
    ["ArrowRight", 0, 1],
    ["ArrowDown", 2, 0],
    ["ArrowLeft", 0, 2],
    ["ArrowUp", 1, 0],
    ["Home", 2, 0],
    ["End", 0, 2],
  ])("shouldMoveWith_%s_from_%i", (key, index, expected) => {
    expect(nextIndex(key, index, 3)).toBe(expected);
  });

  it("shouldIgnoreOtherKeys", () => {
    expect(nextIndex("Enter", 1, 3)).toBeUndefined();
  });
});
