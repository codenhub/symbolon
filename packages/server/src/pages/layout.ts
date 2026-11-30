import { contentSecurityPolicy } from "../security-headers";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";
import { htmlResponse } from "../web/responses";
import { csrfField } from "./forms";

/** The name pages show for the instance, until branding makes it a setting. */
export const INSTANCE_NAME = "Symbolon";

/** A page's parts. */
export interface PageOptions {
  /** The page's title, also its heading. */
  readonly title: string;
  /** What goes under the heading. */
  readonly body: Html;
  readonly status?: number | undefined;
  /** URLs the page's forms may end up at besides this instance; see {@link contentSecurityPolicy}. */
  readonly formTargets?: readonly string[] | undefined;
}

/**
 * Renders a full page: the document, the header with the sign-out button when signed in, and the content.
 *
 * @param context - The request.
 * @param options - The page.
 * @returns The response, `no-store`.
 */
export function page(context: Context, options: PageOptions): Response {
  const { t, signedIn } = context;
  const signOut =
    signedIn === undefined
      ? ""
      : html`
          <form method="post" action="/signout">
            ${csrfField(context)}
            <button class="btn secondary ghost sm" type="submit">${t("common.signOut")}</button>
          </form>
        `;
  const document = html`
    <!doctype html>
    <html lang="${context.locale}" dir="${context.direction}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${options.title} · ${INSTANCE_NAME}</title>
        <link rel="stylesheet" href="${context.services.stylesheet}" />
      </head>
      <body>
        <a class="skip-link" href="#main">${t("common.skipToContent")}</a>
        <header class="site-header">
          <div class="cluster between">
            <a class="brand text-label" href="/">${INSTANCE_NAME}</a>
            ${signOut}
          </div>
        </header>
        <main id="main" class="section">
          <div class="section-content narrow stack">
            <h1 class="text-title">${options.title}</h1>
            ${options.body}
          </div>
        </main>
      </body>
    </html>
  `;
  const response = htmlResponse(document, options.status);
  if (options.formTargets !== undefined && options.formTargets.length > 0) {
    response.headers.set("Content-Security-Policy", contentSecurityPolicy(options.formTargets));
  }
  return response;
}

/**
 * A page that only says why the request failed.
 *
 * @param context - The request.
 * @param status - The status code.
 * @param message - What to tell the user.
 * @returns The response.
 */
export function errorPage(context: Context, status: number, message: string): Response {
  return page(context, {
    title: context.t("error.title"),
    body: html`
      <p class="text-body">${message}</p>
    `,
    status,
  });
}
