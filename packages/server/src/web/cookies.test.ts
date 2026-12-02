import { describe, expect, it } from "vitest";

import { readCookie } from "./cookies";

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
