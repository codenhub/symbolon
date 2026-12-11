import { SECTIONS, type Section } from "../admin/sections";
import { DEFAULT_NAME } from "../branding";
import { contentSecurityPolicy } from "../security-headers";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";
import { htmlResponse } from "../web/responses";
import { SCRIPT_PATH } from "../web/script.generated";
import { accentPath, logoPath } from "./branding";
import { csrfField } from "./forms";
import { error as errorIllustration, expired, forbidden, notFound } from "./illustrations";

/** Where a page sits in the sidebar: the account, or a dashboard section. */
export type Place = "account" | Section["key"];

/** A page's parts. */
export interface PageOptions {
  /** The page's title, also its heading unless {@link PageOptions.heading} says otherwise. */
  readonly title: string;
  /** The heading, when it says more than the title, such as "Sign in to Acme" for a page titled "Sign in". */
  readonly heading?: string | undefined;
  /** A sentence under the heading that says what the page is for, or the facts that identify what it shows. */
  readonly description?: string | Html | undefined;
  /** A drawing above the heading, from src/pages/illustrations.ts, for a page that reports an outcome. */
  readonly illustration?: Html | undefined;
  /** What stands beside the heading, such as a user's avatar or an app's tile. */
  readonly lead?: Html | undefined;
  /** What goes under the heading. */
  readonly body: Html;
  /** Buttons at the end of the heading, such as a listing's "Add" or a record's `…` menu. */
  readonly actions?: Html | undefined;
  /** How many records a listing holds, in a pill after the heading. */
  readonly count?: number | undefined;
  /** What follows the heading on its line, such as a record's status badge. */
  readonly badge?: Html | undefined;
  /** Views of the page under the heading, from `tabs()` in src/pages/ui.ts. */
  readonly tabs?: Html | undefined;
  /** A listing's search and filters, under the heading and its tabs. */
  readonly toolbar?: Html | undefined;
  /**
   * The page this one belongs to, such as a user's page to the list. The app shows it as a breadcrumb, the parent then
   * this page's title; a focused page as a link back above the heading.
   */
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

/** Symbolon's logo, the mark in place of the name's S, as `scripts/logo.ts` draws it: its box, the mark, the letters. */
export const LOGO = {
  viewBox: "0 0 488.353 98.65",
  mark: "M68.964 15.253L20.482 15.253L20.482 42.272L48.373 42.272L48.373 53.603L3.164 53.603A38.35 38.35 0 0 1 68.964 15.253ZM7.736 61.447L56.218 61.447L56.218 34.428L28.327 34.428L28.327 23.097L73.536 23.097A38.35 38.35 0 0 1 7.736 61.447Z",
  letters:
    "M120.503 64.38L114.363 77.86L89.683 27.88L83.623 25.92L83.623 24.3L109.563 24.3L109.563 25.95L102.713 27.68L120.503 64.38ZM97.513 98.65Q94.163 98.65 91.973 96.91Q89.783 95.17 89.783 91.89Q89.783 90.37 90.303 89.34Q90.823 88.32 91.623 87.79Q92.413 87.27 93.123 87.27Q93.723 87.27 94.803 87.85Q95.873 88.43 97.463 89.01Q99.053 89.6 101.103 89.6Q103.543 89.6 105.343 88.97Q107.143 88.34 108.613 86.62Q110.073 84.91 111.463 81.7L115.053 73.36L118.123 65.98L131.023 27.4L124.013 25.95L124.013 24.3L141.283 24.3L141.283 25.95L135.173 27.38L114.523 81.93Q112.093 88.3 109.523 91.94Q106.953 95.58 104.023 97.11Q101.093 98.65 97.513 98.65ZM160.813 33.13L160.813 72.57L167.183 74.09L167.183 75.5L142.493 75.5L142.493 74.09L149.073 72.54L149.073 33.88Q148.263 33.25 146.763 32.1Q145.273 30.95 142.233 28.83L142.233 27.78L160.383 22.76L160.813 22.76L160.813 33.13ZM191.493 38.38L191.493 72.57L197.863 74.09L197.863 75.5L173.343 75.5L173.343 74.09L179.753 72.57L179.753 40.15Q179.753 37.24 178.783 35.36Q177.813 33.48 175.813 32.55Q173.803 31.61 170.653 31.61Q167.523 31.61 164.563 32.47Q161.593 33.32 159.373 34.42L158.893 33.15Q162.603 29.98 165.303 28.04Q167.993 26.09 170.103 25.06Q172.213 24.02 174.163 23.66Q176.113 23.3 178.343 23.3Q182.883 23.3 185.793 24.93Q188.693 26.56 190.093 29.89Q191.493 33.23 191.493 38.38ZM222.173 38.38L222.173 72.54L228.743 74.09L228.743 75.5L204.023 75.5L204.023 74.09L210.433 72.57L210.433 40.15Q210.433 37.24 209.463 35.36Q208.493 33.48 206.493 32.55Q204.483 31.61 201.333 31.61Q198.203 31.61 195.243 32.47Q192.273 33.32 190.053 34.42L189.573 33.15Q193.283 29.98 195.983 28.04Q198.673 26.09 200.783 25.06Q202.893 24.02 204.843 23.66Q206.793 23.3 209.023 23.3Q215.833 23.3 219.003 26.97Q222.173 30.64 222.173 38.38ZM239.233 72.35L245.423 71.23L234.893 77.3L234.203 76.91L236.363 64.33L236.363 11.85Q235.713 11.4 234.623 10.63Q233.533 9.85 231.993 8.79Q230.453 7.72 228.503 6.36L228.503 5.43L247.913 1.2L248.623 1.2L248.103 9.98L248.103 63.52Q248.103 66.58 249.533 68.94Q250.953 71.3 253.453 72.62Q255.953 73.95 259.093 73.95Q263.453 73.95 266.533 71.47Q269.623 68.99 271.233 63.96Q272.853 58.92 272.853 51.31Q272.853 44.22 271.283 39.68Q269.723 35.13 266.563 32.96Q263.403 30.79 258.573 30.79Q256.123 30.79 253.883 31.33Q251.633 31.87 249.533 33.09Q247.433 34.3 245.373 36.39L244.773 35.22Q248.083 31.66 250.843 29.33Q253.593 27 255.953 25.65Q258.313 24.31 260.453 23.75Q262.583 23.2 264.663 23.2Q271.103 23.2 275.693 26.12Q280.283 29.05 282.743 34.4Q285.193 39.76 285.193 47.15Q285.193 54.2 283.133 59.67Q281.073 65.15 277.323 68.93Q273.563 72.7 268.443 74.65Q263.313 76.6 257.183 76.6Q254.093 76.6 250.973 76.16Q247.853 75.72 244.893 74.78Q241.923 73.83 239.233 72.35ZM316.493 74.05Q320.823 74.05 323.693 71.44Q326.573 68.83 327.993 63.56Q329.413 58.29 329.413 50.35Q329.413 42.23 328.023 36.78Q326.633 31.32 323.803 28.54Q320.983 25.76 316.673 25.76Q312.343 25.76 309.473 28.37Q306.603 30.98 305.183 36.24Q303.753 41.51 303.753 49.45Q303.753 57.53 305.143 63.01Q306.533 68.49 309.363 71.27Q312.183 74.05 316.493 74.05ZM316.233 76.6Q309.133 76.6 303.443 73.2Q297.763 69.8 294.443 63.78Q291.133 57.75 291.133 49.92Q291.133 42.05 294.573 36.02Q298.013 29.99 303.863 26.59Q309.703 23.2 316.933 23.2Q324.183 23.2 329.853 26.59Q335.513 29.99 338.783 36Q342.043 42.01 342.043 49.88Q342.043 57.75 338.553 63.79Q335.053 69.82 329.193 73.21Q323.333 76.6 316.233 76.6ZM364.503 72.54L371.083 74.09L371.083 75.5L346.183 75.5L346.183 74.09L352.763 72.54L352.763 11.21Q352.113 10.84 350.943 10.19Q349.773 9.53 348.173 8.63Q346.573 7.72 344.623 6.6L344.623 5.55L364.073 1.2L364.503 1.2L364.503 10.34L364.503 72.54ZM400.593 74.05Q404.923 74.05 407.793 71.44Q410.673 68.83 412.093 63.56Q413.513 58.29 413.513 50.35Q413.513 42.23 412.123 36.78Q410.733 31.32 407.903 28.54Q405.083 25.76 400.773 25.76Q396.443 25.76 393.573 28.37Q390.703 30.98 389.283 36.24Q387.853 41.51 387.853 49.45Q387.853 57.53 389.243 63.01Q390.633 68.49 393.463 71.27Q396.283 74.05 400.593 74.05ZM400.333 76.6Q393.233 76.6 387.543 73.2Q381.863 69.8 378.543 63.78Q375.233 57.75 375.233 49.92Q375.233 42.05 378.673 36.02Q382.113 29.99 387.963 26.59Q393.803 23.2 401.033 23.2Q408.283 23.2 413.953 26.59Q419.613 29.99 422.883 36Q426.143 42.01 426.143 49.88Q426.143 57.75 422.653 63.79Q419.153 69.82 413.293 73.21Q407.433 76.6 400.333 76.6ZM449.213 33.23L449.213 72.57L455.683 74.09L455.683 75.5L430.893 75.5L430.893 74.09L437.473 72.54L437.473 33.88Q436.663 33.25 435.163 32.1Q433.673 30.95 430.633 28.83L430.633 27.78L448.783 22.76L449.213 22.76L449.213 33.23ZM463.513 74.09L470.023 72.57L470.023 40.92Q470.023 37.76 468.953 35.7Q467.893 33.63 465.723 32.62Q463.553 31.61 460.123 31.61Q456.633 31.61 453.423 32.56Q450.203 33.51 447.813 34.67L447.293 33.66Q451.183 30.36 454.023 28.31Q456.863 26.25 459.103 25.17Q461.343 24.08 463.403 23.69Q465.463 23.3 467.863 23.3Q475.083 23.3 478.423 27.2Q481.763 31.1 481.763 39.25L481.763 72.54L488.333 74.09L488.333 75.5L463.513 75.5L463.513 74.09Z",
  /** The small mark, for 24 px and below, whose wider gap stays open at 16 px, in a 44-unit box. */
  smallMark:
    "M36.552 5.5L8.5 5.5L8.5 25.5L28.5 25.5L28.5 31.5L2.157 31.5A22 22 0 0 1 36.552 5.5ZM7.448 38.5L35.5 38.5L35.5 18.5L15.5 18.5L15.5 12.5L41.843 12.5A22 22 0 0 1 7.448 38.5Z",
} as const;

/** Whether the instance shows Symbolon's own logo: its operator has given it no name, accent or logo. */
function isUnbranded(context: Context): boolean {
  const { name, accent, logo } = context.branding;
  return logo === undefined && name === DEFAULT_NAME && accent === undefined;
}

/**
 * The instance's name with its logo. An instance its operator has not branded shows Symbolon's logo; one with a name
 * or an accent but no logo shows the name after its initial on the accent, so Symbolon's mark never sits beside an
 * operator's name or in an operator's color (docs/guidelines/brand.md#misuse).
 *
 * @param context - The request.
 * @returns The link to the start page.
 */
function brand(context: Context): Html {
  const { name } = context.branding;
  if (isUnbranded(context)) {
    return html`
      <a class="brand" href="/">
        <svg class="brand-logotype" viewBox="${LOGO.viewBox}" role="img" aria-label="${name}">
          <path class="brand-logotype-mark" d="${LOGO.mark}" />
          <path d="${LOGO.letters}" />
        </svg>
      </a>
    `;
  }
  return html`
    <a class="brand" href="/">
      ${
        context.branding.logo === undefined
          ? html`
              <span class="brand-initial" aria-hidden="true">${firstCharacter(name)}</span>
            `
          : html`
              <img class="brand-logo" src="${logoPath(context.branding.logo)}" alt="" />
            `
      }
      <span class="brand-name">${name}</span>
    </a>
  `;
}

/**
 * The instance in the account button, as a workspace in Linear's: a 20 px mark, then its name. The mark is the
 * operator's logo, or their name's initial on the accent; an unbranded instance shows Symbolon's app icon, the small
 * mark on its ink plate, which the brand draws for 24 px and below (docs/guidelines/brand.md#app-icon-and-favicon).
 */
function brandLine(context: Context): Html {
  const { name, logo } = context.branding;
  return html`
    ${
      isUnbranded(context)
        ? html`
            <span class="account-button-mark account-button-icon" aria-hidden="true">
              <svg viewBox="0 0 44 44"><path d="${LOGO.smallMark}" /></svg>
            </span>
          `
        : logo === undefined
          ? html`
              <span class="account-button-mark brand-initial" aria-hidden="true">${firstCharacter(name)}</span>
            `
          : html`
              <img class="account-button-mark account-button-logo" src="${logoPath(logo)}" alt="" />
            `
    }
    <span class="account-button-name">${name}</span>
  `;
}

/**
 * The instance as a square mark, such as at one end of the consent page's link between an app and the instance:
 * Symbolon's mark alone when unbranded, otherwise the operator's logo or their name's initial on the accent.
 *
 * @param context - The request.
 * @returns The markup, hidden from screen readers; the text beside it names the instance.
 */
export function instanceMark(context: Context): Html {
  const { name, logo } = context.branding;
  if (isUnbranded(context)) {
    // The mark's circle is centered at (38.35, 38.35) with that radius.
    return html`
      <span class="instance-mark" aria-hidden="true">
        <svg class="instance-mark-symbol" viewBox="0 0 76.7 76.7"><path d="${LOGO.mark}" /></svg>
      </span>
    `;
  }
  return html`
    <span class="instance-mark" aria-hidden="true">
      ${
        logo === undefined
          ? html`
              <span class="brand-initial instance-mark-initial">${firstCharacter(name)}</span>
            `
          : html`
              <img class="instance-mark-logo" src="${logoPath(logo)}" alt="" />
            `
      }
    </span>
  `;
}

/** The first character a reader sees, kept whole when it is several code points, such as a flag. */
export function firstCharacter(text: string): string {
  return (
    new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)[Symbol.iterator]().next().value?.segment ??
    ""
  );
}

