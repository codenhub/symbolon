import { describe, expect, it } from "vitest";

import { createSigner, sha256 } from "./crypto";
import {
  fromBase32,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchTotp,
  RECOVERY_CODE_COUNT,
  toBase32,
  totpCode,
  totpStep,
  totpUri,
} from "./totp";

// RFC 6238 Appendix B: the SHA-1 key is the ASCII of "12345678901234567890".
const RFC_SECRET = toBase32(new TextEncoder().encode("12345678901234567890"));

describe("totpCode", () => {
  it("shouldMatchTheRfc6238TestVectors", async () => {
    const vectors: readonly (readonly [number, string])[] = [
      [59, "94287082"],
      [1_111_111_109, "07081804"],
      [1_234_567_890, "89005924"],
      [2_000_000_000, "69279037"],
    ];

    const codes = await Promise.all(vectors.map(([time]) => totpCode(RFC_SECRET, totpStep(time), 8)));

    expect(codes).toEqual(vectors.map(([, code]) => code));
  });

  it("shouldKeepLeadingZerosInSixDigits", async () => {
    expect(await totpCode(RFC_SECRET, totpStep(1_111_111_109))).toBe("081804");
  });
});

describe("base32", () => {
  it("shouldRoundTripAndIgnoreCaseAndSpaces", () => {
    const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253]);

    expect(fromBase32(toBase32(bytes))).toEqual(bytes);
    expect(fromBase32(` ${toBase32(bytes).toLowerCase()}== `)).toEqual(bytes);
    expect(RFC_SECRET).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(() => fromBase32("A1")).toThrow("Not base32.");
  });

  it("shouldMakeA160BitSecret", () => {
    expect(fromBase32(generateTotpSecret())).toHaveLength(20);
  });
});

describe("matchTotp", () => {
  const now = 1_234_567_890;
  const step = totpStep(now);

  it("shouldAcceptTheCurrentAndNeighbouringStepsOnce", async () => {
    const previous = await totpCode(RFC_SECRET, step - 1);
    const current = await totpCode(RFC_SECRET, step);
    const next = await totpCode(RFC_SECRET, step + 1);

    expect(await matchTotp(RFC_SECRET, previous, now, 0)).toBe(step - 1);
    expect(await matchTotp(RFC_SECRET, `${current.slice(0, 3)} ${current.slice(3)}`, now, 0)).toBe(step);
    expect(await matchTotp(RFC_SECRET, next, now, 0)).toBe(step + 1);
    // A step already used, or older than it, is a replay.
    expect(await matchTotp(RFC_SECRET, current, now, step)).toBeUndefined();
    expect(await matchTotp(RFC_SECRET, previous, now, step - 1)).toBeUndefined();
  });

  it("shouldRefuseOtherStepsAndMalformedCodes", async () => {
    expect(await matchTotp(RFC_SECRET, await totpCode(RFC_SECRET, step - 2), now, 0)).toBeUndefined();
    expect(await matchTotp(RFC_SECRET, "12345", now, 0)).toBeUndefined();
    expect(await matchTotp(RFC_SECRET, "abcdef", now, 0)).toBeUndefined();
  });
});

describe("totpUri", () => {
  it("shouldNameTheIssuerAndAccount", () => {
    expect(totpUri({ issuer: "id.example.com", account: "a+b@example.com", secret: "ABC" })).toBe(
      "otpauth://totp/id.example.com:a%2Bb%40example.com?secret=ABC&issuer=id.example.com&algorithm=SHA1&digits=6&period=30",
    );
  });
});

describe("recovery codes", () => {
  // Test values only.
  const SECRET = "r".repeat(44);
  const OTHER_SECRET = "q".repeat(44);

  it("shouldMakeDistinctCodesThatHashTheSameHoweverTyped", async () => {
    const signer = await createSigner(SECRET, "recovery_code");
    const codes = generateRecoveryCodes();

    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    expect(codes.every((code) => /^[a-z2-7]{5}-[a-z2-7]{5}$/.test(code))).toBe(true);
    const [code = ""] = codes;
    const hash = await hashRecoveryCode(signer, "user-1", code);
    expect(hash).toBeDefined();
    expect(await hashRecoveryCode(signer, "user-1", ` ${code.toUpperCase().replace("-", " ")} `)).toBe(hash);
    expect(await hashRecoveryCode(signer, "user-1", "123456")).toBeUndefined();
  });

  it("shouldKeyTheDigestByTheMasterSecretAndTheUser", async () => {
    const signer = await createSigner(SECRET, "recovery_code");
    const [code = ""] = generateRecoveryCodes();
    const clean = code.replace("-", "");

    const hash = await hashRecoveryCode(signer, "user-1", code);

    // Not a digest anyone can compute from the code alone, as an unsalted SHA-256 was.
    expect(hash).not.toBe(await sha256(clean));
    expect(hash).not.toBe(await sha256(`recovery:${clean}`));
    // Bound to the user: the same code stored for another user is another digest.
    expect(await hashRecoveryCode(signer, "user-2", code)).not.toBe(hash);
    // And to the master secret.
    expect(await hashRecoveryCode(await createSigner(OTHER_SECRET, "recovery_code"), "user-1", code)).not.toBe(hash);
  });
});
