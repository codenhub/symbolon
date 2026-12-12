import { email, object, optional, pipe, searchParams, string } from "@codenhub/validation";
import {
  randomId,
  randomToken,
  sha256,
  type AuditEntry,
  type OneTimeToken,
  type Role,
  type User,
  type UserStatus,
} from "@symbolon/core";

import { INVITATION_LINK_SECONDS } from "../emails";
import { en } from "../i18n/en";
import { mayInvite } from "../limits";
import { afterResponse, mailSettings } from "../mail";
import { endingEverySession } from "../oidc/logout";
import { checkbox, csrfField, field, fieldErrors, searchField, type FieldErrors } from "../pages/forms";
import { emptyInvitations, emptySearch, emptyUsers, mailSent, success } from "../pages/illustrations";
import { errorPage, outcome } from "../pages/layout";
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH } from "../pages/setup";
import {
  alert,
  button,
  choiceList,
  copyButton,
  dialog,
  dialogTrigger,
  emptyRow,
  emptyState,
  menu,
  propertyList,
  recordDetails,
  section,
  settingsGroup,
  settingsRow,
  statusBadge,
  tabs,
  tile,
  type MenuItem,
  type StatusTone,
} from "../pages/ui";
import { mailAccountLink, pendingInvitations, type Invitation } from "../registration";
import { isSessionLive, sessionLifetimes } from "../sessions";
import type { AppRoute, Context } from "../web/context";
import { html, type Html } from "../web/html";
import { redirect } from "../web/responses";
import { parseUserAgent } from "../web/user-agent";
import { mayGrant, mayTakeRoles } from "./guard";
import {
  actorRoles,
  admin,
  adminPage,
  auditBy,
  avatar,
  forbidden,
  notFound,
  PAGE_SIZE,
  pageNumber,
  pager,
  storeError,
  table,
  time,
} from "./layout";
import { phrase } from "./phrase";
import { confirmPage, roleDescription, roleLook, roleName, rolesInOrder } from "./roles";

/** How long a password link an admin creates works: long enough to reach someone who is away for a weekend. */
export const PASSWORD_LINK_SECONDS = 7 * 86_400;

const MAX_SEARCH_LENGTH = 100;

/** How many of a user's newest audit entries their page shows. */
const ACTIVITY_SHOWN = 5;

const inviteForm = searchParams(
  object({ email: pipe(string({ trim: true, case: "lower", min: 1, max: MAX_EMAIL_LENGTH }), email()) }),
);

const userForm = searchParams(
  object({
    email: pipe(string({ trim: true, case: "lower", min: 1, max: MAX_EMAIL_LENGTH }), email()),
    name: string({ trim: true, max: MAX_NAME_LENGTH }),
    verified: optional(string({ max: 1 })),
  }),
);

/** A user the dashboard acts on, with their roles. */
interface Target {
  readonly user: User;
  readonly roles: readonly Role[];
}

async function findTarget(context: Context): Promise<Target | undefined> {
  const { store } = context.services;
  const found = await store.users.findById(context.params["id"] ?? "");
  return found === undefined ? undefined : { user: found.user, roles: await store.users.rolesOf(found.user.id) };
}

/** Whether the signed-in user may change a user: they hold users:write and everything the user's roles grant. */
async function mayChange(context: Context, target: Target): Promise<boolean> {
  return context.permissions.has("users:write") && mayGrant(await actorRoles(context), target.roles);
}

const STATUS_TONES: Readonly<Record<UserStatus, StatusTone>> = {
  active: "active",
  pending: "pending",
  disabled: "inactive",
};

// A user's status as a badge with a dot, so a column of them reads at a glance without shouting.
function statusLabel(context: Context, status: UserStatus): Html {
  return statusBadge({ tone: STATUS_TONES[status], label: context.t(`users.status.${status}`) });
}

// What sets a user's account apart in the list, or `undefined` for the usual case, an active one: a column of
// "Active" says nothing. An unconfirmed email is not an account state and is marked, quieter, by the address.
function listedStatus(context: Context, user: User): { tone: StatusTone; label: string } | undefined {
  return user.status === "active"
    ? undefined
    : { tone: STATUS_TONES[user.status], label: context.t(`users.status.${user.status}`) };
}

function displayName(user: User): string {
  return user.name === "" ? user.email : user.name;
}

// The roles a form posted, among those that exist.
function postedRoles(context: Context, roles: readonly Role[]): readonly Role[] {
  const ids = new Set(context.form.getAll("role"));
  return roles.filter((role) => ids.has(role.id));
}

// Each role as a card, its name above what it is for, the owner and the admin first; one the admin may not give is
// shown locked, with why, so the list needs no hint of its own.
function roleChoices(context: Context, roles: readonly Role[], chosen: readonly Role[], mine: readonly Role[]): Html {
  const { t } = context;
  return choiceList({
    name: "role",
    legend: t("users.roles"),
    type: "checkbox",
    choices: rolesInOrder(roles).map((role) => ({
      value: role.id,
      label: roleName(context, role),
      description: roleDescription(context, role),
      icon: roleLook(role).icon,
      isChosen: chosen.some((other) => other.id === role.id),
      // A role that grants more than the admin holds is shown, not offered.
      lockedReason: mayGrant(mine, [role])
        ? undefined
        : role.isBuiltin && role.id === "owner"
          ? t("users.lockedOwner")
          : t("users.lockedMore"),
    })),
  });
}

// The roles someone holds, for an admin who may only look at them.
function roleList(context: Context, roles: readonly Role[]): Html {
  const { t } = context;
  if (roles.length === 0) {
    return emptyRow(t("users.noRoles"));
  }
  return html`
    <ul class="row-group role-list">
      ${roles.map((role) => {
        const look = roleLook(role);
        const description = roleDescription(context, role);
        return html`
          <li class="role-item">
            ${tile(look.icon, look.tone)}
            <span class="role-item-text">
              <span class="role-item-name">${roleName(context, role)}</span>
              ${
                description !== undefined &&
                html`
                  <span class="role-item-description">${description}</span>
                `
              }
            </span>
          </li>
        `;
      })}
    </ul>
  `;
}

/**
 * Creates a link that lets a user set a password, replacing any earlier one, and shows it once.
 *
 * @param context - The request.
 * @param user - The user.
 * @param isNew - Whether the user was just added, which the page reports and offers to repeat.
 * @returns The page with the link, the only time it is shown.
 */