/** How many tints {@link avatar} picks from, as `avatar-tint-0` to `avatar-tint-7`. */
const AVATAR_TINTS = 8;

const AVATAR_SIZES = { xs: "avatar-xs", md: "avatar-md", lg: "avatar-lg" } as const;

/**
 * A person's initial in a circle, tinted by their id so the same person keeps the same color on every page.
 *
 * @param id - What picks the tint, such as the user's id.
 * @param name - The name or email the initial comes from.
 * @param size - `xs` (20 px) beside a name in a line, 28 px by default, `md` (40 px) in a menu's header, `lg` (64 px)
 *   in a detail page's header.
 * @returns The markup, hidden from screen readers, which read the name beside it.
 *
 * @example
 * ```ts
 * html`<span class="identity">${avatar(user.id, user.name || user.email)} ${user.email}</span>`;
 * ```
 */
export function avatar(id: string, name: string, size?: "xs" | "md" | "lg"): Html {
  let hash = 0;
  for (const character of id) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return html`
    <span
      class="avatar avatar-tint-${hash % AVATAR_TINTS} ${size === undefined ? "" : AVATAR_SIZES[size]}"
      aria-hidden="true"
    >
      ${firstCharacter(name)}
    </span>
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

/**
 * The menu of who is signed in: their name and email, their account, and signing out. Its triggers are the account
 * button at the top of the sidebar and the avatar in the top bar.
 */
function accountMenu(context: Context): Html {
  const { t, signedIn } = context;
  if (signedIn === undefined) {
    return html``;
  }
  const { user } = signedIn;
  return html`
    <div class="menu account-menu" id="account-menu" popover data-menu>
      <div class="menu-header account-menu-header">
        ${avatar(user.id, user.name || user.email, "md")}
        <span class="account-menu-text">
          ${
            user.name !== "" &&
            html`
              <span class="account-menu-name">${user.name}</span>
            `
          }
          <span class="account-menu-email">${user.email}</span>
        </span>
      </div>
      <hr class="menu-separator" />
      <a
        class="menu-item"
        href="/"
        ${
          context.url.pathname === "/" &&
          html`
            aria-current="page"
          `
        }
      >
        <i class="ic-phosphor-user-circle" aria-hidden="true"></i>
        <span>${t("account.title")}</span>
      </a>
      <hr class="menu-separator" />
      <form class="menu-form" method="post" action="/signout">
        ${csrfField(context)}
        <button class="menu-item" type="submit">
          <i class="ic-phosphor-sign-out" aria-hidden="true"></i>
          <span>${t("common.signOut")}</span>
        </button>
      </form>
    </div>
  `;
}

/** The avatar that opens the account menu, in the top bar; marked while the account page is open. */
function accountAvatarButton(context: Context, isCurrent: boolean): Html {
  const { t, signedIn } = context;
  if (signedIn === undefined) {
    return html``;
  }
  const { user } = signedIn;
  return html`
    <button
      class="avatar-button${isCurrent ? " avatar-button-current" : ""}"
      type="button"
      popovertarget="account-menu"
      aria-label="${t("common.accountMenu")}"
    >
      ${avatar(user.id, user.name || user.email)}
    </button>
  `;
}

/**
 * The dashboard's sections, for a user whose roles let them see any. The navigation is a popover, so a narrow window
 * opens it from the top bar's menu button as a sheet without a script; a wide one shows it in place as the sidebar.
 *
 * The account button at its top opens the account menu. On the account page it is the current place, and the
 * sections' pill moves onto it, so an admin there still sees where they are without a second "Your account" entry.
 * The sheet adds what the top bar showed: the brand with a close button at its top, and who is signed in at its foot.
 */
function sidebar(context: Context, place: Place | undefined, sections: readonly Section[]): Html {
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
          (href === context.url.pathname
            ? html`
                aria-current="page"
              `
            : html`
                aria-current="true"
              `)
        }
      >
        ${
          key === place &&
          html`
            <span class="nav-pill" aria-hidden="true"></span>
          `
        }
        <i class="${icon}" aria-hidden="true"></i>
        <span>${label}</span>
      </a>
    </li>
  `;
  const isAccount = place === "account";
  return html`
    <aside class="sidebar compact">
      <div class="sidebar-menu" id="sidebar-menu" popover>
        <div class="sheet-head">
          ${brand(context)}
          <button
            class="btn secondary ghost icon sheet-close"
            type="button"
            popovertarget="sidebar-menu"
            popovertargetaction="hide"
            aria-label="${t("common.close")}"
          >
            <i class="ic-phosphor-x" aria-hidden="true"></i>
          </button>
        </div>
        <button
          class="account-button${isAccount ? " account-button-current" : ""}"
          type="button"
          popovertarget="account-menu"
          aria-label="${t("common.accountMenu")}"
        >
          ${
            isAccount &&
            html`
              <span class="nav-pill" aria-hidden="true"></span>
            `
          }
          ${brandLine(context)}
          <i class="account-button-caret ic-phosphor-caret-up-down" aria-hidden="true"></i>
        </button>
        <nav class="nav" aria-label="${t("common.navigation")}">
          <div class="nav-section" role="group" aria-labelledby="nav-admin">
            <p class="nav-heading" id="nav-admin">${t("admin.nav")}</p>
            <ul class="nav-group">
              ${sections.map((section) =>
                item(section.key, section.path, SECTION_ICONS[section.key], t(`admin.section.${section.key}`)),
              )}
            </ul>
          </div>
        </nav>
        <button
          class="sheet-account${isAccount ? " sheet-account-current" : ""}"
          type="button"
          popovertarget="account-menu"
          aria-label="${t("common.accountMenu")}"
        >
          ${avatar(user.id, user.name || user.email)}
          <span class="sheet-account-text">
            <span class="sheet-account-name">${user.name || user.email}</span>
            ${
              user.name !== "" &&
              html`
                <span class="sheet-account-email">${user.email}</span>
              `
            }
          </span>
          <i class="account-button-caret ic-phosphor-caret-up-down" aria-hidden="true"></i>
        </button>
      </div>
    </aside>
  `;
}

