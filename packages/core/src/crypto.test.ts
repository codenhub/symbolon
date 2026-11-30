import { describe, expect, it } from "vitest";

import {
  constantTimeEqual,
  createSecretBox,
  createSigner,
  fromBase64Url,
  randomToken,
  sha256,
  toBase64Url,
} from "./crypto";

const SECRET = "a".repeat(44);
const OTHER_SECRET = "b".repeat(44);

describe("base64url", () => {
  it("shouldRoundTripEveryByteWithoutPadding", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);

    const text = toBase64Url(bytes);

    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(fromBase64Url(text)).toEqual(bytes);
  });

  it("shouldRejectCharactersOutsideTheAlphabet", () => {
    expect(() => fromBase64Url("ab+/")).toThrow("Not base64url.");
  });
});

describe("randomToken", () => {
  it("shouldCarry256BitsByDefault", () => {
    const token = randomToken();

    expect(fromBase64Url(token)).toHaveLength(32);
    expect(randomToken()).not.toBe(token);
  });
});

describe("sha256", () => {
  it("shouldDigestAsBase64Url", async () => {
    // The SHA-256 of "abc", from FIPS 180-2, appendix B.1.
    expect(await sha256("abc")).toBe("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0");
  });
});

describe("constantTimeEqual", () => {
  it("shouldCompareContentAndLength", () => {
    expect(constantTimeEqual("same", "same")).toBe(true);
    expect(constantTimeEqual("same", "sane")).toBe(false);
    expect(constantTimeEqual("same", "same!")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });
});

describe("createSecretBox", () => {
  it("shouldOpenWhatItSealed", async () => {
    const box = await createSecretBox(SECRET);

    const sealed = await box.seal("plaintext value", "signing_key:k1");

    expect(sealed).toMatch(/^v1\.[\w-]{8}\.[\w-]+\.[\w-]+$/);
    expect(sealed).not.toContain("plaintext");
    expect(await box.open(sealed, "signing_key:k1")).toBe("plaintext value");
  });

  it("shouldSealTheSameValueDifferentlyEachTime", async () => {
    const box = await createSecretBox(SECRET);

    expect(await box.seal("value", "c")).not.toBe(await box.seal("value", "c"));
  });

  it("shouldRefuseAnotherContext", async () => {
    const box = await createSecretBox(SECRET);
    const sealed = await box.seal("value", "signing_key:k1");

    await expect(box.open(sealed, "signing_key:k2")).rejects.toMatchObject({ name: "OperationError" });
  });

  it("shouldNameAChangedMasterSecret", async () => {
    const sealed = await (await createSecretBox(SECRET)).seal("value", "c");

    await expect((await createSecretBox(OTHER_SECRET)).open(sealed, "c")).rejects.toThrow("SYMBOLON_SECRET changed");
  });

  it("shouldRefuseAnAlteredCiphertext", async () => {
    const box = await createSecretBox(SECRET);
    const sealed = await box.seal("value", "c");
    const last = sealed.at(-1) === "A" ? "B" : "A";

    await expect(box.open(`${sealed.slice(0, -1)}${last}`, "c")).rejects.toMatchObject({ name: "OperationError" });
    await expect(box.open("v2.x.y.z", "c")).rejects.toThrow("malformed");
  });
});

describe("createSigner", () => {
  it("shouldVerifyItsOwnSignatureOnly", async () => {
    const signer = await createSigner(SECRET, "csrf");
    const signature = await signer.sign("session-1");

    expect(await signer.verify("session-1", signature)).toBe(true);
    expect(await signer.verify("session-2", signature)).toBe(false);
  });

  it("shouldKeepPurposesApart", async () => {
    const signature = await (await createSigner(SECRET, "csrf")).sign("value");

    expect(await (await createSigner(SECRET, "other")).verify("value", signature)).toBe(false);
    expect(await (await createSigner(OTHER_SECRET, "csrf")).verify("value", signature)).toBe(false);
  });
});