async function passwordLinkPage(context: Context, user: User, isNew: boolean): Promise<Response> {
  const { t } = context;
  const token = randomToken();
  await context.services.store.oneTimeTokens.create(
    {
      hash: await sha256(token),
      purpose: "password_reset",
      userId: user.id,
      createdAt: context.now,
      expiresAt: context.now + PASSWORD_LINK_SECONDS,
    },
    auditBy(context, "user.password_link_created", { type: "user", id: user.id }),
  );
  const link = `${context.services.config.issuer}/password?token=${token}`;
  const name = displayName(user);
  return adminPage(context, {
    title: isNew ? t("users.createdTitle") : t("users.linkTitle"),
    heading: isNew ? t("users.addedHeading", { name }) : t("users.linkHeading", { name }),
    illustration: isNew ? success() : undefined,
    description: isNew ? t("users.addedText") : t("users.linkText", { email: user.email }),
    section: "users",
    back: isNew ? { href: "/admin/users", label: t("users.title") } : { href: `/admin/users/${user.id}`, label: name },
    body: html`
      <div class="result" data-replace-url="/admin/users/${user.id}">
        <div class="result-panel">
          <div class="field">
            <label class="label" for="field-link">${t("users.link")}</label>
            <input
              class="ipt mono"
              id="field-link"
              type="text"
              value="${link}"
              readonly
              spellcheck="false"
              data-select-all
            />
          </div>
          <button
            class="btn secondary copy result-copy"
            type="button"
            data-copy="${link}"
            data-copied-label="${t("common.copied")}"
            data-copy-failed-label="${t("common.copyFailed")}"
            hidden
          >
            <span class="copy-icons" aria-hidden="true">
              <i class="ic-phosphor-copy"></i>
              <i class="ic-phosphor-check"></i>
            </span>
            <span>${t("users.copyLink")}</span>
          </button>
          <p class="result-note">
            <i class="ic-phosphor-clock" aria-hidden="true"></i>
            ${t("users.linkExpiry", { days: PASSWORD_LINK_SECONDS / 86_400 })}
          </p>
          <p class="result-note">
            <i class="ic-phosphor-lock-simple" aria-hidden="true"></i>
            ${t("users.linkOnce")}
          </p>
        </div>
        <div class="result-actions">
          ${
            isNew
              ? html`
                  ${button({ label: t("users.addAnother"), icon: "ic-phosphor-user-plus", href: "/admin/users/new" })}
                  ${button({
                    label: t("users.done"),
                    kind: "primary",
                    href: `/admin/users?highlight=${user.id}#user-${user.id}`,
                  })}
                `
              : button({ label: t("users.back"), kind: "primary", href: `/admin/users/${user.id}` })
          }
        </div>
        ${
          isNew &&
          html`
            <a class="result-link" href="/admin/users/${user.id}">
              ${t("users.viewProfile")}
              <i class="ic-phosphor-arrow-right" aria-hidden="true"></i>
            </a>
          `
        }
      </div>
    `,
  });
}

function newUserPage(
  context: Context,
  roles: readonly Role[],
  mine: readonly Role[],
  state: {
    values?: { email?: string; name?: string };
    chosen?: readonly Role[];
    errors?: FieldErrors;
    status?: number;
  },
): Response {
  const { t } = context;
  const errors = state.errors ?? {};
  return adminPage(context, {
    title: t("users.newTitle"),
    description: t("users.newHint"),
    section: "users",
    back: { href: "/admin/users", label: t("users.title") },
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    body: html`
      <form class="stack" method="post" action="/admin/users/new" novalidate>
        ${csrfField(context)}
        ${field({
          name: "email",
          label: t("common.email"),
          type: "email",
          autocomplete: "off",
          value: state.values?.email,
          error: errors["email"],
          maxLength: MAX_EMAIL_LENGTH,
          hasFocus: true,
        })}
        ${field({
          name: "name",
          label: t("common.name"),
          type: "text",
          autocomplete: "off",
          value: state.values?.name,
          error: errors["name"],
          maxLength: MAX_NAME_LENGTH,
          isRequired: false,
        })}
        ${roleChoices(context, roles, state.chosen ?? [], mine)}
        <div class="form-actions">
          ${button({ label: t("users.create"), icon: "ic-phosphor-user-plus", kind: "primary", type: "submit" })}
          ${button({ label: t("common.cancel"), kind: "ghost", href: "/admin/users" })}
        </div>
      </form>
    `,
  });
}

function invitePage(
  context: Context,
  roles: readonly Role[],
  mine: readonly Role[],
  state: { email?: string | undefined; chosen?: readonly Role[]; errors?: FieldErrors; status?: number },
): Response {
  const { t } = context;
  const errors = state.errors ?? {};
  return adminPage(context, {
    title: t("users.inviteTitle"),
    description: t("users.inviteHint", { days: INVITATION_LINK_SECONDS / 86_400 }),
    section: "users",
    back: { href: "/admin/users", label: t("users.title") },
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    body: html`
      <form class="stack" method="post" action="/admin/users/invite" novalidate>
        ${csrfField(context)}
        ${field({
          name: "email",
          label: t("common.email"),
          type: "email",
          autocomplete: "off",
          value: state.email,
          error: errors["email"],
          maxLength: MAX_EMAIL_LENGTH,
          hasFocus: true,
        })}
        ${roleChoices(context, roles, state.chosen ?? [], mine)}
        <div class="form-actions">
          ${button({
            label: t("users.inviteSubmit"),
            icon: "ic-phosphor-paper-plane-tilt",
            kind: "primary",
            type: "submit",
          })}
          ${button({ label: t("common.cancel"), kind: "ghost", href: "/admin/users" })}
        </div>
      </form>
    `,
  });
}

// What an admin sees after sending an invitation: the same whether the address has an account (invariant 3).
function inviteSentPage(context: Context): Response {
  const { t } = context;
  return adminPage(context, {
    title: t("users.inviteSentTitle"),
    illustration: mailSent(),
    description: t("users.inviteSentText"),
    section: "users",
    back: { href: "/admin/users?view=invitations", label: t("users.invitations") },
    body: html`
      <div class="result">
        <div class="result-actions">
          ${button({ label: t("users.inviteAnother"), href: "/admin/users/invite" })}
          ${button({ label: t("users.done"), kind: "primary", href: "/admin/users?view=invitations" })}
        </div>
      </div>
    `,
  });
}

// Invitations go out by email, so without it the page offers the two ways forward: adding the user and sharing their
// link, which needs nothing more, and setting email up, for an admin who may.
function inviteNeedsMail(context: Context): Response {
  const { t } = context;
  return adminPage(context, {
    title: t("users.inviteTitle"),
    section: "users",
    back: { href: "/admin/users", label: t("users.title") },
    status: 409,
    body: outcome(
      t("users.inviteNeedsMail"),
      html`
        ${button({ label: t("users.new"), icon: "ic-phosphor-user-plus", kind: "primary", href: "/admin/users/new" })}
        ${
          context.permissions.has("settings:write") &&
          button({ label: t("users.setUpMail"), icon: "ic-phosphor-envelope-simple", href: "/admin/settings/mail" })
        }
      `,
    ),
  });
}

// The id lives in the token's data, so the store cannot look it up and this walks pages by offset. An invitation
// removed during the walk shifts later ones up a place, so the target can fall between two pages and the admin gets
// a 404 that a retry clears. That needs more than a page of invitations and a removal at that moment, too rare for
// a store method of its own (#108).
async function findInvitation(
  context: Context,
  id: string,
): Promise<{ token: OneTimeToken; invitation: Invitation } | undefined> {
  for (let offset = 0; ; offset += PAGE_SIZE) {
    // oxlint-disable-next-line no-await-in-loop -- each page starts where the one before ended.
    const page = await pendingInvitations(context.services.store, { limit: PAGE_SIZE, offset }, context.now);
    const found = page.items.find(({ invitation }) => invitation.id === id);
    if (found !== undefined || offset + PAGE_SIZE >= page.total) {
      return found;
    }
  }
}

