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
/** How long a typed search may be: an email address fits. */
const MAX_SEARCH_LENGTH = 100;
/** How many people, apps and roles a search offers to choose from when it matches several. */
const MAX_MATCHES = 8;
const SUBJECT_PATTERN = /^[A-Za-z0-9_.:-]+$/;

// A filter as typed, when it could name an action or an id; anything else is ignored rather than searched for.
function filter(context: Context, name: string, pattern: RegExp): string | undefined {
  const value = (context.url.searchParams.get(name) ?? "").trim();
  return value !== "" && value.length <= MAX_FILTER_LENGTH && pattern.test(value) ? value : undefined;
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

/** What an action is called in the filter, in the page's language, or its code when the dictionaries don't say. */
function actionLabel(context: Context, action: string): string {
  const [group = "", name = ""] = action.split(".");
  const labels: Readonly<Record<string, Readonly<Record<string, string>> | undefined>> = en.audit.events;
  return actionKey(action) !== undefined && Object.hasOwn(labels[group] ?? {}, name)
    ? context.t(`audit.events.${group}.${name}` as Parameters<Context["t"]>[0])
    : action;
}

// What an entry is about, at a glance: a warning for what failed or was refused, otherwise the kind of thing.
const FAILURES = new Set(["user.sign_in_failed", "user.mfa_failed", "oidc.token_replayed", "rate_limit.reached"]);
const ICONS: Readonly<Record<string, string>> = {
  "user.signed_in": "ic-phosphor-sign-in",
  "user.signed_out": "ic-phosphor-sign-out",
  "user.sessions_ended": "ic-phosphor-sign-out",
  "user.other_sessions_ended": "ic-phosphor-sign-out",
  "user.created": "ic-phosphor-user-plus",
  "user.registered": "ic-phosphor-user-plus",
  "user.invited": "ic-phosphor-envelope-simple",
  "user.invitation_revoked": "ic-phosphor-envelope-simple",
  "user.deleted": "ic-phosphor-user-minus",
  "user.mfa_enabled": "ic-phosphor-shield-check",
  "user.mfa_disabled": "ic-phosphor-shield-slash",
  "user.mfa_reset": "ic-phosphor-shield-slash",
  "user.password_changed": "ic-phosphor-password",
  "user.password_set": "ic-phosphor-password",
  "user.password_reset_requested": "ic-phosphor-password",
  "user.password_link_created": "ic-phosphor-link",
  "user.roles_changed": "ic-phosphor-identification-badge",
  user: "ic-phosphor-user",
  session: "ic-phosphor-sign-out",
  app: "ic-phosphor-squares-four",
  consent: "ic-phosphor-handshake",
  role: "ic-phosphor-identification-badge",
  signing_key: "ic-phosphor-key",
  settings: "ic-phosphor-gear-six",
  setup: "ic-phosphor-gear-six",
};

/** The kind of action, as a 16 px icon before its sentence; a warning, in the warning color, for a failure. */
function actionIcon(action: string): Html {
  if (FAILURES.has(action)) {
    return html`
      <i class="audit-icon audit-icon-warning ic-phosphor-warning" aria-hidden="true"></i>
    `;
  }
  const name = ICONS[action] ?? ICONS[action.split(".")[0] ?? ""] ?? "ic-phosphor-dot-outline";
  return html`
    <i class="audit-icon ${name}" aria-hidden="true"></i>
  `;
}

// Who did it, at a glance: a user's avatar when the reader may see their name, otherwise an icon for the kind of actor.
function actorFace(entry: AuditEntry, known: ReadonlyMap<string, string>): Html {
  const { actor } = entry;
  const name = actor.type === "user" ? known.get(`user:${actor.id}`) : undefined;
  return actor.type === "user" && name !== undefined
    ? avatar(actor.id, name)
    : html`
        <span class="audit-face">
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

/** The ids of the roles and the app an entry's details name, such as the roles a user was given. */
function detailIds(entry: AuditEntry, key: "roles" | "clientId"): readonly string[] {
  const value = entry.details?.[key];
  return Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
}

/**
 * The names of the users, apps and roles a page of entries mentions, each looked up once, and only for an admin who
 * may see that kind of thing; everyone else sees ids.
 */
async function names(
  context: Context,
  entries: readonly AuditEntry[],
  subject: string | undefined,
): Promise<ReadonlyMap<string, string>> {
  const { store } = context.services;
  const { permissions } = context;
  const ids = (type: string) => [
    ...new Set(
      entries.flatMap((entry) => [
        ...(type === "user" && entry.actor.type === "user" ? [entry.actor.id] : []),
        ...(entry.targetType === type && entry.targetId !== undefined ? [entry.targetId] : []),
        ...(type === "role" ? detailIds(entry, "roles") : []),
        ...(type === "app" ? detailIds(entry, "clientId") : []),
      ]),
    ),
  ];
  // The subject may be any kind of id, and may appear in none of the entries.
  const userIds = permissions.has("users:read")
    ? [...new Set([...ids("user"), ...(subject === undefined ? [] : [subject])])]
    : [];
  const appIds = permissions.has("apps:read") ? ids("app") : [];
  const roleIds = permissions.has("roles:read") ? ids("role") : [];
  const [users, apps, roles] = await Promise.all([
    Promise.all(userIds.map((id) => store.users.findById(id))),
    appIds.length === 0 && (subject === undefined || !permissions.has("apps:read")) ? [] : store.apps.list(),
    roleIds.length === 0 && (subject === undefined || !permissions.has("roles:read")) ? [] : store.roles.list(),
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

/** The name of whatever an id is, among the kinds the reader may see. */
function nameOf(known: ReadonlyMap<string, string>, id: string): string | undefined {
  return known.get(`user:${id}`) ?? known.get(`app:${id}`) ?? known.get(`role:${id}`);
}

/** A detail's label, in the page's language, or its key when the dictionaries don't name it. */
function detailLabel(context: Context, key: string): string {
  return Object.hasOwn(en.audit.detailKeys, key)
    ? context.t(`audit.detailKeys.${key as keyof typeof en.audit.detailKeys}`)
    : key;
}

/** What an entry acted on, such as a user or a session, in the page's language, or its type when unknown. */
function targetLabel(context: Context, type: string): string {
  return Object.hasOwn(en.audit.targets, type)
    ? context.t(`audit.targets.${type as keyof typeof en.audit.targets}`)
    : type;
}

type DetailValue = string | number | boolean | readonly string[];

/** A detail's value, with the roles and the app it names by their names where the reader may see them. */
function detailValue(key: string, value: DetailValue, known: ReadonlyMap<string, string>): Html {
  const list = Array.isArray(value) ? value : [String(value)];
  const type = key === "roles" ? "role" : key === "clientId" ? "app" : undefined;
  return html`
    ${list.map((item, index) => {
      const name = type === undefined ? undefined : known.get(`${type}:${item}`);
      return html`
        ${index > 0 && ", "}${
          name === undefined
            ? type === undefined
              ? item
              : html`
                  <code class="code">${item}</code>
                `
            : html`
                <span title="${item}">${name}</span>
              `
        }
      `;
    })}
  `;
}

/** A link that narrows the log, keeping the other filter. */
function filterHref(params: { readonly subject?: string | undefined; readonly action?: string | undefined }): string {
  const query = new URLSearchParams();
  if (params.subject !== undefined) {
    query.set("subject", params.subject);
  }
  if (params.action !== undefined) {
    query.set("action", params.action);
  }
  const text = query.toString();
  return text === "" ? "/admin/audit" : `/admin/audit?${text}`;
}

function entryItem(context: Context, entry: AuditEntry, known: ReadonlyMap<string, string>): Html {
  const { t } = context;
  const { actor } = entry;
  // The sentence is the summary of a disclosure, which is a button: it holds no links, which go in the details.
  const named = (type: string, id: string): Html => {
    const name = known.get(`${type}:${id}`);
    return name === undefined
      ? html`
          <code class="code audit-id" title="${id}">${id}</code>
        `
      : html`
          <span class="audit-name">${name}</span>
        `;
  };
  const actorMarkup =
    actor.type === "user"
      ? named("user", actor.id)
      : html`
          <span class="audit-name">${t(`audit.actors.${actor.type}`)}</span>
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
  const details = Object.entries(entry.details ?? {}).filter(
    ([, value]) => value !== "" && !(Array.isArray(value) && value.length === 0),
  );
  const actorId = actor.type === "user" ? actor.id : undefined;
  const targetName = entry.targetId === undefined ? undefined : nameOf(known, entry.targetId);
  const actorName = actorId === undefined ? undefined : known.get(`user:${actorId}`);
  return html`
    <li class="audit-entry">
      <details class="audit-disclosure">
        <summary class="audit-row">
          <span class="audit-actor" aria-hidden="true">${actorFace(entry, known)}</span>
          ${actionIcon(entry.action)}
          <span class="audit-text">
            ${sentence.markup}
            ${
              showsActor &&
              html`
                <span class="audit-by">
                  ${phrase((values) => t("audit.byActor", { actor: values["actor"] ?? "" }), { actor: actorMarkup }).markup}
                </span>
              `
            }
          </span>
          <span class="audit-time">${time(context, entry.at)}</span>
          <i class="audit-caret ic-phosphor-caret-down" aria-hidden="true"></i>
        </summary>
        <div class="audit-more">
          <dl class="audit-facts">
            <div class="audit-fact">
              <dt>${t("audit.event")}</dt>
              <dd><code class="code">${entry.action}</code></dd>
            </div>
            ${
              entry.targetId !== undefined &&
              html`
                <div class="audit-fact">
                  <dt>${targetLabel(context, entry.targetType ?? "")}</dt>
                  <dd>
                    ${targetName ?? ""}
                    <code class="code audit-fact-id">${entry.targetId}</code>
                  </dd>
                </div>
              `
            }
            ${
              entry.ip !== undefined &&
              html`
                <div class="audit-fact">
                  <dt>${t("audit.ip")}</dt>
                  <dd class="tabular">${entry.ip}</dd>
                </div>
              `
            }
            ${details.map(
              ([name, value]) => html`
                <div class="audit-fact">
                  <dt>${detailLabel(context, name)}</dt>
                  <dd>${detailValue(name, value, known)}</dd>
                </div>
              `,
            )}
          </dl>
          <div class="audit-links">
            ${
              actorId !== undefined &&
              html`
                <a class="audit-link" href="${filterHref({ subject: actorId })}">
                  <i class="ic-phosphor-funnel" aria-hidden="true"></i>
                  ${t("audit.onlyAbout", { name: actorName ?? actorId })}
                </a>
              `
            }
            ${
              entry.targetId !== undefined &&
              entry.targetId !== actorId &&
              html`
                <a class="audit-link" href="${filterHref({ subject: entry.targetId })}">
                  <i class="ic-phosphor-funnel" aria-hidden="true"></i>
                  ${t("audit.onlyAbout", { name: targetName ?? entry.targetId })}
                </a>
              `
            }
            <a class="audit-link" href="${filterHref({ action: entry.action })}">
              <i class="ic-phosphor-funnel" aria-hidden="true"></i>
              ${t("audit.onlyEvent", { event: actionLabel(context, entry.action) })}
            </a>
          </div>
        </div>
      </details>
    </li>
  `;
}

/** A user, app or role that a typed search found, to filter the log by. */
interface Match {
  readonly kind: "user" | "app" | "role";
  readonly id: string;
  readonly name: string;
  readonly detail?: string | undefined;
}

/**
 * The users, apps and roles whose name, or for a user whose email, holds the text typed, among the kinds the reader
 * may see. The log is filtered by id, so a name is turned into the id of what it names here.
 */
async function searchSubjects(context: Context, query: string): Promise<readonly Match[]> {
  const { store } = context.services;
  const { permissions } = context;
  const needle = query.toLowerCase();
  const [users, apps, roles] = await Promise.all([
    permissions.has("users:read")
      ? store.users.list({ search: query, limit: MAX_MATCHES, offset: 0 }).then((found) => found.items)
      : [],
    permissions.has("apps:read") ? store.apps.list() : [],
    permissions.has("roles:read") ? store.roles.list() : [],
  ]);
  const matches: Match[] = [
    ...users.map((user) => ({ kind: "user" as const, id: user.id, name: user.name || user.email, detail: user.email })),
    ...apps
      .filter((app) => app.name.toLowerCase().includes(needle))
      .map((app) => ({ kind: "app" as const, id: app.clientId, name: app.name })),
    ...roles
      .filter((role) => roleName(context, role).toLowerCase().includes(needle))
      .map((role) => ({ kind: "role" as const, id: role.id, name: roleName(context, role) })),
  ];
  // A name or an address typed whole picks its one match among the ones that only contain it.
  const exact = matches.filter(
    (match) => match.name.toLowerCase() === needle || match.detail?.toLowerCase() === needle,
  );
  return exact.length === 1 ? exact : matches.slice(0, MAX_MATCHES);
}

/** What a search matched, when it matched more than one: a short list to pick from. */
function chooser(context: Context, query: string, matches: readonly Match[], action: string | undefined): Html {
  const { t } = context;
  const kindIcon = {
    user: "ic-phosphor-user",
    app: "ic-phosphor-squares-four",
    role: "ic-phosphor-identification-badge",
  } as const;
  return html`
    <section class="audit-chooser" aria-labelledby="audit-chooser-title">
      <h2 class="audit-chooser-title" id="audit-chooser-title">${t("audit.severalMatch", { query })}</h2>
      <ul class="audit-chooser-list">
        ${matches.map(
          (match) => html`
            <li>
              <a class="audit-chooser-item" href="${filterHref({ subject: match.id, action })}">
                ${
                  match.kind === "user"
                    ? avatar(match.id, match.name)
                    : html`
                        <span class="audit-face"><i class="${kindIcon[match.kind]}" aria-hidden="true"></i></span>
                      `
                }
                <span class="audit-chooser-text">
                  <span class="audit-chooser-name">${match.name}</span>
                  <span class="audit-chooser-detail">${match.detail ?? t(`audit.kinds.${match.kind}`)}</span>
                </span>
                <i class="audit-chooser-chevron ic-phosphor-caret-right" aria-hidden="true"></i>
              </a>
            </li>
          `,
        )}
      </ul>
    </section>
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
      const query = (context.url.searchParams.get("q") ?? "").trim().slice(0, MAX_SEARCH_LENGTH);
      const matches = query === "" ? [] : await searchSubjects(context, query);
      // A typed id that names nothing the reader may see is still an id the log can be filtered by.
      const subject =
        query === ""
          ? filter(context, "subject", SUBJECT_PATTERN)
          : matches.length === 1
            ? matches[0]?.id
            : matches.length === 0 && query.length <= MAX_FILTER_LENGTH && SUBJECT_PATTERN.test(query)
              ? query
              : undefined;
      const isChoosing = matches.length > 1;
      const isUnmatched = query !== "" && subject === undefined && !isChoosing;
      const pageIndex = pageNumber(context);
      const found =
        isChoosing || isUnmatched
          ? { items: [], total: 0 }
          : await store.audit.list({
              action,
              subjectId: subject,
              limit: PAGE_SIZE,
              offset: (pageIndex - 1) * PAGE_SIZE,
            });
      const known = await names(context, found.items, subject);
      const isFiltered = action !== undefined || subject !== undefined || query !== "";
      const families = actionFamilies();
      const isKnown = action === undefined || families.some(([, actions]) => actions.includes(action));
      const subjectName = subject === undefined ? undefined : (nameOf(known, subject) ?? matches[0]?.name);
      const toolbar = html`
        <form class="toolbar audit-filters" method="get" action="/admin/audit" role="search">
          <label class="visually-hidden" for="field-q">${t("audit.search")}</label>
          ${searchField(html`
            <input
              class="ipt"
              id="field-q"
              name="q"
              type="search"
              value="${query}"
              maxlength="${MAX_SEARCH_LENGTH}"
              placeholder="${t("audit.searchPlaceholder")}"
              data-shortcut="/"
            />
          `)}
          ${
            // The subject chosen from a link stays while the action changes, until a search replaces it.
            subject !== undefined &&
            query === "" &&
            html`
              <input type="hidden" name="subject" value="${subject}" />
            `
          }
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
                        ${actionLabel(context, code)}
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
        ${
          subject !== undefined &&
          html`
            <p class="audit-subject">
              <i class="ic-phosphor-funnel" aria-hidden="true"></i>
              <span>
                ${
                  phrase((values) => t("audit.showingAbout", { name: values["name"] ?? "" }), {
                    name: html`
                      <strong class="audit-subject-name" title="${subject}">${subjectName ?? subject}</strong>
                    `,
                  }).markup
                }
              </span>
              <a class="audit-subject-clear" href="${filterHref({ action })}">${t("audit.clearSubject")}</a>
            </p>
          `
        }
      `;
      return adminPage(context, {
        title: t("audit.title"),
        description: t("audit.summary"),
        section: "audit",
        toolbar,
        body: html`
          ${
            isChoosing
              ? chooser(context, query, matches, action)
              : found.items.length === 0
                ? isFiltered
                  ? emptyState({
                      illustration: emptySearch(),
                      title: isUnmatched ? t("audit.noSubject", { query }) : t("audit.noMatch"),
                      text: isUnmatched ? t("audit.noSubjectText") : t("audit.noMatchText"),
                      action: button({ label: t("audit.clearAll"), icon: "ic-phosphor-x", href: "/admin/audit" }),
                    })
                  : emptyState({ illustration: emptyAudit(), title: t("audit.none"), text: t("audit.noneText") })
                : html`
                    <div class="audit-log">
                      ${byDay(found.items).map(
                        ([day, entries]) => html`
                          <section class="audit-day" aria-labelledby="audit-day-${day}">
                            <h2 class="audit-day-title" id="audit-day-${day}">${dayTitle(context, day)}</h2>
                            <ol class="audit-entries">
                              ${entries.map((entry) => entryItem(context, entry, known))}
                            </ol>
                          </section>
                        `,
                      )}
                    </div>
                  `
          }
          ${!isChoosing && pager(context, found.total)}
        `,
      });
    },
  },
];
