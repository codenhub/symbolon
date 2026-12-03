import { SECTIONS, type Section } from "../admin/sections";
import { DEFAULT_NAME } from "../branding";
import { contentSecurityPolicy } from "../security-headers";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";
import { htmlResponse } from "../web/responses";
import { accentPath, logoPath } from "./branding";
import { csrfField } from "./forms";

/** Where a page sits in the sidebar: the account, or a dashboard section. */
export type Place = "account" | Section["key"];

/** A page's parts. */
export interface PageOptions {
  /** The page's title, also its heading. */
  readonly title: string;
  /** A sentence under the heading that says what the page is for. */
  readonly description?: string | undefined;
  /** What goes under the heading. */
  readonly body: Html;
  /** Buttons at the end of the heading, such as a listing's "Add". */
  readonly actions?: Html | undefined;
  /** A link above the heading to the page this one belongs to, such as a user's page back to the list. */
  readonly back?: { readonly href: string; readonly label: string } | undefined;
  readonly status?: number | undefined;
  /** URLs the page's forms may end up at besides this instance; see {@link contentSecurityPolicy}. */
  readonly formTargets?: readonly string[] | undefined;
  /** The sidebar item the page belongs to. */
  readonly place?: Place | undefined;
  /** Whether the content takes the frame's width, as tables need, rather than a reading column. */
  readonly isWide?: boolean | undefined;
  /**
   * Whether the page is one task, such as signing in or agreeing to an app, shown in a sheet at the center of the
   * window with nothing around it. Pages default to it when no one is signed in.
   */
  readonly isFocused?: boolean | undefined;
  /** Links under the sheet of a focused page. */
  readonly links?: Html | undefined;
  /**
   * Whether a focused page shows who is signed in, with a button to sign out, under the sheet. Defaults to true; the
   * sign-out confirmation, whose own button signs out, turns it off.
   */
  readonly hasSignOut?: boolean | undefined;
}

/** The two halves of the Symbolon mark, small version, on its 44-unit grid: `scripts/logo.ts` draws it. */
export const MARK_PATH =
  "M36.552 5.5L8.5 5.5L8.5 25.5L28.5 25.5L28.5 31.5L2.157 31.5A22 22 0 0 1 36.552 5.5ZM7.448 38.5L35.5 38.5L35.5 18.5L15.5 18.5L15.5 12.5L41.843 12.5A22 22 0 0 1 7.448 38.5Z";

/**
 * The instance's name with its logo; with no logo, Symbolon's mark on an instance still named Symbolon, or the
 * name's initial on the accent otherwise, so an operator's name never sits beside Symbolon's mark.
 *
 * @param context - The request.
 * @returns The link to the start page.
 */
function brand(context: Context): Html {
  const { name, logo } = context.branding;
  const symbol =
    logo !== undefined
      ? html`
          <img class="brand-logo" src="${logoPath(logo)}" alt="" />
        `
      : name === DEFAULT_NAME
        ? html`
            <svg class="brand-mark" viewBox="0 0 44 44" aria-hidden="true"><path d="${MARK_PATH}" /></svg>
          `
        : html`
            <span class="brand-initial" aria-hidden="true">${[...name][0]}</span>
          `;
  return html`
    <a class="brand" href="/">
      ${symbol}
      <span class="brand-name">${name}</span>
    </a>
  `;
}

function sidebar(context: Context, place: Place | undefined): Html {
  const { t, signedIn } = context;
  if (signedIn === undefined) {
    return html``;
  }
  const { user } = signedIn;
  const item = (key: Place, href: string, icon: string, label: string): Html => html`
    <li>
      <a
        class="nav-item"
        href="${href}"
        ${
          key === place &&
          html`
            aria-current="page"
          `
        }
      >
        <i class="${icon}" aria-hidden="true"></i>
        ${label}
      </a>
    </li>
  `;
  const sections = SECTIONS.filter((section) => context.permissions.has(section.permission));
  return html`
    <aside class="sidebar">
      ${brand(context)}
      <nav class="nav" aria-label="${t("common.navigation")}">
        <ul class="nav-group">
          ${item("account", "/", "ic-phosphor-user-circle", t("account.title"))}
        </ul>
        ${
          sections.length > 0 &&
          html`
            <div class="stack tight" role="group" aria-labelledby="nav-admin">
              <p class="nav-heading" id="nav-admin">${t("admin.nav")}</p>
              <ul class="nav-group">
                ${sections.map((section) =>
                  item(section.key, section.path, SECTION_ICONS[section.key], t(`admin.section.${section.key}`)),
                )}
              </ul>
            </div>
          `
        }
      </nav>
      <div class="sidebar-footer">
        <div class="me">
          <span class="avatar" aria-hidden="true">${[...(user.name || user.email)][0]}</span>
          <span class="me-text">
            ${
              user.name !== "" &&
              html`
                <span>${user.name}</span>
              `
            }
            <span>${user.email}</span>
          </span>
        </div>
        <form method="post" action="/signout">
          ${csrfField(context)}
          <button class="nav-item" type="submit">
            <i class="ic-phosphor-sign-out" aria-hidden="true"></i>
            ${t("common.signOut")}
          </button>
        </form>
      </div>
    </aside>
  `;
}

