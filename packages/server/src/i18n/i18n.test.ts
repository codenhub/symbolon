import { describe, expect, it, vi } from "vitest";

import { createTranslator, parseAcceptLanguage } from ".";
import { ptBR } from "./pt-br";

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

describe("pt-BR", () => {
  it("shouldServeBrazilianPortugueseToAnyPortugueseBrowser", async () => {
    expect((await createTranslator(["pt-BR"])).locale).toBe("pt-BR");
    expect((await createTranslator(["pt"])).locale).toBe("pt-BR");
    expect((await createTranslator(["pt-PT", "en"])).locale).toBe("pt-BR");
  });

  it("shouldTranslatePluralsWithPortugueseRules", async () => {
    const { t } = await createTranslator(["pt-BR"]);

    expect(t("password.tooShort", { min: 1 })).toBe("Use pelo menos 1 caractere.");
    expect(t("password.tooShort", { min: 12 })).toBe("Use pelo menos 12 caracteres.");
    expect(t("account.codesLeft", { count: 0 })).toBe("Nenhum código de recuperação restante.");
  });

  it("shouldHaveOnlyValidMessages", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { t } = await createTranslator(["pt-BR"]);
    const keys = (value: object, prefix = ""): string[] =>
      Object.entries(value).flatMap(([key, child]) =>
        typeof child === "string" ? [`${prefix}${key}`] : keys(child as object, `${prefix}${key}.`),
      );

    for (const key of keys(ptBR)) {
      t(key as Parameters<typeof t>[0], {
        count: 2,
        min: 2,
        max: 2,
        hours: 2,
        days: 2,
      });
    }

    const invalid = warn.mock.calls.filter(([text]) => String(text).includes("Invalid message"));
    warn.mockRestore();
    expect(invalid).toEqual([]);
  });
});
