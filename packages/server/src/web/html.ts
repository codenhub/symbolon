/** Markup that is already safe to put in a page: what {@link html} produces. */
export class Html {
  /** The markup. */
  readonly value: string;

  constructor(value: string) {
    this.value = value;
  }

  toString(): string {
    return this.value;
  }
}

/** What an `html` template interpolates: text is escaped, markup is kept, and `false`, `null` and `undefined` render nothing. */
export type HtmlPart = Html | string | number | boolean | null | undefined | readonly HtmlPart[];

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Escapes text for an HTML element or a quoted attribute value.
 *
 * @param text - Any text.
 * @returns The text with `&`, `<`, `>`, `"` and `'` escaped.
 */
export function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

function render(part: HtmlPart): string {
  if (part instanceof Html) {
    return part.value;
  }
  if (Array.isArray(part)) {
    return part.map((item: HtmlPart) => render(item)).join("");
  }
  if (part === null || part === undefined || part === false || part === true) {
    return "";
  }
  return escapeHtml(String(part));
}

/**
 * Builds markup, escaping every interpolated value unless it is already {@link Html}. There is no way to
 * interpolate unescaped text: every page is built from these templates, so escaping cannot be forgotten
 * (docs/guidelines/security.md, "Responses").
 *
 * @example
 * ```ts
 * html`<p>${name}</p>`; // a name of `<b>` renders as text
 * ```
 */
export function html(strings: TemplateStringsArray, ...parts: readonly HtmlPart[]): Html {
  let out = strings[0] ?? "";
  for (const [index, part] of parts.entries()) {
    out += render(part) + (strings[index + 1] ?? "");
  }
  return new Html(out);
}
