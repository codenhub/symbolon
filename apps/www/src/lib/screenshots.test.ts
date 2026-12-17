import { readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { LOCALES } from "../i18n/locales";
import { SHOT_NAMES, THEMES } from "./screenshots";

const ROOT = new URL("../assets/screenshots/", import.meta.url);

describe("screenshots", () => {
  it("shouldHaveEveryShotInEveryLanguageAndThemeAndNothingElse", () => {
    for (const locale of LOCALES) {
      for (const theme of THEMES) {
        const files = readdirSync(new URL(`${locale}/${theme}/`, ROOT)).toSorted();
        expect(files, `${locale}/${theme}`).toEqual(SHOT_NAMES.map((name) => `${name}.webp`).toSorted());
      }
    }
  });
});
