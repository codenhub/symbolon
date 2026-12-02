import { describe, expect, it } from "vitest";

import { accentPalette, contrast, DARK_PAGE, LIGHT_PAGE } from "./branding-colors";

// Every channel value in steps of 0x11, so 4,096 colors from black to white, through every hue and the dark,
// light and mid tones where contrast is tightest.
const STEPS = Array.from({ length: 16 }, (_, index) => (index * 0x11).toString(16).padStart(2, "0"));
const COLORS = STEPS.flatMap((red) => STEPS.flatMap((green) => STEPS.map((blue) => `#${red}${green}${blue}`)));

describe("accentPalette", () => {
  it("shouldKeepEveryTextTheStylesheetDrawsReadableWhateverTheColor", () => {
    const failing = COLORS.filter((color) => {
      const palette = accentPalette(color);
      return (
        contrast(palette.contrast, palette.fill) < 4.5 ||
        contrast(palette.contrast, palette.hover) < 4.5 ||
        contrast(palette.light.strong, LIGHT_PAGE) < 4.5 ||
        contrast(palette.light.strong, palette.light.subtle) < 4.5 ||
        contrast(palette.dark.strong, DARK_PAGE) < 4.5 ||
        contrast(palette.dark.strong, palette.dark.subtle) < 4.5
      );
    });

    expect(COLORS).toHaveLength(4096);
    expect(failing).toEqual([]);
  });

  it("shouldFillWithTheChosenColorItself", () => {
    const palette = accentPalette("#0f766e");

    expect(palette.fill).toBe("#0f766e");
    expect(palette.contrast).toBe("#ffffff");
    expect(accentPalette("#fde047").contrast).toBe("#000000");
  });
});

describe("contrast", () => {
  it("shouldMeasureTheWcagRatio", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });
});
