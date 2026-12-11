import { email, object, optional, pipe, searchParams, string } from "@codenhub/validation";
import {
  randomId,
  randomToken,
  sha256,
  type OneTimeToken,
  type Role,
  type User,
  type UserStatus,
} from "@symbolon/core";

import { INVITATION_LINK_SECONDS } from "../emails";
import { mayInvite } from "../limits";
import { afterResponse, mailSettings } from "../mail";
import { endingEverySession } from "../oidc/logout";
import { checkbox, checkboxes, csrfField, field, fieldErrors, searchField, type FieldErrors } from "../pages/forms";
import { errorPage, group, row } from "../pages/layout";
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH } from "../pages/setup";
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
import { roleName } from "./roles";

/** How long a password link an admin creates works: long enough to reach someone who is away for a weekend. */
export const PASSWORD_LINK_SECONDS = 7 * 86_400;

const MAX_SEARCH_LENGTH = 100;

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

// A user's status as a colored dot and its word, so a column of them reads at a glance without shouting.
function statusLabel(context: Context, status: UserStatus): Html {
  return html`
    <span class="status status-${status}">${context.t(`users.status.${status}`)}</span>
  `;
}

// The roles a form posted, among those that exist.
function postedRoles(context: Context, roles: readonly Role[]): readonly Role[] {
  const ids = new Set(context.form.getAll("role"));
  return roles.filter((role) => ids.has(role.id));
}

function roleChoices(context: Context, roles: readonly Role[], chosen: readonly Role[], mine: readonly Role[]): Html {
  return checkboxes({
    name: "role",
    legend: context.t("users.roles"),
    hint: context.t("users.rolesHint"),
    choices: roles.map((role) => ({
      value: role.id,
      label: roleName(context, role),
      hint: role.description === "" ? undefined : role.description,
      isChosen: chosen.some((other) => other.id === role.id),
      // A role that grants more than the admin holds is shown, not offered.
      isDisabled: !mayGrant(mine, [role]),
    })),
  });
}

/**
 * Creates a link that lets a user set a password, replacing any earlier one, and shows it once.
 *
 * @param context - The request.
 * @param user - The user.
 * @param title - The page's title.
 * @returns The page with the link, the only time it is shown.
 */
async function passwordLinkPage(context: Context, user: User, title: string): Promise<Response> {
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
  return adminPage(context, {
    title,
    section: "users",
    back: { href: `/admin/users/${user.id}`, label: user.email },
    isWide: false,
    body: html`
      <div class="form-panel">
        <p class="text-body">${t("users.linkIntro", { email: user.email, days: PASSWORD_LINK_SECONDS / 86_400 })}</p>
        <div class="field">
          <label class="label" for="field-link">${t("users.link")}</label>
          <input class="ipt" id="field-link" type="text" value="${link}" readonly autocomplete="off" />
          <p class="hint">${t("users.linkOnce")}</p>
        </div>
        <div class="form-actions">
          <a class="btn secondary" href="/admin/users/${user.id}">${t("users.back")}</a>
        </div>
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
    section: "users",
    back: { href: "/admin/users", label: t("users.title") },
    isWide: false,
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    body: html`
      <form class="form-panel" method="post" action="/admin/users/new" novalidate>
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
        <p class="text-body hint">${t("users.newHint")}</p>
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("users.create")}</button>
          <a class="btn secondary ghost" href="/admin/users">${t("common.cancel")}</a>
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
    section: "users",
    back: { href: "/admin/users", label: t("users.title") },
    isWide: false,
    status: state.status,
    alert: Object.keys(errors).length > 0 ? t("common.problems") : undefined,
    body: html`
      <form class="form-panel" method="post" action="/admin/users/invite" novalidate>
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
        <p class="text-body hint">${t("users.inviteHint", { days: INVITATION_LINK_SECONDS / 86_400 })}</p>
        <div class="form-actions">
          <button class="btn primary" type="submit">${t("users.inviteSubmit")}</button>
          <a class="btn secondary ghost" href="/admin/users">${t("common.cancel")}</a>
        </div>
      </form>
    `,
  });
}

function inviteNeedsMail(context: Context): Response {
  return adminPage(context, {
    title: context.t("users.inviteTitle"),
    section: "users",
    back: { href: "/admin/users", label: context.t("users.title") },
    isWide: false,
    status: 409,
    body: html`
      <p class="text-body">${context.t("users.inviteNeedsMail")}</p>
    `,
  });
}

