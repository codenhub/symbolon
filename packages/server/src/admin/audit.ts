import type { AuditEntry } from "@symbolon/core";

import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { adminPage, formatTime, PAGE_SIZE, pageNumber, pager, table } from "./layout";

const MAX_FILTER_LENGTH = 64;

// A filter as typed, when it could name an action or an id; anything else is ignored rather than searched for.
function filter(context: Context, name: string, pattern: RegExp): string | undefined {
  const value = (context.url.searchParams.get(name) ?? "").trim();
  return value !== "" && value.length <= MAX_FILTER_LENGTH && pattern.test(value) ? value : undefined;
}

function details(entry: AuditEntry): string {
  return Object.entries(entry.details ?? {})
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
    .join("; ");
}

/** `/admin/audit`: the audit log, newest first, by action or by the user, app or role it names. */
export const auditRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/admin/audit",
    access: { permission: "audit:read" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const action = filter(context, "action", /^[a-z0-9_.]+$/);
      const subject = filter(context, "subject", /^[A-Za-z0-9_.:-]+$/);
      const pageIndex = pageNumber(context);
      const found = await store.audit.list({
        action,
        subjectId: subject,
        limit: PAGE_SIZE,
        offset: (pageIndex - 1) * PAGE_SIZE,
      });
      // Actors are named by email to those who may see users, and by id to everyone else.
      const showEmails = context.permissions.has("users:read");
      const actorIds = [
        ...new Set(found.items.flatMap((entry) => (entry.actor.type === "user" ? [entry.actor.id] : []))),
      ];
      const emails = new Map<string, string>();
      if (showEmails) {
        const users = await Promise.all(actorIds.map((id) => store.users.findById(id)));
        for (const credentials of users) {
          if (credentials !== undefined) {
            emails.set(credentials.user.id, credentials.user.email);
          }
        }
      }
      const actor = (entry: AuditEntry): Html | string => {
        if (entry.actor.type !== "user") {
          return t(`audit.actors.${entry.actor.type}`);
        }
        const { id } = entry.actor;
        return html`
          <a href="/admin/audit?subject=${id}">${emails.get(id) ?? id}</a>
        `;
      };
      const rows = found.items.map(
        (entry) => html`
          <tr>
            <td class="cell-nowrap">${formatTime(context, entry.at)}</td>
            <td class="cell-nowrap">
              <a href="/admin/audit?action=${entry.action}"><code class="code">${entry.action}</code></a>
            </td>
            <td>${actor(entry)}</td>
            <td>
              ${
                entry.targetId === undefined
                  ? (entry.targetType ?? "")
                  : html`
                      ${entry.targetType ?? ""}
                      <a href="/admin/audit?subject=${entry.targetId}"><code class="code">${entry.targetId}</code></a>
                    `
              }
            </td>
            <td class="hint">${entry.ip ?? ""}</td>
            <td class="hint">${details(entry)}</td>
          </tr>
        `,
      );
      const isFiltered = action !== undefined || subject !== undefined;
      return adminPage(context, {
        title: t("audit.title"),
        description: t("audit.summary"),
        section: "audit",
        body: html`
          <form class="toolbar" method="get" action="/admin/audit" role="search">
            <label class="visually-hidden" for="field-action">${t("audit.action")}</label>
            <input
              class="ipt"
              id="field-action"
              name="action"
              type="search"
              value="${action ?? ""}"
              maxlength="${MAX_FILTER_LENGTH}"
              placeholder="${t("audit.actionPlaceholder")}"
            />
            <label class="visually-hidden" for="field-subject">${t("audit.subject")}</label>
            <input
              class="ipt"
              id="field-subject"
              name="subject"
              type="search"
              value="${subject ?? ""}"
              maxlength="${MAX_FILTER_LENGTH}"
              placeholder="${t("audit.subjectPlaceholder")}"
            />
            <button class="btn secondary" type="submit">${t("audit.filter")}</button>
            ${
              isFiltered &&
              html`
                <a class="btn secondary ghost" href="/admin/audit">${t("audit.clear")}</a>
              `
            }
          </form>
          ${table(
            t("audit.title"),
            [t("audit.when"), t("audit.action"), t("audit.by"), t("audit.target"), t("audit.ip"), t("audit.details")],
            rows,
            isFiltered ? t("audit.noMatch") : t("audit.none"),
          )}
          ${pager(context, found.total)}
        `,
      });
    },
  },
];
