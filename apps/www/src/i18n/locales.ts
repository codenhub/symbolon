/** The site's languages, English first as the default: the interface's languages (packages/server/src/i18n). */
export const LOCALES = ["en", "pt-BR"] as const;

/** One of the site's languages. */
export type Locale = (typeof LOCALES)[number];

/** The language whose pages sit at the root, unprefixed. */
export const DEFAULT_LOCALE: Locale = "en";

/** Each language in its own name, as the footer's language select lists it. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: "English",
  "pt-BR": "Português",
};

/**
 * The address of a page in a language: English at the root, every other language under its own prefix.
 *
 * @param path - The English path, starting and ending with a slash, such as `/`.
 * @param locale - The language.
 * @returns The path in that language, such as `/pt-BR/`.
 */
export function localizePath(path: string, locale: Locale): string {
  return locale === DEFAULT_LOCALE ? path : `/${locale}${path}`;
}
