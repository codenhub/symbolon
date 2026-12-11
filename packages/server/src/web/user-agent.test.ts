import { describe, expect, it } from "vitest";

import { parseUserAgent } from "./user-agent";

describe("parseUserAgent", () => {
  it.each([
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      { browser: "Chrome", os: "macOS", kind: "desktop" },
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      { browser: "Safari", os: "iOS", kind: "phone" },
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
      { browser: "Firefox", os: "Windows", kind: "desktop" },
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      { browser: "Edge", os: "Windows", kind: "desktop" },
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.81 Mobile Safari/537.36",
      { browser: "Chrome", os: "Android", kind: "phone" },
    ],
    [
      "Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Safari/537.36",
      { browser: "Samsung Internet", os: "Android", kind: "tablet" },
    ],
    [
      "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      { browser: "Chrome", os: "iPadOS", kind: "tablet" },
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
      { browser: "Firefox", os: "Linux", kind: "desktop" },
    ],
  ])("shouldNameACommonBrowser %#", (userAgent, device) => {
    expect(parseUserAgent(userAgent)).toEqual(device);
  });

  it.each(["curl/8.7.1", "", "Something/1.0 (Unknown)"])("shouldNameNothingItDoesNotKnow %j", (userAgent) => {
    expect(parseUserAgent(userAgent)).toEqual({ browser: undefined, os: undefined, kind: "unknown" });
  });

  it("shouldNameNothingWithoutAUserAgent", () => {
    expect(parseUserAgent(undefined)).toEqual({ browser: undefined, os: undefined, kind: "unknown" });
  });

  it("shouldReadOnlyTheStartOfAnOversizedUserAgent", () => {
    expect(parseUserAgent(`${"x".repeat(600)} (Windows NT 10.0) Firefox/133.0`).os).toBeUndefined();
  });
});
