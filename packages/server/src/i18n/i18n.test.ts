import { describe, expect, it } from "vitest";

import { createTranslator, parseAcceptLanguage } from ".";

describe("parseAcceptLanguage", () => {
  it("shouldOrderByWeightAndDropRefusedLanguages", () => {
    expect(parseAcceptLanguage("fr;q=0.5, pt-BR, en;q=0, de;q=0.8")).toEqual(["pt-BR", "de", "fr"]);
  });

  it("shouldIgnoreMalformedEntriesAndOversizedHeaders", () => {
    expect(parseAcceptLanguage("<x>, en-US;q=abc, es")).toEqual(["es"]);
    expect(parseAcceptLanguage(`en,${"x".repeat(600)}`)).toEqual([]);
    expect(parseAcceptLanguage(null)).toEqual([]);
  });
});

describe("createTranslator", () => {
  it("shouldFallBackToEnglishAndTranslatePlurals", async () => {
    const { locale, t } = await createTranslator(["xx"]);

    expect(locale).toBe("en");
    expect(t("password.tooShort", { min: 1 })).toBe("Use at least 1 character.");
  });
});
