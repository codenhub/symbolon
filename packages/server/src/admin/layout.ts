import { randomId, StoreError, type AuditEntry, type Role } from "@symbolon/core";

import { formAlert } from "../pages/forms";
import { errorPage, page, type PageOptions } from "../pages/layout";
import type { SignedIn } from "../sessions";
import type { Context } from "../web/context";
import { html, type Html } from "../web/html";
import type { Section } from "./sections";

/** How many rows a listing shows at a time. */
export const PAGE_SIZE = 50;

/** The messages a page shows after a change redirected to it, by the `done` parameter. */
const NOTICES = [
  "created",
  "saved",
  "deleted",
  "enabled",
  "disabled",
  "sessionsEnded",
  "secretRevoked",
  "consentRevoked",
  "rotationStarted",
  "mfaRemoved",
  "testSent",
  "invited",
  "invitationRevoked",
] as const;

/** A message {@link adminPage} shows above the content. */
export type Notice = (typeof NOTICES)[number];

/** A dashboard page's parts. */
export interface AdminPageOptions {
  readonly title: string;
  /** A sentence under the heading that says what the page is for, or the facts that identify what it shows. */
  readonly description?: PageOptions["description"];
  /** What stands beside the heading, such as a user's avatar. */
  readonly lead?: Html | undefined;
  /** The section the page belongs to, marked in the navigation. */
  readonly section: Section["key"];
  readonly body: Html;
  /** Buttons at the end of the heading, such as a listing's "Add". */
  readonly actions?: Html | undefined;
  /** A link above the heading to the page this one belongs to. */
  readonly back?: PageOptions["back"];
  /**
   * Whether the content takes the frame's width, as listings need. Defaults to true, so a page of forms passes
   * false for the narrower reading column.
   */
  readonly isWide?: boolean | undefined;
  readonly status?: number | undefined;
  /** An error about the whole form, above it. */
  readonly alert?: string | undefined;
}

/**
 * The signed-in user of a dashboard route, whose access the handler already checked.
 *
 * @param context - The request.
 * @returns The session and user.
 */
export function admin(context: Context): SignedIn {
  if (context.signedIn === undefined) {
    throw new Error("A dashboard route was reached without a session.");
  }
  return context.signedIn;
}

/**
 * An audit entry for an action the signed-in user took.
 *
 * @param context - The request.
 * @param action - What happened, such as `user.created`.
 * @param target - What it acted on.
 * @param details - Non-secret detail.
 * @returns The entry.
 */
export function auditBy(
  context: Context,
  action: string,
  target: { readonly type: string; readonly id: string },
  details?: AuditEntry["details"],
): AuditEntry {
  return {
    id: randomId(),
    at: context.now,
    action,
    actor: { type: "user", id: admin(context).user.id },
    targetType: target.type,
    targetId: target.id,
    ip: context.ip,
    ...(details === undefined ? {} : { details }),
  };
}

/**
 * Renders a dashboard page in the app's frame, with its section marked in the sidebar and the notice a change left
 * above the content.
 *
 * @param context - The request.
 * @param options - The page.
 * @returns The response.
 */
export function adminPage(context: Context, options: AdminPageOptions): Response {
  const { t } = context;
  const done = context.url.searchParams.get("done");
  const notice = NOTICES.find((key) => key === done);
  return page(context, {
    title: options.title,
    description: options.description,
    lead: options.lead,
    actions: options.actions,
    back: options.back,
    status: options.status,
    place: options.section,
    isWide: options.isWide ?? true,
    body: html`
      ${
        notice !== undefined &&
        html`
          <div class="flash" role="status">
            <p class="alert success">
              <i class="ic-phosphor-check-circle" aria-hidden="true"></i>
              ${t(`notice.${notice}`)}
            </p>
          </div>
        `
      }
      ${formAlert(options.alert)} ${options.body}
    `,
  });
}

/**
 * A time, in the page's language and in UTC, so every admin reads the same time.
 *
 * @param context - The request, for its language.
 * @param seconds - Seconds since the Unix epoch.
 * @returns The text.
 */
export function formatTime(context: Context, seconds: number): string {
  return `${new Intl.DateTimeFormat(context.locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(seconds * 1000)} UTC`;
}

/**
 * A time as {@link formatTime} writes it, which the page's script shows to the reader as how long ago it was, or in
 * the reader's own time zone, keeping the UTC time in its title.
 *
 * @param context - The request, for its language.
 * @param seconds - Seconds since the Unix epoch.
 * @returns The markup.
 */
export function time(context: Context, seconds: number): Html {
  const text = formatTime(context, seconds);
  return html`
    <time datetime="${new Date(seconds * 1000).toISOString()}" title="${text}" data-local>${text}</time>
  `;
}

