import { describe, expect, it } from "vitest";

import { checkNewPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./passwords";

describe("checkNewPassword", () => {
  it("shouldCountCharactersNotUtf16Units", () => {
    expect(checkNewPassword("a".repeat(MIN_PASSWORD_LENGTH - 1))).toBe("too_short");
    expect(checkNewPassword("😀".repeat(MIN_PASSWORD_LENGTH - 1))).toBe("too_short");
    expect(checkNewPassword("a".repeat(MIN_PASSWORD_LENGTH))).toBeUndefined();
    expect(checkNewPassword("a".repeat(MAX_PASSWORD_LENGTH + 1))).toBe("too_long");
  });
});