/** The bar along the top: on a narrow window for the dashboard, at every width for an account without one. */
function topbar(context: Context, hasNav: boolean, place: Place | undefined): Html {
  const { t } = context;
  return html`
    <header class="topbar compact">
      ${
        hasNav &&
        html`
          <button
            class="btn secondary ghost icon menu-button"
            type="button"
            popovertarget="sidebar-menu"
            aria-label="${t("common.menu")}"
          >
            <i class="ic-phosphor-list" aria-hidden="true"></i>
          </button>
        `
      }
      ${brand(context)} ${accountAvatarButton(context, place === "account")}
    </header>
  `;
}

function breadcrumb(context: Context, back: { readonly href: string; readonly label: string }, current: string): Html {
  return html`
    <nav class="breadcrumb" aria-label="${context.t("common.breadcrumb")}">
      <ol>
        <li><a href="${back.href}">${back.label}</a></li>
        <li>
          <i class="breadcrumb-separator ic-phosphor-caret-right" aria-hidden="true"></i>
          <span aria-current="page">${current}</span>
        </li>
      </ol>
    </nav>
  `;
}

function header(context: Context, options: PageOptions, isFocused: boolean): Html {
  const title = options.heading ?? options.title;
  return html`
    <header class="page-header">
      ${
        options.back !== undefined &&
        (isFocused
          ? html`
              <a class="crumb" href="${options.back.href}">
                <i class="ic-phosphor-arrow-left" aria-hidden="true"></i>
                ${options.back.label}
              </a>
            `
          : breadcrumb(context, options.back, options.title))
      }
      ${
        options.illustration !== undefined &&
        html`
          <div class="page-illustration">${options.illustration}</div>
        `
      }
      <div class="page-header-main">
        ${
          options.lead !== undefined &&
          html`
            <div class="page-header-lead">${options.lead}</div>
          `
        }
        <div class="page-header-text">
          <div class="page-title-line">
            <h1 class="text-title">${title}</h1>
            ${
              options.count !== undefined &&
              html`
                <span class="title-count">${options.count}</span>
              `
            }
            ${options.badge}
          </div>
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
            <div class="page-actions${isFocused ? "" : " compact"}">${options.actions}</div>
          `
        }
      </div>
      ${options.tabs}
      ${
        options.toolbar !== undefined &&
        html`
          <div class="toolbar compact">${options.toolbar}</div>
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
    <section class="page-group" aria-labelledby="${id}">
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
 * The app's sidebar holds the dashboard's sections, under an account button that opens a menu with the user's
 * account and signing out. A user who may see no section gets no sidebar: a bar along the top with the brand and the
 * account menu, over the frame.
 *
 * @param context - The request.
 * @param options - The page.
 * @returns The response, `no-store`.
 */
export function page(context: Context, options: PageOptions): Response {
  const { t, signedIn, branding } = context;
  const isFocused = options.isFocused ?? signedIn === undefined;
  const content = html`
    ${header(context, options, isFocused)}
    <div class="page-body">${options.body}</div>
  `;
  const sections = SECTIONS.filter((section) => context.permissions.has(section.permission));
  const hasNav = sections.length > 0;
  const layout = isFocused
    ? html`
        <main id="main" class="focus">
          ${brand(context)}
          <div class="sheet ${options.isWide === true ? "sheet-wide" : ""}">${content}</div>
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
                <span class="focus-account">
                  ${avatar(signedIn.user.id, signedIn.user.name || signedIn.user.email, "xs")}
                  <span class="focus-account-email">${signedIn.user.email}</span>
                </span>
                <button class="btn secondary ghost sm" type="submit">
                  <i class="btn-icon ic-phosphor-sign-out" aria-hidden="true"></i>
                  <span>${t("common.signOut")}</span>
                </button>
              </form>
            `
          }
        </main>
      `
    : html`
        <div class="shell ${hasNav ? "" : "shell-solo"}">
          ${topbar(context, hasNav, options.place)} ${hasNav && sidebar(context, options.place, sections)}
          ${accountMenu(context)}
          <main id="main" class="frame">
            <div class="frame-content ${options.isWide === true ? "" : "frame-narrow"}">${content}</div>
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
        <script type="module" src="${SCRIPT_PATH}"></script>
        ${
          branding.accent !== undefined &&
          html`
            <link rel="stylesheet" href="${accentPath(branding.accent)}" />
          `
        }
      </head>
      <body
        data-text-show-password="${t("common.showPassword")}"
        data-text-caps-lock="${t("common.capsLock")}"
        data-text-saved="${t("common.savedButton")}"
      >
        <a class="skip-link" href="#main">${t("common.skipToContent")}</a>
        ${layout}
        <div class="toaster" role="status" data-toaster></div>
        <div class="visually-hidden" aria-live="polite" data-announcer></div>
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
 * A page that only says why the request failed, with a drawing that fits: a compass for a missing page, a lock for a
 * refusal, an hourglass for something that expired or must wait, a cloud for anything else.
 *
 * Every one ends with a way on: by default to the account for someone signed in, or to signing in for anyone else.
 *
 * @param context - The request.
 * @param status - The status code.
 * @param message - What to tell the user.
 * @param title - Its heading; by default one that fits the status, such as "Page not found" for a 404.
 * @param options - A drawing in place of the one the status picks, and the buttons in place of the default one, the
 *   main one last.
 * @returns The response.
 */
export function errorPage(
  context: Context,
  status: number,
  message: string,
  title?: string,
  options?: { readonly illustration?: Html | undefined; readonly actions?: Html | undefined },
): Response {
  const { t } = context;
  const heading =
    title ??
    (status === 404
      ? t("error.notFoundTitle")
      : status === 403
        ? t("error.forbiddenTitle")
        : status === 429
          ? t("error.laterTitle")
          : t("error.title"));
  const isExpired = status === 429 || title === t("error.expiredTitle") || title === t("error.formExpiredTitle");
  const illustration =
    options?.illustration ??
    (isExpired ? expired() : status === 404 ? notFound() : status === 403 ? forbidden() : errorIllustration());
  // "/" is the account for someone signed in, and sends anyone else to sign in. A path no route matches is answered
  // before the session is read, so its page cannot tell, and offers the start page to both.
  const actions =
    options?.actions ??
    (status === 404 && context.signedIn === undefined
      ? html`
          <a class="btn primary" href="/">
            <i class="btn-icon ic-phosphor-house" aria-hidden="true"></i>
            <span>${t("error.home")}</span>
          </a>
        `
      : context.signedIn === undefined
        ? html`
            <a class="btn primary" href="/login">
              <i class="btn-icon ic-phosphor-sign-in" aria-hidden="true"></i>
              <span>${t("error.signIn")}</span>
            </a>
          `
        : html`
            <a class="btn secondary" href="/">
              <i class="btn-icon ic-phosphor-user-circle" aria-hidden="true"></i>
              <span>${t("error.account")}</span>
            </a>
          `);
  return page(context, {
    title: heading,
    illustration,
    body: outcome(message, actions),
    status,
  });
}

/**
 * The body of a page that reports an outcome under its drawing, such as "Check your email" or "Password set": the
 * sentence that says what happened, a quieter one on what to do, and the buttons that go on from there.
 *
 * @param message - What happened.
 * @param actions - The buttons, the main one last; each takes an equal share of the width.
 * @param note - A quieter line under the message, such as where to look for an email.
 * @returns The markup.
 *
 * @example
 * ```ts
 * page(context, { title: t("setPassword.doneTitle"), illustration: success(), isFocused: true,
 *   body: outcome(t("setPassword.done"), html`<a class="btn primary" href="/login">${t("login.submit")}</a>`) });
 * ```
 */
export function outcome(message: string | Html, actions?: Html, note?: string | Html): Html {
  return html`
    <div class="outcome">
      <p class="text-body outcome-text">${message}</p>
      ${
        note !== undefined &&
        html`
          <p class="hint outcome-note">${note}</p>
        `
      }
    </div>
    ${
      actions !== undefined &&
      html`
        <div class="form-actions fill outcome-actions">${actions}</div>
      `
    }
  `;
}
