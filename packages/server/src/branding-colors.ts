// An instance's accent color, turned into the primary color family of `@codenhub/styles` (its theming guide,
// "the primary color"): the fill, the text on it, its hover, a tint, and a strong shade for text on the page.
// Each text color is checked against what it is drawn on, so whatever color an administrator picks, every text
// keeps WCAG AA's 4.5:1.

/** The light theme's page, `neutral-50`. */
export const LIGHT_PAGE = "#fafafa";
/** The dark theme's page, `neutral-950`. */
export const DARK_PAGE = "#0a0a0a";

const BLACK = "#000000";
const WHITE = "#ffffff";
const READABLE = 4.5;

/** An accent color as `#rrggbb`, lowercase. */
export const ACCENT_PATTERN = /^#[0-9a-f]{6}$/;

/** The primary color family, for each theme where they differ. */
export interface AccentPalette {
  /** The fill of a solid primary button, in both themes: the chosen color. */
  readonly fill: string;
  /** Text on the fill: black or white, whichever reads better. */
  readonly contrast: string;
  /** The fill under the pointer: the chosen color moved away from the text on it. */
  readonly hover: string;
  readonly light: { readonly subtle: string; readonly strong: string };
  readonly dark: { readonly subtle: string; readonly strong: string };
}

function channels(color: string): [number, number, number] {
  return [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16)) as [number, number, number];
}

function hex(values: readonly number[]): string {
  return `#${values.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

/** `amount` of `toward`, the rest of `color`, mixed channel by channel. */
function mix(color: string, toward: string, amount: number): string {
  const from = channels(color);
  const to = channels(toward);
  return hex(from.map((value, index) => value + ((to[index] ?? 0) - value) * amount));
}

function luminance(color: string): number {
  const [red, green, blue] = channels(color).map((value) => {
    const unit = value / 255;
    return unit <= 0.040_45 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * The WCAG contrast ratio of two colors.
 *
 * @param a - One color, as `#rrggbb`.
 * @param b - The other.
 * @returns The ratio, from 1 to 21.
 */
export function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].toSorted((x, y) => y - x) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

/** The color, moved step by step toward `toward` until it reads on every one of `backgrounds`. */
function readableOn(color: string, toward: string, backgrounds: readonly string[]): string {
  for (let amount = 0; amount < 1; amount += 0.05) {
    const candidate = mix(color, toward, amount);
    if (backgrounds.every((background) => contrast(candidate, background) >= READABLE)) {
      return candidate;
    }
  }
  return toward;
}

/**
 * Derives the primary color family from an accent color.
 *
 * @param accent - The color, as `#rrggbb`.
 * @returns The family. Black or white reaches 4.5:1 on any color, so the text on the fill always reads; the
 *   hover moves away from that text, which only raises it; and the strong shade moves toward the page's text
 *   color until it reads on the page and on the tint.
 */
export function accentPalette(accent: string): AccentPalette {
  const text = contrast(BLACK, accent) >= contrast(WHITE, accent) ? BLACK : WHITE;
  const light = { subtle: mix(LIGHT_PAGE, accent, 0.15) };
  const dark = { subtle: mix(DARK_PAGE, accent, 0.25) };
  return {
    fill: accent,
    contrast: text,
    hover: mix(accent, text === BLACK ? WHITE : BLACK, 0.15),
    light: { ...light, strong: readableOn(accent, BLACK, [LIGHT_PAGE, light.subtle]) },
    dark: { ...dark, strong: readableOn(accent, WHITE, [DARK_PAGE, dark.subtle]) },
  };
}

/**
 * The stylesheet that gives the pages an accent color, linked after the main one.
 *
 * @param accent - The color, as `#rrggbb`.
 * @returns The CSS.
 */
export function accentStylesheet(accent: string): string {
  const palette = accentPalette(accent);
  const both = (color: string): string => `light-dark(${color}, ${color})`;
  return [
    ":root {",
    `  --color-primary: ${both(palette.fill)};`,
    `  --color-primary-contrast: ${both(palette.contrast)};`,
    `  --color-primary-hover: ${both(palette.hover)};`,
    `  --color-primary-subtle: light-dark(${palette.light.subtle}, ${palette.dark.subtle});`,
    `  --color-primary-strong: light-dark(${palette.light.strong}, ${palette.dark.strong});`,
    "}",
    "",
  ].join("\n");
}