/**
 * The page a listing shows, from its `page` parameter.
 *
 * @param context - The request.
 * @returns The page number, from 1.
 */
export function pageNumber(context: Context): number {
  const value = Number(context.url.searchParams.get("page") ?? "1");
  return Number.isSafeInteger(value) && value >= 1 && value <= 100_000 ? value : 1;
}

/**
 * Links to the previous and the next page of a listing, keeping its other parameters.
 *
 * @param context - The request.
 * @param total - How many rows match, across every page.
 * @returns The markup, or nothing when everything fits on one page.
 */
export function pager(context: Context, total: number): Html {
  const { t } = context;
  const current = pageNumber(context);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages === 1 && current === 1) {
    return html``;
  }
  const link = (number: number): string => {
    const params = new URLSearchParams(context.url.searchParams);
    params.delete("done");
    params.set("page", String(number));
    return `${context.url.pathname}?${params}`;
  };
  return html`
    <nav class="cluster between" aria-label="${t("admin.pages")}">
      ${
        current > 1
          ? html`
              <a class="btn secondary sm" href="${link(current - 1)}">${t("admin.previous")}</a>
            `
          : html`
              <span></span>
            `
      }
      <span class="text-body hint">${t("admin.pageOf", { page: current, pages })}</span>
      ${
        current < pages
          ? html`
              <a class="btn secondary sm" href="${link(current + 1)}">${t("admin.next")}</a>
            `
          : html`
              <span></span>
            `
      }
    </nav>
  `;
}

/**
 * A column heading of {@link table}, with the class its cells share, such as `col-optional` for a column a narrow
 * screen leaves out.
 */
export interface Column {
  readonly label: string;
  readonly class: string;
}

/** How many tints {@link avatar} picks from, as `avatar-tint-0` to `avatar-tint-7`. */
const AVATAR_TINTS = 8;

/**
 * A person's initial in a circle, tinted by their id so the same person keeps the same color on every page.
 *
 * @param id - What picks the tint, such as the user's id.
 * @param name - The name or email the initial comes from.
 * @param size - `lg` for a page's heading.
 * @returns The markup, hidden from screen readers, which read the name beside it.
 */
export function avatar(id: string, name: string, size?: "lg"): Html {
  let hash = 0;
  for (const character of id) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) % 1_000_003;
  }
  const initial =
    new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(name)[Symbol.iterator]().next().value?.segment ??
    "";
  return html`
    <span class="avatar avatar-tint-${hash % AVATAR_TINTS} ${size === "lg" ? "avatar-lg" : ""}" aria-hidden="true">
      ${initial}
    </span>
  `;
}

/**
 * A table of rows, scrolling sideways on a narrow screen.
 *
 * @param caption - What the table lists, for screen readers.
 * @param headers - The column headings.
 * @param rows - The rows' cells.
 * @param empty - What to say when there is no row.
 * @returns The markup.
 */
export function table(
  caption: string,
  headers: readonly (string | Column)[],
  rows: readonly Html[],
  empty: string,
): Html {
  if (rows.length === 0) {
    return html`
      <div class="empty">
        <i class="ic-phosphor-tray" aria-hidden="true"></i>
        <p class="text-body">${empty}</p>
      </div>
    `;
  }
  return html`
    <div class="table-wrap" tabindex="0" role="region" aria-label="${caption}">
      <table class="data-table ruled">
        <caption class="visually-hidden">${caption}</caption>
        <thead>
          <tr>
            ${headers.map((header) =>
              typeof header === "string"
                ? html`
                    <th scope="col">${header}</th>
                  `
                : html`
                    <th class="${header.class}" scope="col">${header.label}</th>
                  `,
            )}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

/**
 * The roles of the signed-in user, which bound what they may grant.
 *
 * @param context - The request.
 * @returns The roles.
 */
export async function actorRoles(context: Context): Promise<readonly Role[]> {
  return context.services.store.users.rolesOf(admin(context).user.id);
}

/**
 * The page for a record that does not exist.
 *
 * @param context - The request.
 * @returns A 404 page.
 */
export function notFound(context: Context): Response {
  return errorPage(context, 404, context.t("error.notFound"));
}

/**
 * The page for an action the signed-in user may not take on this record, such as on someone with more access.
 *
 * @param context - The request.
 * @returns A 403 page.
 */
export function forbidden(context: Context): Response {
  return errorPage(context, 403, context.t("error.forbidden"));
}

/**
 * The code of a store error a form can explain, such as a name already taken.
 *
 * @param error - What the store threw.
 * @returns The code.
 * @throws The error itself, when it is not a {@link StoreError}.
 */
export function storeError(error: unknown): StoreError["code"] {
  if (error instanceof StoreError) {
    return error.code;
  }
  throw error;
}
