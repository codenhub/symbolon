import { describe, expect, it } from "vitest";

import { localPath } from "./responses";

describe("localPath", () => {
  it.each(["/", "/account", "/a?b=c#d"])("shouldKeepThePath %s", (path) => {
    expect(localPath(path)).toBe(path);
  });

  it.each([null, "", "account", "//evil.example", "/\\evil.example", "/\t/evil.example", "https://evil.example/"])(
    "shouldFallBackToTheRootFor %s",
    (value) => {
      expect(localPath(value)).toBe("/");
    },
  );
});
