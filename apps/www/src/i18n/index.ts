import en, { type SiteMessages } from "./en";
import type { Locale } from "./locales";
import ptBR from "./pt-br";

const MESSAGES: Readonly<Record<Locale, SiteMessages>> = { en, "pt-BR": ptBR };

/**
 * The site's text in a language.
 *
 * @param locale - The page's language.
 * @returns Its messages.
 */
export function messagesFor(locale: Locale): SiteMessages {
  return MESSAGES[locale];
}
