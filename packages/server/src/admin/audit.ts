import type { AuditEntry } from "@symbolon/core";

import { en } from "../i18n/en";
import { searchField } from "../pages/forms";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { adminPage, PAGE_SIZE, pageNumber, pager, time } from "./layout";
import { phrase } from "./phrase";
import { roleName } from "./roles";

const MAX_FILTER_LENGTH = 64;

// A filter as typed, when it could name an action or an id; anything else is ignored rather than searched for.
function filter(context: Context, name: string, pattern: RegExp): string | undefined {
  const value = (context.url.searchParams.get(name) ?? "").trim();
  return value !== "" && value.length <= MAX_FILTER_LENGTH && pattern.test(value) ? value : undefined;
}

function details(entry: AuditEntry): string {
  return Object.entries(entry.details ?? {})
    .filter(([, value]) => value !== "" && !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
    .join("; ");
}

type ActionKey = `audit.actions.${string}`;

// The sentence key of an action the dictionaries describe, or `undefined` for one they don't, which shows its code.
function actionKey(action: string): ActionKey | undefined {
  const [group = "", name = "", ...rest] = action.split(".");
  const sentences: Readonly<Record<string, Readonly<Record<string, string>> | undefined>> = en.audit.actions;
  return rest.length === 0 && Object.hasOwn(sentences, group) && Object.hasOwn(sentences[group] ?? {}, name)
    ? `audit.actions.${group}.${name}`
    : undefined;
}

// What an entry is about, at a glance: a warning for what failed or was refused, otherwise the kind of thing.
const FAILURES = new Set(["user.sign_in_failed", "user.mfa_failed", "oidc.token_replayed", "rate_limit.reached"]);
const ICONS: Readonly<Record<string, string>> = {
  "user.signed_in": "ic-phosphor-sign-in",
  "user.signed_out": "ic-phosphor-sign-out",
  "user.sessions_ended": "ic-phosphor-sign-out",
  "user.other_sessions_ended": "ic-phosphor-sign-out",
  "session.ended": "ic-phosphor-sign-out",
  "user.created": "ic-phosphor-user-plus",
  "user.registered": "ic-phosphor-user-plus",
  "user.invited": "ic-phosphor-user-plus",
  "user.deleted": "ic-phosphor-user-minus",
  user: "ic-phosphor-user",
  app: "ic-phosphor-squares-four",
  consent: "ic-phosphor-handshake",
  role: "ic-phosphor-identification-badge",
  signing_key: "ic-phosphor-key",
  settings: "ic-phosphor-gear-six",
  setup: "ic-phosphor-gear-six",
};

function icon(action: string): Html {
  if (FAILURES.has(action)) {
    return html`
      <i class="ic-phosphor-warning-circle activity-icon warning" aria-hidden="true"></i>
    `;
  }
  const name = ICONS[action] ?? ICONS[action.split(".")[0] ?? ""] ?? "ic-phosphor-dot-outline";
  return html`
    <i class="${name} activity-icon" aria-hidden="true"></i>
  `;
}

// An id nobody could name, cut short on screen; the whole id is in its title and in the filter it links to.
function idLink(id: string): Html {
  return html`
    <a class="activity-id" href="/admin/audit?subject=${id}" title="${id}"><code class="code">${id}</code></a>
  `;
}

/**
 * The names of the users, apps and roles a page of entries mentions, each looked up once, and only for an admin who
 * may see that kind of thing; everyone else sees ids.
 */
async function names(context: Context, entries: readonly AuditEntry[]): Promise<ReadonlyMap<string, string>> {
  const { store } = context.services;
  const { permissions } = context;
  const ids = (type: string) => [
    ...new Set(
      entries.flatMap((entry) => [
        ...(type === "user" && entry.actor.type === "user" ? [entry.actor.id] : []),
        ...(entry.targetType === type && entry.targetId !== undefined ? [entry.targetId] : []),
      ]),
    ),
  ];
  const userIds = permissions.has("users:read") ? ids("user") : [];
  const appIds = permissions.has("apps:read") ? ids("app") : [];
  const roleIds = permissions.has("roles:read") ? ids("role") : [];
  const [users, apps, roles] = await Promise.all([
    Promise.all(userIds.map((id) => store.users.findById(id))),
    appIds.length === 0 ? [] : store.apps.list(),
    roleIds.length === 0 ? [] : store.roles.list(),
  ]);
  const found = new Map<string, string>();
  for (const credentials of users) {
    if (credentials !== undefined) {
      found.set(`user:${credentials.user.id}`, credentials.user.name || credentials.user.email);
    }
  }
  for (const app of apps) {
    found.set(`app:${app.clientId}`, app.name);
  }
  for (const role of roles) {
    found.set(`role:${role.id}`, roleName(context, role));
  }
  return found;
}

function entryItem(context: Context, entry: AuditEntry, known: ReadonlyMap<string, string>): Html {
  const { t } = context;
  const { actor } = entry;
  const named = (type: string, id: string): Html => {
    const name = known.get(`${type}:${id}`);
    return name === undefined
      ? idLink(id)
      : html`
          <a class="activity-name" href="/admin/audit?subject=${id}" title="${id}">${name}</a>
        `;
  };
  const actorMarkup =
    actor.type === "user"
      ? named("user", actor.id)
      : html`
          <span class="activity-name">${t(`audit.actors.${actor.type}`)}</span>
        `;
  const targetMarkup =
    entry.targetId === undefined ? t("audit.unknownTarget") : named(entry.targetType ?? "", entry.targetId);
  const key = actionKey(entry.action);
  const sentence =
    key === undefined
      ? {
          markup: html`
            ${actorMarkup}
            <code class="code">${entry.action}</code>
            ${entry.targetId !== undefined && targetMarkup}
          `,
          used: new Set(["actor", "target"]),
        }
      : phrase((values) => t(key as Parameters<typeof t>[0], values), { actor: actorMarkup, target: targetMarkup });
  // Who did it, when the sentence names only what it was done to, and someone other than that user did it.
  const showsActor =
    !sentence.used.has("actor") && (actor.type === "system" || (actor.type === "user" && actor.id !== entry.targetId));
  const detail = details(entry);
  return html`
    <li class="activity-item">
      ${icon(entry.action)}
      <div class="activity-main">
        <p class="activity-text">${sentence.markup}</p>
        <p class="activity-meta">
          ${
            showsActor &&
            html`
              <span>
                ${phrase((values) => t("audit.byActor", { actor: values["actor"] ?? "" }), { actor: actorMarkup }).markup}
              </span>
            `
          }
          ${
            key !== undefined &&
            html`
              <a class="activity-action" href="/admin/audit?action=${entry.action}">
                <code class="code">${entry.action}</code>
              </a>
            `
          }
          ${
            !sentence.used.has("target") &&
            entry.targetId !== undefined &&
            html`
              <span>${entry.targetType ?? ""} ${idLink(entry.targetId)}</span>
            `
          }
          ${
            entry.ip !== undefined &&
            html`
              <span class="tabular">${entry.ip}</span>
            `
          }
          ${
            detail !== "" &&
            html`
              <span>${detail}</span>
            `
          }
        </p>
      </div>
      <span class="activity-time">${time(context, entry.at)}</span>
    </li>
  `;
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
      const known = await names(context, found.items);
      const isFiltered = action !== undefined || subject !== undefined;
      return adminPage(context, {
        title: t("audit.title"),
        description: t("audit.summary"),
        section: "audit",
        body: html`
          <form class="toolbar" method="get" action="/admin/audit" role="search">
            <label class="visually-hidden" for="field-action">${t("audit.action")}</label>
            ${searchField(html`
              <input
                class="ipt"
                id="field-action"
                name="action"
                type="search"
                value="${action ?? ""}"
                maxlength="${MAX_FILTER_LENGTH}"
                placeholder="${t("audit.actionPlaceholder")}"
                data-shortcut="/"
              />
            `)}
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
          ${
            found.items.length === 0
              ? html`
                  <div class="empty">
                    <i class="ic-phosphor-tray" aria-hidden="true"></i>
                    <p class="text-body">${isFiltered ? t("audit.noMatch") : t("audit.none")}</p>
                  </div>
                `
              : html`
                  <ol class="activity" aria-label="${t("audit.title")}">
                    ${found.items.map((entry) => entryItem(context, entry, known))}
                  </ol>
                `
          }
          ${pager(context, found.total)}
        `,
      });
    },
  },
];
