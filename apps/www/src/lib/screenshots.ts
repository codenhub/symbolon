// The product's screenshots, taken in each language and theme by `pnpm --filter @symbolon/e2e run screenshots`
// (tests/e2e/screenshots/www.screenshots.ts) and kept in `src/assets/screenshots/{locale}/{theme}/`.
import type { Locale } from "../i18n/locales";

const SHOTS = import.meta.glob<ImageMetadata>("../assets/screenshots/*/*/*.webp", { eager: true, import: "default" });

/** The shots the screenshot script takes. */
export const SHOT_NAMES = [
  "sign-in",
  "consent",
  "account",
  "users",
  "apps",
  "roles",
  "audit",
  "branding",
  "sign-in-branded",
] as const;
export type ShotName = (typeof SHOT_NAMES)[number];

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/**
 * A screenshot in a language and a theme.
 *
 * @param name - The shot.
 * @param locale - The page's language.
 * @param theme - The interface's theme in the shot.
 * @returns The image's address and size.
 * @throws When the shot is missing, so a page never builds without one.
 */
export function screenshot(name: ShotName, locale: Locale, theme: Theme): ImageMetadata {
  const image = SHOTS[`../assets/screenshots/${locale}/${theme}/${name}.webp`];
  if (image === undefined) {
    throw new Error(`The ${theme} ${name} screenshot in ${locale} is missing: run the screenshot script.`);
  }
  return image;
}
