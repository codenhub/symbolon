import { describe, expect, it } from "vitest";

import { createTranslator } from "../i18n";
import { returnTo } from "./authorize";

describe("returnTo", () => {
  it("shouldNameTheHostOfAWebApp", async () => {
    const { t } = await createTranslator(["en"]);

    expect(returnTo(t, "https://notes.example.com/callback")).toBe("Allowing sends you back to notes.example.com.");
  });

  it("shouldNameTheSchemeOfAnAppsOwnUri", async () => {
    const { t } = await createTranslator(["en"]);

    expect(returnTo(t, "com.acme.mobile:/callback")).toBe("Allowing opens the app com.acme.mobile.");
  });

  it("shouldSayThisDeviceForALoopbackAddress", async () => {
    const { t } = await createTranslator(["en"]);

    for (const uri of ["http://127.0.0.1:51004/callback", "http://[::1]:8080/cb", "http://localhost/cb"]) {
      expect(returnTo(t, uri)).toBe("Allowing sends you back to an app on this device.");
    }
  });
});
