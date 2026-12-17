// A small highlighter for the site's few code samples, a shell command and a TypeScript snippet, that marks
// comments, strings, keywords and flags with classes. A full highlighter writes inline styles, which the
// content security policy refuses (public/_headers).

/** The languages the samples are in. */
export type CodeLanguage = "shell" | "ts";

const KEYWORDS = new Set(["import", "from", "const", "await", "export", "async", "function", "return", "new"]);

const PATTERNS: Readonly<Record<CodeLanguage, RegExp>> = {
  shell: /(?<comment>#[^\n]*)|(?<string>"[^"\n]*")|(?<flag>(?<=\s)--?[\w-]+)/g,
  ts: /(?<comment>\/\/[^\n]*)|(?<string>"[^"\n]*"|`[^`]*`)|(?<word>\b[a-z]+\b)/g,
};

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/**
 * Highlights a code sample.
 *
 * @param code - The sample, as plain text.
 * @param language - Its language.
 * @returns HTML, escaped, with each comment, string, keyword and flag in a `<span class="tok-…">`.
 */
export function highlight(code: string, language: CodeLanguage): string {
  let html = "";
  let last = 0;
  for (const match of code.matchAll(PATTERNS[language])) {
    const { comment, string, flag, word } = match.groups ?? {};
    const kind =
      comment !== undefined
        ? "comment"
        : string !== undefined
          ? "string"
          : flag !== undefined
            ? "flag"
            : word !== undefined && KEYWORDS.has(word)
              ? "keyword"
              : undefined;
    if (kind === undefined) {
      continue;
    }
    html += escapeHtml(code.slice(last, match.index));
    html += `<span class="tok-${kind}">${escapeHtml(match[0])}</span>`;
    last = match.index + match[0].length;
  }
  return html + escapeHtml(code.slice(last));
}
