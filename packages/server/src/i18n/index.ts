import { createI18n } from "@codenhub/i18n";

import { en } from "./en";
import { ptBR } from "./pt-br";

/** The languages pages are written in. */
export const LOCALES = ["en", "pt-BR"] as const;
/** One of {@link LOCALES}. */
export type Locale = (typeof LOCALES)[number];

const DICTIONARIES = { en, "pt-BR": ptBR } as const;

function makeI18n() {
  return createI18n({
    locales: LOCALES,
    defaultLocale: "en",
    loadLocale: (locale: Locale) => DICTIONARIES[locale],
  });
}

/** Translates a key of the dictionaries, with its values. The result is text, which templates escape. */
export type Translate = ReturnType<typeof makeI18n>["t"];

/** The language a page is rendered in, and how to translate into it. */
export interface Translator {
  /** The chosen language. */
  readonly locale: Locale;
  /** Its text direction, for `<html dir>`. */
  readonly direction: "ltr" | "rtl";
  /** Translates a key. */
  readonly t: Translate;
}

// More languages than anyone sets are not worth reading.
const MAX_LANGUAGES = 10;
const MAX_HEADER = 512;

/**
 * The languages an `Accept-Language` header asks for, most preferred first.
 *
 * @param header - The header, if any.
 * @returns At most ten language tags, without those weighted `q=0`, which the browser refuses.
 */
export function parseAcceptLanguage(header: string | null): readonly string[] {
  if (header === null || header.length > MAX_HEADER) {
    return [];
  }
  const weighted: { tag: string; q: number; index: number }[] = [];
  for (const [index, entry] of header.split(",").slice(0, MAX_LANGUAGES).entries()) {
    const [tag = "", ...parameters] = entry.split(";").map((part) => part.trim());
    const q = parameters.find((parameter) => parameter.startsWith("q="));
    const weight = q === undefined ? 1 : Number(q.slice(2));
    if (/^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/.test(tag) && Number.isFinite(weight) && weight > 0) {
      weighted.push({ tag, q: weight, index });
    }
  }
  return weighted.toSorted((a, b) => b.q - a.q || a.index - b.index).map((entry) => entry.tag);
}

/**
 * Chooses a page's language and loads it: the user's own choice, then the browser's, then English.
 *
 * @param preferences - Language tags, most preferred first.
 * @returns The translator, one per request: a manager holds one language at a time.
 */
export async function createTranslator(preferences: readonly string[]): Promise<Translator> {
  const i18n = makeI18n();
  await i18n.init({ locale: i18n.matchLocale(preferences) ?? "en" });
  return { locale: i18n.locale, direction: i18n.direction, t: i18n.t };
}
