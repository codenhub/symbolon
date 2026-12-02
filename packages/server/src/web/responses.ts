import type { Html } from "./html";

/**
 * An HTML page. Every page is `no-store`: each carries a CSRF token, and most show an account.
 *
 * @param body - The whole document.
 * @param status - The status code.
 * @returns The response.
 */
export function htmlResponse(body: Html, status = 200): Response {
  return new Response(body.value, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * A `303 See Other` to a path of this instance, so a form's `POST` is followed by a `GET`.
 *
 * @param path - A path starting with `/`, never a URL a request supplied.
 * @returns The response.
 */
export function redirect(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });
}

/**
 * Whether a `next` parameter is a path on this instance that a sign-in may return to: it starts with one `/`,
 * and no backslash or control character can make a browser read it as another host.
 *
 * @param value - The parameter.
 * @returns The path, or `/`.
 */
export function localPath(value: string | null): string {
  if (value === null || value.length > 2048 || !value.startsWith("/") || value.startsWith("//")) {
    return "/";
  }
  // Browsers treat `\` as `/` and drop tabs and newlines, so `/\host` and `/\t/host` lead elsewhere.
  const isUnsafe = [...value].some((character) => {
    const code = character.charCodeAt(0);
    return character === "\\" || code < 0x20 || code === 0x7f;
  });
  return isUnsafe ? "/" : value;
}
