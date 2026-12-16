import { describe, expect, it } from "vitest";

import { readCookie, readCookieList } from "./cookies";

const TOKEN = "abcdefghijklmnop_-0123";

function withCookie(header: string): Request {
  return new Request("https://id.example.com/", { headers: { Cookie: header } });
}

describe("readCookie", () => {
  it("shouldReadOneCookieAmongOthers", () => {
    expect(readCookie(withCookie(`a=1; __Host-symbolon=${TOKEN}; b=2`), "__Host-symbolon")).toBe(TOKEN);
  });

  it.each(["short", `${TOKEN}!`, `${TOKEN}%00`, "x".repeat(129)])(
    "shouldIgnoreAValueSymbolonCouldNotHaveSet %s",
    (value) => {
      expect(readCookie(withCookie(`__Host-symbolon=${value}`), "__Host-symbolon")).toBeUndefined();
    },
  );

  it("shouldIgnoreAnOversizedHeader", () => {
    const header = `__Host-symbolon=${TOKEN}; pad=${"x".repeat(9000)}`;

    expect(readCookie(withCookie(header), "__Host-symbolon")).toBeUndefined();
  });
});

describe("readCookieList", () => {
  const OTHER = "qrstuvwxyz_-9876543210";

  it("shouldReadEveryEntryInOrder", () => {
    expect(readCookieList(withCookie(`a=1; __Host-symbolon=${TOKEN}.${OTHER}`), "__Host-symbolon", 10)).toEqual([
      TOKEN,
      OTHER,
    ]);
  });

  it("shouldStopAtTheMostEntriesAsked", () => {
    expect(readCookieList(withCookie(`__Host-symbolon=${TOKEN}.${OTHER}.${TOKEN}`), "__Host-symbolon", 2)).toEqual([
      TOKEN,
      OTHER,
    ]);
  });

  it("shouldSkipAnEntrySymbolonCouldNotHaveSet", () => {
    expect(readCookieList(withCookie(`__Host-symbolon=short.${OTHER}.${TOKEN}!`), "__Host-symbolon", 10)).toEqual([
      OTHER,
    ]);
  });

  it("shouldReadNothingFromAMissingCookieOrAnOversizedHeader", () => {
    expect(readCookieList(withCookie("a=1"), "__Host-symbolon", 10)).toEqual([]);
    expect(
      readCookieList(withCookie(`__Host-symbolon=${TOKEN}; pad=${"x".repeat(9000)}`), "__Host-symbolon", 10),
    ).toEqual([]);
  });
});