// A page number past the last page, as an old link or a list that shrank leaves: it says so rather than claiming the
// list is empty, which the tab's count would contradict.
function pastTheEnd(context: Context, first: string): Html {
  const { t } = context;
  return emptyState({
    illustration: emptySearch(),
    title: t("users.pastEndTitle"),
    text: t("users.pastEndText"),
    action: button({ label: t("users.firstPage"), icon: "ic-phosphor-arrow-left", href: first }),
  });
}

/** The two views of the users list: who has an account, and who is invited to make one. */
function userTabs(context: Context, view: "members" | "invitations", members: number, invitations: number): Html {
  const { t } = context;
  return tabs({
    label: t("users.views"),
    items: [
      {
        href: "/admin/users",
        label: t("users.members"),
        count: members,
        icon: "ic-phosphor-users",
        isCurrent: view === "members",
      },
      {
        href: "/admin/users?view=invitations",
        label: t("users.invitations"),
        count: invitations,
        icon: "ic-phosphor-envelope-simple",
        isCurrent: view === "invitations",
      },
    ],
  });
}

function listActions(context: Context, canInvite: boolean): Html {
  const { t } = context;
  return html`
    ${
      canInvite &&
      button({ label: t("users.invite"), icon: "ic-phosphor-envelope-simple", href: "/admin/users/invite" })
    }
    ${
      context.permissions.has("users:write") &&
      button({ label: t("users.new"), icon: "ic-phosphor-plus", kind: "primary", href: "/admin/users/new" })
    }
  `;
}

// The invitations still waiting, a page at a time. Their addresses are shown to `users:read`, which sees every
// user's address anyway.
async function invitationsView(context: Context, members: number, canInvite: boolean): Promise<Response> {
  const { t } = context;
  const { store } = context.services;
  const pageIndex = pageNumber(context);
  const { items: pending, total } = await pendingInvitations(
    store,
    { limit: PAGE_SIZE, offset: (pageIndex - 1) * PAGE_SIZE },
    context.now,
  );
  const [mine, roles] = await Promise.all([actorRoles(context), store.roles.list()]);
  const inviterIds = [...new Set(pending.map(({ invitation }) => invitation.invitedBy ?? ""))];
  const found = await Promise.all(inviterIds.map((id) => store.users.findById(id)));
  const inviters = new Map(inviterIds.map((id, index) => [id, found[index]?.user]));
  const dialogs: Html[] = [];
  const rows = pending.map(({ invitation }) => {
    const granted = roles.filter((role) => invitation.roles.includes(role.id));
    const canRevoke = context.permissions.has("users:write") && mayGrant(mine, granted);
    const inviter = inviters.get(invitation.invitedBy ?? "");
    const dialogId = `revoke-${invitation.id}`;
    if (canRevoke) {
      dialogs.push(
        dialog(context, {
          id: dialogId,
          intent: "destructive",
          title: t("users.revokeTitle", { email: invitation.email }),
          description: t("users.revokeText"),
          action: `/admin/users/invitations/${invitation.id}/revoke`,
          actions: button({ label: t("users.revokeInvitation"), kind: "destructive", type: "submit" }),
        }),
      );
    }
    return html`
      <tr>
        <td class="cell-grow">
          <div class="identity">
            ${tile("ic-phosphor-envelope-simple", "neutral")}
            <span class="cell-truncate cell-strong">${invitation.email}</span>
          </div>
        </td>
        <td class="col-optional cell-nowrap">
          ${
            inviter === undefined
              ? html`
                  <span class="hint">${t("users.deletedUser")}</span>
                `
              : html`
                  <span class="inviter">${avatar(inviter.id, displayName(inviter), "xs")} ${displayName(inviter)}</span>
                `
          }
        </td>
        <td>
          ${
            granted.length === 0
              ? html`
                  <span class="hint">—</span>
                `
              : html`
                  <span class="badges">
                    ${granted.map(
                      (role) => html`
                        <span class="badge">${roleName(context, role)}</span>
                      `,
                    )}
                  </span>
                `
          }
        </td>
        <td class="cell-nowrap col-optional hint">${time(context, invitation.expiresAt)}</td>
        <td class="cell-actions">
          ${
            canRevoke &&
            dialogTrigger({
              dialog: dialogId,
              href: `/admin/users/invitations/${invitation.id}/revoke`,
              label: t("users.revokeInvitation"),
              kind: "destructive-quiet",
              size: "sm",
            })
          }
        </td>
      </tr>
    `;
  });
  return adminPage(context, {
    width: "wide",
    title: t("users.title"),
    section: "users",
    actions: listActions(context, canInvite),
    tabs: userTabs(context, "invitations", members, total),
    body:
      rows.length === 0 && total > 0
        ? pastTheEnd(context, "/admin/users?view=invitations")
        : rows.length === 0
          ? emptyState({
              illustration: emptyInvitations(),
              title: t("users.noInvitations"),
              text: t("users.noInvitationsText"),
              action: canInvite
                ? button({
                    label: t("users.inviteSomeone"),
                    icon: "ic-phosphor-envelope-simple",
                    href: "/admin/users/invite",
                  })
                : undefined,
            })
          : html`
              ${table(
                t("users.invitations"),
                [
                  t("common.email"),
                  { label: t("users.invitedBy"), class: "col-optional" },
                  t("users.roles"),
                  { label: t("users.invitationExpires"), class: "col-optional" },
                  { label: t("users.invitationAction"), class: "cell-actions" },
                ],
                rows,
                "",
              )}
              ${pager(context, total)} ${dialogs}
            `,
  });
}

// A device's icon, from what its browser says it runs on.
function deviceIcon(os: string | undefined): Html {
  return os === "iOS" || os === "Android"
    ? tile("ic-phosphor-device-mobile", "neutral")
    : tile("ic-phosphor-desktop", "neutral");
}

// What an audit entry is about, at a glance.
const ACTIVITY_ICONS: Readonly<Record<string, string>> = {
  "user.signed_in": "ic-phosphor-sign-in",
  "user.signed_out": "ic-phosphor-sign-out",
  "user.sessions_ended": "ic-phosphor-sign-out",
  "user.other_sessions_ended": "ic-phosphor-sign-out",
  "user.created": "ic-phosphor-user-plus",
  "user.registered": "ic-phosphor-user-plus",
  "user.roles_changed": "ic-phosphor-identification-badge",
  "user.password_link_created": "ic-phosphor-link",
  "user.disabled": "ic-phosphor-prohibit",
  "user.enabled": "ic-phosphor-user-check",
  "user.mfa_reset": "ic-phosphor-shield-slash",
  user: "ic-phosphor-user",
  app: "ic-phosphor-squares-four",
  consent: "ic-phosphor-handshake",
  role: "ic-phosphor-identification-badge",
  settings: "ic-phosphor-gear-six",
};

