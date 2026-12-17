import { describe, expect, it } from "vitest";

import en from "./en";
import { messagesFor } from "./index";
import { LOCALES, localizePath } from "./locales";

/** Every path to a string in the messages, with each array's length, such as `hero.title` or `pillars.items[3]`. */
function shape(value: unknown, path = ""): string[] {
  if (typeof value === "string") {
    return [path];
  }
  if (Array.isArray(value)) {
    return [`${path}[${value.length}]`, ...value.flatMap((item, index) => shape(item, `${path}[${index}]`))];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) =>
    shape(item, path === "" ? key : `${path}.${key}`),
  );
}

/** Every string in the messages. */
function strings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  return Object.values(value as Record<string, unknown>).flatMap(strings);
}

describe("messages", () => {
  it.each(LOCALES)("shouldHaveEveryEnglishKeyAndListLength_%s", (locale) => {
    expect(shape(messagesFor(locale))).toEqual(shape(en));
  });

  it.each(LOCALES)("shouldHaveNoEmptyText_%s", (locale) => {
    for (const text of strings(messagesFor(locale))) {
      expect(text.trim()).not.toBe("");
    }
  });
});

describe("localizePath", () => {
  it("shouldKeepTheEnglishPathAtTheRoot", () => {
    expect(localizePath("/", "en")).toBe("/");
  });

  it("shouldPrefixAnyOtherLanguage", () => {
    expect(localizePath("/", "pt-BR")).toBe("/pt-BR/");
  });
});