// The newest invitations still waiting, for the users list. Their addresses are shown to `users:read`, which
// sees every user's address anyway.
async function invitationList(context: Context): Promise<Html | false> {
  const { t } = context;
  const { store } = context.services;
  const { items: pending, total } = await pendingInvitations(store, { limit: PAGE_SIZE, offset: 0 }, context.now);
  if (pending.length === 0) {
    return false;
  }
  const [mine, roles] = await Promise.all([actorRoles(context), store.roles.list()]);
  const inviterIds = [...new Set(pending.map(({ invitation }) => invitation.invitedBy ?? ""))];
  const found = await Promise.all(inviterIds.map((id) => store.users.findById(id)));
  const inviters = new Map(inviterIds.map((id, index) => [id, found[index]?.user.email ?? t("users.deletedUser")]));
  const rows = pending.map(({ invitation }) => {
    const granted = roles.filter((role) => invitation.roles.includes(role.id));
    const canRevoke = context.permissions.has("users:write") && mayGrant(mine, granted);
    return html`
      <tr>
        <td class="cell-grow">
          <div class="identity">
            ${avatar(invitation.id, invitation.email)}
            <span class="cell-truncate">${invitation.email}</span>
          </div>
        </td>
        <td class="col-optional">${inviters.get(invitation.invitedBy ?? "") ?? ""}</td>
        <td>${granted.length === 0 ? "—" : granted.map((role) => roleName(context, role)).join(", ")}</td>
        <td class="cell-nowrap col-optional">${time(context, invitation.expiresAt)}</td>
        <td class="cell-actions">
          ${
            canRevoke &&
            html`
              <form method="post" action="/admin/users/invitations/${invitation.id}/revoke">
                ${csrfField(context)}
                <button class="btn destructive ghost edged sm" type="submit">${t("users.revokeInvitation")}</button>
              </form>
            `
          }
        </td>
      </tr>
    `;
  });
  return html`
    <section class="page-group" aria-labelledby="user-invitations">
      <h2 class="text-title-sm group-heading" id="user-invitations">${t("users.invitations")}</h2>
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
      ${
        total > pending.length &&
        html`
          <p class="hint">${t("users.invitationsNewest", { shown: pending.length, total })}</p>
        `
      }
    </section>
  `;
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

// A row of the danger zone: what the action does, then its button, which names it.
function dangerRow(text: string, button: Html): Html {
  return html`
    <div class="row">
      <p class="row-text">${text}</p>
      <div class="row-end">${button}</div>
    </div>
  `;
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
  const [roles, sessions, lifetimes, factor] = await Promise.all([
    store.roles.list(),
    store.sessions.listForUser(user.id),
    sessionLifetimes(store),
    store.mfa.findTotp(user.id),
  ]);
  const now = context.now;
  const liveSessions = sessions.filter((session) => isSessionLive(session, lifetimes, now) && session.level === "full");

  const facts = html`
    <dl class="rows facts">
      ${
        !canChange &&
        html`
          <div class="row">
            <dt class="row-title">${t("common.email")}</dt>
            <dd>
              ${user.email}
              ${
                user.isEmailVerified &&
                html`
                  <span class="badge success">${t("users.verified")}</span>
                `
              }
            </dd>
          </div>
        `
      }
      <div class="row">
        <dt class="row-title">${t("users.created")}</dt>
        <dd>${time(context, user.createdAt)}</dd>
      </div>
      <div class="row">
        <dt class="row-title">${t("users.lastSignIn")}</dt>
        <dd>${user.lastLoginAt === undefined ? t("users.never") : time(context, user.lastLoginAt)}</dd>
      </div>
      <div class="row">
        <dt class="row-title">${t("users.id")}</dt>
        <dd><code class="code">${user.id}</code></dd>
      </div>
    </dl>
  `;

  const profile =
    canChange &&
    group(
      "user-profile",
      t("users.profile"),
      html`
        <form class="form-panel" method="post" action="/admin/users/${user.id}" novalidate>
          ${csrfField(context)}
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
          ${field({
            name: "name",
            label: t("common.name"),
            type: "text",
            autocomplete: "off",
            value: state.values?.name ?? user.name,
            error: errors["name"],
            maxLength: MAX_NAME_LENGTH,
            isRequired: false,
          })}
          <div class="form-actions"><button class="btn primary" type="submit">${t("common.save")}</button></div>
        </form>
      `,
    );

  const roleSection = group(
    "user-roles",
    t("users.roles"),
    canChangeRoles
      ? html`
          <form class="form-panel" method="post" action="/admin/users/${user.id}/roles">
            ${csrfField(context)} ${roleChoices(context, roles, target.roles, mine)}
            <div class="form-actions">
              <button class="btn primary" type="submit">${t("users.saveRoles")}</button>
            </div>
          </form>
        `
      : html`
          <div class="rows">
            <p class="row text-body">
              ${
                target.roles.length === 0
                  ? t("users.noRoles")
                  : target.roles.map((role) => roleName(context, role)).join(", ")
              }
            </p>
          </div>
        `,
  );

  // Routine: what helps someone back in. Their two-step state, and for an admin who may change them, a password link,
  // and enabling a disabled user.
  const signIn = group(
    "user-sign-in",
    t("users.signIn"),
    html`
      <div class="rows">
        ${row(
          t("users.mfa"),
          false,
          html`
            <span class="row-value">${factor?.isConfirmed === true ? t("users.mfaOn") : t("users.mfaOff")}</span>
          `,
        )}
        ${
          canChange &&
          !isSelf &&
          user.status !== "active" &&
          row(
            statusLabel(context, user.status),
            t("users.enableHint"),
            html`
              <form method="post" action="/admin/users/${user.id}/status">
                ${csrfField(context)}
                <input type="hidden" name="status" value="active" />
                <button class="btn secondary" type="submit">${t("users.enable")}</button>
              </form>
            `,
          )
        }
        ${
          canChange &&
          row(
            t("users.link"),
            t("users.linkHint", { days: PASSWORD_LINK_SECONDS / 86_400 }),
            html`
              <form method="post" action="/admin/users/${user.id}/password-link">
                ${csrfField(context)}
                <button class="btn secondary" type="submit">${t("users.createLink")}</button>
              </form>
            `,
          )
        }
      </div>
    `,
  );

  // Destructive: what signs them out, weakens their sign-in, or removes them, last and apart from the rest.
  const danger =
    canChange &&
    group(
      "user-danger",
      t("users.dangerZone"),
      html`
        <div class="rows danger-rows">
          ${dangerRow(
            t("users.endSessionsHint"),
            html`
              <form method="post" action="/admin/users/${user.id}/sessions/end">
                ${csrfField(context)}
                <button class="btn destructive ghost edged" type="submit">${t("users.endSessions")}</button>
              </form>
            `,
          )}
          ${
            factor !== undefined &&
            dangerRow(
              t("users.removeMfaHint"),
              html`
                <form method="post" action="/admin/users/${user.id}/mfa/remove">
                  ${csrfField(context)}
                  <button class="btn destructive ghost edged" type="submit">${t("users.removeMfa")}</button>
                </form>
              `,
            )
          }
          ${
            !isSelf &&
            user.status === "active" &&
            dangerRow(
              t("users.disableHint"),
              html`
                <form method="post" action="/admin/users/${user.id}/status">
                  ${csrfField(context)}
                  <input type="hidden" name="status" value="disabled" />
                  <button class="btn destructive ghost edged" type="submit">${t("users.disable")}</button>
                </form>
              `,
            )
          }
          ${
            !isSelf &&
            dangerRow(
              t("users.deleteHint"),
              html`
                <a class="btn destructive ghost edged" href="/admin/users/${user.id}/delete">${t("users.delete")}</a>
              `,
            )
          }
        </div>
      `,
    );

  const sessionRows = liveSessions.map((session) => {
    const { browser, os } = parseUserAgent(session.userAgent);
    const device =
      browser !== undefined && os !== undefined
        ? t("account.deviceOn", { browser, os })
        : (browser ?? os ?? t("account.unknownDevice"));
    return html`
      <tr>
        <td class="cell-grow">
          <span class="cell-truncate" title="${session.userAgent ?? ""}">${device}</span>
        </td>
        <td class="cell-nowrap">${time(context, session.lastSeenAt)}</td>
        <td class="cell-nowrap col-optional">${time(context, session.createdAt)}</td>
        <td class="cell-nowrap col-optional">${session.ip ?? "—"}</td>
      </tr>
    `;
  });

  return adminPage(context, {
    title: user.name === "" ? user.email : user.name,
    lead: avatar(user.id, user.name || user.email, "lg"),
    description: html`
      <span class="identity-line">
        ${
          user.name !== "" &&
          html`
            <span>${user.email}</span>
          `
        }
        ${statusLabel(context, user.status)}
      </span>
    `,
    back: { href: "/admin/users", label: t("users.title") },
    actions: context.permissions.has("audit:read")
      ? html`
          <a class="btn secondary" href="/admin/audit?subject=${user.id}">
            <i class="ic-phosphor-scroll" aria-hidden="true"></i>
            ${t("users.auditLink")}
          </a>
        `
      : undefined,
    section: "users",
    isWide: false,
    status: state.status,
    alert: state.alert ?? (Object.keys(errors).length > 0 ? t("common.problems") : undefined),
    body: html`
      ${facts} ${profile} ${roleSection} ${signIn}
      ${group(
        "user-sessions",
        t("users.sessions"),
        table(
          t("users.sessions"),
          [
            t("users.sessionBrowser"),
            t("users.sessionSeen"),
            { label: t("users.sessionStarted"), class: "col-optional" },
            { label: t("users.sessionIp"), class: "col-optional" },
          ],
          sessionRows,
          t("users.noSessions"),
        ),
      )}
      ${danger}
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
      const roles = await store.roles.list();
      const roleId = roles.find((role) => role.id === context.url.searchParams.get("role"))?.id;
      const found = await store.users.list({ search, roleId, limit: PAGE_SIZE, offset: (pageIndex - 1) * PAGE_SIZE });
      const canInvite = context.permissions.has("users:write") && (await mailSettings(context.services)) !== undefined;
      const invitations = await invitationList(context);
      const rows = found.items.map(
        (user) => html`
          <tr>
            <td class="cell-grow">
              <div class="identity">
                ${avatar(user.id, user.name || user.email)}
                <div class="cell-main">
                  <a class="row-link stretched" href="/admin/users/${user.id}">${user.name || user.email}</a>
                  ${
                    user.name !== "" &&
                    html`
                      <span class="hint">${user.email}</span>
                    `
                  }
                </div>
              </div>
            </td>
            <td class="cell-nowrap">${statusLabel(context, user.status)}</td>
            <td class="cell-nowrap col-optional">
              ${user.lastLoginAt === undefined ? t("users.never") : time(context, user.lastLoginAt)}
            </td>
          </tr>
        `,
      );
      return adminPage(context, {
        title: t("users.title"),
        section: "users",
        description: t("users.summary"),
        actions: html`
          ${
            canInvite &&
            html`
              <a class="btn secondary" href="/admin/users/invite">${t("users.invite")}</a>
            `
          }
          ${
            context.permissions.has("users:write") &&
            html`
              <a class="btn primary" href="/admin/users/new">${t("users.new")}</a>
            `
          }
        `,
        body: html`
          <form class="toolbar" method="get" action="/admin/users" role="search">
            <label class="visually-hidden" for="field-q">${t("users.search")}</label>
            ${searchField(html`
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
            <select class="select" id="field-role" name="role">
              <option value="">${t("users.anyRole")}</option>
              ${roles.map(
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
          </form>
          ${table(
            t("users.title"),
            [t("common.name"), t("users.statusLabel"), { label: t("users.lastSignIn"), class: "col-optional" }],
            rows,
            search === "" && roleId === undefined ? t("users.none") : t("users.noMatch"),
          )}
          ${pager(context, found.total)} ${invitations}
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
      return passwordLinkPage(context, user, t("users.createdTitle"));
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
      return redirect("/admin/users?done=invited");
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
      return redirect("/admin/users?done=invitationRevoked");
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
      return redirect(`/admin/users/${user.id}?done=saved`);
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
      return redirect(`/admin/users/${target.user.id}?done=saved`);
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
    method: "POST",
    path: "/admin/users/:id/password-link",
    access: { permission: "users:write" },
    recent: true,
    handle: withTarget(async (context, target) => passwordLinkPage(context, target.user, context.t("users.linkTitle"))),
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
      return adminPage(context, {
        title: t("users.deleteTitle", { email: user.email }),
        section: "users",
        back: { href: `/admin/users/${user.id}`, label: user.email },
        isWide: false,
        body: html`
          <p class="text-body">${t("users.deleteIntro")}</p>
          <form class="form-actions" method="post" action="/admin/users/${user.id}/delete">
            ${csrfField(context)}
            <button class="btn destructive" type="submit">${t("users.delete")}</button>
            <a class="btn secondary ghost" href="/admin/users/${user.id}">${t("common.cancel")}</a>
          </form>
        `,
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