const SECTION_ICONS: Readonly<Record<Section["key"], string>> = {
  users: "ic-phosphor-users",
  roles: "ic-phosphor-identification-badge",
  apps: "ic-phosphor-squares-four",
  keys: "ic-phosphor-key",
  audit: "ic-phosphor-scroll",
  settings: "ic-phosphor-gear-six",
};

function header(options: PageOptions): Html {
  return html`
    <header class="page-header">
      <div class="page-header-text">
        ${
          options.back !== undefined &&
          html`
            <a class="crumb" href="${options.back.href}">
              <i class="ic-phosphor-arrow-left" aria-hidden="true"></i>
              ${options.back.label}
            </a>
          `
        }
        <h1 class="text-title">${options.title}</h1>
        ${
          options.description !== undefined &&
          html`
            <p class="hint">${options.description}</p>
          `
        }
      </div>
      ${
        options.actions !== undefined &&
        html`
          <div class="cluster tight">${options.actions}</div>
        `
      }
    </header>
  `;
}

/**
 * A titled group of a page, such as the sessions on the account page.
 *
 * @param id - The heading's id, unique on the page, which labels the group.
 * @param title - The heading.
 * @param body - The group's panel, table or rows.
 * @param end - Buttons at the end of the heading, such as one acting on every row.
 * @returns The markup.
 */
export function group(id: string, title: string, body: Html, end?: Html | false): Html {
  return html`
    <section class="group" aria-labelledby="${id}">
      <div class="group-heading">
        <h2 class="text-title-sm" id="${id}">${title}</h2>
        ${
          end !== undefined &&
          end !== false &&
          html`
            <div class="row-end">${end}</div>
          `
        }
      </div>
      ${body}
    </section>
  `;
}

/**
 * A row of a settings panel: what it is and its state at the start, its value or buttons at the end. Rows go in a
 * `div.rows`.
 *
 * @param title - What the row is about, with any badge.
 * @param text - Its state or what it does.
 * @param end - Its value or buttons.
 * @returns The markup.
 */
export function row(title: Html | string, text: Html | string | false, end?: Html | false): Html {
  return html`
    <div class="row">
      <div class="row-text">
        <p class="row-title">${title}</p>
        ${
          text !== false &&
          html`
            <p class="hint">${text}</p>
          `
        }
      </div>
      ${
        end !== undefined &&
        end !== false &&
        html`
          <div class="row-end">${end}</div>
        `
      }
    </div>
  `;
}

/**
 * Renders a full page: the document, then either the app, with the sidebar and the page in the frame, or the
 * focused layout, with the page in a sheet at the center.
 *
 * @param context - The request.
 * @param options - The page.
 * @returns The response, `no-store`.
 */
export function page(context: Context, options: PageOptions): Response {
  const { t, signedIn, branding } = context;
  const isFocused = options.isFocused ?? signedIn === undefined;
  const content = html`
    ${header(options)}
    <div class="page-body">${options.body}</div>
  `;
  const layout = isFocused
    ? html`
        <main id="main" class="focus">
          ${brand(context)}
          <div class="sheet ${options.isWide === true ? "wide" : ""}">${content}</div>
          ${
            options.links !== undefined &&
            html`
              <nav class="focus-links" aria-label="${t("common.moreLinks")}">${options.links}</nav>
            `
          }
          ${
            signedIn !== undefined &&
            options.hasSignOut !== false &&
            html`
              <form class="focus-signout" method="post" action="/signout">
                ${csrfField(context)}
                <span>${signedIn.user.email}</span>
                <button class="btn secondary ghost sm" type="submit">${t("common.signOut")}</button>
              </form>
            `
          }
        </main>
      `
    : html`
        <div class="shell">
          ${sidebar(context, options.place)}
          <main id="main" class="frame">
            <div class="frame-content ${options.isWide === true ? "" : "narrow"}">${content}</div>
          </main>
        </div>
      `;
  const document = html`
    <!doctype html>
    <html lang="${context.locale}" dir="${context.direction}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>${options.title} · ${branding.name}</title>
        <link rel="stylesheet" href="${context.services.stylesheet}" />
        ${
          branding.accent !== undefined &&
          html`
            <link rel="stylesheet" href="${accentPath(branding.accent)}" />
          `
        }
      </head>
      <body>
        <a class="skip-link" href="#main">${t("common.skipToContent")}</a>
        ${layout}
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
      <div class="form-actions">
        <a class="btn secondary" href="/">${context.t("error.home")}</a>
      </div>
    `,
    status,
  });
}
