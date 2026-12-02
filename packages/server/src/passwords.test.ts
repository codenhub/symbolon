import { MAX_PASSWORD_LENGTH } from "@symbolon/core";
import { describe, expect, it } from "vitest";

import { createArgon2idHasher } from "./passwords";

// Test passwords, never real ones.
const PASSWORD = "correct horse battery staple";
// PASSWORD hashed by the Node.js hasher Symbolon had before this one (`node:crypto`'s Argon2id, 19456 KiB, two
// passes, one lane): instances that ran it keep their users' passwords.
const NODE_HASH = "$argon2id$v=19$m=19456,t=2,p=1$ijFiptMj7G85Yj88RFR5xA$0YTGSkotnPCyvWNgxoXEkj1fdHAmhMYi4vBfqVQL9Y0";

describe("createArgon2idHasher", () => {
  it("shouldHashWithArgon2idAndVerifyTheRightPasswordOnly", async () => {
    const hasher = createArgon2idHasher();

    const hash = await hasher.hash(PASSWORD);

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(await hasher.verify(PASSWORD, hash)).toEqual({ isMatch: true, needsRehash: false });
    expect(await hasher.verify(`${PASSWORD}!`, hash)).toEqual({ isMatch: false, needsRehash: false });
  });

  it("shouldVerifyAHashFromThePreviousNodeHasher", async () => {
    expect(await createArgon2idHasher().verify(PASSWORD, NODE_HASH)).toEqual({ isMatch: true, needsRehash: false });
  });

  it("shouldHashTheLongestPasswordCheckNewPasswordAccepts", async () => {
    // Four UTF-8 bytes per character, the most there is: 1024 bytes, the package's limit.
    const longest = "😀".repeat(MAX_PASSWORD_LENGTH);
    const hasher = createArgon2idHasher();

    expect((await hasher.verify(longest, await hasher.hash(longest))).isMatch).toBe(true);
  });

  it("shouldThrowNamingTheIssueOnAHashItCannotRead", async () => {
    const hasher = createArgon2idHasher();
    const pbkdf2 = "$pbkdf2-sha256$i=600000$c2FsdHNhbHRzYWx0c2FsdA$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g";

    await expect(hasher.verify(PASSWORD, "not a hash")).rejects.toThrow("malformed_hash");
    await expect(hasher.verify(PASSWORD, pbkdf2)).rejects.toThrow("unsupported_hash");
    // The error names the issue, never the hash or the password (invariant 2).
    await expect(hasher.verify(PASSWORD, pbkdf2)).rejects.not.toThrow(/c2Fsd|correct horse/);
  });
});
