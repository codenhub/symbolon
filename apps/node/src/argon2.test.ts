import { createPbkdf2Hasher } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { createArgon2Hasher } from "./argon2";

// Test passwords, never real ones.
const PASSWORD = "correct horse battery";

describe("createArgon2Hasher", () => {
  it("shouldHashInThePhcFormatAndVerifyTheRightPasswordOnly", async () => {
    const hasher = createArgon2Hasher();

    const hash = await hasher.hash(PASSWORD);

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(await hasher.verify(PASSWORD, hash)).toEqual({ isMatch: true, needsRehash: false });
    expect(await hasher.verify(`${PASSWORD}!`, hash)).toEqual({ isMatch: false, needsRehash: false });
  });

  it("shouldAskToReplaceAHashMadeWithWeakerParameters", async () => {
    const hasher = createArgon2Hasher();
    const hash = await hasher.hash(PASSWORD);

    // The same salt and tag under other parameters: it no longer matches, and its parameters are weaker.
    const weaker = await hasher.verify(PASSWORD, hash.replace("m=19456", "m=1024"));

    expect(weaker).toEqual({ isMatch: false, needsRehash: true });
  });

  it("shouldAcceptAPbkdf2HashAndAskToReplaceIt", async () => {
    const hash = await createPbkdf2Hasher().hash(PASSWORD);

    expect(await createArgon2Hasher().verify(PASSWORD, hash)).toEqual({ isMatch: true, needsRehash: true });
  });
});