type ActionKey = `audit.actions.${string}`;

// The sentence key of an action the dictionaries describe, or `undefined` for one they don't, which shows its code.
function actionKey(action: string): ActionKey | undefined {
  const [group = "", name = "", ...rest] = action.split(".");
  const sentences: Readonly<Record<string, Readonly<Record<string, string>> | undefined>> = en.audit.actions;
  return rest.length === 0 && Object.hasOwn(sentences, group) && Object.hasOwn(sentences[group] ?? {}, name)
    ? `audit.actions.${group}.${name}`
    : undefined;
}

// The user's newest audit entries, as sentences, for an admin who may read the audit log.
async function recentActivity(context: Context, user: User): Promise<Html | false> {
  const { t } = context;
  const { store } = context.services;
  if (!context.permissions.has("audit:read")) {
    return false;
  }
  const { items } = await store.audit.list({ subjectId: user.id, limit: ACTIVITY_SHOWN, offset: 0 });
  const otherIds = [
    ...new Set(
      items.flatMap((entry) => [
        ...(entry.actor.type === "user" && entry.actor.id !== user.id ? [entry.actor.id] : []),
        ...(entry.targetType === "user" && entry.targetId !== undefined && entry.targetId !== user.id
          ? [entry.targetId]
          : []),
      ]),
    ),
  ];
  // Apps by name for an admin who may see them, such as the one a consent gave access to.
  const appIds = context.permissions.has("apps:read")
    ? [
        ...new Set(
          items.flatMap((entry) =>
            entry.targetType === "app" && entry.targetId !== undefined ? [entry.targetId] : [],
          ),
        ),
      ]
    : [];
  const [others, apps] = await Promise.all([
    Promise.all(otherIds.map((id) => store.users.findById(id))),
    Promise.all(appIds.map((id) => store.apps.find(id))),
  ]);
  const names = new Map<string, string>([[user.id, displayName(user)]]);
  for (const found of others) {
    if (found !== undefined) {
      names.set(found.user.id, displayName(found.user));
    }
  }
  for (const app of apps) {
    if (app !== undefined) {
      names.set(app.clientId, app.name);
    }
  }
  const named = (id: string): Html => {
    const name = names.get(id);
    return name === undefined
      ? html`
          <code class="code recent-id" title="${id}">${id}</code>
        `
      : html`
          <strong class="recent-name">${name}</strong>
        `;
  };
  const entryText = (entry: AuditEntry): Html => {
    const actor =
      entry.actor.type === "user"
        ? named(entry.actor.id)
        : html`
            <strong class="recent-name">${t(`audit.actors.${entry.actor.type}`)}</strong>
          `;
    const target = entry.targetId === undefined ? t("audit.unknownTarget") : named(entry.targetId);
    const key = actionKey(entry.action);
    return key === undefined
      ? html`
          ${actor}
          <code class="code">${entry.action}</code>
        `
      : phrase((values) => t(key as Parameters<typeof t>[0], values), { actor, target }).markup;
  };
  return section({
    id: "user-activity",
    title: t("users.activity"),
    action: button({
      label: t("users.activityAll"),
      kind: "ghost",
      size: "sm",
      href: `/admin/audit?subject=${user.id}`,
    }),
    body:
      items.length === 0
        ? emptyRow(t("users.noActivity"))
        : html`
            <ol class="row-group recent-list">
              ${items.map(
                (entry) => html`
                  <li class="recent-item">
                    <i
                      class="recent-icon ${ACTIVITY_ICONS[entry.action] ?? ACTIVITY_ICONS[entry.action.split(".")[0] ?? ""] ?? "ic-phosphor-dot-outline"}"
                      aria-hidden="true"
                    ></i>
                    <span class="recent-text">${entryText(entry)}</span>
                    <span class="recent-time">${time(context, entry.at)}</span>
                  </li>
                `,
              )}
            </ol>
          `,
  });
}

