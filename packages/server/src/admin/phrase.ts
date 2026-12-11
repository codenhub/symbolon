import { html, type Html, type HtmlPart } from "../web/html";

// Characters from Unicode's private use area, which no translation contains, stand in for markup while the sentence
// is translated.
const MARKERS = ["", "", "", ""] as const;

/**
 * A translated sentence with markup in its placeholders, such as a link or a `<time>`: the translation is text, which
 * the template escapes, and the markup is put in where each placeholder was.
 *
 * @param translate - Translates the sentence, given the value of each placeholder.
 * @param parts - The markup of each placeholder, by name; at most four.
 * @returns The sentence, and the names of the placeholders the translation used.
 */
export function phrase(
  translate: (values: Record<string, string>) => string,
  parts: Readonly<Record<string, HtmlPart>>,
): { readonly markup: Html; readonly used: ReadonlySet<string> } {
  const names = Object.keys(parts).slice(0, MARKERS.length);
  const text = translate(Object.fromEntries(names.map((name, index) => [name, MARKERS[index] ?? ""])));
  const used = new Set<string>();
  const pieces = text.split(/([-])/u).map((piece) => {
    const index = MARKERS.indexOf(piece as (typeof MARKERS)[number]);
    const name = names[index];
    if (index === -1 || name === undefined) {
      return piece;
    }
    used.add(name);
    return parts[name];
  });
  return {
    markup: html`
      ${pieces}
    `,
    used,
  };
}
