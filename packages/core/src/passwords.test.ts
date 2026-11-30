import { afterEach, describe, expect, it, vi } from "vitest";

import {
  checkNewPassword,
  createPbkdf2Hasher,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PBKDF2_ITERATIONS,
  PBKDF2_WORKERS_ITERATIONS,
} from "./passwords";

// Test passwords, never real ones.
const PASSWORD = "correct horse battery";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("checkNewPassword", () => {
  it("shouldCountCharactersNotUtf16Units", () => {
    expect(checkNewPassword("a".repeat(MIN_PASSWORD_LENGTH - 1))).toBe("too_short");
    expect(checkNewPassword("😀".repeat(MIN_PASSWORD_LENGTH - 1))).toBe("too_short");
    expect(checkNewPassword("a".repeat(MIN_PASSWORD_LENGTH))).toBeUndefined();
    expect(checkNewPassword("a".repeat(MAX_PASSWORD_LENGTH + 1))).toBe("too_long");
  });
});

describe("createPbkdf2Hasher", () => {
  it("shouldVerifyTheRightPasswordOnly", async () => {
    const hasher = createPbkdf2Hasher();

    const hash = await hasher.hash(PASSWORD);

    expect(hash).toMatch(new RegExp(`^\\$pbkdf2-sha256\\$i=${PBKDF2_ITERATIONS}\\$`));
    expect(hash).not.toContain(PASSWORD);
    expect(await hasher.verify(PASSWORD, hash)).toEqual({ isMatch: true, needsRehash: false });
    expect(await hasher.verify(`${PASSWORD}!`, hash)).toEqual({ isMatch: false, needsRehash: false });
  });

  it("shouldSaltEachHash", async () => {
    const hasher = createPbkdf2Hasher();

    expect(await hasher.hash(PASSWORD)).not.toBe(await hasher.hash(PASSWORD));
  });

  it("shouldMatchTheSamePasswordInEitherUnicodeForm", async () => {
    const hasher = createPbkdf2Hasher();
    const hash = await hasher.hash("café au lait long");

    expect((await hasher.verify("café au lait long", hash)).isMatch).toBe(true);
  });

  it("shouldFallBackToTheWorkersLimitAndAskToRehashOlderCounts", async () => {
    const deriveBits = crypto.subtle.deriveBits.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "deriveBits").mockImplementation(async (algorithm, key, length) => {
      if ((algorithm as Pbkdf2Params).iterations > PBKDF2_WORKERS_ITERATIONS) {
        throw new DOMException("iteration counts above 100000 are not supported", "NotSupportedError");
      }
      return deriveBits(algorithm, key, length);
    });
    const hasher = createPbkdf2Hasher();

    const hash = await hasher.hash(PASSWORD);

    expect(hash).toMatch(new RegExp(`^\\$pbkdf2-sha256\\$i=${PBKDF2_WORKERS_ITERATIONS}\\$`));
    expect(await hasher.verify(PASSWORD, hash)).toEqual({ isMatch: true, needsRehash: false });
    const older = hash.replace(`i=${PBKDF2_WORKERS_ITERATIONS}`, "i=1000");
    expect((await hasher.verify(PASSWORD, older)).needsRehash).toBe(true);
  });

  it("shouldRefuseAHashInAnotherFormat", async () => {
    await expect(createPbkdf2Hasher().verify(PASSWORD, "$argon2id$v=19$m=19456,t=2,p=1$x$y")).rejects.toThrow(
      "not in a format",
    );
  });
});