async function userPage(
  context: Context,
  target: Target,
  state: { errors?: FieldErrors; alert?: string; status?: number; values?: { email?: string; name?: string } } = {},
): Promise<Response> {
  const { t } = context;
  const { store } = context.services;
  const { user } = target;
  const self = admin(context).user;
  const mine = await actorRoles(context);
  const canChange = context.permissions.has("users:write") && mayGrant(mine, target.roles);
  const isSelf = user.id === self.id;
  const canChangeRoles = canChange && (!isSelf || mayTakeRoles(mine));
  const errors = state.errors ?? {};
  const name = displayName(user);
  const [roles, sessions, lifetimes, factor] = await Promise.all([
    store.roles.list(),
    store.sessions.listForUser(user.id),
    sessionLifetimes(store),
    store.mfa.findTotp(user.id),
  ]);
  const now = context.now;
  const liveSessions = sessions.filter((session) => isSessionLive(session, lifetimes, now) && session.level === "full");
  const days = PASSWORD_LINK_SECONDS / 86_400;

  // Routine actions first, then what signs them out or weakens their sign-in, and removing them last, apart.
  const items: MenuItem[] = [];
  const dialogs: Html[] = [];
  if (canChange) {
    items.push({
      kind: "dialog",
      dialog: "user-password-link",
      href: `/admin/users/${user.id}/password-link`,
      label: t("users.createLink"),
      icon: "ic-phosphor-link",
    });
    dialogs.push(
      dialog(context, {
        id: "user-password-link",
        title: t("users.linkDialogTitle"),
        description: t("users.linkHint", { days }),
        action: `/admin/users/${user.id}/password-link`,
        actions: button({ label: t("users.createLink"), icon: "ic-phosphor-link", kind: "primary", type: "submit" }),
      }),
    );
    if (!isSelf && user.status !== "active") {
      items.push({
        kind: "post",
        action: `/admin/users/${user.id}/status`,
        fields: { status: "active" },
        label: t("users.enable"),
        icon: "ic-phosphor-user-check",
      });
    }
    items.push({ kind: "separator" });
    items.push({
      kind: "dialog",
      dialog: "user-end-sessions",
      href: `/admin/users/${user.id}/sessions/end`,
      label: t("users.endSessions"),
      icon: "ic-phosphor-sign-out",
    });
    dialogs.push(
      dialog(context, {
        id: "user-end-sessions",
        intent: "destructive",
        title: t("users.endSessionsTitle", { name }),
        description: t("users.endSessionsHint"),
        action: `/admin/users/${user.id}/sessions/end`,
        actions: button({
          label: t("users.endSessions"),
          icon: "ic-phosphor-sign-out",
          kind: "destructive",
          type: "submit",
        }),
      }),
    );
    if (factor !== undefined) {
      items.push({
        kind: "dialog",
        dialog: "user-remove-mfa",
        href: `/admin/users/${user.id}/mfa/remove`,
        label: t("users.removeMfa"),
        icon: "ic-phosphor-shield-slash",
      });
      dialogs.push(
        dialog(context, {
          id: "user-remove-mfa",
          intent: "destructive",
          title: t("users.removeMfaTitle", { name }),
          description: t("users.removeMfaHint"),
          action: `/admin/users/${user.id}/mfa/remove`,
          actions: button({
            label: t("users.removeMfa"),
            icon: "ic-phosphor-shield-slash",
            kind: "destructive",
            type: "submit",
          }),
        }),
      );
    }
    if (!isSelf && user.status === "active") {
      items.push({
        kind: "dialog",
        dialog: "user-disable",
        href: `/admin/users/${user.id}/status`,
        label: t("users.disable"),
        icon: "ic-phosphor-prohibit",
      });
      dialogs.push(
        dialog(context, {
          id: "user-disable",
          intent: "destructive",
          title: t("users.disableTitle", { name }),
          description: t("users.disableHint"),
          action: `/admin/users/${user.id}/status`,
          body: html`
            <input type="hidden" name="status" value="disabled" />
          `,
          actions: button({
            label: t("users.disable"),
            icon: "ic-phosphor-prohibit",
            kind: "destructive",
            type: "submit",
          }),
        }),
      );
    }
    if (!isSelf) {
      items.push({ kind: "separator" });
      items.push({
        kind: "dialog",
        dialog: "user-delete",
        href: `/admin/users/${user.id}/delete`,
        label: t("users.delete"),
        icon: "ic-phosphor-trash",
        isDestructive: true,
      });
      dialogs.push(
        dialog(context, {
          id: "user-delete",
          intent: "destructive",
          title: t("users.deleteTitle", { name: displayName(user) }),
          description: t("users.deleteIntro"),
          action: `/admin/users/${user.id}/delete`,
          actions: button({ label: t("users.delete"), icon: "ic-phosphor-trash", kind: "destructive", type: "submit" }),
        }),
      );
    }
  }

  const disabledNotice =
    user.status === "disabled" &&
    alert({
      intent: "warning",
      title: t("users.disabledTitle"),
      text: t("users.disabledText"),
      action:
        canChange && !isSelf
          ? html`
              <form method="post" action="/admin/users/${user.id}/status">
                ${csrfField(context)}
                <input type="hidden" name="status" value="active" />
                ${button({ label: t("users.enable"), icon: "ic-phosphor-user-check", size: "sm", type: "submit" })}
              </form>
            `
          : undefined,
    });

  // The profile reads as rows; Edit opens a dialog with the script, and without it the same fields in place, at
  // `?edit=profile`, where a refused change comes back too.
  const isEditing = canChange && (context.url.searchParams.get("edit") === "profile" || Object.keys(errors).length > 0);
  const profileFields = (hasFocus: boolean): Html => html`
    ${field({
      name: "name",
      label: t("common.name"),
      type: "text",
      autocomplete: "off",
      value: state.values?.name ?? user.name,
      error: errors["name"],
      maxLength: MAX_NAME_LENGTH,
      isRequired: false,
      hasFocus,
    })}
    ${field({
      name: "email",
      label: t("common.email"),
      type: "email",
      autocomplete: "off",
      value: state.values?.email ?? user.email,
      error: errors["email"],
      maxLength: MAX_EMAIL_LENGTH,
    })}
    ${checkbox({ name: "verified", label: t("users.verified"), isChecked: user.isEmailVerified })}
  `;
  if (canChange && !isEditing) {
    dialogs.push(
      dialog(context, {
        id: "user-edit",
        title: t("users.editTitle"),
        action: `/admin/users/${user.id}`,
        body: html`
          <div class="profile-fields">${profileFields(true)}</div>
        `,
        actions: button({ label: t("common.save"), kind: "primary", type: "submit" }),
      }),
    );
  }
  const profile = section({
    id: "user-profile",
    title: t("users.profile"),
    action:
      canChange && !isEditing
        ? dialogTrigger({
            dialog: "user-edit",
            href: `/admin/users/${user.id}?edit=profile#user-profile`,
            label: t("users.edit"),
            icon: "ic-phosphor-pencil-simple",
            kind: "ghost",
            size: "sm",
          })
        : undefined,
    body: isEditing
      ? html`
          <form class="stack" method="post" action="/admin/users/${user.id}" novalidate>
            ${csrfField(context)} ${profileFields(true)}
            <div class="form-actions">
              ${button({ label: t("common.save"), kind: "primary", type: "submit" })}
              ${button({ label: t("common.cancel"), kind: "ghost", href: `/admin/users/${user.id}#user-profile` })}
            </div>
          </form>
        `
      : settingsGroup([
          // The title already shows a name the user has; only its absence is worth a row.
          ...(user.name === ""
            ? [
                settingsRow({
                  icon: "ic-phosphor-user",
                  tone: "blue",
                  title: t("common.name"),
                  description: t("users.noName"),
                }),
              ]
            : []),
          settingsRow({
            icon: "ic-phosphor-envelope-simple",
            tone: "blue",
            title: t("common.email"),
            description: html`
              <span class="profile-email">
                <span class="profile-email-address">${user.email}</span>
                ${!user.isEmailVerified && statusBadge({ tone: "pending", label: t("users.unconfirmed") })}
              </span>
            `,
          }),
        ]),
  });

  // One group of roles under the section's title, which names it, so the legend is left to screen readers.
  const roleSection = section({
    id: "user-roles",
    title: t("users.roles"),
    body: canChangeRoles
      ? html`
          <form class="section-form" method="post" action="/admin/users/${user.id}/roles">
            ${csrfField(context)} ${roleChoices(context, roles, target.roles, mine)}
            <div class="form-actions">${button({ label: t("users.saveRoles"), kind: "primary", type: "submit" })}</div>
          </form>
        `
      : roleList(context, target.roles),
    footer: !canChangeRoles && canChange && isSelf && target.roles.length > 0 ? t("users.ownRoles") : undefined,
  });

  // How they sign in, as facts beside the sessions it opens.
  const signInSection = section({
    id: "user-sign-in",
    title: t("users.signIn"),
    body: propertyList([
      {
        label: t("users.mfa"),
        value:
          factor?.isConfirmed === true
            ? statusBadge({ tone: "active", label: t("users.mfaOn") })
            : statusBadge({ tone: "inactive", label: t("users.mfaOff") }),
      },
      {
        label: t("users.lastSignIn"),
        value: user.lastLoginAt === undefined ? t("users.never") : time(context, user.lastLoginAt),
      },
    ]),
  });

  const sessionSection = section({
    id: "user-sessions",
    title: t("users.sessions"),
    body:
      liveSessions.length === 0
        ? emptyRow(t("users.noSessions"))
        : html`
            <ul class="row-group session-list">
              ${liveSessions.map((session) => {
                const { browser, os } = parseUserAgent(session.userAgent);
                const device =
                  browser !== undefined && os !== undefined
                    ? t("account.deviceOn", { browser, os })
                    : (browser ?? os ?? t("account.unknownDevice"));
                return html`
                  <li class="session-item">
                    ${deviceIcon(os)}
                    <span class="session-text">
                      <span class="session-device" title="${session.userAgent ?? ""}">${device}</span>
                      <span class="session-meta">
                        ${
                          phrase((values) => t("users.sessionSeenAt", { when: values["when"] ?? "" }), {
                            when: time(context, session.lastSeenAt),
                          }).markup
                        }
                        ${
                          session.ip !== undefined &&
                          html`
                            <span aria-hidden="true">·</span>
                            <span class="mono">${session.ip}</span>
                          `
                        }
                      </span>
                    </span>
                  </li>
                `;
              })}
            </ul>
          `,
  });

  const details = recordDetails(context, [
    { label: t("users.created"), value: time(context, user.createdAt) },
    {
      label: t("users.id"),
      isMono: true,
      value: html`
        <span class="record-id">
          <code class="code">${user.id}</code>
          ${copyButton(context, user.id, { isIconOnly: true })}
        </span>
      `,
    },
  ]);

  return adminPage(context, {
    title: name,
    lead: avatar(user.id, name, "lg"),
    badge: statusLabel(context, user.status),
    back: { href: "/admin/users", label: t("users.title") },
    actions:
      items.length === 0
        ? undefined
        : menu(context, {
            id: "user-actions",
            label: t("common.moreActions"),
            align: "end",
            triggerClass: "btn secondary ghost icon menu-trigger record-menu-trigger",
            items,
          }),
    section: "users",
    status: state.status,
    alert: state.alert ?? (Object.keys(errors).length > 0 ? t("common.problems") : undefined),
    body: html`
      ${disabledNotice} ${profile} ${roleSection} ${signInSection} ${sessionSection}
      ${await recentActivity(context, user)} ${details} ${dialogs}
    `,
  });
}

/** The routes of a target user, which answer 404 for a missing user and 403 for one with more access. */
function withTarget(handle: (context: Context, target: Target) => Promise<Response>) {
  return async (context: Context): Promise<Response> => {
    const target = await findTarget(context);
    if (target === undefined) {
      return notFound(context);
    }
    return (await mayChange(context, target)) ? handle(context, target) : forbidden(context);
  };
}

// The page that asks before acting on a user, for a browser without the script, whose dialog asks in place.
function userConfirm(
  context: Context,
  user: User,
  options: {
    readonly title: string;
    readonly text: string;
    readonly path: string;
    readonly fields?: Readonly<Record<string, string>>;
    readonly submit: { readonly label: string; readonly icon: string; readonly isDestructive: boolean };
  },
): Response {
  return confirmPage(context, {
    title: options.title,
    section: "users",
    back: { href: `/admin/users/${user.id}`, label: displayName(user) },
    text: options.text,
    action: `/admin/users/${user.id}/${options.path}`,
    fields: options.fields,
    submit: options.submit,
  });
}

/** `/admin/users`: list, create, and manage users. */
export const userRoutes: readonly AppRoute[] = [
  {
    method: "GET",
    path: "/admin/users",
    access: { permission: "users:read" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const search = (context.url.searchParams.get("q") ?? "").trim().slice(0, MAX_SEARCH_LENGTH);
      const pageIndex = pageNumber(context);
      const { store } = context.services;
      const canInvite = context.permissions.has("users:write") && (await mailSettings(context.services)) !== undefined;
      if (context.url.searchParams.get("view") === "invitations") {
        const everyone = await store.users.list({ search: "", roleId: undefined, limit: 1, offset: 0 });
        return invitationsView(context, everyone.total, canInvite);
      }
      const roles = await store.roles.list();
      const roleId = roles.find((role) => role.id === context.url.searchParams.get("role"))?.id;
      const isFiltered = search !== "" || roleId !== undefined;
      const [found, everyone, invitations] = await Promise.all([
        store.users.list({ search, roleId, limit: PAGE_SIZE, offset: (pageIndex - 1) * PAGE_SIZE }),
        isFiltered ? store.users.list({ search: "", roleId: undefined, limit: 1, offset: 0 }) : undefined,
        pendingInvitations(store, { limit: 1, offset: 0 }, context.now),
      ]);
      // The user just added, from the "Done" of their result page, is marked for a moment and scrolled to.
      const highlight = context.url.searchParams.get("highlight");
      const listed = found.items.map((user) => ({ user, status: listedStatus(context, user) }));
      // Active accounts carry no status, so the column shows only when a listed account has one.
      const hasStatus = listed.some(({ status }) => status !== undefined);
      const rows = listed.map(({ user, status }) => {
        return html`
          <tr
            ${
              user.id === highlight &&
              html`
                id="user-${user.id}" class="row-new"
              `
            }
          >
            <td class="cell-grow">
              <div class="identity">
                ${avatar(user.id, displayName(user))}
                <div class="cell-main cell-inline">
                  <span class="user-name">
                    <a class="row-link stretched" href="/admin/users/${user.id}">${user.name || user.email}</a>
                    ${
                      status !== undefined &&
                      html`
                        <span class="user-status user-status-${status.tone}">${status.label}</span>
                      `
                    }
                  </span>
                  ${
                    (user.name !== "" || !user.isEmailVerified) &&
                    html`
                      <span class="hint user-email">
                        ${
                          user.name !== "" &&
                          html`
                            <span class="cell-truncate">${user.email}</span>
                          `
                        }
                        ${
                          !user.isEmailVerified &&
                          html`
                            ${statusBadge({ tone: "pending", label: t("users.unconfirmed") })}
                          `
                        }
                      </span>
                    `
                  }
                </div>
              </div>
            </td>
            ${
              hasStatus &&
              html`
                <td class="cell-nowrap col-optional">${status !== undefined && statusBadge(status)}</td>
              `
            }
            <td class="cell-nowrap col-optional hint">
              ${user.lastLoginAt === undefined ? t("users.never") : time(context, user.lastLoginAt)}
            </td>
            <td class="cell-chevron" aria-hidden="true"><i class="ic-phosphor-caret-right"></i></td>
          </tr>
        `;
      });
      const clear = button({
        label: t("users.clearFilters"),
        icon: "ic-phosphor-x",
        kind: "ghost",
        href: "/admin/users",
      });
      const empty =
        found.total > 0
          ? pastTheEnd(context, "/admin/users")
          : isFiltered
            ? emptyState({
                illustration: emptySearch(),
                title: t("users.noMatchTitle"),
                text: t("users.noMatchText"),
                action: clear,
              })
            : emptyState({
                illustration: emptyUsers(),
                title: t("users.noneTitle"),
                text: t("users.noneText"),
                action: context.permissions.has("users:write")
                  ? button({
                      label: t("users.new"),
                      icon: "ic-phosphor-plus",
                      kind: "primary",
                      href: "/admin/users/new",
                    })
                  : undefined,
              });
      return adminPage(context, {
        width: "wide",
        title: t("users.title"),
        section: "users",
        actions: listActions(context, canInvite),
        tabs: userTabs(context, "members", (everyone ?? found).total, invitations.total),
        body: html`
          <form class="toolbar users-toolbar" method="get" action="/admin/users" role="search">
            <label class="visually-hidden" for="field-q">${t("users.search")}</label>
            ${searchField(html`
              <i class="search-field-icon ic-phosphor-magnifying-glass" aria-hidden="true"></i>
              <input
                class="ipt"
                id="field-q"
                name="q"
                type="search"
                value="${search}"
                maxlength="${MAX_SEARCH_LENGTH}"
                placeholder="${t("users.search")}"
                data-shortcut="/"
              />
            `)}
            <label class="visually-hidden" for="field-role">${t("users.roleFilter")}</label>
            <select class="select" id="field-role" name="role" data-autosubmit>
              <option value="">${t("users.anyRole")}</option>
              ${rolesInOrder(roles).map(
                (role) => html`
                  <option
                    value="${role.id}"
                    ${
                      role.id === roleId &&
                      html`
                        selected
                      `
                    }
                  >
                    ${roleName(context, role)}
                  </option>
                `,
              )}
            </select>
            <button class="btn secondary" type="submit">${t("users.searchSubmit")}</button>
            ${isFiltered && found.items.length > 0 && clear}
          </form>
          ${
            rows.length === 0
              ? empty
              : html`
                  ${table(
                    t("users.title"),
                    [
                      t("common.name"),
                      ...(hasStatus ? [{ label: t("users.statusLabel"), class: "col-optional" }] : []),
                      { label: t("users.lastSignIn"), class: "col-optional" },
                      { label: "", class: "cell-chevron" },
                    ],
                    rows,
                    "",
                  )}
                  ${pager(context, found.total)}
                `
          }
        `,
      });
    },
  },
  {
    method: "GET",
    path: "/admin/users/new",
    access: { permission: "users:write" },
    recent: true,
    async handle(context) {
      return newUserPage(context, await context.services.store.roles.list(), await actorRoles(context), {});
    },
  },
  {
    method: "POST",
    path: "/admin/users/new",
    access: { permission: "users:write" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const [roles, mine] = await Promise.all([store.roles.list(), actorRoles(context)]);
      const chosen = postedRoles(context, roles);
      const parsed = userForm(context.form);
      const values = {
        email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
        name: context.form.get("name")?.slice(0, MAX_NAME_LENGTH),
      };
      if (!parsed.ok) {
        return newUserPage(context, roles, mine, {
          values,
          chosen,
          errors: fieldErrors(context, parsed.error),
          status: 400,
        });
      }
      if (!mayGrant(mine, chosen)) {
        return forbidden(context);
      }
      const user: User = {
        id: randomId(),
        email: parsed.value.email,
        isEmailVerified: false,
        name: parsed.value.name,
        status: "active",
        createdAt: context.now,
        updatedAt: context.now,
      };
      try {
        await store.users.create(
          user,
          undefined,
          chosen.map((role) => role.id),
          auditBy(context, "user.created", { type: "user", id: user.id }, { roles: chosen.map((role) => role.id) }),
        );
      } catch (error) {
        if (storeError(error) !== "email_taken") {
          throw error;
        }
        return newUserPage(context, roles, mine, {
          values,
          chosen,
          errors: { email: t("users.emailTaken") },
          status: 409,
        });
      }
      return passwordLinkPage(context, user, true);
    },
  },
  {
    method: "GET",
    path: "/admin/users/invite",
    access: { permission: "users:write" },
    recent: true,
    async handle(context) {
      if ((await mailSettings(context.services)) === undefined) {
        return inviteNeedsMail(context);
      }
      if (context.url.searchParams.get("sent") === "1") {
        return inviteSentPage(context);
      }
      return invitePage(context, await context.services.store.roles.list(), await actorRoles(context), {});
    },
  },
  {
    method: "POST",
    path: "/admin/users/invite",
    access: { permission: "users:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const settings = await mailSettings(context.services);
      if (settings === undefined) {
        return inviteNeedsMail(context);
      }
      const [roles, mine] = await Promise.all([store.roles.list(), actorRoles(context)]);
      const chosen = postedRoles(context, roles);
      const parsed = inviteForm(context.form);
      if (!parsed.ok) {
        return invitePage(context, roles, mine, {
          email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
          chosen,
          errors: fieldErrors(context, parsed.error),
          status: 400,
        });
      }
      if (!mayGrant(mine, chosen)) {
        return forbidden(context);
      }
      const { user } = admin(context);
      if (!(await mayInvite(context, user.id, true))) {
        return errorPage(context, 429, context.t("invite.tooMany"));
      }
      const request = {
        email: parsed.value.email,
        roles: chosen.map((role) => role.id),
        invitedBy: { id: user.id, email: user.email },
      };
      // The same for an address that has an account, which is told so by email (invariant 3).
      afterResponse(context, "invitation_failed", () => mailAccountLink(context, settings, request));
      return redirect("/admin/users/invite?sent=1");
    },
  },
  {
    method: "GET",
    path: "/admin/users/invitations/:id/revoke",
    access: { permission: "users:write" },
    recent: true,
    async handle(context) {
      const { t } = context;
      const { store } = context.services;
      const id = context.params["id"] ?? "";
      const found = await findInvitation(context, id);
      if (found === undefined) {
        return notFound(context);
      }
      const granted = (await store.roles.list()).filter((role) => found.invitation.roles.includes(role.id));
      if (!mayGrant(await actorRoles(context), granted)) {
        return forbidden(context);
      }
      return confirmPage(context, {
        title: t("users.revokeTitle", { email: found.invitation.email }),
        section: "users",
        back: { href: "/admin/users?view=invitations", label: t("users.invitations") },
        text: t("users.revokeText"),
        action: `/admin/users/invitations/${id}/revoke`,
        submit: { label: t("users.revokeInvitation"), icon: "ic-phosphor-x", isDestructive: true },
      });
    },
  },
  {
    method: "POST",
    path: "/admin/users/invitations/:id/revoke",
    access: { permission: "users:write" },
    recent: true,
    async handle(context) {
      const { store } = context.services;
      const id = context.params["id"] ?? "";
      const found = await findInvitation(context, id);
      if (found === undefined) {
        return notFound(context);
      }
      const granted = (await store.roles.list()).filter((role) => found.invitation.roles.includes(role.id));
      if (!mayGrant(await actorRoles(context), granted)) {
        return forbidden(context);
      }
      await store.oneTimeTokens.consume(
        found.token.hash,
        "invitation",
        context.now,
        auditBy(context, "user.invitation_revoked", { type: "invitation", id }),
      );
      return redirect("/admin/users?view=invitations&done=invitationRevoked");
    },
  },
  {
    method: "GET",
    path: "/admin/users/:id",
    access: { permission: "users:read" },
    recent: true,
    async handle(context) {
      const target = await findTarget(context);
      return target === undefined ? notFound(context) : userPage(context, target);
    },
  },
  {
    method: "POST",
    path: "/admin/users/:id",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const parsed = userForm(context.form);
      const values = {
        email: context.form.get("email")?.slice(0, MAX_EMAIL_LENGTH),
        name: context.form.get("name")?.slice(0, MAX_NAME_LENGTH),
      };
      if (!parsed.ok) {
        return userPage(context, target, { values, errors: fieldErrors(context, parsed.error), status: 400 });
      }
      const { user } = target;
      const changed = {
        email: parsed.value.email,
        name: parsed.value.name,
        isEmailVerified: parsed.value.verified === "1",
      };
      try {
        await context.services.store.users.update(
          user.id,
          changed,
          context.now,
          // The email itself is personal data, so the entry names only what changed.
          auditBy(
            context,
            "user.updated",
            { type: "user", id: user.id },
            {
              fields: Object.entries(changed)
                .filter(([key, value]) => user[key as keyof typeof changed] !== value)
                .map(([key]) => key),
            },
          ),
        );
      } catch (error) {
        if (storeError(error) !== "email_taken") {
          throw error;
        }
        return userPage(context, target, { values, errors: { email: context.t("users.emailTaken") }, status: 409 });
      }
      return redirect(`/admin/users/${user.id}?done=profileSaved#user-profile`);
    }),
  },
  {
    method: "POST",
    path: "/admin/users/:id/roles",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { store } = context.services;
      const [roles, mine] = await Promise.all([store.roles.list(), actorRoles(context)]);
      const chosen = postedRoles(context, roles);
      const isChosen = (role: Role): boolean => chosen.some((other) => other.id === role.id);
      const isHeld = (role: Role): boolean => target.roles.some((other) => other.id === role.id);
      // Each role added or removed must be one the admin could grant, and to someone else.
      const changed = roles.filter((role) => isChosen(role) !== isHeld(role));
      if ((target.user.id === admin(context).user.id && !mayTakeRoles(mine)) || !mayGrant(mine, changed)) {
        return forbidden(context);
      }
      try {
        await store.users.setRoles(
          target.user.id,
          chosen.map((role) => role.id),
          auditBy(
            context,
            "user.roles_changed",
            { type: "user", id: target.user.id },
            {
              roles: chosen.map((role) => role.id),
            },
          ),
        );
      } catch (error) {
        if (storeError(error) !== "last_owner") {
          throw error;
        }
        return userPage(context, target, { alert: context.t("users.lastOwner"), status: 409 });
      }
      return redirect(`/admin/users/${target.user.id}?done=rolesSaved#user-roles`);
    }),
  },
  {
    method: "GET",
    path: "/admin/users/:id/status",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { t } = context;
      const { user } = target;
      if (user.id === admin(context).user.id) {
        return forbidden(context);
      }
      const isActive = user.status === "active";
      return userConfirm(context, user, {
        title: isActive
          ? t("users.disableTitle", { name: displayName(user) })
          : t("users.enableTitle", { name: displayName(user) }),
        text: isActive ? t("users.disableHint") : t("users.enableHint"),
        path: "status",
        fields: { status: isActive ? "disabled" : "active" },
        submit: isActive
          ? { label: t("users.disable"), icon: "ic-phosphor-prohibit", isDestructive: true }
          : { label: t("users.enable"), icon: "ic-phosphor-user-check", isDestructive: false },
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/users/:id/status",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const status = context.form.get("status");
      const { user } = target;
      if ((status !== "active" && status !== "disabled") || user.id === admin(context).user.id) {
        return forbidden(context);
      }
      const change = (): Promise<void> =>
        context.services.store.users.update(
          user.id,
          { status },
          context.now,
          auditBy(context, status === "active" ? "user.enabled" : "user.disabled", { type: "user", id: user.id }),
        );
      try {
        // Disabling ends the user's sessions and revokes their tokens, so the apps are told.
        await (status === "disabled" ? endingEverySession(context, user.id, change) : change());
      } catch (error) {
        if (storeError(error) !== "last_owner") {
          throw error;
        }
        return userPage(context, target, { alert: context.t("users.lastOwner"), status: 409 });
      }
      return redirect(`/admin/users/${user.id}?done=${status === "active" ? "enabled" : "disabled"}`);
    }),
  },
  {
    method: "GET",
    path: "/admin/users/:id/sessions/end",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { t } = context;
      return userConfirm(context, target.user, {
        title: t("users.endSessionsTitle", { name: displayName(target.user) }),
        text: t("users.endSessionsHint"),
        path: "sessions/end",
        submit: { label: t("users.endSessions"), icon: "ic-phosphor-sign-out", isDestructive: true },
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/users/:id/sessions/end",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { user } = target;
      await endingEverySession(context, user.id, () =>
        context.services.store.sessions.deleteForUser(
          user.id,
          undefined,
          auditBy(context, "user.sessions_ended", { type: "user", id: user.id }),
        ),
      );
      return redirect(`/admin/users/${user.id}?done=sessionsEnded`);
    }),
  },
  {
    method: "GET",
    path: "/admin/users/:id/mfa/remove",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { t } = context;
      return userConfirm(context, target.user, {
        title: t("users.removeMfaTitle", { name: displayName(target.user) }),
        text: t("users.removeMfaHint"),
        path: "mfa/remove",
        submit: { label: t("users.removeMfa"), icon: "ic-phosphor-shield-slash", isDestructive: true },
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/users/:id/mfa/remove",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { user } = target;
      const { store } = context.services;
      // For a user who lost their authenticator and their recovery codes: they sign in with the password alone, or
      // set up a new authenticator at their next sign-in when one is required of them.
      if ((await store.mfa.findTotp(user.id)) !== undefined) {
        await store.mfa.removeTotp(user.id, auditBy(context, "user.mfa_reset", { type: "user", id: user.id }));
      }
      return redirect(`/admin/users/${user.id}?done=mfaRemoved`);
    }),
  },
  {
    method: "GET",
    path: "/admin/users/:id/password-link",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { t } = context;
      return userConfirm(context, target.user, {
        title: t("users.linkDialogTitle"),
        text: t("users.linkHint", { days: PASSWORD_LINK_SECONDS / 86_400 }),
        path: "password-link",
        submit: { label: t("users.createLink"), icon: "ic-phosphor-link", isDestructive: false },
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/users/:id/password-link",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => passwordLinkPage(context, target.user, false)),
  },
  {
    method: "GET",
    path: "/admin/users/:id/delete",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { t } = context;
      const { user } = target;
      if (user.id === admin(context).user.id) {
        return forbidden(context);
      }
      return userConfirm(context, user, {
        title: t("users.deleteTitle", { name: displayName(user) }),
        text: t("users.deleteIntro"),
        path: "delete",
        submit: { label: t("users.delete"), icon: "ic-phosphor-trash", isDestructive: true },
      });
    }),
  },
  {
    method: "POST",
    path: "/admin/users/:id/delete",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => {
      const { user } = target;
      if (user.id === admin(context).user.id) {
        return forbidden(context);
      }
      const { store } = context.services;
      try {
        await endingEverySession(context, user.id, () =>
          store.users.delete(user.id, auditBy(context, "user.deleted", { type: "user", id: user.id })),
        );
      } catch (error) {
        if (storeError(error) !== "last_owner") {
          throw error;
        }
        return userPage(context, target, { alert: context.t("users.lastOwner"), status: 409 });
      }
      return redirect("/admin/users?done=deleted");
    }),
  },
];
