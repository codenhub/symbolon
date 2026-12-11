import type { AuditEntry } from "@symbolon/core";

import { en } from "../i18n/en";
import { searchField } from "../pages/forms";
import { emptyAudit, emptySearch } from "../pages/illustrations";
import { button, emptyState } from "../pages/ui";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { adminPage, avatar, PAGE_SIZE, pageNumber, pager, time } from "./layout";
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

// The kind of thing an entry is about, as a small badge on the corner of who did it; a warning for a failure.
function badge(action: string): Html {
  if (FAILURES.has(action)) {
    return html`
      <span class="activity-badge activity-badge-warning"><i class="ic-phosphor-warning"></i></span>
    `;
  }
  const name = ICONS[action] ?? ICONS[action.split(".")[0] ?? ""] ?? "ic-phosphor-dot-outline";
  return html`
    <span class="activity-badge"><i class="${name}"></i></span>
  `;
}

// Who did it, at a glance: a user's avatar when the reader may see their name, otherwise an icon for the kind of actor.
function actorFace(entry: AuditEntry, known: ReadonlyMap<string, string>): Html {
  const { actor } = entry;
  const name = actor.type === "user" ? known.get(`user:${actor.id}`) : undefined;
  const face =
    actor.type === "user" && name !== undefined
      ? avatar(actor.id, name)
      : html`
          <span class="activity-face" aria-hidden="true">
            <i
              class="${
                actor.type === "system"
                  ? "ic-phosphor-gear-six"
                  : actor.type === "anonymous"
                    ? "ic-phosphor-user-circle"
                    : "ic-phosphor-user"
              }"
            ></i>
          </span>
        `;
  return html`
    <span class="activity-actor" aria-hidden="true">${face} ${badge(entry.action)}</span>
  `;
}

/** The families of actions, in the order the filter lists them, each with the actions it holds. */
function actionFamilies(): readonly (readonly [string, readonly string[]])[] {
  return Object.entries(en.audit.actions).map(([family, actions]) => [
    family,
    Object.keys(actions).map((name) => `${family}.${name}`),
  ]);
}

const DAY = 86_400;

// The heading of a day of entries: today, yesterday, or the date, with the year only when it is not this one.
function dayTitle(context: Context, day: number): string {
  const today = Math.floor(context.now / DAY);
  if (day === today) {
    return context.t("audit.today");
  }
  if (day === today - 1) {
    return context.t("audit.yesterday");
  }
  const date = new Date(day * DAY * 1000);
  const isThisYear = date.getUTCFullYear() === new Date(context.now * 1000).getUTCFullYear();
  return new Intl.DateTimeFormat(context.locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(isThisYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(date);
}

/** Entries in a row by the UTC day they happened on, newest first as they came. */
function byDay(entries: readonly AuditEntry[]): readonly (readonly [number, readonly AuditEntry[]])[] {
  const days: [number, AuditEntry[]][] = [];
  for (const entry of entries) {
    const day = Math.floor(entry.at / DAY);
    const last = days.at(-1);
    if (last?.[0] === day) {
      last[1].push(entry);
    } else {
      days.push([day, [entry]]);
    }
  }
  return days;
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
      ${actorFace(entry, known)}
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
      const families = actionFamilies();
      const isKnown = action === undefined || families.some(([, actions]) => actions.includes(action));
      const toolbar = html`
        <form class="toolbar audit-filters" method="get" action="/admin/audit" role="search">
          <label class="visually-hidden" for="field-subject">${t("audit.subject")}</label>
          ${searchField(html`
            <input
              class="ipt"
              id="field-subject"
              name="subject"
              type="search"
              value="${subject ?? ""}"
              maxlength="${MAX_FILTER_LENGTH}"
              placeholder="${t("audit.subjectPlaceholder")}"
              data-shortcut="/"
            />
          `)}
          <label class="visually-hidden" for="field-action">${t("audit.action")}</label>
          <select class="select" id="field-action" name="action" data-autosubmit>
            <option value="">${t("audit.anyAction")}</option>
            ${
              !isKnown &&
              html`
                <option value="${action}" selected>${action}</option>
              `
            }
            ${families.map(
              ([family, actions]) => html`
                <optgroup label="${t(`audit.families.${family}` as Parameters<typeof t>[0])}">
                  ${actions.map(
                    (code) => html`
                      <option
                        value="${code}"
                        ${
                          code === action &&
                          html`
                            selected
                          `
                        }
                      >
                        ${code}
                      </option>
                    `,
                  )}
                </optgroup>
              `,
            )}
          </select>
          ${button({ label: t("audit.filter"), icon: "ic-phosphor-funnel", type: "submit" })}
          ${isFiltered && button({ label: t("audit.clear"), icon: "ic-phosphor-x", kind: "ghost", href: "/admin/audit" })}
        </form>
      `;
      return adminPage(context, {
        title: t("audit.title"),
        description: t("audit.summary"),
        section: "audit",
        toolbar,
        body: html`
          ${
            found.items.length === 0
              ? isFiltered
                ? emptyState({
                    illustration: emptySearch(),
                    title: t("audit.noMatch"),
                    text: t("audit.noMatchText"),
                    action: button({ label: t("audit.clearAll"), icon: "ic-phosphor-x", href: "/admin/audit" }),
                  })
                : emptyState({ illustration: emptyAudit(), title: t("audit.none"), text: t("audit.noneText") })
              : html`
                  <div class="timeline">
                    ${byDay(found.items).map(
                      ([day, entries]) => html`
                        <section class="timeline-day" aria-labelledby="audit-day-${day}">
                          <h2 class="timeline-day-title" id="audit-day-${day}">${dayTitle(context, day)}</h2>
                          <ol class="activity">
                            ${entries.map((entry) => entryItem(context, entry, known))}
                          </ol>
                        </section>
                      `,
                    )}
                  </div>
                `
          }
          ${pager(context, found.total)}
        `,
      });
    },
  },
];
